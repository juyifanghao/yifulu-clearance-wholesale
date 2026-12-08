> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# 业务领域清单与全量入口端到端调用链映射

> 返回索引：[README.md](README.md) · 基线 Commit：`5c53df979bc944b17da439529c58614779a67870`

## 一、业务领域全量清单（7 模块 / 14 子域 / 37 聚合根 / 值对象 / 服务 / Port）

### 1.1 Maven 七模块分层与依赖拓扑

| 模块名 | 核心包路径 | 文件数 | 架构角色与边界职责 | 直接内部依赖 | 关键外部依赖 |
| --- | --- | --- | --- | --- | --- |
| `market-types` | `com.yifulu.market.types` | 4 | 零框架基础原语层：`BusinessException`（业务异常码契约）、`Checks`（非空/长度/集合/正数/非负校验）、`Codec`（JSON 编解码与历史快照解码接口）、`CodedEnum`（线协议稳定字符串枚举） | 无 | JDK 17 标准库 |
| `market-domain` | `com.yifulu.market.domain.*` | 59 | 纯领域模型层（14 个子域包）：37 个聚合根（实现 `Aggregate`）、领域实体、不可变值对象、领域计算/校验服务、事务仓储接口（`Repository`/`ReadRepository`/`UnitOfWork`）与外部端口契约（`Port`） | `market-types` | 纯 JDK 17（零 Spring/MyBatis/JDBC 依赖） |
| `market-api` | `com.yifulu.market.api(.dto)` | 15 | HTTP 传输契约 DTO 层：`CommandRequests`、`ScalarRequests`、`DedicatedRequests`、`CommandResponses`、`ReadResponses`、买家/财务订单与预算 DTO、`HttpData`、`Transport` | `market-types` | 纯 JDK 17 Record |
| `market-case` | `com.yifulu.market.cases` | 36 | 应用编排与用例层（Use Case）：事务边界编排、命令回执幂等（`CaseSupport.write`）、动态 RBAC 与自审回避校验（`AccessPolicy`/`ReadAccessPolicy`）、读写门面（`Commands`/`QueryFacade`）、定时补偿与对账任务 | `market-types`, `market-domain`, `market-api` | 纯 JDK 17（不直接依赖 Spring 或 SLF4J） |
| `market-trigger` | `com.yifulu.market.trigger` | 24 | 协议触发与契约投影层：`ApiRouter`（统一路由、请求体上限、多维 LRU 限流、错误码→HTTP 状态映射）、`CommandCatalog` + 9 个 `*CommandRegistry`（73 个写命令）、`ReadContracts`/`SpecialContract`/`HistoricalSnapshot`（严格白名单字段投影与脱敏映射）、`TrustedProxyResolver` | `market-types`, `market-domain`, `market-api`, `market-case` | 纯 JDK 17 |
| `market-infrastructure` | `com.yifulu.market.infrastructure.*` | 28 | 基础设施适配层：MySQL/JDBC 快照仓储与 `unique_claim`（`JdbcUnitOfWork`/`JdbcRepository`）、内存与文件宿主（`MemoryUnitOfWork`/`FileUnitOfWork`）、敏感聚合 AES-256-GCM 信封加密（`AggregateEnvelopeCipher`）与备份归档加密、PBKDF2/SHA-256（`Crypto`/`SecurityAdapter`）、微信登录/APIv3 支付退款/发货同步适配器与沙箱模拟器、物流轨迹与电子面单适配器、快照升版器（`SnapshotUpcasters`） | `market-types`, `market-domain`, `market-case` | Jackson, MyBatis, HikariCP/JDBC, JDK HttpClient/Crypto |
| `market-app` | `com.yifulu.market.app(.spring)` | 9 | 启动装配与双宿主入口：`RuntimeWiring`（组装全量 Port/Case/Router 与演示 Seed）、`LocalServer`（JDK `HttpServer` 轻量本地/测试宿主）、`spring/*`（Spring Boot Web 宿主：`MarketApplication`、`MarketConfiguration`、`MarketController`、`ConsoleController`、`BrowserSecurityFilter`、`MarketFlywayMigrator`、`Slf4jDiagnosticLogAdapter`） | 全部其余 6 个模块 | Spring Boot Web, Flyway, SLF4J |

---

### 1.2 14 个业务子域边界、实体、值对象与领域服务清单

| 子域包 (`market-domain/*`) | 聚合根 | 内部实体 / 子记录 | 值对象（Value Objects） / 枚举 | 领域服务 / 工厂 | 核心业务不变量 |
| --- | --- | --- | --- | --- | --- |
| `shared` | `Aggregate`（顶层密封式契约接口 + `@AggregateCode`） | — | `Actor`, `DeliveryMethod`(`SHIP`,`PICKUP`), `FulfillmentMode`(`SELF_WAREHOUSE`,`SUPPLIER_DROPSHIP`), `SellerType`(`SELF_OPERATED`,`FACTORY`,`MERCHANT`) | — | 所有持久化根对象必须具备稳定 `@AggregateCode`、`id()`、`version()`，默认提供 `ownerId()`/`merchantId()`/`state()` 供通用索引列抽取 |
| `identity` | `UserAccount`, `Session`, `RoleDefinition`, `RoleBinding`, `PermissionRevision` | — | `AccountState`, `RoleScope`, `PlatformRole` | `PermissionCatalog`（平台 5 预设角色 / 10 权限码、商家 4 预设角色 / 17 权限码定义与校验） | 登录名与微信 `openId` 全局唯一；权限变更递增对应作用域 `PermissionRevision`；账号注销匿名化登录名并清空 `openId` 但保留 `userId` 供历史交易审计 |
| `merchant` | `Merchant`, `Storefront`, `PickupPoint`, `Supplier` | — | — | — | 一账号最多拥有一家商家（`merchantOwner` 唯一索赔）；仅 `ACTIVE` 商家可售卖已核准类目商品；供应商 API Key 仅存 SHA-256 哈希与前缀，明文仅签发时返回一次 |
| `catalog` | `Category`, `ClearanceLot`, `Listing` | `AssetLine`（清仓资产明细） | `Disclosure`（成色/瑕疵/年份/位置/交割与售后条款/权属声明） | — | `Listing` 与内容聚合（`ClearanceLot` / `WholesaleOffer`）分离，审核锁定 `approvedContentVersion`；内容变更后若未重审则以前一核准版本或挂起处理；代发模式禁止勾选 `PICKUP` |
| `wholesale` | `WholesaleOffer`, `MixedBatchPolicy` | — | `PriceTier`（起批阈值与单价分，严格递增阈值、非递增单价） | — | `minOrderQty >= 1`、`purchaseStep >= 1`，购买数量须满足 `(qty - minOrderQty) % purchaseStep == 0`（除非满足同店同 `mixedGroupId` 混批门槛） |
| `inventory` | `InventoryItem`, `StockReservation` | `ReservedUnit`（单库存项预占单元） | — | — | `available >= 0`、`reserved >= 0`、`sold >= 0`；下单锁定 `available -> reserved`，支付成功转 `reserved -> sold`，取消/超时释放 `reserved -> available`；严禁超卖或重复释放 |
| `cart` | `Cart` | `CartItem`（`listingId`, `quantity`） | — | — | 每买家唯一进货车（`id = userId`），最多 100 行，单行数量 `<= 1,000,000`；非计价权威，结算时由服务端重算 |
| `quotation` | `Quotation` | — | — | — | 仅限 `CLEARANCE` 且 `negotiable=true` 批次；卖家报价设有效期，买家接受后锁定议价单价供结算引流，每张议价单仅能转单一次（`quoteOrder` 唯一索赔） |
| `trade` | `TradeOrder`, `CheckoutQuote` | `OrderLine`（含快照、供应商底价、成交单价） | `Delivery`, `LinePricing`, `RefundAllocation`, `RefundBudget` | `WholesalePricingService` | **一单一商家一板块一收款主体（`payeeRef`）**；金额以分（`long`）为服务端唯一权威；`CheckoutQuote` 锁定商品版本与报价指纹防结算变价；`RefundBudget` 严格守恒：`held + refunded <= totalCents` |
| `payment` | `PaymentOrder`, `PaymentVoucher`, `RefundOrder` | — | — | — | 每单固定主支付单 ID `pay_{orderId}`（切换已关单渠道或认领复用并校验版本）；上传水单（`SUBMITTED`）绝不等于已付款（`SUCCEEDED`）；外部渠道流水号按 `channel:payee:tradeNo` 全局防重；微信异常退款（`ABNORMAL`）严禁回滚为未退，须双人独立线下核销 |
| `fulfillment` | `Shipment`, `FulfillmentDispatch`, `WechatShippingSync` | `DispatchLine` | `LogisticsTrace`, `WaybillAllocation` | — | 未付不发（`paymentState == PAID` 且非异常态）；支持分包裹发货，累计实发数量不得超过订单行购买量；门店自提生成 HMAC/盐值哈希保护的 8 位提货码且单包裹一次核销；供应商代发单（`FulfillmentDispatch`）向供应商隐藏终端售价 |
| `aftersales` | `AfterSalesCase` | `TimelineEntry`（审计时间线） | — | — | 申请售后即时冻结对应行与运费 `RefundBudget`；商家初审驳回后买家可在窗口期内发起平台仲裁（`DISPUTED`）；终态关闭释放冻结预算，退款完成转实退预算 |
| `invoice` | `InvoiceProfile`, `InvoiceRequest` | — | — | — | 首期仅支持自营商家（`merchant.selfOperated() == true`）已付款且无在途退款冻结的订单开票；每单唯一申请 `inv_{orderId}`；开具后若发生任何成功退款，自动将已开发票打标为 `RED_FLUSH_REQUIRED`（待红冲） |
| `operations` | `CommandReceipt`, `AuditEntry`, `OutboxEvent`, `InboxEntry`, `Evidence`, `Appointment`, `Reconciliation`, `ReviewRecord` | — | — | — | 写操作同事务落 `CommandReceipt` + `AuditEntry` +（按需）`OutboxEvent`/`ReviewRecord`；`OutboxEvent` 本地事务投递至买家与店主 `InboxEntry` 并触发微信发货同步入队 |

---

### 1.3 全部 37 个注册聚合根全量清单（`AggregateTypes.ALL` & 信封加密映射）

底层存储统一落表 `aggregate_snapshot`（主键 `(aggregate_type, aggregate_id)`，索引列 `version`, `owner_id`, `merchant_id`, `state`, `sort_ts_ms`, `payload_json`），当前 `PAYLOAD_SCHEMA_VERSION = 2`（`AggregateTypes.java:18`）。其中 21 个敏感聚合启用 `AggregateEnvelopeCipher`（AES-256-GCM，AAD 为 `aggregateType:aggregateId`，见 `AggregateEnvelopeCipher.java:22-46`）。

| # | `@AggregateCode` 稳定类型码 | Java 聚合类 | 所属子域 | `ownerId()` 语义 | `merchantId()` 语义 | `state()` 语义 | 信封加密 (`SENSITIVE_TYPES`) | ID 命名规则 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `UserAccount` | `identity...UserAccount` | `identity` | `id`（自身用户 ID） | `""` | `"ENABLED"` / `"DISABLED"` | **是（加密）** | `usr_<UUID>`（或演示预置 ID） |
| 2 | `Session` | `identity...Session` | `identity` | `userId` | `""` | `"REVOKED"` / `"ACTIVE"` | 否 | `SHA-256(rawBearerToken)` |
| 3 | `RoleDefinition` | `identity...RoleDefinition` | `identity` | `""` | `scopeType=MERCHANT ? scopeId : ""` | `"ENABLED"` / `"DISABLED"` | 否 | 预设确定性 `role_<hash>` / 自定义 `role_<UUID>` |
| 4 | `RoleBinding` | `identity...RoleBinding` | `identity` | `userId` | `scopeType=MERCHANT ? scopeId : ""` | `"ACTIVE"` / `"DISABLED"` | 否 | 确定性 `bind_<hash>` |
| 5 | `PermissionRevision` | `identity...PermissionRevision` | `identity` | `""` | `scopeType=MERCHANT ? scopeId : ""` | `"ACTIVE"` | 否 | `permrev_PLATFORM` / `permrev_MERCHANT_<id>` |
| 6 | `Merchant` | `merchant...Merchant` | `merchant` | `ownerId`（店主用户 ID） | `id`（自身商家 ID） | `APPLIED` / `ACTIVE` / `REJECTED` / `SUSPENDED` | **是（加密）** | `mer_<UUID>` |
| 7 | `Storefront` | `merchant...Storefront` | `merchant` | `""` | `merchantId` | `"ACTIVE"` | **是（加密）** | `shop_<merchantId>`（或 `merchantId` 关联） |
| 8 | `PickupPoint` | `merchant...PickupPoint` | `merchant` | `""` | `merchantId` | `"ACTIVE"` / `"DISABLED"` | **是（加密）** | `pkp_<UUID>` |
| 9 | `Supplier` | `merchant...Supplier` | `merchant` | `""` | `merchantId` | `"ACTIVE"` / `"DISABLED"` | **是（加密）** | `sup_<UUID>` |
| 10 | `Category` | `catalog...Category` | `catalog` | `""` | `""` | `"ENABLED"` / `"DISABLED"` | 否 | `code`（业务类目编码） |
| 11 | `ClearanceLot` | `catalog...ClearanceLot` | `catalog` | `""` | `merchantId` | `"DEFINED"` | **是（加密）** | `lot_<UUID>`（与对应 `Listing.id` 同值） |
| 12 | `Listing` | `catalog...Listing` | `catalog` | `""` | `merchantId` | `PENDING_REVIEW` / `PUBLISHED` / `REJECTED` / `SUSPENDED` | 否 | 同 `lot_<UUID>` 或 `whl_<UUID>` |
| 13 | `WholesaleOffer` | `wholesale...WholesaleOffer` | `wholesale` | `""` | `merchantId` | `"DEFINED"` | **是（加密）** | `whl_<UUID>`（与对应 `Listing.id` 同值） |
| 14 | `MixedBatchPolicy` | `wholesale...MixedBatchPolicy` | `wholesale` | `""` | `merchantId` | `"ENABLED"` / `"DISABLED"` | 否 | `mix_<merchantId>_<groupId>` |
| 15 | `InventoryItem` | `inventory...InventoryItem` | `inventory` | `""` | `merchantId` | `"DEPLETED"` / `"IN_STOCK"` | 否 | 同 `Listing.id`（`lot_*` / `whl_*`） |
| 16 | `StockReservation` | `inventory...StockReservation` | `inventory` | `orderId` | `""` | `RESERVED` / `CONFIRMED` / `RELEASED` | 否 | `res_<orderId>` |
| 17 | `Cart` | `cart...Cart` | `cart` | `ownerId`（买家 ID） | `""` | `"OPEN"` | 否 | `<buyerUserId>` |
| 18 | `Quotation` | `quotation...Quotation` | `quotation` | `ownerId`（买家 ID） | `merchantId` | `REQUESTED` / `ISSUED` / `ACCEPTED` / `REJECTED` / `WITHDRAWN` / `EXPIRED` | **是（加密）** | `quo_<UUID>` |
| 19 | `TradeOrder` | `trade...TradeOrder` | `trade` | `ownerId`（买家 ID） | `merchantId` | `PENDING_PAYMENT` / `CLOSING` / `ACTIVE` / `COMPLETED` / `CANCELLED` / `PAYMENT_EXCEPTION` | **是（加密）** | `ord_<UUID>` |
| 20 | `CheckoutQuote` | `trade...CheckoutQuote` | `trade` | `ownerId`（买家 ID） | `merchantId` | `"QUOTED"` | **是（加密）** | `chk_<UUID>` |
| 21 | `PaymentOrder` | `payment...PaymentOrder` | `payment` | `ownerId`（买家 ID） | `merchantId` | `PENDING` / `SUCCEEDED` / `CLOSED` | **是（加密）** | `pay_<orderId>` |
| 22 | `PaymentVoucher` | `payment...PaymentVoucher` | `payment` | `ownerId`（买家 ID） | `merchantId` | `SUBMITTED` / `VERIFIED` / `REJECTED` | **是（加密）** | `vch_<UUID>` |
| 23 | `RefundOrder` | `payment...RefundOrder` | `payment` | `ownerId`（买家 ID） | `merchantId` | `REQUESTED` / `EXECUTING` / `UNKNOWN` / `ABNORMAL` / `SUCCEEDED` | **是（加密）** | `refund_<afterSalesId>` 或 `late_<orderId>` |
| 24 | `Shipment` | `fulfillment...Shipment` | `fulfillment` | `ownerId`（买家 ID） | `merchantId` | `IN_TRANSIT` / `READY_FOR_PICKUP` / `RECEIVED` / `PICKED_UP` | **是（加密）** | `shp_<UUID>` |
| 25 | `FulfillmentDispatch` | `fulfillment...FulfillmentDispatch` | `fulfillment` | `supplierId`（复用 `owner_id` 索引列按供应商查询！） | `merchantId` | `WAITING_SHIPMENT` / `PARTIALLY_SHIPPED` / `SHIPPED` / `RECEIVED` | **是（加密）** | `dsp_<orderId>_<supplierId>` |
| 26 | `WechatShippingSync` | `fulfillment...WechatShippingSync` | `fulfillment` | `orderId` | `merchantId` | `PENDING` / `SYNCED` / `FAILED` | **是（加密）** | `wxs_<orderId>` |
| 27 | `AfterSalesCase` | `aftersales...AfterSalesCase` | `aftersales` | `ownerId`（买家 ID） | `merchantId` | `APPLIED` / `APPROVED` / `RETURN_REQUIRED` / `RETURN_IN_TRANSIT` / `REJECTED` / `DISPUTED` / `REFUNDING` / `REFUNDED` / `CLOSED` | **是（加密）** | `afs_<UUID>` |
| 28 | `CommandReceipt` | `operations...Records$CommandReceipt` | `operations` | `actorId` | `""` | `command`（命令名存入 `state` 列） | **是（加密）** | `SHA-256(actorId + "\n" + command + "\n" + key)` |
| 29 | `AuditEntry` | `operations...Records$AuditEntry` | `operations` | `actorId` | `merchantId` | `action` | 否 | `audit_<UUID>` |
| 30 | `OutboxEvent` | `operations...Records$OutboxEvent` | `operations` | `actorId` | `merchantId` | `NEW` / `SENT` / `DEAD` | 否 | `evt_<UUID>` |
| 31 | `InboxEntry` | `operations...Records$InboxEntry` | `operations` | `ownerId`（收件用户 ID） | `merchantId` | `eventType` | 否 | `SHA-256(outboxEventId + ":" + recipientUserId)` |
| 32 | `Evidence` | `operations...Records$Evidence` | `operations` | `ownerId`（上传者 ID） | `""` | `purpose`（`QUALIFICATION`/`PRODUCT`/`PAYMENT`/`AFTERSALES`/`INVOICE`） | 否（DB 元数据未加密；文件落 BlobPort） | `file_<UUID>` |
| 33 | `Appointment` | `operations...Records$Appointment` | `operations` | `ownerId`（买家 ID） | `merchantId` | `REQUESTED` / `ACCEPTED` / `DECLINED` / `CANCELLED` | **是（加密）** | `apt_<UUID>` |
| 34 | `Reconciliation` | `operations...Records$Reconciliation` | `operations` | `actorId` | `""` | `"MATCHED"` / `"DISCREPANCY"` | 否 | `rec_<UUID>` |
| 35 | `ReviewRecord` | `operations...Records$ReviewRecord` | `operations` | `reviewerId` | `merchantId` | `decision` | **是（加密）** | `rev_<UUID>` |
| 36 | `InvoiceProfile` | `invoice...InvoiceProfile` | `invoice` | `ownerId`（买家 ID） | `""` | `"ACTIVE"` / `"DELETED"` | **是（加密）** | `invp_<UUID>` |
| 37 | `InvoiceRequest` | `invoice...InvoiceRequest` | `invoice` | `ownerId`（买家 ID） | `merchantId` | `REQUESTED` / `ISSUED` / `REJECTED` / `RED_FLUSH_REQUIRED` / `RED_FLUSHED` | **是（加密）** | `inv_<orderId>` |

---

### 1.4 仓储接口、领域事务适配器与外部端口（Repositories & Ports）清单

| 类别 | 接口（位于 `market-domain`） | 生产/沙箱实现（位于 `market-infrastructure` / `market-app`） | 关键技术职责与生产门禁 |
| --- | --- | --- | --- |
| 通用事务单元 | `shared.UnitOfWork` / `Repository` / `ReadRepository` | `JdbcUnitOfWork` + `JdbcRepository`（生产 MySQL）、`FileUnitOfWork`（本地文件演示）、`MemoryUnitOfWork`（单测） | `JdbcUnitOfWork.transact` 使用 `READ_COMMITTED` + 死锁最多重试 3 次；`readOnly`/`readCatalog` 使用 `REPEATABLE_READ`；支持 `getForUpdate` 行级悲观锁、乐观锁 `expectedVersion` CAS 与 `unique_claim` 唯一键抢占 |
| 公开目录投影读接口 | `catalog.adapter.port.CatalogReadPort` | `JdbcCatalogProjection` + `CatalogProjectionDao`（MySQL 物化投影表 `catalog_projection`）；内存/文件宿主回退 `UnitOfWork` 扫描 | 加速免登录商城 `/api/catalog` 多维筛选与分页查询 |
| 下单库存仓储 | `trade.adapter.repository.CheckoutStockRepository` | `TransactionalCheckoutStockRepository` | 将多行订单库存按 `stockId` 字典序加 `FOR UPDATE` 锁定并原子生成 `StockReservation` |
| 支付预占核销仓储 | `payment.adapter.repository.PaymentReservationRepository` | `TransactionalPaymentReservationRepository` | 支付到账时锁定 `StockReservation` 与对应 `InventoryItem`，原子执行 `reserved -> sold`；取消/超时执行 `reserved -> available` |
| 发货记录仓储 | `fulfillment.adapter.repository.ShipmentRecordingRepository` | `TransactionalShipmentRecordingRepository` | 持久化 `Shipment`、同步更新 `TradeOrder.shipped` 映射与代发单 `FulfillmentDispatch` |
| 密码与哈希端口 | `shared.adapter.port.SecurityPort` | `SecurityAdapter` + `Crypto` | PBKDF2-HMAC-SHA256 密码口令派生、常量时间比对、随机高熵 Token/ID、SHA-256 摘要、HMAC 提货码派生 |
| 附件对象存储端口 | `shared.adapter.port.BlobPort` | `RuntimeWiring` 内置本地文件系统 `BlobPort`（`<dataDir>/blobs`） | 校验 2MB 大小与 PNG/JPEG/PDF 魔数签名；注意运行态磁盘文件为明文，离机备份经 `BackupArchiveCipher` 加密 |
| 时间端口 | `shared.adapter.port.ClockPort` | `Clock::instant`（单测注入可控时钟） | 全局统一时间源，严禁领域层直接调 `Instant.now()` |
| 结构化诊断日志端口 | `shared.adapter.port.DiagnosticLogPort` | `Slf4jDiagnosticLogAdapter`（Spring） / `StructuredJsonLogger`（LocalServer） | 输出带 `requestId`、`actorId`、`latencyMs` 的结构化审计与告警日志 |
| 微信登录端口 | `identity.adapter.port.WechatIdentityPort` | `WechatIdentityAdapter`（真实 `jscode2session` + 开发态 `sim_*` 模拟） | `LIVE_MODE=true` 强制阻断 `sim_*` 模拟登录码，未配真实 AppID/Secret 时拒绝 |
| 微信支付与退款端口 | `payment.adapter.port.WechatPayPort` | `WechatV3Gateway` + `WechatV3Crypto`（真实 APIv3） / `WechatPaySimulator`（沙箱） | 支持多收款主体 `WechatPayAccountConfig`、RSA-SHA256 请求签名、回调验签 + AES-256-GCM 解密；`LIVE_MODE=true` 物理禁用模拟器 |
| 微信发货信息上传端口 | `fulfillment.adapter.port.WechatShippingPort` | `WechatShippingAdapter`（真实小程序发货信息管理 API + 沙箱） | 接入 `upload_shipping_info`（快递 `logistics_type=1`，门店自提 `logistics_type=4`）；`LIVE_MODE=true` 禁用沙箱 |
| 物流轨迹查询端口 | `fulfillment.adapter.port.LogisticsTrackingPort` | `LogisticsAdapterFactory`（`HTTP_JSON` 通用网关 / `SIMULATOR` / `NONE`） | 带短时缓存查询快递轨迹；生产未配置网关时 fail-closed 返回 `503 LOGISTICS_TRACKING_NOT_CONFIGURED` |
| 电子面单取号端口 | `fulfillment.adapter.port.WaybillPort` | `LogisticsAdapterFactory`（`HTTP_JSON` 通用网关 / `SIMULATOR` / `NONE`） | 返回运单号与面单打印载荷 `printPayload`；生产未配置时 fail-closed 返回 `503 WAYBILL_NOT_CONFIGURED` |
| PII 密钥轮换端口 | `PlatformMaintenanceCases.PiiEncryptionMaintenance` | `JdbcKeyRotation` + `RestoreIntegrityVerifier` | 统计未加密/旧密钥快照数量，按批重加密 `aggregate_snapshot` 并支持备份恢复完整性校验 |

---

### 1.5 全局唯一索赔表（`unique_claim`）命名空间全表

| `namespace` | `claim_key` 构造规则 | `owner_id`（抢占者） | 写入入口 | 释放时机 | 防御目标 |
| --- | --- | --- | --- | --- | --- |
| `login` | 归一化小写 `login` | `UserAccount.id` | `IdentityCases.register` / 种子初始化 | `IdentityCases.deleteAccount` 注销时释放 | 防止并发注册同名账号 |
| `wechatOpenId` | `SHA-256(openId)` | `UserAccount.id` | `IdentityCases.wechat` | `IdentityCases.deleteAccount` 注销时释放 | 防止同一微信 OpenID 并发创建双账号 |
| `merchantOwner` | `actor.userId()` | `Merchant.id` | `MerchantOnboardingCases.apply` | 不释放 | 强制一账号最多申请/拥有一家商家 |
| `storefront` | `merchantId` | `Storefront.id` | `MerchantOnboardingCases.storefront` | 不释放 | 保证每商家唯一店铺主页记录 |
| `sku` | `merchantId + ":" + skuCode` | `WholesaleOffer.id` | `ListingLifecycleCases.wholesale` | 不释放 | 防止同商家重复创建相同 `skuCode` 批发品 |
| `roleCode` | `SHA-256(scopeType + "\|" + scopeId + "\|" + code)` | `RoleDefinition.id` | `AuthorizationCases.create` | 不释放 | 防止同一作用域内并发创建同名角色编码 |
| `quoteOrder` | `quotationId` | `TradeOrder.id` | `CheckoutCases.place` | `PaymentCases.cancelAndRelease` 订单未付取消/超时关闭时释放！ | 确保一张已接受清仓议价单同一时刻仅能生成一笔有效订单，取消后允许重新下单 |
| `paymentProvider` | `SHA-256(channel + ":" + payeeRef + ":" + externalTradeNo)` | `PaymentOrder.id` | `PaymentCases.applyFact` | 不释放 | 防止同一银行回单流水号或外部交易号被绑定到两笔不同订单重复核销 |
| `wxPayment` | `out_trade_no`（去除非法字符的 `paymentId`） | `PaymentOrder.id` | `WechatPaymentCases.prepare` | 不释放 | 保证微信商户订单号与内部 `PaymentOrder` 一一映射 |
| `wxRefund` | `out_refund_no`（去除非法字符的 `refundId`） | `RefundOrder.id` | `WechatPaymentCases.sendRefund` | 不释放 | 保证微信商户退款单号与内部 `RefundOrder` 一一映射，防重试换单号导致双退 |
| `refundReference` | `SHA-256(paymentId + ":" + externalReference)` | `RefundOrder.id` | `AfterSalesCases.applyRefundFact` | 不释放 | 防止同一退款流水号在同一支付单下重复冲抵多笔退款单 |
| `supplierShipment` | `SHA-256(supplierId + "\|" + dispatchId + "\|" + externalShipmentNo)` | `Shipment.id` | `FulfillmentCases.supplierApiShip` | 不释放 | 保证合作供应商 ERP 回调外部发货单号天然幂等防重 |
| `waybillIssue` | `SHA-256(merchantId + "\|" + orderId + "\|" + requestKey)` | `orderId` | `LogisticsQueryCases.issueWaybill` | 仅在外部取号明确失败时释放（未知异常看具体分支） | 防止同一请求键重复向快递公司拉取多张付费电子面单 |
| `invoiceNo` | `invoiceNo` | `InvoiceRequest.id` | `InvoiceCases.issue` | 不释放 | 防止财务将同一蓝字发票号码重复登记到多笔开票申请 |
| `redFlushInvoiceNo` | `redFlushInvoiceNo` | `InvoiceRequest.id` | `InvoiceCases.markRedFlushed` | 不释放 | 防止财务将同一红字发票号码重复登记到多笔红冲申请 |

---

## 二、全部业务写命令与专用写入入口全量端到端追踪表

### 2.1 通用写命令执行机制（`POST /api/commands/{command}`，共 73 个注册命令）

所有 73 个命令统一经由：
1. **HTTP / Trigger 层**：`MarketController` / `LocalServer` → `ApiRouter.handle`（校验 UTF-8 请求体字节上限：`evidence.upload` 4MB、`finance.reconcile` 1MB、其余默认 256KB；提取 `Authorization: Bearer <token>` 经 `IdentityCases.authenticate` 验证 `Session` 未撤销未过期且 `UserAccount.enabled=true`；对特定命令执行 LRU 速率限制；解码请求 DTO；提取 `Idempotency-Key` 请求头）。
2. **Case 幂等与事务外框（`CaseSupport.write`，`CaseSupport.java:128-160`）**：
   - 计算回执主键 `receiptId = SHA-256(actor.userId + "\n" + InternalCommandName + "\n" + idempotencyKey)` 与载荷指纹 `fingerprint = SHA-256(json(payload))`（`evidence.upload` 单独走两阶段事务并按文件 SHA-256 哈希计算指纹）；
   - 开启 `UnitOfWork.transact`（MySQL `READ_COMMITTED`）：
     1) `caseSupport.user(tx, actor)` 校验账号当前存在且 `enabled == true`；
     2) 查询 `CommandReceipt(receiptId)`：若已存在，调用 `authorizedReplay`——默认执行 `guard.accept(tx)`（若定义了 `receiptGuard` 则执行 `receiptGuard.accept(tx, committedResult)`），校验 `fingerprint` 与 `resultType` 一致后直接返回历史快照（不产生二次副作用）；
     3) 若不存在，先执行 `guard.accept(tx)`，再执行 `action.apply(tx)`，最后在同一事务内写入 `CommandReceipt(v0)` 与 `AuditEntry(v0)`。
3. **响应投影层**：经 `CommandSpec` 绑定的 `CommandResponseMapper` / `TradeResponseMapper` 转换为强类型 DTO 并由 `HttpEnvelope` 封装 `{ "requestId", "data" }` 返回 HTTP `200 OK`。

---

### 2.2 Part A：73 个注册写命令逐条全量追踪表

#### （1）商家、店铺、自提点与类目注册表（`MerchantCommandRegistry`，11 个命令）

| # | 命令路由名 (`InternalName`) | Trigger 入口 → Case 方法 → Domain 变更 | Repository / Port / 唯一索赔与行锁 | 鉴权、自审回避与 Mode-A 门禁 | 幂等回执 Guard 形态 | 最终业务事实 & 客户端调用方 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `merchant.apply` (`ApplyMerchant`) | `MerchantCommandRegistry` → `MerchantOnboardingCases.apply` → 新建 `Merchant(APPLIED)` | `tx.claim("merchantOwner", actor, merId)`；校验 `Evidence(QUALIFICATION)` 归属；写 `Merchant`, `OutboxEvent(MerchantApplied)`（**注意：未对 `UserAccount` 加 `FOR UPDATE`**） | 登录有效用户；若 `allowedSellerTypes == {SELF_OPERATED}` 则仅 `ADMIN` 可调（`action` 内检查） | **空 `guard` (`tx -> {}`)**（存在 Mode-A 收窄后重放漏口，见 `I-02`/`I-04`） | 生成待审核商家申请档案；`admin-web`（卖家入驻页） |
| 2 | `merchant.review` (`ReviewMerchant`) | `MerchantOnboardingCases.reviewMerchant` → `Merchant.review(...)` + `AuthorizationCases.ensurePresetRoles/replacePresetRoles` | 写 `Merchant(ACTIVE/REJECTED)`、初始化商家 4 预设角色并为店主绑定全套预设角色、递增 `PermissionRevision`、写 `ReviewRecord` + `OutboxEvent` | `guard`: `platform.merchant.review` 且 `!merchant.ownerId.equals(actor)` 且 `!isMerchantMember`（`SELF_APPROVAL_FORBIDDEN`）；`action`: 审批通过时校验 `requireSellerTypeAllowed` 且 `SELF_OPERATED` 仅 `ADMIN` 可批 | `guard` 含平台权限与自审回避；`SellerType` 门禁在 `action` | 商家准入生效（自动开通店主 RBAC）或驳回；`admin-web`（`#platform`） |
| 3 | `merchant.sellerType` (`ChangeMerchantSellerType`) | `MerchantOnboardingCases.changeSellerType` → `Merchant.withSellerType(...)` | 读/写 `Merchant`，写 `ReviewRecord(SELLER_TYPE_CHANGED)` + `OutboxEvent` | `guard`: `platform.merchant.review` 且非店主/非该店成员；若新旧类型含 `SELF_OPERATED` 须 `ADMIN`；`action`: `requireSellerTypeAllowed(targetType)` | `guard` 含权限、自审回避与 `SELF_OPERATED` ADMIN 校验 | 变更商家身份类型（`SELF_OPERATED`/`FACTORY`/`MERCHANT`）；`admin-web`（`#platform`） |
| 4 | `merchant.resubmit` (`ResubmitMerchant`) | `MerchantOnboardingCases.resubmitMerchant` → `Merchant.resubmit(...)` | 校验 `Evidence(QUALIFICATION)` 归属；更新 `Merchant(REJECTED -> APPLIED)` + `OutboxEvent` | `guard`: `owner(actor, merchant)`；`action`: 若 `allowedSellerTypes == {SELF_OPERATED}` 且非自营商家且非 `ADMIN` 拒绝 | `guard` 校验店主归属 | 被驳回商家重提资质重入待审；`admin-web`（`#merchant`） |
| 5 | `merchant.suspend` (`SuspendMerchant`) | `MerchantOnboardingCases.suspendMerchant` → `Merchant.suspend(reason)` | 更新 `Merchant(ACTIVE -> SUSPENDED)`、写 `ReviewRecord(SUSPENDED)` + `OutboxEvent` | `guard`: `platform.merchant.review` 且非店主/非该店成员 | `guard` 完整覆盖 | 冻结违规商家经营状态；`admin-web`（`#platform`） |
| 6 | `merchant.restore` (`RestoreMerchant`) | `MerchantOnboardingCases.restoreMerchant` → `Merchant.restore(reason)` | 更新 `Merchant(SUSPENDED -> ACTIVE)`、写 `ReviewRecord(RESTORED)` + `OutboxEvent` | `guard`: `platform.merchant.review` 且非店主/非该店成员；`action`: `requireSellerTypeAllowed(merchant.sellerType())` | `guard` 含权限与自审回避；`SellerType` 在 `action` | 恢复被暂停商家经营状态；`admin-web`（`#platform`） |
| 7 | `merchant.storefront` (`SaveStorefront`) | `MerchantOnboardingCases.storefront` → 新建或 `Storefront.update(...)` | 首次 `tx.claim("storefront", merId, id)`；写 `Storefront` + `OutboxEvent` | `guard`: `merchant.shop.edit`；`action`: `merchant.state != REJECTED && != SUSPENDED`（未检 `SellerType`） | `guard` 校验店铺编辑权限 | 创建或更新商家门头、公告、客服电话与发货地；`admin-web`（`#merchant`） |
| 8 | `merchant.pickupPointCreate` (`CreatePickupPoint`) | `MerchantOnboardingCases.createPickupPoint` → 新建 `PickupPoint` | 写 `PickupPoint` + `OutboxEvent` | `guard`: `merchant.shop.edit`；`action`: `merchant.state == ACTIVE`（未检 `SellerType`） | `guard` 校验 `merchant.shop.edit` | 新增门店自提点地址、电话与营业时间；`admin-web`（`#merchant`） |
| 9 | `merchant.pickupPointUpdate` (`UpdatePickupPoint`) | `MerchantOnboardingCases.updatePickupPoint` → `PickupPoint.update(...)` | 读/写 `PickupPoint` + `OutboxEvent` | `guard`: `merchant.shop.edit`（按自提点所属商家）；`action`: `merchant.state == ACTIVE` | `guard` 校验所属商家 `merchant.shop.edit` | 更新或启停门店自提点；`admin-web`（`#merchant`） |
| 10 | `merchant.member` (`ChangeMerchantMember`) | `MerchantOnboardingCases.member` → `AuthorizationCases.replacePresetRoles` | `getForUpdate(UserAccount, targetUser)`；更新目标用户在商家下的预设 `RoleBinding`、递增 `PermissionRevision`、写 `OutboxEvent` | `guard`: `merchant.staff.manage`；`action`: 商家非 `REJECTED/SUSPENDED`、禁改店主、非店主禁改自己且须满足 `PRIVILEGE_ESCALATION_FORBIDDEN` 子集校验 | `guard` 仅检 `merchant.staff.manage`（子集校验在 `action`，见 `I-02`；暂停商家无法解绑成员，见 `I-03`） | 批量设置/清空商家成员预设角色；`admin-web`（`#merchant`） |
| 11 | `category.save` (`SaveCategory`) | `MerchantOnboardingCases.category` → 新建或更新 `Category` | 写 `Category` + `OutboxEvent`（若连接 `CatalogProjection` 则读侧自动按启用类目生效） | `guard`: `platform.catalog.manage` | `guard` 完整覆盖 | 创建或更新平台受控商品类目、适用板块（`CLEARANCE`/`WHOLESALE`）及启停状态；`admin-web`（`#platform`） |

#### （2）合作代发供应商注册表（`SupplierCommandRegistry`，5 个命令）

| # | 命令路由名 (`InternalName`) | Trigger 入口 → Case 方法 → Domain 变更 | Repository / Port / 唯一索赔与行锁 | 鉴权、自审回避与 Mode-A 门禁 | 幂等回执 Guard 形态 | 最终业务事实 & 客户端调用方 |
| --- | --- | --- | --- | --- | --- | --- |
| 12 | `supplier.create` (`CreateSupplier`) | `SupplierCommandRegistry` → `SupplierCases.create` → 新建 `Supplier(ACTIVE)` | 写 `Supplier` + `OutboxEvent(SupplierCreated)` | `guard`: `merchant.staff.manage`；`action`: `merchant.state == ACTIVE` | `guard` 校验商家 `merchant.staff.manage` | 在商家名下新建合作一件代发供应商档案；`admin-web`（`#merchant`） |
| 13 | `supplier.update` (`UpdateSupplier`) | `SupplierCases.update` → `Supplier.update(...)` | 读/写 `Supplier` + `OutboxEvent` | `guard`: `merchant.staff.manage`（按 `supplier.merchantId`）；`action`: `merchant.state == ACTIVE` | `guard` 校验所属商家权限 | 更新供应商名称、联系人、电话与备注；`admin-web`（`#merchant`） |
| 14 | `supplier.setState` (`ChangeSupplierState`) | `SupplierCases.setState` → `Supplier.changeState(ACTIVE/DISABLED)` | 读/写 `Supplier` + `OutboxEvent` | `guard`: `merchant.staff.manage`；`action`: `merchant.state == ACTIVE` | `guard` 校验所属商家权限 | 启用或停用合作供应商（停用后阻断门户读写与 ERP 发货 API）；`admin-web`（`#merchant`） |
| 15 | `supplier.setMembers` (`SetSupplierMembers`) | `SupplierCases.setMembers` → `Supplier.withMembers(sortedMembers)` | 对每个待绑定用户执行 `getForUpdate(UserAccount)` 校验 `enabled`；写 `Supplier` + `OutboxEvent` | `guard`: `merchant.staff.manage`；`action`: `merchant.state == ACTIVE` | `guard` 校验所属商家权限（注意：商家 `SUSPENDED` 时无法移除供应商成员，见 `I-03`） | 替换供应商门户登录成员账号集合；`admin-web`（`#merchant`） |
| 16 | `supplier.revokeApiKey` (`RevokeSupplierApiKey`) | `SupplierCases.revokeApiKey` → `Supplier.revokeApiKey()` | 清空 `apiKeyPrefix` 与 `apiKeyHash`；写 `Supplier` + `OutboxEvent` | `guard`: `merchant.staff.manage`（允许在非 `ACTIVE` 商家下吊销密钥） | `guard` 完整覆盖 | 立即吊销合作供应商 ERP 回调 API 密钥；`admin-web`（`#merchant`） |

#### （3）清仓、批发商品发布审核与库存注册表（`ListingCommandRegistry`，10 个命令）

| # | 命令路由名 (`InternalName`) | Trigger 入口 → Case 方法 → Domain 变更 | Repository / Port / 唯一索赔与行锁 | 鉴权、自审回避与 Mode-A 门禁 | 幂等回执 Guard 形态 | 最终业务事实 & 客户端调用方 |
| --- | --- | --- | --- | --- | --- | --- |
| 17 | `clearance.create` (`CreateClearanceLot`) | `ListingCommandRegistry` → `ListingLifecycleCases.clearance` → 新建 `ClearanceLot` + `Listing(PENDING_REVIEW)` + `InventoryItem` | 校验商品图 `Evidence(PRODUCT)` 归属及代发 `Supplier(ACTIVE)` 归属；写 `ClearanceLot`, `Listing`, `InventoryItem`, `OutboxEvent` | `guard`: `merchant.clearance.create`；`action`: `requireSceneEnabled("CLEARANCE")`、`merchant.sell(category)`、`requireSellerTypeAllowed`、`categoryAllowed` | `guard` 检商家权限；场景与卖家类型门禁在 `action` | 创建清仓批次商品、初始化可用库存并进入待审核；`admin-web`（`#merchant`） |
| 18 | `clearance.revise` (`ReviseClearanceLot`) | `ListingLifecycleCases.reviseClearance` → 更新 `ClearanceLot` + `Listing.contentRevised()` | 校验新图片与供应商；更新 `ClearanceLot(v+1)`、若 `Listing` 已驳回或待审同步状态、写 `OutboxEvent` | `guard`: `merchant.clearance.edit`；`action`: `CLEARANCE` 场景、商家可售类目、`SellerType` 门禁 | `guard` 检所属商家 `merchant.clearance.edit` | 修订清仓批次披露、价格或履约方式（需平台按新版本审核后才更新线上展示版本）；`admin-web`（`#merchant`） |
| 19 | `wholesale.create` (`CreateWholesaleOffer`) | `ListingLifecycleCases.wholesale` → 新建 `WholesaleOffer` + `Listing(PENDING_REVIEW)` + `InventoryItem` | `tx.claim("sku", merId + ":" + skuCode, id)`；校验混批策略、图片与代发供应商；写三聚合 + `OutboxEvent` | `guard`: `merchant.wholesale.create`；`action`: `requireSceneEnabled("WHOLESALE")`、`merchant.sell`、`requireSellerTypeAllowed`、`categoryAllowed` | `guard` 检商家权限 | 创建批发多档阶梯价 SKU、绑定库存并提审；`admin-web`（`#merchant`） |
| 20 | `wholesale.revise` (`ReviseWholesaleOffer`) | `ListingLifecycleCases.reviseWholesale` → 更新 `WholesaleOffer` + `Listing.contentRevised()` | 校验混批组、图片与代发供应商；写 `WholesaleOffer`, `Listing`, `OutboxEvent` | `guard`: `merchant.wholesale.edit`；`action`: `WHOLESALE` 场景、商家可售、`SellerType` 门禁 | `guard` 检所属商家 `merchant.wholesale.edit` | 修订批发商品标题、规格、起批步长、阶梯价与履约方式；`admin-web`（`#merchant`） |
| 21 | `wholesale.mixed` (`SaveMixedBatchPolicy`) | `ListingLifecycleCases.mixed` → 新建或更新 `MixedBatchPolicy` | 写 `MixedBatchPolicy` + `OutboxEvent` | `guard`: `merchant.wholesale.edit`；`action`: `WHOLESALE` 场景、`merchant.state == ACTIVE`、`SellerType` 门禁 | `guard` 检商家 `merchant.wholesale.edit` | 创建或修改同店混批分组门槛（最低总件数/最低总金额）；`admin-web`（`#merchant`） |
| 22 | `wholesale.reprice` (`RepriceWholesaleOffer`) | `ListingLifecycleCases.reprice` → `WholesaleOffer.reprice(...)`（若已发布同步递增 `Listing.approvedContentVersion`！） | 校验 `expectedVersion`；写 `WholesaleOffer`、若当前 `Listing` 已关联上一核准版本则免重审直通更新 `Listing`、写 `OutboxEvent` | `guard`: `merchant.wholesale.edit`；`action`: `WHOLESALE` 场景、`merchant.state == ACTIVE`、`SellerType` 门禁 | `guard` 检所属商家 `merchant.wholesale.edit` | 批发商品快捷调价/改起批量（已发布未改图文内容时免重审即时生效）；`admin-web`（`#merchant`） |
| 23 | `listing.review` (`ReviewListing`) | `ListingLifecycleCases.reviewListing` → `Listing.review(approve, reason, expectedContentVersion)` | 校验 `expectedContentVersion` 防并发篡改；写 `Listing(PUBLISHED/REJECTED)`、`ReviewRecord`（含商品快照与代发底价）、`OutboxEvent`；触发目录物化投影刷新 | `guard`: 对应板块 `platform.clearance.review` 或 `platform.wholesale.review` 且 `!isMerchantMember`（`SELF_APPROVAL_FORBIDDEN`）；`action`: `merchant.state == ACTIVE`，通过时校验场景与 `SellerType` | `guard` 完整覆盖权限与自审回避 | 平台审核上架或驳回清仓/批发商品；`admin-web`（`#platform`） |
| 24 | `listing.suspend` (`SuspendListing`) | `ListingLifecycleCases.suspendListing` → `Listing.suspend(reason)` | 写 `Listing(SUSPENDED)` + `OutboxEvent` | `guard`: 商家编辑权限（`clearance.edit`/`wholesale.edit`），否则须 `platform.catalog.manage` 且 `!isMerchantMember`（`SELF_APPROVAL_FORBIDDEN`） | `guard` 完整覆盖 | 商家主动下架或平台强制下架商品；`admin-web`（`#merchant` / `#platform`） |
| 25 | `listing.resubmit` (`ResubmitListing`) | `ListingLifecycleCases.resubmitListing` → `Listing.resubmit()` | 写 `Listing(PENDING_REVIEW)` + `OutboxEvent` | `guard`: 所属商家对应板块编辑权限；`action`: 场景启用、`merchant.sell`、`SellerType` 允许 | `guard` 检商家编辑权限 | 下架或驳回商品重新提交平台审核；`admin-web`（`#merchant`） |
| 26 | `inventory.adjust` (`AdjustStock`) | `InventoryCases.stock` → `InventoryItem.adjust(delta)` | `getForUpdate(InventoryItem)` + 校验 `expectedVersion`；写 `InventoryItem` + `OutboxEvent(StockAdjusted)` | `guard`: 所属商家 `merchant.inventory.adjust`（**注意：`action` 未检查 `merchant.state == ACTIVE` 及 `SellerType`/`Scene`！见 `I-04`**） | `guard` 检所属商家 `merchant.inventory.adjust` | 增减商品可售库存 `available`（不允许减成负数）；`admin-web`（`#merchant`） |

#### （4）进货车、清仓议价、看货预约与结算下单注册表（`CommerceCommandRegistry`，11 个命令）

| # | 命令路由名 (`InternalName`) | Trigger 入口 → Case 方法 → Domain 变更 | Repository / Port / 唯一索赔与行锁 | 鉴权、自审回避与 Mode-A 门禁 | 幂等回执 Guard 形态 | 最终业务事实 & 客户端调用方 |
| --- | --- | --- | --- | --- | --- | --- |
| 27 | `cart.change` (`ChangeCart`) | `CommerceCommandRegistry` → `CartCases.change` → `Cart.change(listingId, qty)` | `lockActiveUser(buyer)` + `findForUpdate(Cart)`；加车(`qty>0`)校验商品可售、场景与 `SellerType` 允许、批发步长（非混批时）与可用库存上限；`qty==0` 允许移除失效商品 | 登录有效买家；非混批加车校验 MOQ/步长；未校验禁买自家商品（下单环节拦截） | **空 `guard` (`tx -> {}`)**（按 `buyer.userId` 隔离回执） | 增删改单条进货车明细；PC 商城 & 小程序 |
| 28 | `cart.batchChange` (`BatchChangeCart`) | `CartCases.batchChange` → 批量合并更新 `Cart` | `lockActiveUser(buyer)` + `findForUpdate(Cart)`；同事务批量校验多规格批发 SKU 可售、混批/MOQ/步长与库存 | 登录有效买家；场景与 `SellerType` 在 `action` 校验 | **空 `guard` (`tx -> {}`)** | 多规格批发商品一键原子批加购/改车；PC 商城 & 小程序 |
| 29 | `quotation.request` (`RequestClearanceQuote`) | `QuotationCases.quote` → 新建 `Quotation(REQUESTED)` | `lockActiveUser(buyer)`；校验 `ClearanceLot(negotiable=true)`、`Listing.purchasable`、未过期；写 `Quotation` + `OutboxEvent` | 登录买家，且 `!isMerchantMember(buyer, lot.merchantId)`（禁自询价）；`requireSceneEnabled("CLEARANCE")` + `requireSellerTypeAllowed` | **空 `guard` (`tx -> {}`)** | 买家对可议价清仓批次发起询价单；PC 商城 & 小程序 |
| 30 | `quotation.issue` (`IssueClearanceQuote`) | `QuotationCases.issueQuote` → `Quotation.issue(price, expiresAt, note)` | 校验清仓批次与预约时间未过期、`Listing` 可售、商家可售；写 `Quotation(ISSUED)` + `OutboxEvent` | `guard`: 商家 `merchant.quote.reply`；`action`: `CLEARANCE` 场景、`merchant.sell`、`SellerType` 门禁 | `guard` 检商家 `merchant.quote.reply` | 卖家回复正式议价报价单及报价有效期；`admin-web`（`#merchant`） |
| 31 | `quotation.accept` (`AcceptClearanceQuote`) | `QuotationCases.acceptQuote` → `Quotation.accept(now)` | `lockActiveUser(buyer)`；校验未过期、批次与商家仍有效；写 `Quotation(ACCEPTED)` + `OutboxEvent` | `guard`: `owner(buyer, quotation)`；`action`: `!isMerchantMember`、`CLEARANCE` 场景、`SellerType` 门禁 | `guard` 校验报价单归属买家 | 买家确认接受议价，解锁按议价结算资格；PC 商城 & 小程序 |
| 32 | `quotation.withdraw` (`WithdrawClearanceQuote`) | `QuotationCases.withdrawQuote` → `Quotation.withdraw()` / `reject()` | 若该报价已关联未关闭订单则拒绝撤回；写 `Quotation(WITHDRAWN/REJECTED)` + `OutboxEvent` | `guard`: 买家本人 `owner` 或商家 `merchant.quote.reply`（刻意不加 `CLEARANCE` 开关以便关停后清理存量） | `guard` 完整覆盖归属/权限 | 买家撤回询价或卖家关闭/拒绝未成交报价；PC 商城、小程序、`#merchant` |
| 33 | `appointment.request` (`RequestViewingAppointment`) | `AppointmentCases.appointment` → 新建 `Appointment(REQUESTED)` | `lockActiveUser(buyer)`；校验批次可售未过期且预约时间在有效期内；写 `Appointment` + `OutboxEvent` | 登录买家；`action`: `CLEARANCE` 场景、`merchant.sell`、`SellerType`（注意：未拦截本商家成员预约自家商品） | **空 `guard` (`tx -> {}`)** | 买家发起清仓现场看货预约；PC 商城 & 小程序 |
| 34 | `appointment.reply` (`ReplyViewingAppointment`) | `AppointmentCases.appointmentReply` → `Appointment.respond(accept, reply)` | 写 `Appointment(ACCEPTED/DECLINED)` + `OutboxEvent` | `guard`: 商家 `merchant.quote.reply` 或 `merchant.clearance.edit`；`action`: 检 `CLEARANCE` 与 `SellerType`（**漏检 `merchant.state == ACTIVE` 与批次/时间过期，见 `I-04`**） | `guard` 检商家权限 | 商家同意或婉拒买家看货预约；`admin-web`（`#merchant`） |
| 35 | `appointment.cancel` (`CancelViewingAppointment`) | `AppointmentCases.cancelAppointment` → `Appointment.cancel()` | 若买家取消则 `lockActiveUser`；写 `Appointment(CANCELLED)` + `OutboxEvent` | `guard`: 买家本人或商家 `quote.reply`/`clearance.edit` | `guard` 完整覆盖 | 买家或商家取消看货预约；PC 商城、小程序、`#merchant` |
| 36 | `checkout.preview` (`PreviewCheckout`) | `CheckoutCases.preview` → 权威计价并持久化 `CheckoutQuote` | `lockActiveUser(buyer)`；校验单一商家单一场景、禁买自家店、商品/混批/议价/自提点/代发配送约束、校验可用库存充足（不扣库存）；写 `CheckoutQuote` | 登录买家；`!isMerchantMember(buyer, merchantId)`（`SELF_PURCHASE_FORBIDDEN`）；校验场景与 `SellerType` | **空 `guard` (`tx -> {}`)** | 生成服务端权威结算预览快照与价格指纹 `quoteId`；PC 商城 & 小程序 |
| 37 | `order.place` (`PlaceTradeOrder`) | `CheckoutCases.place` → 复核指纹、预占库存并创建 `TradeOrder(PENDING_PAYMENT, UNPAID)` | `lockActiveUser(buyer)`；校验 `CheckoutQuote` 未过期或比对实时计价指纹一致（变价抛 `409 PRICE_CHANGED_CONFIRM_REQUIRED`）；若引流自议价单执行 `tx.claim("quoteOrder", quoteId, orderId)`；经 `CheckoutStockRepository` 按序加锁扣减 `available -> reserved` 生成 `StockReservation`；若 `clearPurchasedFromCart` 同事务扣减 `Cart`；写 `TradeOrder` + `OutboxEvent(OrderPlaced)` | `guard`: 若带 `checkoutQuoteId` 校验 `owner(buyer, checkoutQuote)`；`action`: 完整复核商家 `ACTIVE`、场景、`SellerType`、禁自买、库存与交付方式 | 带 `checkoutQuoteId` 时 `guard` 检报价归属，不带时为空逻辑 | 锁定库存并正式生成待付款采购订单；PC 商城 & 小程序 |

#### （5）订单取消、支付创建、银行水单核验与异常逆向注册表（`PaymentCommandRegistry`，8 个命令）

| # | 命令路由名 (`InternalName`) | Trigger 入口 → Case 方法 → Domain 变更 | Repository / Port / 唯一索赔与行锁 | 鉴权、自审回避与 Mode-A 门禁 | 幂等回执 Guard 形态 | 最终业务事实 & 客户端调用方 |
| --- | --- | --- | --- | --- | --- | --- |
| 38 | `order.cancel` (`CancelTradeOrder`) | `PaymentCommandRegistry` → `PaymentCases.cancel` → 无挂起支付单直转 `CANCELLED` 并释放库存；有挂起支付单转 `CLOSING` | `lockActiveUser(buyer)` + `getForUpdate(TradeOrder)` + `findForUpdate(PaymentOrder)`；直接取消时经 `PaymentReservationRepository.release` 释放库存并释放 `quoteOrder` 索赔 | `guard`: `owner(buyer, order)` | `guard` 完整校验订单买家归属 | 取消未建支付单订单，或将已建支付单订单置为关单核查中（`CLOSING`）防在途资金放货；PC 商城 & 小程序 |
| 39 | `payment.create` (`CreatePaymentOrder`) | `PaymentCases.create` → 创建或切换已关闭 `PaymentOrder(PENDING)` | `lockActiveUser(buyer)` + `getForUpdate(TradeOrder)` + `findForUpdate(PaymentOrder, "pay_" + orderId)`；校验渠道开关（`BANK` 对公专户门禁、`WECHAT` 商户号就绪且仅自营、`TEST` 非生产门禁） | `guard`: `owner(buyer, order)` | `guard` 完整校验订单归属 | 创建订单唯一主支付单（`BANK`/`WECHAT`/`TEST`）；PC 商城 & 小程序 |
| 40 | `payment.voucher` (`SubmitPaymentVoucher`) | `PaymentCases.voucher` → 新建 `PaymentVoucher(SUBMITTED)` 并顺延支付核验截止时间 | `lockActiveUser(buyer)` + `getForUpdate(TradeOrder)` + `getForUpdate(PaymentOrder)`；校验每张水单图片 `Evidence(PAYMENT)` 归属买家；写 `PaymentVoucher`、更新 `PaymentOrder.verificationDeadlineAt`、写 `OutboxEvent` | `guard`: `owner(buyer, paymentOrder)` | `guard` 完整校验支付单归属 | 提交线下银行转账回单凭证待财务核验（**不改订单为已付**）；PC 商城 & 小程序 |
| 41 | `payment.verifyBank` (`VerifyBankReceipt`) | `PaymentCases.verifyBank` → `PaymentVoucher.review(...)` +（通过时）`applyFact` 确认收款 | 锁序：`getForUpdate(UserAccount(buyer))` → `TradeOrder` → `PaymentOrder` → `PaymentVoucher`；通过时 `tx.claim("paymentProvider", ...)`、核销库存预占 `reserved -> sold`、订单转 `ACTIVE + PAID`（若已取消/释放库存则转 `PAYMENT_EXCEPTION`）、生成代发派单 `SupplierDispatchSettlement.onPayment`、写 `ReviewRecord` + `OutboxEvent` | `guard`: `platform.payment.verify`；`action`: `!ownerId.equals(reviewer) && !isMerchantMember`（`MAKER_CHECKER_REQUIRED`）+ 校验实收时间 `receivedAt` 与金额、`payeeRef` | `guard` 仅检 `platform.payment.verify`（利益冲突在 `action`，重放漏口见 `I-02`） | 财务核验水单到账（推进订单已付可发货）或驳回水单；`admin-web`（`#platform`） |
| 42 | `payment.claimBank` (`ClaimBankPayment`) | `PaymentCases.claimBank` → 无水单认领或切换已关单渠道为 `BANK` 并调 `applyFact` | 锁序：`UserAccount(buyer)` → `TradeOrder` → `PaymentOrder`；若已有 `SUBMITTED` 水单强制拒绝（要求走 `verifyBank`）；抢占 `paymentProvider` 索赔、核销库存或转 `PAYMENT_EXCEPTION`、写 `ReviewRecord(BANK_CLAIMED)` | `guard`: `platform.payment.verify`；`action`: `MAKER_CHECKER_REQUIRED`（禁买家本人与所属商家成员）+ 对公启用与实收时间校验 | `guard` 仅检 `platform.payment.verify`（见 `I-02`） | 买家未传水单直接公户打款（含已取消订单晚到款）时由财务凭银行流水认领入账；`admin-web`（`#platform`） |
| 43 | `payment.testConfirm` (`ConfirmTestPayment`) | `PaymentCases.testConfirm` → `applyFact` 确认 `TEST` 支付单 | 锁序：`UserAccount` → `TradeOrder` → `PaymentOrder`；抢占 `paymentProvider` 索赔并推进订单 `PAID` / `PAYMENT_EXCEPTION` | `guard`: `platform.payment.verify`；`action`: `!liveMode && testPaymentEnabled`（**缺失 `MAKER_CHECKER_REQUIRED` 自审回避！见 `I-06`**） | `guard` 仅检 `platform.payment.verify` | 非生产环境测试渠道付款确认；测试套件 / 演示脚本 |
| 44 | `payment.closeUnpaid` (`ConfirmUnpaidAndClose`) | `PaymentCases.confirmUnpaid` → `PaymentOrder.close()` + `cancelAndRelease` | `getForUpdate(TradeOrder)` + `getForUpdate(PaymentOrder)`；仅限 `BANK`/`TEST` 渠道 `CLOSING` 订单；释放 `StockReservation` 与 `quoteOrder` 索赔，订单转 `CANCELLED` | `guard`: `platform.payment.verify`；`action`: `MAKER_CHECKER_REQUIRED` | `guard` 仅检 `platform.payment.verify`；**响应映射直接走 `trade::forFinance`，泄露供应商底价与买家明文手机号！见 `I-01`** | 财务核实银行未到账后正式关单并释放预占库存；`admin-web`（`#platform`） |
| 45 | `payment.reverseLate` (`ReverseLatePayment`) | `AfterSalesCases.resolveLatePayment` → 全额冻结 `RefundBudget` 并创建 `RefundOrder("late_" + orderId)` | `getForUpdate(TradeOrder)` + `findForUpdate(RefundOrder)`；要求 `order.state == PAYMENT_EXCEPTION` 且 `payment == SUCCEEDED`；写 `TradeOrder` + `RefundOrder(REQUESTED)` + `OutboxEvent` | `guard`: `platform.payment.verify`；`action`: `MAKER_CHECKER_REQUIRED` | `guard` 仅检 `platform.payment.verify`（见 `I-02`） | 为超时/关单后晚到款的异常订单发起原路全额退款单；`admin-web`（`#platform`） |

#### （6）发货、代发录单、签收核销与微信发货重试注册表（`FulfillmentCommandRegistry`，6 个命令）

| # | 命令路由名 (`InternalName`) | Trigger 入口 → Case 方法 → Domain 变更 | Repository / Port / 唯一索赔与行锁 | 鉴权、自审回避与 Mode-A 门禁 | 幂等回执 Guard 形态 | 最终业务事实 & 客户端调用方 |
| --- | --- | --- | --- | --- | --- | --- |
| 46 | `shipment.create` (`CreateShipment`) | `FulfillmentCommandRegistry` → `FulfillmentCases.ship` → 创建 `Shipment`、递增 `TradeOrder.shipped`、同步代发单进度 | `getForUpdate(TradeOrder)` +（代发时）`getForUpdate(FulfillmentDispatch)`；严禁在途退款超发；自提单生成 8 位提货码密文与哈希；经 `ShipmentRecordingRepository` 落库并发 `OrderShipped` / `PickupReady` | `guard`: 所属商家 `merchant.order.ship`；`action`: `order.state == ACTIVE && paymentState == PAID` | `guard` 完整校验商家发货权限 | 商家仓快递发货、门店自提备货完成或运营代录供应商代发运单；`admin-web`（`#merchant`） |
| 47 | `shipment.receive` (`ConfirmGoodsReceipt`) | `FulfillmentCases.receive` → `Shipment.receive(now)` + 全单收齐时 `TradeOrder.completed()` | `lockActiveUser(buyer)` + `getForUpdate(TradeOrder)` + `getForUpdate(Shipment)` +（代发时）同步 `FulfillmentDispatch` | `guard`: `owner(buyer, shipment)`；仅限快递单（自提单必须走提货码核销） | `guard` 完整覆盖 | 买家确认快递包裹签收（全部订单行收齐且无未结售后时订单转 `COMPLETED`）；PC 商城 & 小程序 |
| 48 | `shipment.pickup` (`VerifyPickupCode`) | `ApiRouter` 预检限流 → `FulfillmentCases.pickup` → 常量时间比对 8 位提货码、`Shipment.pickup`、全单收齐转 `COMPLETED` | 双层防爆破限流（`ApiRouter` + `FulfillmentCases` 8 次失败/5分钟）；`getForUpdate(TradeOrder)` + `getForUpdate(Shipment)`；提货码错误抛 `INVALID_PICKUP_CODE` 并计失败次数 | 路由预检 + `guard`: 所属商家 `merchant.pickup.verify` 或 `merchant.order.ship` | `guard` 完整覆盖 | 门店店员凭买家出示的 8 位提货码核销自提包裹；`admin-web`（`#merchant`） |
| 49 | `shipment.correctTracking` (`CorrectShipmentTracking`) | `FulfillmentCases.correctTracking` → `Shipment.correctTracking(...)` + 重置关联微信发货同步待重推 | `getForUpdate(TradeOrder)` + `getForUpdate(Shipment)`；仅限 `IN_TRANSIT` 未签收快递包裹；若存在 `WechatShippingSync` 触发重传准备 | `guard`: 商家 `merchant.order.ship` 或代发包裹所属活跃供应商成员 `isActiveSupplierMember` | `guard` 完整覆盖（撤除供应商成员或停用供应商后重放被拒） | 修正填错的承运商或快递单号；`admin-web`（`#merchant` / `#supplier`） |
| 50 | `dispatch.ship` (`SupplierPortalShip`) | `FulfillmentCases.dispatchShip` → 校验代发派单行归属后调 `createOrderShipment` | `getForUpdate(TradeOrder)` + `getForUpdate(FulfillmentDispatch)`；仅限该供应商自身代发商品行且快递交付；写 `Shipment(source=SUPPLIER_PORTAL)` + 更新 `FulfillmentDispatch` | `guard`: `caseSupport.supplier(tx, actor, dispatch.supplierId)`（要求供应商 `ACTIVE` 且操作者为当前成员） | `guard` 完整覆盖 | 合作供应商登录代发门户录入快递单号完成盲发；`admin-web`（`#supplier`） |
| 51 | `wechatShipping.retry` (`RetryWechatShippingSync`) | `WechatShippingSyncCases.retry` → 重置失败计数并调 `WechatShippingPort` 重推发货信息 | 先在写事务内锁定 `WechatShippingSync` 置为可重试，再调外部微信发货接口并将结果写回 `SYNCED`/`FAILED` | `guard`: `platform.payment.verify` 或所属商家 `merchant.order.ship`（平台分支未检利益冲突，见 `I-06`） | `guard` 校验平台或商家发货权限 | 手动重推失败的微信小程序发货信息管理接口；`admin-web`（`#merchant` / `#platform`） |

#### （7）售后争议、退货验收与退款核销注册表（`AfterSalesCommandRegistry`，8 个命令）

| # | 命令路由名 (`InternalName`) | Trigger 入口 → Case 方法 → Domain 变更 | Repository / Port / 唯一索赔与行锁 | 鉴权、自审回避与 Mode-A 门禁 | 幂等回执 Guard 形态 | 最终业务事实 & 客户端调用方 |
| --- | --- | --- | --- | --- | --- | --- |
| 52 | `aftersales.open` (`OpenAfterSalesCase`) | `AfterSalesCommandRegistry` → `AfterSalesCases.open` → 冻结 `TradeOrder.refundBudget` 并新建 `AfterSalesCase(APPLIED)` | `lockActiveUser(buyer)` + `getForUpdate(TradeOrder)`；校验凭证图 `Evidence(AFTERSALES)` 归属买家、订单已付、申请行数量与运费不超剩余可退预算；写 `TradeOrder` + `AfterSalesCase` + `OutboxEvent` | `guard`: `owner(buyer, order)` | `guard` 完整校验订单归属 | 买家发起仅退款或退货退款申请并即时锁定订单可退预算；PC 商城 & 小程序 |
| 53 | `aftersales.review` (`ReviewAfterSales`) | `AfterSalesCases.review` → 初审（商家）或仲裁（平台处理 `DISPUTED`）：通过转 `APPROVED`/`RETURN_REQUIRED`，平台终裁驳回转 `CLOSED` 并释放预算 | 平台终裁驳回时先锁 `getForUpdate(TradeOrder)` 再锁 `AfterSalesCase` 释放 `RefundBudget`；记录 `TimelineEntry` | `guard` + **独立 `receiptGuard`**：初审须 `merchant.aftersales.review` 且非买家本人；`DISPUTED` 仲裁须 `platform.aftersales.decide` 且非买家本人且 `!isMerchantMember`（`MAKER_CHECKER_REQUIRED`） | **配有专门 `receiptGuard`（按提交时间线精确复核初审/仲裁方现时权限与利益冲突）** | 商家初审售后单或平台客服独立裁决售后争议；`admin-web`（`#merchant` / `#platform`） |
| 54 | `aftersales.dispute` (`DisputeAfterSales`) | `AfterSalesCases.dispute` → `AfterSalesCase.dispute(reason)`（`REJECTED -> DISPUTED`） | `lockActiveUser(buyer)` + `getForUpdate(AfterSalesCase)`；校验未超 `reviewDeadline` 申诉窗口 | `guard`: `owner(buyer, afterSales)` | `guard` 完整覆盖 | 买家对商家驳回结果发起平台介入仲裁；PC 商城 & 小程序 |
| 55 | `aftersales.withdraw` (`WithdrawAfterSales`) | `AfterSalesCases.withdraw` → `AfterSalesCase.withdraw()`（转 `CLOSED`）并释放 `RefundBudget` | `lockActiveUser(buyer)` + `getForUpdate(TradeOrder)` + `getForUpdate(AfterSalesCase)`；释放冻结预算 | `guard`: `owner(buyer, afterSales)` | `guard` 完整覆盖 | 买家主动撤回售后单并归还订单可退额度；PC 商城 & 小程序 |
| 56 | `aftersales.return` (`SubmitReturnShipment`) | `AfterSalesCases.returnGoods` → `AfterSalesCase.returnGoods(...)`（`RETURN_REQUIRED -> RETURN_IN_TRANSIT`） | `lockActiveUser(buyer)` + `getForUpdate(AfterSalesCase)` | `guard`: `owner(buyer, afterSales)` | `guard` 完整覆盖 | 买家回填退货物流承运商与运单号；PC 商城 & 小程序 |
| 57 | `aftersales.inspect` (`InspectReturnedGoods`) | `AfterSalesCases.inspect` → `AfterSalesCase.inspectReturn(...)`（转 `APPROVED` 或 `REJECTED`） | `getForUpdate(AfterSalesCase)` | `guard`: 所属商家 `merchant.aftersales.review` 且 `!ownerId.equals(inspector)`（`SELF_APPROVAL_FORBIDDEN`） | `guard` 完整覆盖 | 商家仓库验货确认通过（进入待退款）或验货不符驳回；`admin-web`（`#merchant`） |
| 58 | `refund.request` (`RequestRefund`) | `AfterSalesCases.requestRefund` → `AfterSalesCase.refundRequested`（转 `REFUNDING`）+ 新建 `RefundOrder("refund_" + afsId)` | `getForUpdate(AfterSalesCase)`；幂等检查 `refund_{afsId}`；记录申请人 `requestedBy` 供后续双人复核校验 | `guard`: 商家 `merchant.refund.request`（禁买家自批），否则平台 `platform.payment.verify` 且禁买家本人与商家成员（`MAKER_CHECKER_REQUIRED`） | `guard` 完整覆盖权限与利益冲突 | 商家或平台根据已批准售后单生成正式待执行退款单；`admin-web`（`#merchant` / `#platform`） |
| 59 | `refund.confirm` (`ConfirmRefundFact`) | `AfterSalesCases.confirmRefund` → `applyRefundFact`（核销 `BANK`/`TEST` 退款完成） | 锁序：`TradeOrder` → `PaymentOrder` → `RefundOrder`；`tx.claim("refundReference", ...)`；更新 `RefundOrder(SUCCEEDED)`、`PaymentOrder.refundedCents`、`TradeOrder.refundBudget(held->refunded)`、`AfterSalesCase(REFUNDED)`；若存在已开具 `InvoiceRequest(ISSUED)` 自动转 `RED_FLUSH_REQUIRED`！ | `guard`: `platform.payment.verify`；`action`: `requireIndependentApprover`（禁买家、禁商家成员、**且禁止与 `refund.requestedBy` 同一人单人自申自核**！） | `guard` 仅检 `platform.payment.verify`（双人独立复核在 `action`，重放漏口见 `I-02`） | 财务录入银行退款回单流水完成退款闭环并联动发票待红冲；`admin-web`（`#platform`） |

#### （8）证据上传、财务对账、账号治理与动态 RBAC 注册表（`GovernanceCommandRegistry`，8 个命令）

| # | 命令路由名 (`InternalName`) | Trigger 入口 → Case 方法 → Domain 变更 | Repository / Port / 唯一索赔与行锁 | 鉴权、自审回避与 Mode-A 门禁 | 幂等回执 Guard 形态 | 最终业务事实 & 客户端调用方 |
| --- | --- | --- | --- | --- | --- | --- |
| 60 | `evidence.upload` (`UploadEvidence`) | `GovernanceCommandRegistry` → `EvidenceCases.upload` → 校验魔数与大小、落盘 `BlobPort`、新建 `Evidence` | 路由层限流（24次/分/人、60次/分/IP）；**两阶段独立事务**：先查回执并鉴权 → 事务外写 `BlobPort` → 发布事务再次鉴权并写 `Evidence` + `CommandReceipt`（回滚时自动清理孤儿磁盘文件） | `lockActiveUser(actor)`；若 `purpose == INVOICE` 额外要求平台 `platform.payment.verify` 或 `platform.reconciliation.read` | 自定义两阶段回执鉴权（重放同样执行 `authorizeUpload` 校验现时发票上传权限！） | 上传资质图、商品图、水单图、售后凭证或电子发票 PDF；PC 全端 & 小程序 |
| 61 | `finance.reconcile` (`ReconcilePaymentStatement`) | `ReconciliationCases.reconcile` → 窗口只读比对流水与库内 `PaymentOrder`/`RefundOrder`，落库 `Reconciliation` | 路由限流（6次/分/人）；校验账期窗口 `<= 35 天`；比对后在写事务保存 `Reconciliation(MATCHED/DISCREPANCY)` + `OutboxEvent` | `guard`: `platform.reconciliation.read` | `guard` 完整覆盖平台对账权限 | 执行按渠道/收款主体的资金流水对账并留存差异报告；`admin-web`（`#platform`） |
| 62 | `platform.roles` (`GrantRoles`) | `IdentityCases.grant` → 更新 `UserAccount.platformRoles` + 同步预设 `RoleBinding` | `getForUpdate(UserAccount, target)`；若移除 `ADMIN` 锁 `RoleDefinition(ADMIN)` 校验 `LAST_ADMIN_CANNOT_BE_REMOVED`；递增平台 `PermissionRevision` | `guard`: `role(actor, "ADMIN")`；`action`: 禁止修改自身角色（`SELF_ROLE_CHANGE_FORBIDDEN`），禁止给已禁用账号赋权 | `guard` 检 `ADMIN` | 超级管理员调整用户平台预设角色集合；`admin-web`（`#platform`） |
| 63 | `platform.userStatus` (`ChangeUserStatus`) | `IdentityCases.changeStatus` → 启停 `UserAccount`；停用时吊销其全部活跃 `Session` | `getForUpdate(UserAccount, target)`；若停用 `ADMIN` 校验非最后一名活跃管理员；扫描并吊销目标用户全部 `Session` | `guard`: `role(actor, "ADMIN")`；`action`: 禁止停用自己（`SELF_DISABLE_FORBIDDEN`） | `guard` 检 `ADMIN` | 平台封禁/解封用户账号并即时踢下线全部会话；`admin-web`（`#platform`） |
| 64 | `identity.deleteAccount` (`DeleteAccount`) | `IdentityCases.deleteAccount` → 校验无商家/供应商绑定与在途义务后，停用绑定、吊销全部 `Session`、软删发票抬头、关闭过期报价预约、清空进货车、释放 `login`/`wechatOpenId` 索赔、匿名化 `UserAccount` | `lockActiveUser(actor)`；扫描 `Merchant`, `RoleBinding`, `Supplier`, `TradeOrder`, `AfterSalesCase`, `RefundOrder`, `InvoiceRequest`, （若清仓开启）`Quotation`, `Appointment`；更新 `UserAccount(deleted_<hash>, enabled=false)` | 登录本人，请求体须传 `confirmation="DELETE"`；禁删最后一名 `ADMIN`、禁删有商家/供应商绑定或未结交易账号 | **空 `guard`**（但首响成功后全部 `Session` 已吊销，原 Token 重放直接 401；并发与死锁问题见 `I-03`/`I-05`） | 用户自助注销账号并擦除登录名/微信标识（保留历史单据供审计）；PC 全端 & 小程序 |
| 65 | `role.create` (`CreateRole`) | `AuthorizationCases.create` → 新建自定义 `RoleDefinition` | `tx.claim("roleCode", ...)`；写 `RoleDefinition`、递增作用域 `PermissionRevision`、写 `OutboxEvent` | `guard`: `PLATFORM` 须 `ADMIN`；`MERCHANT` 须活跃商家 `merchant.staff.manage`；`action`: 校验权限码合法且商家非店主满足 `requireSubsetGrant` | `guard` 检作用域管理权（子集校验在 `action`，见 `I-02`） | 创建平台或商家自定义细粒度 RBAC 角色；`admin-web`（`#platform` / `#merchant`） |
| 66 | `role.update` (`UpdateRole`) | `AuthorizationCases.update` → `RoleDefinition.update(...)` | 禁止修改预设角色（`PRESET_ROLE_IMMUTABLE`）；写 `RoleDefinition`、递增 `PermissionRevision`、写 `OutboxEvent` | `guard`: 按目标角色作用域检 `ADMIN` 或 `merchant.staff.manage`；`action`: 商家非店主对新旧权限集双向校验 `requireSubsetGrant` | `guard` 检作用域管理权（双向子集校验在 `action`，见 `I-02`） | 修改自定义角色名称、权限码集合或启停该角色；`admin-web`（`#platform` / `#merchant`） |
| 67 | `role.binding` (`ChangeRoleBinding`) | `AuthorizationCases.bind` → 启用或停用目标用户的 `RoleBinding` | `getForUpdate(UserAccount, target)`；若移除 `ADMIN` 校验 `hasOtherActiveAdmin`；写 `RoleBinding`、同步 `UserAccount.platformRoles`（若为平台预设角色）、递增 `PermissionRevision` | `guard`: `PLATFORM` 须 `ADMIN`；`MERCHANT` 须非暂停/非驳回商家 `merchant.staff.manage`；`action`: 商家非店主禁给自己赋权且须满足 `requireSubsetGrant` | `guard` 检作用域管理权（子集校验在 `action`，见 `I-02`；暂停商家无法解绑见 `I-03`） | 为平台或商家成员授予/撤销任意预设或自定义角色；`admin-web`（`#platform` / `#merchant`） |

#### （9）自营电子发票管理注册表（`InvoiceCommandRegistry`，6 个命令）

| # | 命令路由名 (`InternalName`) | Trigger 入口 → Case 方法 → Domain 变更 | Repository / Port / 唯一索赔与行锁 | 鉴权、自审回避与 Mode-A 门禁 | 幂等回执 Guard 形态 | 最终业务事实 & 客户端调用方 |
| --- | --- | --- | --- | --- | --- | --- |
| 68 | `invoice.profileSave` (`SaveInvoiceProfile`) | `InvoiceCommandRegistry` → `InvoiceCases.saveProfile` → 新建或更新 `InvoiceProfile` | `lockActiveUser(owner)` +（更新时）`getForUpdate(InvoiceProfile)` | 登录本人；更新时 `action` 校验 `owner(profileOwner, current)` | **空 `guard` (`tx -> {}`)** | 买家新建或修改普票/专票开票抬头档案；PC 商城 & 小程序 |
| 69 | `invoice.profileDelete` (`DeleteInvoiceProfile`) | `InvoiceCases.deleteProfile` → `InvoiceProfile.delete(now)` | `lockActiveUser(owner)` + `getForUpdate(InvoiceProfile)` | 登录本人；`action` 校验 `owner` | **空 `guard` (`tx -> {}`)** | 买家软删除开票抬头档案（`state -> DELETED`）；PC 商城 & 小程序 |
| 70 | `invoice.request` (`RequestInvoice`) | `InvoiceCases.request` → 新建或重提 `InvoiceRequest("inv_" + orderId)` | `lockActiveUser(buyer)` + `getForUpdate(TradeOrder)` + `findForUpdate(InvoiceRequest)`；校验 `merchant.selfOperated == true`、订单已付、无在途退款冻结（`held == 0`）、净可开票额 `> 0` | 登录买家；`action` 校验 `owner(buyer, order)` 及（若引用抬头）`owner(buyer, profile)` | **空 `guard` (`tx -> {}`)** | 买家对自营已付订单提交或驳回后重提开票申请；PC 商城 & 小程序 |
| 71 | `invoice.issue` (`IssueInvoice`) | `InvoiceCases.issue` → `InvoiceRequest.issue(invoiceNo, evidenceId, ...)` | `getForUpdate(TradeOrder)` + `getForUpdate(InvoiceRequest)`；校验 `Evidence(INVOICE)` 归属开票员本人、当前净额未因新退款变陈旧（`INVOICE_AMOUNT_STALE`）；`tx.claim("invoiceNo", invoiceNo, id)` | `guard`: `platform.payment.verify`；`action`: `!ownerId.equals(issuer) && !isMerchantMember`（`MAKER_CHECKER_REQUIRED`） | `guard` 仅检 `platform.payment.verify`（利益冲突在 `action`，重放漏口见 `I-02`） | 财务登记蓝字发票号并绑定电子发票 PDF 交付买家；`admin-web`（`#platform`） |
| 72 | `invoice.reject` (`RejectInvoice`) | `InvoiceCases.reject` → `InvoiceRequest.reject(reason)` | `getForUpdate(InvoiceRequest)`；写 `InvoiceRequest(REJECTED)` + `OutboxEvent` | `guard`: `platform.payment.verify`；`action`: `MAKER_CHECKER_REQUIRED` | `guard` 仅检 `platform.payment.verify`（见 `I-02`） | 财务驳回抬头信息有误的开票申请（买家可修改后重提）；`admin-web`（`#platform`） |
| 73 | `invoice.markRedFlushed` (`MarkInvoiceRedFlushed`) | `InvoiceCases.markRedFlushed` → `InvoiceRequest.markRedFlushed(...)` | `getForUpdate(InvoiceRequest)`；可选校验红字 `Evidence(INVOICE)` 归属；`tx.claim("redFlushInvoiceNo", redNo, id)`；写 `InvoiceRequest(RED_FLUSHED)` + `OutboxEvent` | `guard`: `platform.payment.verify`；`action`: `MAKER_CHECKER_REQUIRED` | `guard` 仅检 `platform.payment.verify`（见 `I-02`） | 退款触发 `RED_FLUSH_REQUIRED` 后，财务登记红字发票号完成税务红冲闭环；`admin-web`（`#platform`） |


---

### 2.3 Part B：全部 17 条非命令专用写入 / 认证 / 回调 / 运维入口全量追踪表

| # | HTTP 方法与路径 | Trigger 入口 → Case 方法 → Domain / Port | 鉴权、门禁与防爆破限流 | 幂等机制与事务边界 | 最终业务事实 & 调用方 |
| --- | --- | --- | --- | --- | --- |
| D1 | `POST /api/auth/register` | `ApiRouter:354` → `IdentityCases.register` → `SecurityPort.hashPassword` + 新建 `UserAccount` + `Session` | 免登录开放接口；`authIpLimits`(60/分/IP) + `authAccountLimits`(12/分/IP+账号)（**注意：`PC_STOREFRONT_ENABLED=false` 时服务端未拒绝注册，见 `I-04`**） | 无 `Idempotency-Key`；`transact` 内 `tx.claim("login", normalizedLogin, userId)` 防并发同名注册 | 注册新密码账号并签发 Bearer `Session`；PC 全端 |
| D2 | `POST /api/auth/login` | `ApiRouter:361` → `IdentityCases.login` → `SecurityPort.verifyPassword` + 新建 `Session` | 免登录；60/分/IP + 12/分/IP+账号 + 账号连续密码错误 8 次/5分钟熔断（`loginAccountFailures`）；校验 `account.enabled()` | 每次成功创建新随机 Token `Session`（单写事务） | 密码登录签发会话（含开发态小程序密码登录开关）；PC 全端 & 开发态小程序 |
| D3 | `POST /api/auth/wechat` | `ApiRouter:369` → `IdentityCases.wechat` → `WechatIdentityPort.exchangeCode` → 查找或新建绑定 `openId` 的 `UserAccount` + 新建 `Session` | 免登录；`authIpLimits`(60/分/IP)；`LIVE_MODE=true` 阻断 `sim_*` 模拟 code（**无 code/失败退避桶，见 `I-10`**） | 先事务外调微信 `jscode2session`，再 `transact` 内按 `tx.claimOwner("wechatOpenId", hash(openId))` 查建合一防并发重号 | 微信小程序免密一键登录/自动建号并签发会话；小程序 |
| D4 | `POST /api/auth/logout` | `ApiRouter:372` → `IdentityCases.logout` → `Session.revoke()` | 携带当前 Bearer Token（无效/空 Token 幂等静默成功） | 天然幂等（重复注销同一 `Session` 状态不变）；单写事务 | 吊销当前登录会话；PC 全端 & 小程序 |
| D5 | `POST /api/wechat/notify/{payeeRef}` | `ApiRouter:327` → `WechatPaymentCases.notification` → `WechatPayPort.parseNotification`（RSA-SHA256 验签 + AES-256-GCM 解密）→ 分发 `TRANSACTION.*`（`applyPayment`）或 `REFUND.*`（`applyRefund`） | 无 Bearer Token；**强制微信平台证书非对称验签 + AEAD 解密 + 校验 `payeeRef` 收款配置存在**；成功回 `204 No Content` | 按渠道业务单号幂等：支付锁 `PaymentOrder` + `paymentProvider` 索赔；退款锁 `RefundOrder` + `refundReference` 索赔；单写事务 | 接收微信支付成功/关单或原路退款成功/异常异步通知并推进核心账务状态；微信支付服务器 |
| D6 | `POST /api/wechat/simulator/pay` | `ApiRouter:459,468` → `WechatPaymentCases.simulate` → `WechatPayPort.simulatePayment` → `applyPayment` | **硬门禁**：`wechat == null \|\| !wechat.simulator()`（含 `LIVE_MODE=true`）一律回 `404 NOT_FOUND`；登录且须订单买家本人或 `platform.payment.verify` | 同笔 `PaymentOrder` 已 `SUCCEEDED` 幂等返回；先模拟生成渠道结果再进写事务入账 | 非生产沙箱模拟微信支付成功或失败；小程序 & 演示环境 |
| D7 | `POST /api/wechat/prepay` | `ApiRouter:472` → `WechatPaymentCases.prepare` → 锁 `PaymentOrder` 抢占 `wxPayment` → 调 `WechatPayPort.prepay` | 登录买家本人 `owner(actor, paymentOrder)`；校验买家已绑真实/有效 `openId`、`channel == WECHAT`、订单未过期 | 同笔挂起 `PaymentOrder` 复用同一 `out_trade_no`（`wxPayment` 索赔）；写事务准备 + 外部预下单 + 写事务记 `prepayRequestedAt` | 拉取微信小程序 `wx.requestPayment` 所需签名参数包；小程序 |
| D8 | `POST /api/wechat/query` | `ApiRouter:476` → `WechatPaymentCases.query` → `WechatPayPort.queryPayment` → `applyPayment` | 登录买家本人或持有 `platform.payment.verify` | 按微信渠道状态幂等回写（`SUCCESS` 入账、`CLOSED` 记关单、`NOTPAY` 保持挂起） | 主动向微信支付查单并同步最新支付事实；小程序 & `#platform` |
| D9 | `POST /api/wechat/close` | `ApiRouter:480` → `WechatPaymentCases.close` → 置 `CLOSING` → 调 `WechatPayPort.closePayment` → 查单确认 `NOTPAY/CLOSED` 后释放库存转 `CANCELLED`（若查单发现已付则入账！） | 登录买家本人或持有 `platform.payment.verify` 且非关联商家成员（`MAKER_CHECKER_REQUIRED`）（**注意：非买家调用时响应直接走 `trade.forFinance`，泄露供应商底价与买家手机号！见 `I-01`**） | 已 `CANCELLED` 幂等返回；分阶段事务（先置 `CLOSING` → 外部关单/查单 → 写事务释放库存或按实付入账，未知异常保持 `CLOSING` 绝不盲目放货） | 安全关闭微信未付订单并释放预占库存；小程序 & `#platform` |
| D10 | `POST /api/wechat/refund` | `ApiRouter:488` → `WechatPaymentCases.executeRefund` → 双人复核通过置 `EXECUTING` → `sendRefund` 调 `WechatPayPort.refund` → `applyRefund` | 登录且持有 `platform.payment.verify`；强制 `after.requireIndependentApprover`（禁买家、禁商家成员、禁与 `requestedBy` 同人） | 抢占 `wxRefund` 固定 `out_refund_no`；超时/网络未明置 `UNKNOWN`（禁止换号重发），微信回 `ABNORMAL` 置 `ABNORMAL` | 财务复核并向微信 APIv3 发起原路退款；`admin-web`（`#platform`） |
| D11 | `POST /api/wechat/refund-abnormal-resolve` | `ApiRouter:491` → `WechatPaymentCases.resolveAbnormalRefund` → `CaseSupport.write` → `after.applyRefundFact` | 登录且 `platform.payment.verify` + `requireIndependentApprover`（双人独立复核）；`LIVE_MODE` 必传真实 `refundedAt` | 标准 `CaseSupport.write`（需 `Idempotency-Key`；`guard` 仅检 `platform.payment.verify`，重放漏口见 `I-02`） | 微信原路退卡失败（`ABNORMAL`）后财务登记线下打款凭证完成退款收口；`admin-web`（`#platform`） |
| D12 | `POST /api/suppliers/{supplierId}/api-key` | `ApiRouter:531` → `SupplierCases.rotateApiKey` → 生成高熵密钥 `supk_...`、存 `SHA-256` 哈希与前缀、写 `AuditEntry` + `OutboxEvent` | 登录且持有该供应商所属商家 `merchant.staff.manage`；要求 `merchant.state == ACTIVE` 且 `supplier.active()` | 无 `Idempotency-Key`（故意设计为每次调用轮换新密钥并仅在当次响应返回一次明文 `apiKey`） | 签发或轮换合作供应商 ERP 回调 API Key；`admin-web`（`#merchant`） |
| D13 | `POST /api/supplier-api/shipments` | `ApiRouter:334` → 多桶限流 + `authenticateSupplierWithProtection` → `FulfillmentCases.supplierApiShip` | 无用户 Session；凭请求头 `X-Supplier-Id` + `X-Supplier-Key` 常量时间比对哈希，校验 `supplier.active()`；四层限流（IP 120/分、空 ID 15/分、供应商 60/分、认证失败 10次/5分熔断） | 按业务单号天然幂等：回执键由 `supplierId + dispatchId + externalShipmentNo` 派生，**配有专门 `receiptGuard` 复核现时密钥有效性、供应商启用状态及派单归属**；抢占 `supplierShipment` 索赔 | 合作代发厂 ERP 自动回传快递单号完成盲发履约；外部供应商 ERP |
| D14 | `POST /api/pickup-code/lookup` | `ApiRouter:566` → `executePickupProtected` → `FulfillmentCases.lookupPickupByCode` | 登录且持有指定商家 `merchant.pickup.verify` 或 `merchant.order.ship`；双层防爆破限流（用户+门店 8次失败/5分，IP+门店 20次失败/5分） | 只读查询事务 `readOnly`（但失败会计入内存防爆破计数器，达到阈值回 `429 RATE_LIMITED`） | 门店店员输入 8 位提货码检索待核销自提包裹预览；`admin-web`（`#merchant`） |
| D15 | `POST /api/waybills/issue` | `ApiRouter:592` → `LogisticsQueryCases.issueWaybill` → 锁单/派单校验并发起 `WaybillPort.issueWaybill` | 登录且持有订单所属商家 `merchant.order.ship` 或所属活跃代发供应商成员；未配面单网关回 `503 WAYBILL_NOT_CONFIGURED` | 请求体含 `requestKey`，先在写事务抢占 `waybillIssue` 索赔并落审计，再调外部面单网关（明确失败时释放索赔） | 为待发货订单/代发派单向快递网关申请电子面单号与打印报文；`admin-web`（`#merchant` / `#supplier`） |
| D16 | `POST /api/admin/run-jobs` | `ApiRouter:643` → `PlatformMaintenanceCases.requireAdministrator` → 顺序执行 `jobs.expire()`, `jobs.dispatch()`, `wechat.sweep()`, `wechatShipping.sweep()` | 登录且持有平台 `ADMIN` 角色；**`LIVE_MODE=true` 时硬阻断抛 `403 ADMIN_MAINTENANCE_DISABLED`** | 无 `Idempotency-Key`；内部各任务自带行锁/状态幂等 | 非生产环境下管理员手动触发一轮全量后台补偿任务；测试套件 & 联调工具 |
| D17 | `POST /api/admin/reencrypt-pii` | `ApiRouter:670` → `PlatformMaintenanceCases.reencrypt` → `JdbcKeyRotation.reencryptBatch(batchLimit)` | 登录且持有平台 `ADMIN` 角色（生产环境可用，用于密钥轮换与历史明文快照加密迁移）；`limit` 范围 `1..2000` | 逐批按乐观锁 `version` 原地重加密未加密或旧 `kid` 的敏感聚合快照，天然幂等可重入 | 在线分批将敏感聚合快照迁移/轮换至当前活跃主密钥 `activeKeyId`；运维脚本 / `#platform` |

---

### 2.4 Part C：全部读接口路由（15 条专用 GET + 2 条 29-View 通用读入口）与四端封装对照

| # | HTTP 方法与路径 | 处理入口 | 鉴权与作用域隔离规则 | 敏感字段投影与脱敏机制 | 客户端调用位置 |
| --- | --- | --- | --- | --- | --- |
| R1 | `GET /api/health` | `ApiRouter:380` | 公开免登录（异常返回 HTTP `503`） | 披露存储/磁盘/调度探活、通道模式、启用板块 `enabledScenes`、允许卖家类型 `allowedSellerTypes`、`pcStorefrontEnabled` 及对公收款户名/开户行/账号（仅开启公转时） | `admin-web` (`App.tsx`), `mini-program` (`home`/`login`/`order`) |
| R2 | `GET /api/categories` | `ApiRouter:428` → `CatalogQueryService.categories` | 公开免登录 | 仅返回 `enabled == true` 且所属 `scenes` 与当前 `ENABLED_SCENES` 有交集的类目 | PC 商城 & 小程序 |
| R3 | `GET /api/shops/{merchantId}` | `ApiRouter:431` → `CatalogQueryService.shop` | 公开免登录 | 仅当 `merchant.state == ACTIVE` 时返回店铺名、门头、客服电话与启用自提点（**未过滤 `isSellerTypeAllowed`，见 `I-04`**） | PC 商城 & 小程序 (`checkout`/`order`) |
| R4 | `GET /api/catalog` | `ApiRouter:435` → `CatalogQueryService.catalog` | 公开免登录 | 严格过滤 `Listing.PUBLISHED`、`Merchant.ACTIVE`、`Category.enabled`、`isSceneEnabled`、`isSellerTypeAllowed` 及清仓未过期；隐藏 `supplierId`/`supplierCostCents` | PC 商城 & 小程序 (`home`/`clearance`/`wholesale`) |
| R5 | `GET /api/catalog/{id}` | `ApiRouter:445` → `CatalogQueryService.detail` | 公开免登录 | 同 R4 门禁，返回公开图文披露、阶梯价、同店混批策略、当前可用库存 `available` 与活跃自提点，严禁暴露代发供应商与底价 | PC 商城 & 小程序 (`detail`/`checkout`/`quotes`) |
| R6 | `GET /api/media/{listingId}/{evidenceId}` | `ApiRouter:449` → `EvidenceCases.publicProductEvidence` | 公开免登录 | 校验商品当前处于公开可展示状态且 `evidenceId` 确属该商品已核准版本图片列表，防任意 `file_*` 遍历下载 | PC 商城 & 小程序商品图片 |
| R7 | `GET /api/me` | `ApiRouter:504` → `IdentityQueryService.me` | 登录有效账号 | 返回本人 `userId`、`login`、`wechatBound`、平台角色/权限集、关联商家角色/权限集、活跃供应商成员列表及各作用域 `permissionRevisions` | `admin-web` 启动/刷新鉴权，小程序账号页 |
| R8 | `GET /api/dashboard` | `ApiRouter:507` → `DashboardQueryService.dashboard` | 登录；`buyer` 本人、`merchant` 任一商家权限、`platform` 任一平台权限 | 返回订单计数、待审计数及成交/退款汇总（注意：任一低权限店员/平台角色可见总 GMV，见 `I-07`） | `admin-web`（各工作台概览） |
| R9 | `GET /api/cart` | `ApiRouter:514` → `CatalogQueryService.cartView` | 登录有效买家 | 返回本人进货车行并实时关联商品可售状态、阶梯价与失效原因，不暴露供应商成本 | PC 商城 & 小程序 (`cart`/`checkout`) |
| R10 | `GET /api/query` | `ApiRouter:517` → `ResourceQueryService.list` | 登录；按 `ReadAccessPolicy.listScope` 校验 29 个 `view` × 4 类 `scope`（详见 `docs/api/read-visibility.md`） | `scope=buyer` 订单映射 `TradeOrderResponseDTO`（无成本）；`scope=platform` 非对账/非管理员走 `maskOrder` 遮盖电话并置空 `supplierCostCents`；`scope=supplier` 派单走 `forSupplierView` 抹除售价与成本；支持 `enrich=true` 消除列表 N+1 | `admin-web` 全工作台 & 小程序 (`api.all`) |
| R11 | `GET /api/resources/{kind}/{id}` | `ApiRouter:556` → `ResourceQueryService.resource` | 登录；按 `ReadAccessPolicy.authorizeResource` 裁决 29 类资源归属、商家/平台/供应商权限 | 订单按读者身份动态分流 `TradeOrderResponseDTO` / `maskOrder` / `FinanceOrderResponseDTO`；代发单对供应商脱敏；`outbox` 仅投影 `ownerId`（跨重身份与 `shipments` 差异见 `I-07`） | `admin-web` & 小程序 (`order`/`aftersales`) |
| R12 | `GET /api/reports/supplier-reconciliation` | `ApiRouter:540` → `SupplierReconciliationQueryService` | 登录；须所属商家 `merchant.order.read`/`staff.manage` 或平台 `ADMIN`/`platform.reconciliation.read`（**拒绝供应商自身访问，因含建议结算采购成本**） | 支持 JSON 或 `format=csv` 下载（带防 CSV 公式注入转义），汇总代发实发、签收与采购成本 | `admin-web`（`#merchant` / `#platform`） |
| R13 | `GET /api/pickup-code/{shipmentId}` | `ApiRouter:576` → `FulfillmentCases.pickupCode` | 登录且严格限包裹买家本人 `owner(actor, shipment)` | 仅在包裹待自提时解密/派生返回 8 位明文提货码（商家与平台在通用读视图中永远看不到明文提货码，防内部代核销舞弊！） | PC 商城 & 小程序订单详情页 |
| R14 | `GET /api/shipments/{shipmentId}/tracking` | `ApiRouter:581` → `LogisticsQueryCases.shipmentTracking` | 登录；买家本人、商家 `order.read/ship/pickup.verify`、所属活跃代发供应商成员、或平台 `order.read/aftersales.decide/payment.verify` | 调用 `LogisticsTrackingPort` 返回物流轨迹节点（未配网关回 `503`） | PC 全端 & 小程序 (`api.shipmentTracking`) |
| R15 | `GET /api/order-media/{orderId}/{evidenceId}` | `ApiRouter:599` → `EvidenceCases.orderProductEvidence` | 登录；订单可读方（买家、商家订单读者、平台订单读者） | 校验图片确属该订单历史成交行快照引用，确保商品下架后订单快照首图仍可私密读取 | PC 商城/后台 & 小程序 (`downloadOrderMedia`) |
| R16 | `GET /api/evidence/{evidenceId}` | `ApiRouter:608` → `EvidenceCases.authorizedEvidence` | 登录；上传者本人、`ADMIN`、或按关联业务单据（资质归属商家审核员、水单财务、售后双方与客服、发票买卖与财务）严格反查授权 | 二进制流下载，`application/pdf` 强制 `attachment` + `nosniff` 响应头 | `admin-web` 凭证/PDF 查看 & 小程序 (`openEvidencePdf`) |
| R17 | `GET /api/admin/pii-encryption-status` | `ApiRouter:658` → `PlatformMaintenanceCases.encryptionStatus` | 登录且持有平台 `ADMIN` 角色 | 返回敏感聚合类型数、未加密行数、旧密钥行数、当前 `activeKeyId` 与是否全量加密 | 运维巡检与备份恢复校验脚本 |

> **四端网络封装一致性核查**：
> - `clients/admin-web/src/services/api.ts`、`merchantApi.ts`、`storefrontApi.ts`：统一自动附加 `Bearer <token>`，写命令走 `POST /api/commands/{name}` 并按操作生成/复用 `Idempotency-Key`，支持处理 `401` 会话失效及读取 `/api/me` 中的 `permissionRevisions`。
> - `clients/mini-program/utils/api.js` + `generated/commands.js`：白名单校验 `commands.ALL`（全量 73 个命令由生成器同步，受 `C040` 门禁保护），在本地 Storage `market.pending.v2.<userId>` 中按 `(scope, name, fingerprint)` 缓存 30 分钟未决 `Idempotency-Key`（网络超时重用原键，4xx 业务拒绝清除原键），二进制下载分别封装 `downloadOrderMedia` 与 `openEvidencePdf`。

---

## 三、后台任务、Outbox 消费、支付回调、退款回调与供应商 ERP 回调全量清单

### 3.1 定时后台调度任务全表（双宿主对比与并发锁机制）

系统在 `LocalServer.java:132-167`（4 线程 `ScheduledExecutorService`）与 `MarketConfiguration.java:149-203`（Spring `@Scheduled` 单调度器 `JobRunner`）中装配相同的 4 个核心后台任务，每次任务完成均调用 `RuntimeWiring.recordSchedulerTick()` 更新探活心跳（`/api/health` 要求心跳年龄 `<= 300s`）：

| 任务名称 | 入口方法 | `LocalServer` 调度周期 | Spring `JobRunner` 调度周期 | 进程内并发控制 | 数据库事务与并发锁机制 | 失败隔离、重试退避与业务事实 |
| --- | --- | --- | --- | --- | --- | --- |
| 1. 超时单据与过期预约清理 | `ReliabilityJobs.expire()` (`ReliabilityJobs.java:81-167`) | 初始延迟 `30s`，固定间隔 `30s` | `tick()` 每 `30s`（`fixedDelay = 30000`）每次均执行 | 方法级 `synchronized` | 先 `readOnly` 分页查候选 ID，再**逐笔独立 `transact`**：`getForUpdate(TradeOrder / PaymentOrder / AfterSalesCase / Quotation)` | 单笔异常 `try/catch` 隔离写错误日志不阻断同批其他单据：①未付超时订单无挂起微信单直转 `CANCELLED` 释放库存，有挂起微信单置 `CLOSING` 交微信补偿任务关单；②水单提交/核验超时处理；③商家初审超时未响应售后自动升级或处理；④过期清仓报价置 `EXPIRED` |
| 2. 本地事务发件箱投递 | `ReliabilityJobs.dispatch()` (`ReliabilityJobs.java:31-80`) | 初始延迟 `30s`，固定间隔 `30s` | `tick()` 每 `30s` 每次均执行 | 方法级 `synchronized` + 游标 `dispatchCursor` | 先 `readOnly` 查 100 条 `state="NEW"`，过滤 `nextAttemptAt <= now` 后**逐条独立 `transact` + `getForUpdate(OutboxEvent)`** | 投递买家与店主 `InboxEntry`（确定性哈希 ID 防重），若事件为发货/自提同步调用 `WechatShippingSyncCases.enqueueFromOutbox` 同事务入队，置 `SENT`；失败则在独立补偿事务递增 `attempts` 指数退避（最长 1 小时），满 **8 次**置终态 `DEAD`（游标乱序延迟见 `I-08`） |
| 3. 微信支付/退款主动回查与关单补偿 | `WechatCompensationJob.sweep()` (`WechatCompensationJob.java:20-128`) | 初始延迟 `60s`，固定间隔 `60s` | `tick()` 每隔一轮执行（约每 `60s`） | 方法级 `synchronized` + 支付/三态退款独立游标（每批 20 条） | 外部调 `WechatPayPort.queryPayment / closePayment / queryRefund / refund`，入账/核销走 `WechatPaymentCases` 内部 `getForUpdate` + `unique_claim` | ①挂起超阈值微信支付单主动查单，若订单已过期/处于 `CLOSING` 则安全关单放货（若实已支付则入账）；②对 `EXECUTING` / `UNKNOWN` 退款单主动查单或按原 `out_refund_no` 补偿提交；识别到 `ABNORMAL` 统计告警待人工双人线下收口 |
| 4. 微信小程序发货信息异步上传 | `WechatShippingSyncCases.sweep()` (`WechatShippingSyncCases.java:109-151`) | 初始延迟 `45s`，固定间隔 `45s` | `tick()` 每 `30s` 每次均执行 | 方法级 `synchronized` | 先扫描 `state IN (PENDING, FAILED)` 且到达 `nextRetryAt` 的记录，外部调 `WechatShippingPort.upload`，再写事务 `getForUpdate(WechatShippingSync)` 更新状态 | 仅针对微信支付且全单已发齐（`shipped == lines`）订单上传物流或自提信息；成功置 `SYNCED`，失败递增 `attempts` 退避重试，达最大重试上限后保持 `FAILED` 等运营 `wechatShipping.retry` 手工重推 |

---

### 3.2 外部异步回调与跨系统入站通道汇总

| 通道类型 | 入站路由与处理类 | 身份鉴别与防重放机制 | 异常/未知结果安全策略（Fail-Safe） | 关联最终业务事实 |
| --- | --- | --- | --- | --- |
| 微信支付结果异步通知 | `POST /api/wechat/notify/{payeeRef}` → `WechatPaymentCases.notification` → `applyPayment` | 微信平台证书校验 `Wechatpay-Signature`、`Timestamp`、`Nonce`，`apiV3Key` 解密报文，校验 `mchid` 与 `payeeRef` 一致 | 验签失败回 `401/400` 触发微信重推；若收款到达时订单已取消或库存已释放，**绝不丢弃资金事实**，将 `PaymentOrder` 置 `SUCCEEDED` 同时将 `TradeOrder` 置 `PAYMENT_EXCEPTION` 交财务 `payment.reverseLate` 退款 | 确认微信实收资金，核销库存预占并生成供应商代发单（或转晚到款异常单） |
| 微信退款结果异步通知 | `POST /api/wechat/notify/{payeeRef}` → `WechatPaymentCases.notification` → `applyRefund` | 同上 APIv3 签名校验与报文解密 | `SUCCESS` 调用 `AfterSalesCases.applyRefundFact` 核销预算并联动已开发票转 `RED_FLUSH_REQUIRED`；`ABNORMAL` 置 `RefundOrder(ABNORMAL)` 锁定预算等待双人线下核销；`CLOSED` 按渠道事实记录，绝不把 `UNKNOWN` 当成未退回滚 | 确认微信原路退款到账或转异常人工处置态 |
| 合作供应商 ERP 发货回调 | `POST /api/supplier-api/shipments` → `FulfillmentCases.supplierApiShip` | 请求头 `X-Supplier-Id` + `X-Supplier-Key` 常量时间 SHA-256 比对 + 供应商 `ACTIVE` 状态校验 + 四级限流 | 仅允许操作分配给本供应商的 `FulfillmentDispatch` 且严禁超量发货；重复推送相同 `externalShipmentNo` 经 `receiptGuard` 重验现时密钥与状态后幂等返回原 `Shipment` | 记录代发包裹运单号、更新订单发货进度与代发结算依据，并触发微信发货同步 |

---
