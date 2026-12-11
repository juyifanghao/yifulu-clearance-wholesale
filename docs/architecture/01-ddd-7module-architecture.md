# 易富路 B2B 平台七模块 DDD 全景架构

> 权威文档总索引：[docs/README.md](../README.md) · 配套基线说明：[db/migration-v2/README.md](../../db/migration-v2/README.md) · 本地开发与测试：[本地开发与三层测试金字塔](../development/01-local-dev-and-testing.md) · 生产部署与运维：[生产部署与运维手册](../operations/01-production-deployment-and-runbook.md)
>
> **基线说明**：本文档严格对齐当前 `main`（Spring Boot `3.5.16` / JDK 17 / MyBatis `3.0.4` / MySQL 8.4 / React 19 / Antd v6 / Tailwind v4），涵盖七模块 DDD 边界与 ArchUnit 强守卫、42 表透明关系基线、真 CQRS 读写分离与六大子表真 Diff 增量更新、7 项 P0/P1 并发与稳定性防线，以及 Web 双宿主零 `antd` 隔离与小程序统一架构。

---

## 1. 七模块 DDD 依赖边界与 ArchUnit 强守卫

后端基于 Maven 多模块组织，由 `ArchitectureTest`（35 条规则）与 `CodeHygieneArchitectureTest`（4 条规则）共 **39 条 ArchUnit 规则**在 `mvn test` 阶段机械守卫，禁止任何逆向依赖或已退役组件回流。

```text
                       ┌──────────────────┐
                       │    market-app    │  Spring Boot 3.5.16 唯一运行宿主、分层 DI、AOP 切面、Flyway、CSP
                       └────┬────────┬────┘
                            │        │
            ┌───────────────┘        └───────────────┐
            ▼                                        ▼
  ┌───────────────────┐                    ┌───────────────────────┐
  │   market-trigger  │                    │ market-infrastructure │
  │ 14 @RestController│                    │ MyBatis 42表 + 真CQRS │
  │ 5 trigger/job 组件 │                    │ Jackson / S3 / 微信v3 │
  └─────────┬─────────┘                    └───────────┬───────────┘
            │                                          │
            ▼                                          │
  ┌───────────────────┐                                │
  │    market-case    │  35 @Service + 声明式切面       │
  │ 仅 spring-context │  @Transactional / @RetryOnDeadlock
  │   + spring-tx     │  / @IdempotentCommand          │
  └────┬─────────┬────┘                                │
       │         └──────────────────┐                  │
       ▼                            ▼                  ▼
  ┌──────────────┐          ┌────────────────────────────────┐
  │  market-api  │          │         market-domain          │
  │ 163 扁平DTO  │          │ 纯 JDK 不可变聚合、策略与 Port  │
  │ Jakarta 校验 │          │ 零框架 / 零时钟 / 零 I/O       │
  └──────┬───────┘          └───────────────┬────────────────┘
         │                                  │
         └──────────────┐   ┌───────────────┘
                        ▼   ▼
                 ┌─────────────────┐
                 │  market-types   │  纯 JDK：ErrorCode、Checks、Codec、DatabaseRetryableConflict
                 └─────────────────┘
```

### 1.1 七模块职责与精确编译边界

| 模块 | 核心职责与源码实测规模 | 编译期允许依赖 | ArchUnit 强制红线 |
|---|---|---|---|
| `market-types` | 9 个基础原语：`BusinessException`、`Checks`、`Codec`、`CodedEnum`、`CommonErrorCode`、`DatabaseRetryableConflict`、`ErrorCategory`、`ErrorCode`、`ErrorCodeRegistry` | 纯 JDK 17（零第三方依赖） | 严禁出现 Spring、Servlet、MyBatis、JDBC、日志框架或业务域概念 |
| `market-api` | `com.yifulu.market.api.dto.*` 下 10 个业务子域（`aftersales`、`cart`、`catalog`、`fulfillment`、`identity`、`inventory`、`merchant`、`operations`、`payment`、`trade`）+ `common`，共 **169 个文件 / 163 个扁平 `public record` DTO** | `market-types` + `jakarta.validation-api` | 严禁嵌入领域对象、持久化行对象或 `float`/`double` 金额字段；严禁使用 `VO`/`PO`/`BO`/`Entity` 后缀 |
| `market-domain` | 14 个子域包（`aftersales`、`cart`、`catalog`、`fulfillment`、`identity`、`inventory`、`invoice`、`merchant`、`operations`、`payment`、`quotation`、`shared`、`trade`、`wholesale`）共 186 个纯 Java 文件；不可变聚合、值对象、计价/退款策略与仓储/外部通道 Port 接口 | 仅 `market-types`（纯 JDK 17） | 零 Spring / SLF4J / Flyway / SQL / 网络 / 文件 I/O；严禁调用 `Instant.now()`、`System.currentTimeMillis()`、`UUID.randomUUID()`、`Math.random()`（时间与标识通过注入 Port 传入）；金额全量 `long *Cents` |
| `market-case` | `com.yifulu.market.cases.*` 下 11 个业务子域（`aftersales`、`cart`、`catalog`、`commerce`、`fulfillment`、`identity`、`invoice`、`merchant`、`operations`、`payment`、`trade`）+ `shared`，共 75 个文件 / **35 个 `@Service`**；编排写命令、只读查询、显式角色权限校验（`AccessPolicy` / `ReadAccessPolicy`）与后台用例 | `market-api`、`market-domain`、`spring-context`、`spring-tx` | 严禁依赖 Web/Servlet、MyBatis、JDBC、日志框架或外层模块；严禁在 `cases` 根包平铺业务类；统一使用 `@Service` + `@Transactional` / `@RetryOnDeadlock` / `@IdempotentCommand` 原生声明式切面 |
| `market-infrastructure` | MyBatis `3.0.4` 关系型仓储与真 CQRS 投影、AES-256-GCM 字段加密与盲索引、`StrictJacksonJsonCodec`（Jackson `2.21.9`）、`S3ObjectStorageAdapter`（AWS SDK v2 S3 `2.60.1`）、`WechatV3Gateway`（`wechatpay-java` `0.2.17`）及 `HttpJson*` 物流适配器 | `market-domain` + 上述官方 SDK | 严禁反向依赖 `market-case` / `market-trigger` / `market-app`；MyBatis 全局强制 `LocalCacheScope.STATEMENT`（`MyBatisConfigurationGuard`） |
| `market-trigger` | `trigger/http/`：**14 个原生 Spring MVC `@RestController`** + `GlobalApiExceptionHandler`（`@RestControllerAdvice`）+ `ApiRequestPreflightFilter` + `StrictRecordJsonHttpMessageConverter`；`trigger/job/`：**5 个后台调度组件**（4 个 `@Scheduled` 触发器 + `SchedulerHeartbeat`） | `market-case`、`market-api`、`spring-boot-starter-web`、`spring-boot-starter-validation` | 严禁直接开启事务或依赖 `UnitOfWork` / `Repository`；严禁通配映射 `/api/**` 或 `/api/commands/{...}`；全部 `@Scheduled` 必须归位 `trigger/job/` |
| `market-app` | 唯一运行宿主 `MarketApplication`、分层原生 Spring DI（`MarketConfiguration`、`MarketPersistenceConfig`、`MarketExternalPortsConfig`、`MarketDefaultPortsConfig`、`MarketAspectConfig`、`DeclarativeTransactionConfig`、`MarketWebMvcConfig`、`MarketOpenApiConfig`、`RelationalEngineFactory`）、`MarketFlywayMigrator`、`BrowserSecurityFilter`、`ConsoleController` | 聚合 `market-trigger`、`market-infrastructure`、Actuator、springdoc OpenAPI `2.8.9`、HikariCP、Flyway、MySQL Connector | 负责运行期安全红线校验（`MarketRuntimeConfig`）、生产 Fail-Fast 与全量集成测试编排 |

### 1.2 原生声明式切面与 14 个控制器分布

- **声明式切面（`MarketAspectConfig` / `DeclarativeTransactionConfig`）**：
  - `@Transactional`（11 个用例类）：依托 Spring `PlatformTransactionManager` 管理数据库事务；
  - `@RetryOnDeadlock`（17 个用例类，`RetryOnDeadlockAdvisor`）：捕获 `DatabaseRetryableConflict`（MySQL 死锁/锁等待/乐观锁版本冲突）自动有界退避重试；
  - `@IdempotentCommand`（18 个用例类，`IdempotentCommandAdvisor`）：基于 `command_receipt` 同事务写入与结果重放，保障 75 个写命令的幂等语义。
- **14 个原生 `@RestController`（对应 `docs/api/openapi.json` 的 113 条路径 / 75 个写命令 / 195 个 Schema）**：
  - 9 个按领域拆分的命令控制器（`@RequestMapping("/api/commands")`）：`AfterSalesCommandController`（10）、`CommerceCommandController`（11）、`FulfillmentCommandController`（8）、`GovernanceCommandController`（6）、`InvoiceCommandController`（6）、`ListingCommandController`（10）、`MerchantCommandController`（11）、`PaymentCommandController`（8）、`SupplierCommandController`（5），合计精确覆盖 **75 个写命令**；
  - 5 个专用 REST 控制器：`AuthController`（`/api/auth`，4 端点）、`PublicCatalogController`（公开目录与媒体，7 端点）、`QueryResourceController`（鉴权查询与订单/证据媒体，11 端点）、`PlatformOpsController`（`/api/admin`，3 端点，含 PII 状态巡检与在线轮换）、`WechatLogisticsController`（微信支付/回调/物流/面单/证据上传，13 端点）。

---

## 2. 数据库透明基线（`db/migration-v2/V1__baseline.sql` · 42 张表）

唯一生产数据库迁移基线为 `db/migration-v2/V1__baseline.sql`（SHA-256 锁定于 [db/migration.lock.json](../../db/migration.lock.json)），基于 MySQL 8.0/8.4 InnoDB `utf8mb4` 构建，全链路金额采用 `BIGINT`（单位：分，`*_cents`），零浮点列。

### 2.1 四大子域 42 表清单

| 子域分组 | 表数 | 精确表清单 | 关键设计要点 |
|---|---:|---|---|
| **身份认证与极简静态 RBAC** | 8 | `user_account`、`user_session`、`user_role`、`merchant`、`storefront`、`pickup_point`、`supplier`、`supplier_member` | 采用极简 `user_role` 表配合 Java 静态 `Role` 枚举；登录名、微信 OpenID、商家店主/收款主体均由原生 `UNIQUE KEY` 兜底 |
| **商品、库存与进货车议价** | 11 | `category`、`inventory_item`、`clearance_lot`、`clearance_lot_asset`、`mixed_batch_policy`、`wholesale_offer`、`stock_reservation`、`stock_reservation_line`、`cart`、`cart_item`、`quotation` | 审核与发布状态直接并入 `clearance_lot` 与 `wholesale_offer`；结账试算为无状态只读计算不落库；`inventory_item` 附加三量守恒 `CHECK` 约束；`cart_item` 以显式 `sort_order` 保序；图片/规格/阶梯价等随聚合整体读写的小列表收敛为 MySQL 8 `JSON` 列 |
| **交易、支付、履约、售后与发票** | 15 | `trade_order`、`trade_order_line`、`payment_order`、`payment_voucher`、`refund_order`、`fulfillment_dispatch`、`fulfillment_dispatch_line`、`shipment`、`shipment_line`、`wechat_shipping_sync`、`after_sales_case`、`after_sales_line`、`invoice_profile`、`invoice_request`、`invoice_document` | 订单/派单/包裹/售后履约数量与退款预算全部下沉 MySQL 8 `CHECK` 约束；支付/退款外部单号、发票号与凭证哈希由原生 `UNIQUE KEY` 防重 |
| **运维、审计与调度** | 8 | `appointment`、`evidence`、`review_record`、`reconciliation`、`command_receipt`、`inbox_entry`、`audit_log`、`scheduler_lease` | 站内信在同事务直写 `inbox_entry`；命令幂等由 `command_receipt` 保障；多实例定时任务由 `scheduler_lease` 抢占续约 |

### 2.2 核心业务 ER 关系概览

```mermaid
erDiagram
    user_account ||--o{ user_role : "静态角色"
    user_account ||--o{ user_session : "会话令牌"
    user_account ||--o| merchant : "入驻主体"
    merchant ||--o| storefront : "店铺装修"
    merchant ||--o{ pickup_point : "自提门店"
    merchant ||--o{ supplier : "合作代发厂"
    supplier ||--o{ supplier_member : "代发成员"

    merchant ||--o{ clearance_lot : "尾货清仓"
    clearance_lot ||--o{ clearance_lot_asset : "清仓资产明细"
    merchant ||--o{ wholesale_offer : "批发商品"
    merchant ||--o{ inventory_item : "库存台账"
    inventory_item ||--o{ stock_reservation_line : "库存预占明细"

    merchant ||--o{ trade_order : "成交订单"
    trade_order ||--o{ trade_order_line : "订单行"
    trade_order ||--o{ payment_order : "支付单"
    payment_order ||--o{ refund_order : "退款单"
    trade_order ||--o{ fulfillment_dispatch : "代发派单"
    trade_order ||--o{ shipment : "物流/自提包裹"
    shipment ||--o{ wechat_shipping_sync : "微信发货同步"
    trade_order ||--o{ after_sales_case : "售后工单"
    trade_order ||--o{ invoice_request : "开票申请"
    invoice_request ||--o{ invoice_document : "发票文件"
```

### 2.3 RDS TDE + 应用层 3 类敏感字段加密（5 表 5 列）

静态落盘加密交由云端 **RDS TDE** 负责，应用层 `FieldCryptoSupport`（AES-256-GCM + `(tableName, primaryKey, columnName)` AAD）精准收敛至 `PiiEncryptedColumn` 枚举登记的 **3 类强敏感信息（5 张表共 5 列密文）**：

| 敏感类别 | 密文列 | 辅助检索列与索引 | 说明 |
|---|---|---|---|
| **收货人手机号** | `trade_order.phone_enc`<br/>`fulfillment_dispatch.phone_enc` | `trade_order.phone_bidx`（独立 `PII_BLIND_INDEX_KEY` HMAC-SHA256 盲索引） | 其余非敏感列恢复明文与原生 B-Tree 索引，显著降低 CPU 与 SQL 复杂度 |
| **买家/开票银行账号** | `invoice_profile.bank_account_enc`<br/>`invoice_request.bank_account_enc` | `invoice_profile.bank_account_bidx` | 保障财务开票账号密文隔离与精确查重 |
| **门店自提取件码** | `shipment.pickup_code_enc` | `shipment.pickup_code_hash`（SHA-256 摘要）+ 复合索引 `ix_shipment_merchant_pickup (merchant_id, state, pickup_code_hash)` | 彻底解绑 `PICKUP_SECRET`，实现门店核销 O(1) 点查 |

### 2.4 后台定时任务复合索引（杜绝全表扫描）

- `shipment`：`ix_shipment_state_method_created (state, method, created_at)`、`ix_shipment_state_method_pickup_expires (state, method, pickup_expires_at)`、`ix_shipment_merchant_pickup (merchant_id, state, pickup_code_hash)`；
- `payment_order`：`ix_payment_order_channel_state_id (channel, state, id)`；
- `refund_order`：`ix_refund_order_state_id_payment (state, id, payment_id)`；
- 全部核心查询与任务 SQL 均由 `MyBatisExplainGate` 与真实 MySQL 8.4 IT 校验执行计划，阻断回归全表扫描。

---

## 3. 持久化分层、真 CQRS 读写分离与六大子表真 Diff 更新

`market-infrastructure` 内的 MyBatis 持久化已按业务子域清晰拆散，彻底消除单包臃肿：

```text
com.yifulu.market.infrastructure
├── mybatis/
│   ├── identity/           用户账号、会话与角色仓储
│   ├── merchant/           商家、店铺、自提点与代发供应商仓储
│   ├── catalog/            类目、清仓、批发、混批、库存与预占仓储
│   │   ├── mapper/         强类型 MyBatis Mapper
│   │   ├── query/          真 CQRS 商品目录分页/筛选 SQL 投影
│   │   └── row/            持久化行对象
│   ├── trade/              订单、进货车、议价与预约仓储
│   ├── payment/            支付单、水单与退款单仓储
│   ├── fulfillment/        派单、物流包裹、微信发货同步、售后与发票仓储
│   ├── operations/         审计、命令回执、证据、站内信、审核、对账与租约仓储
│   │   └── query/          DashboardQueryAdapter / ReconciliationQueryAdapter 真 CQRS SQL 投影
│   ├── pii/                MyBatisPiiRotationService + PiiEncryptedColumn 编译期白名单在线轮换
│   └── tx/                 MyBatisRelationalUnitOfWork + AggregateAdapterRegistry + 5 子域适配器
├── crypto/                 FieldCipher (AES-256-GCM + AAD)、BlindIndexHasher (HMAC-SHA256)
├── json/                   StrictJacksonJsonCodec（统一原生严格 Jackson 编解码）
├── storage/s3/             S3ObjectStorageAdapter / S3StorageConfig / S3ObjectKeyGuard (ObjectStorageAccessPort)
├── gateway/wechat/         WechatV3Gateway / WechatV3Crypto（官方 wechatpay-java 0.2.17）
└── adapter/port/logistics/ HttpJsonTrackingAdapter / HttpJsonWaybillAdapter
```

### 3.1 真 CQRS SQL 投影（零内存全扫兜底）

- **目录读侧（`mybatis/catalog/query/`）**：PC 商城与小程序的分类、价格区间、关键词与分页查询直接下推 MySQL 复合索引执行投影返回，不水合完整领域聚合；
- **看板与对账读侧（`mybatis/operations/query/`）**：`DashboardQueryAdapter` 与 `ReconciliationQueryAdapter` 通过 SQL 聚合（覆盖索引 `ix_payment_order_state_paid_cover`、`ix_refund_order_state_eff_cover` 等）直接输出指标与对账汇总；
- **ArchUnit 永久红线**：`ArchitectureTest#dashboard_query_service_declares_no_fallback_methods` 强制禁止 `DashboardQueryService` 声明任何内存全扫兜底方法，确保读路径恒为真 CQRS 投影。

### 3.2 六大子表真 Diff 增量更新

针对具备集合明细的子表，持久化仓储已升级为**按主键集合计算 `INSERT / UPDATE / DELETE` 差量**的真 Diff 写入，彻底告别先全删再全插导致的锁膨胀与无意义行变更：

| # | 子表 | 仓储类 | 真 Diff 方法 |
|---:|---|---|---|
| 1 | `clearance_lot_asset` | `MyBatisClearanceLotRelationalRepository` | `syncAssetsDiff` |
| 2 | `after_sales_line` | `MyBatisAfterSalesCaseRelationalRepository` | `syncLinesDiff` |
| 3 | `fulfillment_dispatch_line` | `MyBatisFulfillmentDispatchRelationalRepository` | `syncLinesDiff` |
| 4 | `shipment_line` | `MyBatisShipmentRelationalRepository` | `syncLinesDiff` |
| 5 | `supplier_member` | `MyBatisSupplierRelationalRepository` | `syncMembersDiff` |
| 6 | `cart_item` | `MyBatisCartRelationalRepository` | `syncItemsDiff`（配合 `sort_order` 保序） |

---

## 4. 并发与稳定性防线总览（7 项 P0/P1 加固闭环）

| 编号 | 风险类别 | 落地实现与机械守卫 |
|---|---|---|
| **P0-1** | 容器与运行配置漂移 | 根目录唯一 [Dockerfile](../../Dockerfile) 默认 `STORE_BACKEND=mysql-v2`、非特权用户 `10001:10001`、`JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError"` 与 `HEALTHCHECK /actuator/health/readiness`；由 `check_delivery.py` 与 CI `gate-docker-smoke` 持续验证 |
| **P0-2** | 认证爆破、大包 DoS 与账号时序枚举 | `ApiRequestPreflightFilter` 在读取请求体前完成 IP 级限流（`ApiRateLimiters` + `TrustedProxyResolver` 防 `X-Forwarded-For` 伪造）与请求体上限截断；`IdentityCases` 登录路径对不存在账号执行等价恒定时间密码哈希校验，阻断时序枚举 |
| **P0-3** | 多实例定时任务并发重入与脑裂 | `JobLeaseCoordinator` 基于 `scheduler_lease` 表实现默认 60 秒 TTL 的分布式租约抢占；批次推进时调用 `JobProgress.advanced()` 持续检验租约归属，失锁立即抛出 `LeaseLostException` 中止写入 |
| **P0-4** | 自提码全表解密与密钥轮换死锁 | 备货时由 `SecureRandom` 生成 8 位随机数字取件码，密文存 `shipment.pickup_code_enc`、SHA-256 摘要存 `shipment.pickup_code_hash`，完全解绑 `PICKUP_SECRET`；门店核销命中 `ix_shipment_merchant_pickup (merchant_id, state, pickup_code_hash)` 实现 O(1) 点查 |
| **P1-5** | 后台任务全表扫描与模块越界 | 全部 4 个 `@Scheduled` 触发器统一归位 `market-trigger/.../job/`（ArchUnit 强制守护）；订单/自提过期、微信支付补偿、微信发货同步全部改走复合索引游标分页查询，由 `BackgroundJobsExplainAndCleanupMySqlIT` 校验 EXPLAIN 计划 |
| **P1-6** | 私有凭证泄露、Base64 膨胀与 XSS 放宽 | 统一抽象 `ObjectStorageAccessPort`，生产经 `STORAGE_BACKEND=s3` 接入 `S3ObjectStorageAdapter`（公私双桶物理隔离、同名拒绝启动、私有下载预签名 `<= 60s`）；证据上传支持原生 Spring `MultipartFile`（`POST /api/evidence/upload`）；`BrowserSecurityFilter` 仅将严格校验的 `https://` CDN 源追加至 `img-src`，永久锁死 `script-src 'self'` 与 `object-src 'none'` |
| **P1-7** | 高频流水表无限膨胀与长锁表 | `RetentionCleanupJob`（默认每小时 `3600000ms`）调用 `RetentionCleanupCases`，在 `job:retention.cleanup` 租约围栏下按 `LIMIT 500` 独立短事务循环清理已过期 `user_session` 与超过 30 天的 `command_receipt`（单轮上限 100 批） |

---

## 5. 三端前端统一架构

### 5.1 Web 双宿主物理隔离（`clients/admin-web`）

基于 `react@19.3.1`、`react-router-dom@7.18.7`（`HashRouter`）、`@tanstack/react-query@5.108.7`、`vite@8.3.8`、`tailwindcss@4.3.5`（唯一全局样式入口 `src/styles/app.css`，全站启用 Tailwind v4 完整 Preflight，旧手写 CSS 已 100% 清零）与 OpenAPI 自动生成的强类型客户端（`src/generated/`）：

| 顶层懒加载宿主 | 路由入口 | UI 与样式栈 | 物理分包与视觉主题 |
|---|---|---|---|
| **`StorefrontHost`** | `/`（`#market`）PC 1688 风格免登录买家商城 | Tailwind CSS v4 + `@base-ui/react@1.9.0` + `lucide-react@1.89.0` | **首屏 0 KB `antd` / `vendor-antd`**（`App.tsx` 顶层 `lazy()` + `vite.config.ts` `codeSplitting` 物理隔离，Playwright `G01` 自动断言）；品牌色沿用 1688 橙红 `#ff5000` |
| **`ConsoleHost`** | `#platform`（平台治理与财务）、`#merchant`（商家工作台）、`#supplier`（合作代发供应商门户） | `antd@6.7.3` + `@ant-design/icons@6.3.4` + Tailwind CSS v4 | 通过 `ConsoleThemeProvider` + Antd v6 `cssVar`（`yifulu-platform` / `yifulu-merchant`）隔离双主题：**平台端飞书蓝 `#2563eb`**、**商家与代发端千牛橙 `#ff5000`** |

前端同时内置 AST 级架构守卫 `clients/admin-web/scripts/verify-fe-architecture.mjs`（纳入 `npm run test:fe-all`）：机械禁止 `generated/` 越界、禁止裸 `any` 与非空断言 `!`、禁止绕过 `domain/money.ts` 做浮点 `toFixed(2)` 或元转分取整、禁止裸截断 UTC 时间戳（必须经 `domain/dateTime.ts` 转 `Asia/Shanghai`）、禁止零散硬编码权限判断或订单中文态分支。

### 5.2 原生微信小程序（`clients/mini-program`）

- 共 **15 个原生页面**（5 个 `tabBar` 首页/清仓/批发/进货车/我的 + 10 个子页），零第三方重框架，经 `tsc --noEmit -p ../mini-program/jsconfig.json` 做静态类型体检；
- **彻底去重，服务端权威计价**：已移除本地重复计价逻辑与冗余状态持久化，统一在结算前调用服务端无状态只读 `checkout.preview`，并在 `order.place` 中携带 `expectedTotalCents`；遇服务端返回 `PRICE_CHANGED` 或 `CART_CHANGED_REPREVIEW` 时自动重拉试算并弹窗提示买家二次确认；
- **零 Base64 膨胀直传**：凭证与售后图片通过 `wx.uploadFile` 以 `multipart/form-data` 直传 `POST /api/evidence/upload`；全部时间展示经 `utils/format.js` 统一格式化（`check_delivery.py` 机械禁止裸截断 UTC 字符串）。
