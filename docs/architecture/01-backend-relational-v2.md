> **⚠️ 历史快照 / 已被新版文档取代**：本文档记录早期架构阶段（61 表 V1..V5）的历史快照，内容已过时。最新 42 表透明基线、七模块 DDD 边界与真 CQRS 持久化架构请阅读权威新版：**[七模块 DDD 全景架构](01-ddd-7module-architecture.md)**。

# 阶段 2 后端七模块与 61 表 `mysql-v2` 关系型架构

> 权威文档索引：[docs/README.md](../README.md) · 代码基准：`main@287b8528` · 配套迁移说明：[db/migration-v2/README.md](../../db/migration-v2/README.md)

本文档定义当前主干（`main@287b8528`，含 PR #407 四阶段减法重构）后端架构的单一权威口径，涵盖保留的七模块 DDD 单向分层边界、唯一生产持久化主引擎（`STORE_BACKEND=mysql-v2`，`db/migration-v2/V1..V5`）、5 个 DDD 子域聚合持久化适配器与 O(1) 注册表、原生 Spring MVC `@RestController` 与原生 Spring DI 装配、官方 SDK 集成、字段级加密与在线 PII 密钥轮换机制。

---

## 1. 七模块 DDD 架构与 ArchUnit 单向依赖边界

后端完整保留七个 Maven 模块与严格单向依赖（由 `ArchitectureTest` 与 `CodeHygieneArchitectureTest` 机械守护，编译/单测阶段阻断逆向依赖）：

| 模块 | 核心职责 | 严禁越界规则 |
|---|---|---|
| `market-types` | 基础原语、受控 `ErrorCode` / `ErrorCategory` 枚举、`Codec` 端口与严格校验器 | 零业务域概念、零 Spring/MyBatis/JDBC 依赖 |
| `market-api` | 对外 HTTP 请求/响应 DTO 契约（由 Maven `OpenApiExportRunnerTest` 导出并校验 `docs/api/openapi.json`） | 不可直接依赖持久化 PO 或内部聚合状态机 |
| `market-domain` | 38 个纯 Java 不可变聚合、值对象、计价/退款/支付策略与仓储/外部通道 Port 接口 | 零 Spring/JDBC/MyBatis/系统时钟/随机数依赖，原样守护领域不变量 |
| `market-case` | 命令与查询用例编排、`AccessPolicy` / `ReadAccessPolicy` 鉴权、解耦的四大运行期协作者（`DefaultCaseRuntime`、`DefaultActorAuthorization`、`DefaultEventJournal`、`DefaultCommandKernel`）与两阶段命令内核（`cases/kernel/`） | 权限过滤显式写在用例层，不委托 ORM 多租户插件 |
| `market-infrastructure` | MyBatis 关系型唯一存储引擎（`mybatis/engine/`）、字段级加密与盲索引（`crypto/`）、官方 Jackson 编解码（`jackson-bom` `2.21.9` `RecordJsonCodec`）、官方 AWS SDK v2 S3 对象存储（`2.60.1` `S3ObjectStorageAdapter`）、官方 `wechatpay-java`（`0.2.17` `WechatV3Gateway`）及物流适配器 | PO 与 Mapper 严格限定在基础设施层，禁止泄漏进 `market-domain` |
| `market-trigger` | 原生 Spring MVC HTTP 入口（`trigger/http/` 下 6 个 `@RestController`、`ApiRequestPreflightFilter`、`GlobalApiExceptionHandler`）、分域 `CommandRegistry` 与 `ApiRouter` | 鉴权与业务规则一律委托 `market-case` |
| `market-app` | Spring Boot 唯一应用运行宿主（`MarketApplication`）与分层 Spring DI 配置（`MarketConfiguration`、`MarketPersistenceConfig`、`MarketExternalPortsConfig`、`MarketUseCaseConfig`、`MarketDefaultPortsConfig`、`RelationalEngineFactory`、`MarketFlywayMigrator`） | 统一打包并校验 `classpath:db/migration-v2` 迁移脚本 |

---

## 2. `mysql-v2` 关系型主引擎与 61 表迁移基线

### 2.1 单一关系型存储引擎与 V1–V5 迁移脚本

- **历史快照引擎彻底退役**：早期整包快照存储运行时与本地文件存储运行时已全面下线删除；`db/migration/V1..V9` 仅作为已锁定的历史迁移档案冻结保留（由 `db/migration.lock.json` 哈希锁定，严禁篡改）。
- **现行唯一生产存储（`STORE_BACKEND=mysql-v2`）**：迁移脚本位于 `db/migration-v2/`，并在 `market-app/pom.xml` 主 `<resources>` 中原生打包进 fat-jar（`BOOT-INF/classes/db/migration-v2/`）。当前主干已落地 **V1–V5 共 5 份迁移脚本、61 张规范化业务关系表**（零 `aggregate_snapshot` 整包密文表、零 `legacy_*`/`historical_*` 兼容列），完整覆盖全部 38 个领域聚合及查询下推覆盖索引：

| 迁移脚本 | 覆盖子域 | 核心关系表 / 索引职责（节选） |
|---|---|---|
| [V1__identity_and_merchant.sql](../../db/migration-v2/V1__identity_and_merchant.sql) | 身份、动态 RBAC、商家、店铺、自提点、供应商 | `user_account`、`user_session`、`role_definition`、`role_binding`、`permission_revision`、`merchant`、`storefront`、`pickup_point`、`supplier` |
| [V2__catalog_inventory_and_quote.sql](../../db/migration-v2/V2__catalog_inventory_and_quote.sql) | 类目、库存、挂牌、清仓、批发、混批、预占、进货车、议价、结算报价 | `category`、`inventory_item`、`listing`、`clearance_lot`、`mixed_batch_policy`、`wholesale_offer`、`stock_reservation`、`cart`、`quotation`、`checkout_quote` |
| [V3__trade_payment_fulfillment_aftersales_invoice.sql](../../db/migration-v2/V3__trade_payment_fulfillment_aftersales_invoice.sql) | 订单、支付、水单、退款、代发、包裹、微信发货同步、售后、发票 | `trade_order`、`payment_order`、`payment_voucher`、`refund_order`、`fulfillment_dispatch`、`shipment`、`wechat_shipping_sync`、`after_sales_case`、`invoice_profile`、`invoice_request`、`invoice_document` |
| [V4__operations_receipt_outbox_audit_claims.sql](../../db/migration-v2/V4__operations_receipt_outbox_audit_claims.sql) | 预约、凭证、审核记录、对账、命令回执、发件箱、收件箱、审计、租约、唯一占位 | `appointment`、`evidence`、`review_record`、`reconciliation`、`command_receipt`、`outbox_event`、`inbox_entry`、`audit_log`、`scheduler_lease`、`unique_claim` |
| [V5__query_pushdown_indexes.sql](../../db/migration-v2/V5__query_pushdown_indexes.sql) | 查询下推与看板覆盖索引增量 | 纯增量 `ADD KEY` 补齐订单/支付/退款/售后/派单/包裹的 `(tenant, [state,] updated_at DESC, id ASC)` 无 `filesort` 游标分页索引及平台/商家看板轻量覆盖索引 |

### 2.2 数据库级不变量守卫

1. **整数分金额与零浮点**：所有金额列一律为 `BIGINT`（`*_cents`），全库零 `FLOAT` / `DOUBLE` / `DECIMAL`。
2. **乐观锁与唯一占位**：38 张可变聚合根主表均带 `version BIGINT NOT NULL DEFAULT 0`；登录名盲索引、结算报价单次转单、支付/退款外部流水号、代发派单 `(order_id, supplier_id)`、发票号与文件 SHA-256 均由数据库唯一索引兜底。
3. **MySQL 8.0/8.4 原生 `CHECK` 约束**：库存守恒（`on_hand >= reserved >= 0`、`refund_restock_quota <= sold`）与订单/包裹履约数量守恒直接下沉数据库层。
4. **MyBatis 节制使用与 `EXPLAIN` 门禁**：不启用多租户插件、全局逻辑删除与自动分页计数；所有悲观锁 `FOR UPDATE`、乐观锁 `version` 条件与 `ON DUPLICATE KEY UPDATE` 均显式编写，并在真实 MySQL 上通过 `RelationalEngineCutoverMySqlIT` 执行核心引擎 SQL 全量 `EXPLAIN` 索引门禁。
5. **Flyway V2 幂等重启**：`MarketFlywayMigrator.migrateRelationalV2()` 兼容已处于最新版本（`migrationsExecuted == 0`）的容器冷热重启场景。

---

## 3. 子域持久化注册表、原生 Spring MVC/DI 与两阶段命令内核

### 3.1 5 大 DDD 子域持久化适配器与 O(1) `AggregateAdapterRegistry`（`mybatis/engine/`）

`RelationalEngineFactory` 在 `STORE_BACKEND=mysql-v2` 时装配 `MyBatisRelationalUnitOfWork` 与薄门面 `MyBatisRelationalRepository`，彻底拆解原巨型集中式路由，按职责委派至：

- **O(1) 聚合注册表（`AggregateAdapterRegistry`）**：启动构造期即基于 `RelationalAggregateTable` 强制校验全 38 个领域聚合的 100% 完整覆盖与唯一归属（缺失或重复注册立即 fail-fast），运行时按 `Class<? extends Aggregate>` O(1) 哈希分发；
- **5 个 DDD 子域聚合持久化适配器**（配合 `RelationalBatchHydrator` 批量 `IN` 水合消除 N+1）：
  1. `IdentityMerchantAggregateAdapter`（身份、会话、动态 RBAC、商家、店铺、自提点、供应商）
  2. `CatalogInventoryAggregateAdapter`（类目、库存、挂牌、清仓、批发、混批、预占、进货车、议价、结算报价）
  3. `TradePaymentAggregateAdapter`（交易订单、支付单、银行水单、退款单及 `UniqueClaim` 唯一占位）
  4. `FulfillmentInvoiceAggregateAdapter`（代发派单、包裹、微信发货同步、售后工单、发票抬头与开票申请）
  5. `OperationsInfrastructureAdapter`（预约、凭证、审核快照、对账单、命令回执、Outbox、Inbox、审计日志、调度租约）
- **3 个只读查询模型委派适配器**：`RelationalCatalogQueryAdapter`（公开目录分页与筛选）、`RelationalDashboardQueryAdapter`（平台与商家经营看板覆盖索引 SQL 汇总）、`RelationalReconciliationQueryAdapter`（财务与供应商对账聚合查询）。

### 3.2 原生 Spring MVC 控制器、分层 Spring DI 与两阶段命令内核

- **原生 Spring MVC HTTP 层（`market-trigger/.../http/`）**：由 `ApiRequestPreflightFilter`（请求大小、链路头与可信反代前置校验）、`GlobalApiExceptionHandler`（受控 `BusinessException` -> `HttpStatusMapper` 标准信封映射）及 **6 个分域 `@RestController`** 组成：`AuthController`、`PublicCatalogController`、`CommandController`、`QueryResourceController`、`PlatformOpsController`、`WechatLogisticsController`。
- **分层原生 Spring DI 装配（`market-app/.../spring/`）**：`MarketPersistenceConfig`（时钟、Jackson `RecordJsonCodec`、PII 明文阻断门禁与四大用例运行期协作者）、`MarketExternalPortsConfig`（微信身份、`WechatV3Gateway`、物流轨迹与电子面单端口）、`MarketUseCaseConfig`（全部领域 `*Cases`、`QueryFacade`、`ReliabilityJobs`、`CommandCatalog`）、`MarketDefaultPortsConfig`（HikariCP 连接池、Flyway 迁移、S3/本地 `BlobPort`、`WechatShippingPort`）。
- **组件化两阶段命令内核（`market-case/.../cases/kernel/`）**：
  - `CommandBus` + `CommandInterceptorChain` 串联 `OutcomeClassificationInterceptor`、`IdempotencyAndReplayAuthInterceptor`、`AuditAndOutboxInterceptor`；
  - **幂等回执与重放二次鉴权**：同 `Idempotency-Key` + 同载荷指纹重放时，由 `ReceiptReplayGuard` 重新核验操作人当下权限，角色吊销或账号停用后严禁绕过鉴权吐出历史回执；
  - **两阶段外部调用（`TwoPhaseExecutionCoordinator`）**：先在本地事务中落盘意图与占位，再在**事务外**调用微信支付/物流等外部渠道，最后按外部事实提交结果；外部结果 `UNKNOWN` 时严禁假定成功、放货或释放库存。

---

## 4. 字段级 PII 加密、盲索引与在线轮换

| 安全机制 | 实现类 | 核心约束 |
|---|---|---|
| 字段级 AES-256-GCM 加密 | `FieldCipher` + `FieldAad` | 仅加密 PII 与凭据列（`*_enc`），AAD 严格绑定 `(tableName, primaryKey, columnName)` 长度前缀防跨列/跨行密文移植；状态、金额、外键与时间保留明文建索引 |
| HMAC-SHA256 盲索引 | `BlindIndexHasher` + `BlindIndexScope` | 64 位小写十六进制 `*_bidx CHAR(64)` 支撑精确查询与唯一约束；`LIVE_MODE=true` 强制独立 `PII_BLIND_INDEX_KEY`，严禁弱常量、开发派生或与 `BACKUP_ENCRYPTION_KEY` 重合 |
| 在线密钥轮换与明文门禁 | `RelationalPiiRotationService` + `RelationalEnginePiiMapper` | 支持 `k1 -> k2` 在线分批重加密；`LIKE` 模式对 `%`/`_` 使用 `!` 转义防通配符注入；`COLLATE utf8mb4_bin` 大小写敏感检出伪密文与未加密明文；更新时显式保留 `updated_at = updated_at` 防止 `ON UPDATE CURRENT_TIMESTAMP` 篡改历史业务时间 |

详细运维操作与应急轮换步骤见 [运维值班、备份恢复与验证手册](../operations/02-runbook-and-verification.md)。
