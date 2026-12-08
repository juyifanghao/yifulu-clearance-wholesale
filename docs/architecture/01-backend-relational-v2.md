# 阶段 2 后端七模块与 61 表 `mysql-v2` 关系型架构

> 权威文档索引：[docs/README.md](../README.md) · 代码基准：`main@ee9ffd85` · 配套迁移说明：[db/migration-v2/README.md](../../db/migration-v2/README.md)

本文档定义当前主干（`main`）后端架构的单一权威口径，涵盖七模块单向分层边界、阶段 2 关系型主引擎（`STORE_BACKEND=mysql-v2`）、61 张规范化关系表、字段级加密与盲索引隔离、两阶段命令内核及在线 PII 密钥轮换机制。

---

## 1. 七模块架构与 ArchUnit 单向依赖边界

后端保留现有 7 个 Maven 模块命名与严格单向依赖（由 `ArchitectureTest` 与 `CodeHygieneArchitectureTest` 机械守护，编译/单测阶段阻断逆向依赖）：

| 模块 | 核心职责 | 严禁越界规则 |
|---|---|---|
| `market-types` | 基础原语、受控 `ErrorCode` / `ErrorCategory` 枚举、严格校验器 | 零业务域概念、零 Spring/MyBatis/JDBC 依赖 |
| `market-api` | 对外 HTTP 请求/响应 DTO 契约（用于导出 `docs/api/openapi.json`） | 不可直接依赖持久化 PO 或内部聚合状态机 |
| `market-domain` | 38 个纯 Java 不可变聚合、值对象、计价/退款/支付策略与 Port 接口 | 零 Spring/JDBC/MyBatis/系统时钟/随机数依赖，原样守护领域不变量 |
| `market-case` | 命令与查询用例编排、`AccessPolicy` / `ReadAccessPolicy` 鉴权、两阶段命令内核（`cases/kernel/`） | 权限过滤显式写在用例层，不委托 ORM 多租户插件 |
| `market-infrastructure` | MyBatis 关系型主引擎（`mybatis/engine/`）、字段级加密（`crypto/`）、阿里云 OSS/S3 与短信/Redis 限流（`storage/s3/`、`cloud/`）、微信与物流适配器 | PO 与 Mapper 严格限定在基础设施层，禁止泄漏进 `market-domain` |
| `market-trigger` | HTTP 路由与分域 `CommandRegistry`、公开/专用路由分发与回调入口 | 鉴权与业务规则一律委托 `market-case` |
| `market-app` | Spring Boot 装配（`MarketApplication`、`MarketConfiguration`、`RelationalEngineFactory`、`MarketFlywayMigrator`）与本地验收宿主 | 统一打包主类路径 `classpath:db/migration-v2` 迁移脚本 |

---

## 2. `mysql-v2` 关系型主引擎与 61 表迁移基线

### 2.1 迁移隔离原则（V1–V9 历史锁 vs `db/migration-v2/`）

- **存量冻结迁移**：`db/migration/V1..V9`（由 `db/migration.lock.json` 哈希锁定）对应旧版 `aggregate_snapshot` 引擎，**严禁改写或删除**。
- **阶段 2 关系型迁移基线**：位于 `db/migration-v2/`，并在 `market-app/pom.xml` 主 `<resources>` 中原生打包进 fat-jar（`BOOT-INF/classes/db/migration-v2/`）。当前 `main` 已落地 **V1–V4 共 4 份迁移脚本、61 张业务关系表**（零 `aggregate_snapshot` 整包密文表、零 `legacy_*`/`historical_*` 兼容列），完整覆盖全部 38 个领域聚合：

| 迁移脚本 | 覆盖子域 | 核心聚合主表（节选） |
|---|---|---|
| [V1__identity_and_merchant.sql](../../db/migration-v2/V1__identity_and_merchant.sql) | 身份、动态 RBAC、商家、店铺、自提点、供应商 | `user_account`、`user_session`、`role_definition`、`role_binding`、`permission_revision`、`merchant`、`storefront`、`pickup_point`、`supplier` |
| [V2__catalog_inventory_and_quote.sql](../../db/migration-v2/V2__catalog_inventory_and_quote.sql) | 类目、库存、挂牌、清仓、批发、混批、预占、进货车、议价、结算报价 | `category`、`inventory_item`、`listing`、`clearance_lot`、`mixed_batch_policy`、`wholesale_offer`、`stock_reservation`、`cart`、`quotation`、`checkout_quote` |
| [V3__trade_payment_fulfillment_aftersales_invoice.sql](../../db/migration-v2/V3__trade_payment_fulfillment_aftersales_invoice.sql) | 订单、支付、水单、退款、代发、包裹、微信发货同步、售后、发票 | `trade_order`、`payment_order`、`payment_voucher`、`refund_order`、`fulfillment_dispatch`、`shipment`、`wechat_shipping_sync`、`after_sales_case`、`invoice_profile`、`invoice_request`、`invoice_document` |
| [V4__operations_receipt_outbox_audit_claims.sql](../../db/migration-v2/V4__operations_receipt_outbox_audit_claims.sql) | 预约、凭证、审核记录、对账、命令回执、发件箱、收件箱、审计、租约、唯一占位 | `appointment`、`evidence`、`review_record`、`reconciliation`、`command_receipt`、`outbox_event`、`inbox_entry`、`audit_log`、`scheduler_lease`、`unique_claim` |

> **下一步增量迁移规划（V5 查询下推索引）**：W6 100k 真库压测已定位 `supplier_shipments_p1`、`filter_*_by_order`、列表批量水合与 `catalog_detail_mega_pickup` 的剩余适配层 N+1 瓶颈（详见 [阶段 0 规格、门禁与 W6 性能基线](03-specs-gates-and-performance.md)）。后续 `V5` 复合索引增量脚本仅以只增不改方式追加至 `db/migration-v2/`，不触碰已落地的 V1–V4。

### 2.2 数据库级不变量守卫

1. **整数分金额与零浮点**：所有金额列一律为 `BIGINT`（`*_cents`），全库零 `FLOAT` / `DOUBLE` / `DECIMAL`。
2. **乐观锁与唯一占位**：38 张可变聚合根主表均带 `version BIGINT NOT NULL DEFAULT 0`；登录名盲索引、结算报价单次转单、支付/退款外部流水号、代发派单 `(order_id, supplier_id)`、发票号与文件 SHA-256 均由数据库唯一索引兜底。
3. **MySQL 8.0 原生 `CHECK` 约束**：库存守恒（`on_hand >= reserved >= 0`、`refund_restock_quota <= sold`）与订单/包裹履约数量守恒直接下沉数据库层。
4. **MyBatis 节制使用与补偿门禁**：不启用多租户插件、全局逻辑删除与自动分页计数；所有悲观锁 `FOR UPDATE`、乐观锁 `version` 条件与 `ON DUPLICATE KEY UPDATE` 均显式编写，并在真实 MySQL 8.0 上通过 `RelationalEngineCutoverMySqlIT` 执行全部 **33 条核心引擎 SQL 的 `EXPLAIN` 索引门禁**。
5. **Flyway V2 幂等重启**：`MarketFlywayMigrator.migrateRelationalV2()` 兼容已处于最新版本（`migrationsExecuted == 0`）的容器冷热重启场景，不再因 `targetSchemaVersion == null` 误报错。

---

## 3. 全 38 聚合路由与两阶段命令内核

### 3.1 关系型引擎路由（`mybatis/engine/`）

`RelationalEngineFactory` 在 `STORE_BACKEND=mysql-v2` 时装配 `MyBatisRelationalUnitOfWork`、`RelationalAggregateRouter` 与 `MyBatisRelationalRepository`：

- 将全部 38 个聚合的读写、乐观锁 CAS、唯一占位、游标分页与看板 SQL 汇总统一路由至规范化关系表；
- 强制开启 UTC JDBC 连接参数（`serverTimezone=UTC`），与 JVM `-Duser.timezone=UTC` 保持一致；
- 按表显式列名投影，禁止运行时 `SELECT *` 与整表扫描解密。

### 3.2 组件化命令内核（`market-case/.../cases/kernel/`）

命令执行主链沉淀为可组合拦截器与两阶段外部协调器：

- `CommandBus` + `CommandInterceptorChain` 串联 `OutcomeClassificationInterceptor`、`IdempotencyAndReplayAuthInterceptor`、`AuditAndOutboxInterceptor`；
- **幂等回执与重放二次鉴权**：同 `Idempotency-Key` + 同载荷指纹重放时，由 `ReceiptReplayGuard` 重新核验操作人当下权限，角色撤销或账号禁用后严禁绕过鉴权回放历史回执；异载荷直接拒绝；
- **两阶段外部调用（`TwoPhaseExecutionCoordinator`）**：先在本地事务中落盘意图与占位，再在**事务外**调用微信/物流/短信等外部渠道，最后按外部事实提交结果；外部结果 `UNKNOWN` 时严禁假定成功、放货或释放库存。

---

## 4. 字段级 PII 加密、盲索引与在线轮换

| 安全机制 | 实现类 | 核心约束 |
|---|---|---|
| 字段级 AES-256-GCM 加密 | `FieldCipher` + `FieldAad` | 仅加密 PII 与凭据列（`*_enc`），AAD 严格绑定 `(tableName, primaryKey, columnName)` 长度前缀防跨列/跨行密文移植；状态、金额、外键与时间保留明文建索引 |
| HMAC-SHA256 盲索引 | `BlindIndexHasher` + `BlindIndexScope` | 64 位小写十六进制 `*_bidx CHAR(64)` 支撑精确查询与唯一约束；`LIVE_MODE=true` 强制独立 `PII_BLIND_INDEX_KEY`，严禁弱常量、开发派生或与 `BACKUP_ENCRYPTION_KEY` 重合 |
| 在线密钥轮换与明文门禁 | `RelationalPiiRotationService` + `RelationalEnginePiiMapper` | 支持 `k1 -> k2` 在线分批重加密；`LIKE` 模式对 `%`/`_` 使用 `!` 转义防通配符注入；`COLLATE utf8mb4_bin` 大小写敏感检出伪密文与未加密明文；更新时显式保留 `updated_at = updated_at` 防止 `ON UPDATE CURRENT_TIMESTAMP` 篡改历史业务时间 |

详细运维操作与应急轮换步骤见 [运维值班、备份恢复与验证手册](../operations/02-runbook-and-verification.md)。
