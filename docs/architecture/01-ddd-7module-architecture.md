# 聚方好货（原易富路）B2B 平台七模块 DDD 全景架构

> 权威文档总索引：[docs/README.md](../README.md) · 配套基线说明：[db/migration-v2/README.md](../../db/migration-v2/README.md) · 本地开发与测试：[本地开发与三层测试金字塔](../development/01-local-dev-and-testing.md) · 生产部署与运维：[生产部署与运维手册](../operations/01-production-deployment-and-runbook.md)
>
> **基线说明**：本文档对齐当前 `main @ 94013507`（2026-12-31，已合入 `#612`–`#860`：品牌统一“聚方好货”与正式 AppID `wxf04b0b4fd86b4a1c`、**41 份标准分域 MyBatis XML**（`#830` 归零 `*SqlProvider` 与注解 SQL）、`V1–V12` 44 表与 7 表 7 列 PII 加密、小程序 17 页 TDesign 旗舰重构与 `#812`–`#822` 双端精修（`#813` 移除小程序收费 `open-type="getPhoneNumber"` 按钮）、`#823`–`#835` 架构瘦身与 Redisson Fail-Open 加固、`#840`–`#850` 全栈零资源性能优化（`V12` 虚拟列与覆盖索引、MyBatis 预编译 Record 映射、Caffeine+Redisson L1/L2 两级缓存及 Pub/Sub 失效总线）、`#851` `ws 8.23.4` 漏洞修复、以及 `#852`–`#860` 两轮纯 JDK / 基础设施组件工业库收口（Jackson / `JSqlParser 5.4` / `ipaddress 5.6.2` / `Bucket4j 8.24.0` / `Caffeine` / `MarketAsyncConfig` Spring 托管异步线程池 / `Resilience4j 2.4.0` 三域熔断与抖动死锁重试 / `Argon2id` 无感口令升级 / `WechatV3Gateway` `/v3/certificates` 动态证书自动轮换）；技术栈：Spring Boot `3.5.16` / JDK 17 / MyBatis `3.0.4` / MySQL 8.0+ `V1–V12` 44 表 / React `19.3.1` / Vite `8.3.8` / TypeScript `7.0.2` / Antd `6.7.3` / Tailwind `4.3.5` / 17 页原生微信小程序 `tdesign-miniprogram@1.9.4`），涵盖七模块 DDD 边界与 ArchUnit 强守卫、44 表透明关系基线与增量演进、真 CQRS 读写分离与六大子表真 Diff 增量更新、交易可信与并发稳定性防线、Web 双宿主隔离与小程序分包架构，以及面向后续阶段的模块化单体领域演进蓝图（配套 [SDD-017](../sdd/SDD-017-第二阶段清仓部分赔付多模运费商家开票与个人购买规范-vNext.md)）。
>
> **工程与生产进展说明**：阿里云生产环境（`https://mall.juyifanghao.com`）已部署上线并完成真机微信小程序 `0.01 元` 真钱支付与原路退款闭环及加密备份恢复演练，小程序 `v1.0.3` 已上传微信后台待备案过审提审。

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
  │ 18 @RestController│                    │ 41 XML (0 Provider)+CQRS│
  │ 5 trigger/job 组件 │                    │ Jackson / S3 / 微信v3 │
  └─────────┬─────────┘                    └───────────┬───────────┘
            │                                          │
            ▼                                          │
  ┌───────────────────┐                                │
  │    market-case    │  43 @Service + 声明式切面       │
  │ 仅 spring-context │  @Transactional / @RetryOnDeadlock
  │   + spring-tx     │  / @IdempotentCommand          │
  └────┬─────────┬────┘                                │
       │         └──────────────────┐                  │
       ▼                            ▼                  ▼
  ┌──────────────┐          ┌────────────────────────────────┐
  │  market-api  │          │         market-domain          │
  │ 204 扁平DTO  │          │ 纯 JDK 不可变聚合、策略与 Port  │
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
| `market-types` | 11 个基础原语：`BusinessException`、`Checks`、`Codec`、`CodedEnum`、`CommonErrorCode`、`DatabaseRetryableConflict`、`ErrorCategory`、`ErrorCode`、`ErrorCodeRegistry`、`OmitIfEmpty`、`OmitIfNull` | 纯 JDK 17（零第三方依赖） | 严禁出现 Spring、Servlet、MyBatis、JDBC、日志框架或业务域概念 |
| `market-api` | `com.yifulu.market.api.dto.*` 下 10 个业务子域（`aftersales`、`cart`、`catalog`、`fulfillment`、`identity`、`inventory`、`merchant`、`operations`、`payment`、`trade`）+ `common`，共 **210 个源文件 / 204 个扁平 `public record` DTO** | `market-types` + `jakarta.validation-api` | 严禁嵌入领域对象、持久化行对象或 `float`/`double` 金额字段；严禁使用 `VO`/`PO`/`BO`/`Entity` 后缀 |
| `market-domain` | 14 个子域包（`aftersales`、`cart`、`catalog`、`fulfillment`、`identity`、`inventory`、`invoice`、`merchant`、`operations`、`payment`、`quotation`、`shared`、`trade`、`wholesale`）共 **208 个纯 Java 文件**；不可变聚合、值对象、计价/退款/运费/税票策略与仓储/外部通道 Port 接口 | 仅 `market-types`（纯 JDK 17） | 零 Spring / SLF4J / Flyway / SQL / 网络 / 文件 I/O；严禁调用 `Instant.now()`、`System.currentTimeMillis()`、`UUID.randomUUID()`、`Math.random()`（时间与标识通过注入 Port 传入）；金额全量 `long *Cents` |
| `market-case` | `com.yifulu.market.cases.*` 下 11 个业务子域（`aftersales`、`cart`、`catalog`、`commerce`、`fulfillment`、`identity`、`invoice`、`merchant`、`operations`、`payment`、`trade`）+ `shared`，共 **85 个源文件 / 43 个 `@Service`**；编排写命令、只读查询、显式角色权限校验（`AccessPolicy` / `ReadAccessPolicy`）、标准 Spring Cache 公开目录旁路缓存（`MarketCacheNames`）与后台用例 | `market-api`、`market-domain`、`spring-context`、`spring-tx` | 严禁依赖 Web/Servlet、MyBatis、JDBC、具体 Redis/Redisson 实现、日志框架或外层模块；严禁在 `cases` 根包平铺业务类；统一使用 `@Service` + `@Transactional` / `@Cacheable` / `@RetryOnDeadlock` / `@IdempotentCommand` 原生声明式切面 |
| `market-infrastructure` | MyBatis `3.0.4` 关系型仓储（**41 份标准分域 XML**，`#830` 后 `*SqlProvider` 与注解 SQL 均为 0）与真 CQRS 投影、AES-256-GCM 字段加密与盲索引、`PasswordHashers`（`spring-security-crypto` + `bcprov-jdk18on 1.87` `Argon2id` 无感口令升级，物理隔离保留纯 JDK `Crypto.java` 兼容 `pbkdf2-sha256$` 与灾备工具独立编译）、`StrictJacksonJsonCodec`（Jackson `2.21.9` + 零反射 `Delivery` 编解码）、`MyBatisExplainGate`（Jackson 解析）、`RestoreIntegrityVerifier`（`JSqlParser 5.4` AST + Jackson）、`LogRedactor`、`S3ObjectStorageAdapter`（AWS SDK v2 S3 `2.60.1`）、`WechatV3Gateway`（`wechatpay-java` `0.2.17` + `/v3/certificates` 动态平台证书池与 Singleflight 60s 冷却自动轮换）及 `HttpJson*` 物流适配器 | `market-domain` + 上述官方/成熟库（含 `spring-security-crypto` 受控白名单与 `bcprov-jdk18on 1.87`） | 严禁反向依赖 `market-case` / `market-trigger` / `market-app`；MyBatis 全局强制 `LocalCacheScope.STATEMENT`（`MyBatisConfigurationGuard`） |
| `market-trigger` | `trigger/http/`：**18 个原生 Spring MVC `@RestController`** + `GlobalApiExceptionHandler`（`@RestControllerAdvice`）+ `ApiRequestPreflightFilter` + `StrictRecordJsonHttpMessageConverter`（`#834` 双契约单次解码快路径）；`trigger/` 根包无 Spring/Servlet 映射与安全核心（`TrustedProxyResolver` 基于 `seancfoley:ipaddress 5.6.2`、`LruRateLimiter` 基于 `Bucket4j 8.24.0` + `Caffeine`、`HistoricalSnapshot` 基于 Caffeine 弱键同步缓存）；`trigger/job/`：**5 个后台调度组件**（4 个 `@Scheduled` 触发器 + `SchedulerHeartbeat`） | `market-case`、`market-api`、`spring-boot-starter-web`、`spring-boot-starter-validation`、`ipaddress 5.6.2`、`bucket4j_jdk17-core 8.24.0`、`caffeine` | 严禁直接开启事务或依赖 `UnitOfWork` / `Repository`；严禁通配映射 `/api/**` 或 `/api/commands/{...}`；全部 `@Scheduled` 必须归位 `trigger/job/` |
| `market-app` | 唯一运行宿主 `MarketApplication`、分层原生 Spring DI（`MarketConfiguration`、`MarketPersistenceConfig`、`MarketCacheConfig`、`MarketAsyncConfig`、`MarketExternalPortsConfig`、`MarketDefaultPortsConfig`、`MarketAspectConfig`、`DeclarativeTransactionConfig`、`MarketWebMvcConfig`、`MarketOpenApiConfig`、`RelationalEngineFactory`）、`MarketFlywayMigrator`（`V1–V12`）、`BrowserSecurityFilter`、`ConsoleController` | 聚合 `market-trigger`、`market-infrastructure`、Actuator、Spring Cache + `Caffeine` + Redisson `3.52.0`（可选 `REDIS_ENABLED`）、`Resilience4j 2.4.0`（`circuitbreaker`/`retry`/`micrometer`）、springdoc OpenAPI `2.8.9`、HikariCP、Flyway、MySQL Connector | 负责运行期安全红线校验（`MarketRuntimeConfig`）、生产 Fail-Fast、`MarketAsyncConfig` 托管优雅停机异步线程池（MDC 透传 + Micrometer 指标）、`Resilience4j` 死锁退避重试与 `REDIS_ENABLED=true` 时经 `MarketCacheConfig` 托管 **3 域独立熔断隔离**的 Redisson Fail-Open 能力（L1+L2 两级只读目录缓存与 Pub/Sub 异步失效 + 微信 `stable_token` 共享 + 分布式限流与防爆破 Lua 后端）及全量集成测试编排 |

### 1.2 原生声明式切面与 18 个控制器分布

- **声明式切面（`MarketAspectConfig` / `DeclarativeTransactionConfig`，剥离注释真实声明统计）**：
  - `@Transactional`（**15 个业务类、32 处声明**）：涵盖各只读查询服务与部分显式事务编排，其余写用例由 `DefaultCommandKernel` 内部委托 `UnitOfWork` 管理数据库事务；
  - `@RetryOnDeadlock`（**18 个用例类、93 处声明**，`RetryOnDeadlockAdvisor`）：基于 `Resilience4j 2.4.0` `Retry`（指数随机抖动退避 `ofExponentialRandomBackoff`，倍增 `2.0`、抖动 `0.5`）并配合 `MyBatisRelationalUnitOfWork.enterExternalDeadlockRetry()` 单层作用域防双层重试放大，仅对 MySQL 真死锁（`1213` / SQLState `40001`）重试，对锁等待超时 `1205` 快速失败；
  - `@IdempotentCommand`（**18 个类、86 处声明**，`IdempotentCommandAdvisor`）：基于 `command_receipt` 同事务写入与结果重放，保障 **88 个写命令**（含专用端点复用的命令语义）的幂等与防重放语义。
- **18 个原生 `@RestController`（对应 `docs/api/openapi.json` 的 138 条 HTTP 路径 / 88 个 `/api/commands/*` 写命令 / 248 个 Schema）**：
  - **10 个命令控制器**（`@RequestMapping("/api/commands")`）：`AfterSalesCommandController`、`BulkCatalogImportController`、`CommerceCommandController`、`FulfillmentCommandController`、`GovernanceCommandController`、`InvoiceCommandController`、`ListingCommandController`、`MerchantCommandController`、`PaymentCommandController`、`SupplierCommandController`（84 条 `/api/commands/*`，配合 `BuyerPreferenceController` 的 4 条 `/api/commands/buyer.*` 精确注册 **88 个写命令**；另 `QueryResourceController` / `WechatLogisticsController` 在 3 条专用端点复用 `@CommandEndpoint` 语义）；
  - **8 个专用 REST 控制器**：`AuthController`（`/api/auth`，含后端保留的 `V10` `wechat-phone`，小程序 `#813` 已移除收费触发按钮）、`BuyerFrequentItemsController`（`/api/frequent-items`）、`BuyerPreferenceController`（云端地址簿/收藏、单次 `checkout-context` 与 `V11` 企采预算报批单 `approval-sheet`）、`OrderDocumentController`（`/api/orders/{orderId}/document`）、`PlatformOpsController`（`/api/admin`，含 PII 状态巡检与在线轮换）、`PublicCatalogController`（公开健康、`V11` 旗舰首页 `/api/portal/home`、类目/店铺/目录与媒体）、`QueryResourceController`（鉴权查询/看板/购物车/幂等回执/对账报表/订单媒体与 multipart 直传 `POST /api/evidence/upload`）、`WechatLogisticsController`（微信支付/Native 扫码/回调/异常退款/供应商发货 API/自提核销/物流/面单）。

---

## 2. 数据库透明基线与增量演进（`db/migration-v2/V1`～`V12` · 44 张表）

唯一生产数据库迁移基线为 `db/migration-v2/V1__baseline.sql`（42 张业务表），经 `V2–V7` 与 `V9–V12` 零新增表 `ALTER TABLE` 增量演进及 `V8` 新增 `buyer_address` / `buyer_favorite` 2 表后，当前共 **44 张业务表**（全部 12 份脚本 SHA-256 锁定于 [db/migration.lock.json](../../db/migration.lock.json)，详情见 [db/migration-v2/README.md](../../db/migration-v2/README.md)），基于 MySQL 8.0/8.4 InnoDB `utf8mb4` 构建，全链路金额采用 `BIGINT`（单位：分，`*_cents`），零浮点列。

### 2.1 四大子域 44 表清单

| 子域分组 | 表数 | 精确表清单 | 关键设计要点 |
|---|---:|---|---|
| **身份认证与极简静态 RBAC** | 10 | `user_account`、`user_session`、`user_role`、`buyer_address`、`buyer_favorite`、`merchant`、`storefront`、`pickup_point`、`supplier`、`supplier_member` | 采用极简 `user_role` 表配合 Java 静态 `Role` 枚举；登录名、微信 OpenID、商家店主/收款主体均由原生 `UNIQUE KEY` 兜底；`V8` 新增买家云端地址簿（`phone_enc` 密文）与收藏表 |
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

### 2.3 RDS TDE + 应用层 3 类敏感字段加密（7 表 7 列）

静态落盘加密交由云端 **RDS TDE**（或加密云盘）负责，应用层 `FieldCryptoSupport`（AES-256-GCM + `(tableName, primaryKey, columnName)` AAD）精准收敛至 `PiiEncryptedColumn` 枚举登记的 **3 类强敏感信息（7 张表共 7 列密文）**：

| 敏感类别 | 密文列 | 辅助检索列与索引 | 说明 |
|---|---|---|---|
| **收货人/账号手机号** | `trade_order.phone_enc`<br/>`fulfillment_dispatch.phone_enc`<br/>`buyer_address.phone_enc`（V8）<br/>`user_account.phone_enc`（V10） | `trade_order.phone_bidx`、`user_account.phone_bidx`（独立 `PII_BLIND_INDEX_KEY` HMAC-SHA256 盲索引） | 其余非敏感列恢复明文与原生 B-Tree 索引，显著降低 CPU 与 SQL 复杂度 |
| **买家/开票银行账号** | `invoice_profile.bank_account_enc`<br/>`invoice_request.bank_account_enc` | `invoice_profile.bank_account_bidx` | 保障财务开票账号密文隔离与精确查重 |
| **门店自提取件码** | `shipment.pickup_code_enc` | `shipment.pickup_code_hash`（SHA-256 摘要）+ 复合索引 `ix_shipment_merchant_pickup (merchant_id, state, pickup_code_hash)` | 彻底解绑 `PICKUP_SECRET`，实现门店核销 O(1) 点查 |

### 2.4 后台定时任务复合索引（杜绝全表扫描）

- `shipment`：`ix_shipment_state_method_created (state, method, created_at)`、`ix_shipment_state_method_pickup_expires (state, method, pickup_expires_at)`、`ix_shipment_merchant_pickup (merchant_id, state, pickup_code_hash)`；
- `payment_order`：`ix_payment_order_channel_state_id (channel, state, id)`；
- `refund_order`：`ix_refund_order_state_id_payment (state, id, payment_id)`；
- 全部核心查询与任务 SQL 均由 `MyBatisExplainGate` 与真实 MySQL 8.4 IT 校验执行计划，阻断回归全表扫描。

### 2.5 V2～V12 前向增量演进

| 版本脚本 | 核心变更与能力支撑 |
|---|---|
| `V2__aftersales_partial_compensation.sql` | 为 `after_sales_case` 增加 `resolution_mode`、`counter_amounts_json`、`asset_claims_json`，并放宽 `after_sales_line` 约束 `ck_after_sales_line_vals` 允许 `quantity = 0 AND amount_cents > 0`，支撑整批清仓协商折价/定额赔付 |
| `V3__freight_policy_and_order_lock.sql` | `storefront.freight_config_json` 与 `trade_order` 六模式运费字段（`freight_mode`、`freight_settlement`、`freight_note`）、`purchase_purpose` 及清仓瑕疵披露确认（`disclosure_ack_digest`、`disclosure_ack_at`） |
| `V4__merchant_tax_and_invoice_routing.sql` | `merchant` 税票政策披露字段（支持票种、含税口径、运费可开票、承诺开票日）与 `invoice_request.issuer_mode`（`PLATFORM_SELF_OPERATED` / `MERCHANT_DIRECT`） |
| `V5__packaging_and_sample_filters.sql` | `wholesale_offer` 与 `clearance_lot` 双层包装计量换算（`base_unit`、`units_per_package`）及 `wholesale_offer` 拿样策略（`sample_unit_price_cents`、`max_sample_qty`） |
| `V6__trade_order_tax_policy_snapshot.sql` | `trade_order` 下单期不可变卖家税票政策快照列（`tax_supported_invoice_types`、`tax_price_inclusive`、`tax_freight_invoicable`、`tax_issue_lead_days`），保障《采购订单确认单》与历史开票不可篡改 |
| `V7__commercial_round2_top10.sql` | `#703` 第二轮商业化止血：`trade_order.preview_id` + `uk_trade_order_owner_preview` 单次消费试算锁；`trade_order_line.ix_order_line_listing` 支撑零成交废品归档；`pickup_point.supports_heavy_clearance` + `clearance_lot.allowed_pickup_point_ids_json` 重型清仓仓点隔离；`payment_voucher.pre_verified_*` 与 `payment_order.claim_maker_*` 大额（`>= ¥5,000`）对公入账双人盲输初审；`appointment.contact_phone` 预约联系电话 |
| `V8__buyer_addresses_and_favorites.sql` | `#787` 新增买家云端收货地址簿 `buyer_address`（`phone_enc` 应用层 AES-256-GCM 加密）与商品收藏 `buyer_favorite`，彻底替换浏览器本地明文存储 |
| `V9__catalog_ngram_fulltext_search.sql` | `#791` 零新增表，为 `wholesale_offer`、`clearance_lot`、`storefront`、`merchant` 建立 InnoDB `ngram FULLTEXT` 全文检索索引，消除 `LIKE '%kw%'` 全表扫描 |
| `V10__user_account_phone.sql` | `#795` 零新增表，为 `user_account` 新增 `phone_enc` 与 `phone_bidx` 唯一盲索引及 `POST /api/auth/wechat-phone` 接口（PII 升至 7 表 7 列）；注：`#813` 已从小程序 UI 移除收费 `open-type="getPhoneNumber"` 按钮，改为 `wx.login` 一点即登 + 地址簿维护联系电话，后端表结构与接口仍保留 |
| `V11__clearance_flaw_hotspots_and_asset_allocation.sql` | `#797` 零新增表，为 `clearance_lot` 新增 `flaw_hotspots_json` 清仓实拍瑕疵热点坐标、为 `clearance_lot_asset` 新增 `allocated_price_cents` 子资产分摊净值 |
| `V12__perf_virtual_columns_and_covering_indexes.sql` | `#849` 零新增表：`refund_order.effective_refunded_at` 与 `inventory_item.available_qty` 虚拟生成列及覆盖索引、高频游标/全状态排序与目录复合索引，并移除 4 处冗余索引 |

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
├── security/               PasswordHashers（Argon2id + 存量 pbkdf2-sha256$ 无感升级）、SecurityAdapter、Crypto（纯 JDK）
├── json/                   StrictJacksonJsonCodec（统一原生严格 Jackson 编解码，含零反射 Delivery 编解码）
├── storage/s3/             S3ObjectStorageAdapter / S3StorageConfig / S3ObjectKeyGuard (ObjectStorageAccessPort)
├── gateway/wechat/         WechatV3Gateway / WechatV3Crypto（官方 wechatpay-java 0.2.17 + /v3/certificates 动态证书自动轮换）
└── adapter/port/logistics/ HttpJsonTrackingAdapter / HttpJsonWaybillAdapter
```

### 3.1 真 CQRS SQL 投影（零内存全扫兜底）

- **目录读侧（`mybatis/catalog/query/`）**：PC 商城与小程序的分类、关键词、**全局价格排序（`PRICE_ASC` / `PRICE_DESC` 复合游标）与现货筛选（`inStockOnly`）**均下推服务端查询投影与起批可售态校验，输出权威起批单价与统一计量单位，避免客户端仅对单页内存排序引发的空页或价格倒挂；
- **看板与对账读侧（`mybatis/operations/query/`）**：`DashboardQueryAdapter` 与 `ReconciliationQueryAdapter` 通过 SQL 聚合（覆盖索引 `ix_payment_order_state_paid_cover`、`V12` 虚拟列索引 `ix_refund_state_eff_time` 及买家维度状态聚合索引）直接输出平台、商家与买家（`scope=buyer`）汇总计数指标；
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
| **P0-2** | 认证爆破、大包 DoS 与账号时序枚举 | `ApiRequestPreflightFilter` 在读取请求体前完成 IP 级限流（`ApiRateLimiters` 16 个限流/失败桶 + `TrustedProxyResolver` 基于 `ipaddress 5.6.2` 防 `X-Forwarded-For` 伪造；`REDIS_ENABLED=true` 走 Redisson Lua + `Resilience4j` `redis-rate-limiter` 独立熔断隔离，`false` 回退本地 `Bucket4j 8.24.0` + `Caffeine` 桶）与请求体上限截断；`IdentityCases` 登录路径默认采用 `Argon2id`（`PasswordHashers`）并在登录校验通过后无锁计算 + `FOR UPDATE` 原子将存量 `pbkdf2-sha256$` 无感升级，对不存在账号执行等价恒定时间口令校验阻断时序枚举 |
| **P0-3** | 多实例定时任务并发重入与脑裂 | `JobLeaseCoordinator` 基于 `scheduler_lease` 表实现默认 60 秒 TTL 的分布式租约抢占；批次推进时调用 `JobProgress.advanced()` 持续检验租约归属，失锁立即抛出 `LeaseLostException` 中止写入 |
| **P0-4** | 自提码全表解密与密钥轮换死锁 | 备货时由 `SecureRandom` 生成 8 位随机数字取件码，密文存 `shipment.pickup_code_enc`、SHA-256 摘要存 `shipment.pickup_code_hash`，完全解绑 `PICKUP_SECRET`；门店核销命中 `ix_shipment_merchant_pickup (merchant_id, state, pickup_code_hash)` 实现 O(1) 点查 |
| **P1-5** | 后台任务全表扫描与模块越界 | 全部 4 个 `@Scheduled` 触发器统一归位 `market-trigger/.../job/`（ArchUnit 强制守护）；订单/自提过期、微信支付补偿、微信发货同步全部改走复合索引游标分页查询，由 `BackgroundJobsExplainAndCleanupMySqlIT` 校验 EXPLAIN 计划 |
| **P1-6** | 私有凭证泄露、Base64 膨胀与 XSS 放宽 | 统一抽象 `ObjectStorageAccessPort`，生产经 `STORAGE_BACKEND=s3` 接入 `S3ObjectStorageAdapter`（公私双桶物理隔离、同名拒绝启动、私有下载预签名 `<= 60s`）；证据上传支持原生 Spring `MultipartFile`（`POST /api/evidence/upload`）；`BrowserSecurityFilter` 仅将严格校验的 `https://` CDN 源追加至 `img-src`，永久锁死 `script-src 'self'` 与 `object-src 'none'` |
| **P1-7** | 高频流水表无限膨胀与长锁表 | `RetentionCleanupJob`（默认每小时 `3600000ms`）调用 `RetentionCleanupCases`，在 `job:retention.cleanup` 租约围栏下按 `LIMIT 500` 独立短事务循环清理已过期 `user_session` 与超过 30 天的 `command_receipt`（单轮上限 100 批） |

---

## 5. 三端前端统一架构

### 5.1 Web 双宿主物理隔离（`clients/admin-web`）

基于 `react@19.3.1`、`vite@8.3.8`、`typescript@7.0.2`、`react-router-dom@7.18.7`（`HashRouter`）、`@tanstack/react-query@5.108.7`、`tailwindcss@4.3.5`、`@base-ui/react@1.9.0`、`antd@6.7.3`、`vitest@5.1.2`、`oxlint@1.94.0`（唯一全局样式入口 `src/styles/app.css`，全站启用 Tailwind v4 完整 Preflight，旧手写 CSS 已 100% 清零）与 OpenAPI 自动生成的强类型客户端（`src/generated/`）：

| 顶层懒加载宿主 | 路由入口 | UI 与样式栈 | 物理分包与视觉主题 |
|---|---|---|---|
| **`StorefrontHost`** | `/`（`#market`）PC 1688 风格免登录买家商城 | Tailwind CSS v4 + `@base-ui/react@1.9.0` + `lucide-react@1.89.0` | **首页首屏 0 KB `antd` / `vendor-antd`**（`App.tsx` 顶层 `lazy()` + `vite.config.ts` `codeSplitting` 物理隔离，Playwright `G01` 自动断言；`BuyerOrderCard` 已通过 `React.lazy` 懒加载 `OrderProcurementDocumentModal`，仅在查看《采购订单确认单》时按需拉入）；品牌色沿用 1688 橙红 `#ff5000` |
| **`ConsoleHost`** | `#platform`（平台治理与财务）、`#merchant`（商家工作台）、`#supplier`（合作代发供应商门户） | `antd@6.7.3` + `@ant-design/icons@6.3.4` + Tailwind CSS v4 | 通过 `ConsoleThemeProvider` + Antd v6 `cssVar`（`yifulu-platform` / `yifulu-merchant`）隔离双主题：**平台端飞书蓝 `#2563eb`**、**商家与代发端千牛橙 `#ff5000`** |

前端同时内置 AST 级架构守卫 `clients/admin-web/scripts/verify-fe-architecture.mjs`（纳入 `npm run test:fe-all`，全仓 **98 个测试文件**：79 个 Vitest `.test.ts/.tsx` + 19 个 Node `.test.mjs`）：机械禁止 `generated/` 越界、禁止裸 `any` 与非空断言 `!`、禁止绕过 `domain/money.ts` 做浮点 `toFixed(2)` 或元转分取整、禁止裸截断 UTC 时间戳（必须经 `domain/dateTime.ts` 转 `Asia/Shanghai`）、禁止零散硬编码权限判断或订单中文态分支。`#825` 已将 CSV 解析统一为 RFC-4180 + GB18030 自动回退，`#827`/`#833` 已将 `merchantQueries.ts`、`OffersPage.tsx`、`ShippingPage.tsx` 与 `WholesaleCreateDrawer.tsx` 千行模块按职责拆分。

### 5.2 原生微信小程序（`clients/mini-program` · 17 页旗舰版 v2.0）

- 共 **17 个已注册原生页面**（**5 个主包 `tabBar` 页**：`home`、`category`、`cart`、`orders`、`mine` + **3 个懒加载功能分包共 12 个子页**：`catalog` 分包 `detail/clearance/shop`、`trade` 分包 `checkout/order/approval`、`service` 分包 `aftersales/invoices/quotes/addresses/login/privacy`），基于白名单裁剪的 `tdesign-miniprogram@1.9.4`（仅保留 6 目录约 72 KB）与离线 SVG 图标组件 `jf-icon`、全量 PNG 本地旗舰图标（杜绝 `.wxapkg` 过滤 `.webp` 丢图），已配置正式 AppID（`wxf04b0b4fd86b4a1c`）与生产域名 `https://mall.juyifanghao.com`；`#812`–`#822` 完成两轮精修并由 `#813` 移除收费 `open-type="getPhoneNumber"` 按钮（改为免收费 `wx.login` 一点即登 + 收货地址簿维护联系电话）；双端共享核心领域规则（`afterSalesPoolCap` / `checkoutCartSync`）收敛至 Web TS 单一源并经 `tools/sync_shared_client_domain.py` 自动生成小程序 JS 及接入 `check_delivery.py`（`#831`），经 `tsc --noEmit -p ../mini-program/jsconfig.json` 与跨端逻辑对拍单测守护；
- **彻底去重，服务端权威计价与内容摘要校验**：已移除本地重复计价逻辑与冗余状态持久化，统一在结算前调用服务端无状态只读 `checkout.preview`，并在 `order.place` 中同时携带 `expectedTotalCents` 与试算内容摘要 `expectedPreviewId`（覆盖商品版本、清仓瑕疵披露、逐行阶梯价、自提点与混批政策版本，正常库存余量波动不误拦）；遇服务端返回 `PRICE_CHANGED`、`CHECKOUT_CHANGED_REPREVIEW` 或 `CART_CHANGED_REPREVIEW` 时自动重拉试算并弹窗提示买家二次确认；
- **跨重启持久化交易恢复（对齐 Web `txRecoveryStore`）**：下单发起前将零 PII 恢复句柄持久化至本地存储，遇网络超时或小程序进程被系统回收重启后，优先通过 `GET /api/command-receipts` 权威回执接口对账恢复已成交订单，杜绝异常重试重复建单；订单中心采用 `GET /api/dashboard?scope=buyer` 单次聚合计数配合单调递增请求世代令牌，支持千笔历史订单无截断统计与快速切 Tab 防竞态；
- **零 Base64 膨胀直传**：凭证与售后图片通过 `wx.uploadFile` 以 `multipart/form-data` 直传 `POST /api/evidence/upload`；全部时间展示经 `utils/format.js` 统一格式化（`check_delivery.py` 机械禁止裸截断 UTC 字符串）。

---

## 6. 第二/三阶段领域与架构演进蓝图（模块化单体原位扩展）

> **架构定力原则**：在真实单库吞吐与团队规模触及物理瓶颈前，**不拆分微服务、不引入分布式事务框架（Seata/TCC）或重型外部消息中间件**。第二阶段市场能力（Slice-2A～2D，对应 `V2–V6` 及 `V7` `#703`）与 `V8–V12` 买家偏好/全文检索/手机号密文列/瑕疵热点/虚拟列覆盖索引均已落地 `main`，后续差异化壁垒全部在现有**七模块 DDD 编译边界**内通过新增限界上下文子包、扩展值对象策略及前向 Flyway 增量迁移（`V13+`，保持 `V1–V12` 已发布迁移通过 `db/migration.lock.json` 不可变锁定）演进落地，详尽契约见 [SDD-017](../sdd/SDD-017-第二阶段清仓部分赔付多模运费商家开票与个人购买规范-vNext.md) 与 [第二阶段市场能力与差异化演进规划](../product/03-第二阶段市场能力与差异化演进规划.md)。

```mermaid
flowchart TB
    subgraph Clients["三端薄客户端（仅负责展示交互与持久化回执恢复）"]
        WebSF["PC 买家商城 StorefrontHost"]
        MP["微信小程序（17页原生）"]
        Console["商家 / 代发 / 平台工作台 ConsoleHost"]
    end

    subgraph Trigger["market-trigger（强类型 @RestController + 复合游标/幂等接入）"]
        CatCtrl["PublicCatalogController（服务端排序/现货/一件起购/专票筛选）"]
        CmdCtrl["10 大领域 CommandController（Idempotency-Key + 版本摘要守卫）"]
        QryCtrl["QueryResourceController（command-receipts + platform/merchant/buyer 看板）"]
    end

    subgraph Case["market-case（单库事务编排 + 跨端唯一规则输出源）"]
        ChkCase["CheckoutCases（内容摘要校验 + 收款就绪门禁 + 协商运费前置锁单）"]
        AfCase["AfterSalesCases（按数量退 + 整批清仓定额折价/部分子资产退赔）"]
        InvCase["InvoiceCases（Mode-A 自营财务开票 + Mode-C 入驻商家自开票路由）"]
        ConCase["ConsignmentCases（vNext：我要清仓企业库存轻量委托与撮合转单）"]
    end

    subgraph Domain["market-domain（纯 JDK 不可变领域内核，零框架依赖）"]
        UnitRule["ProductUnit / PackagingRule（销售单位与基础单位整数换算）"]
        FreightPol["FreightPolicy（固定/包邮/按量/按重/运费到付/协商运费6模式）"]
        RefBudget["RefundBudget v2（销售单位、实物组成与定额赔付预算分离守恒）"]
        ReadyPol["MerchantReadiness & BuyerDeclaration（收款/税票就绪态 + 瑕疵知情留痕）"]
    end

    Clients --> Trigger --> Case --> Domain
```

### 6.1 核心演进子域与既有七模块映射表

| 演进能力（vNext） | 归属模块与子包 | 核心架构约束与不变式 |
|---|---|---|
| **统一计量与价格/交易规则收敛** | `market-domain/catalog,wholesale` → `market-case/catalog` | 后端统一计算并输出 `unit`、`PackagingRule`（如 `1 箱 = 24 瓶`）、`moqUnitPriceCents`、`minPurchaseTotalCents` 与混批豁免态，消除 Java / Web / 小程序三端重复公式 |
| **商家经营就绪态与收款前置门禁** | `market-domain/merchant,payment` → `market-case/commerce,merchant` | 拆分“资质过审”与“收款/税票经营就绪”；未配置有效收款通道时在试算与下单阶段 fail-closed 拦截，绝不锁死清仓库存 |
| **整批清仓部分折价与定额赔偿** | `market-domain/trade,aftersales`（`RefundBudget` 扩展） | 解耦销售单位（`1 批`）、实物资产明细（`clearance_lot_asset`）与金额赔付（`NEGOTIATED_COMPENSATION`），严守 `heldCents + paidCents <= line.goodsCents` 且金额退款不自动回补可售库存 |
| **六模式运费与大宗协商运费锁单** | `market-domain/trade`（`FreightPolicy`） | 支持 `FIXED / FREE / PER_UNIT / BY_WEIGHT / FREIGHT_COLLECT / NEGOTIATED_FREIGHT`；协商运费订单经“锁单 → 商家核价 → 买家确认”后才进入 `PENDING_PAYMENT` 开放支付 |
| **入驻商家开票协同与企采单据** | `market-domain/invoice` → `market-case/invoice` | 坚持“销售主体 = 收款主体 = 开票义务主体”；Mode-A 归平台财务台，开放 Mode-C 直收后按 `merchantId` 路由至 `#merchant` 工作台并统一联动退款红冲 |
| **个人购买友好筛选与瑕疵知情留痕** | `market-domain/catalog,trade` | 服务端支持“一件起购 / 支持拿样 / 可开专票”索引筛选；明示瑕疵清仓品下单冻结买家 `disclosureAckDigest` 知情确认快照，兼顾法定消保合规与防恶意索赔 |
| **企业库存处置中心（“我要清仓”）** | 新增 `consignment` 子域包（规划 `V13+` 增量表） | 免开店六步提交企业处置资产清单，支持一键转平台自营托管批次（衔接 Mode-A）或定向认证采购商看货报价撮合 |
