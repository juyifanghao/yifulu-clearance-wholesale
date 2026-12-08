> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../README.md)。

# 现状架构地图（基线 `origin/main@9707e11`）

> 本文只描述**已存在的代码事实**。DDD 重构后的包结构以 `domain/<上下文>/model|adapter|service` 为准。

## 1. 模块与依赖

```
market-types         纯 JDK：Checks / BusinessException / Codec / CodedEnum
market-api           纯 JDK：HTTP DTO / ScalarRequests / Transport
market-domain        纯 JDK：聚合 + 值对象 + Port + 领域服务
market-case          用例/查询编排（依赖 domain、api、types）
market-infrastructure 持久化/加密/外部适配/日志（依赖 domain、types）
market-trigger       ApiRouter + 命令注册表 + 请求/响应映射 + 限流（依赖 case、api）
market-app           Spring 宿主 + JDK LocalServer + 装配（依赖 trigger、infrastructure）
```

- 依赖门禁：`market-app/src/test/java/com/yifulu/market/ArchitectureTest.java`（141 行）已包含：聚合必须带 `@AggregateCode` 且位于 `..domain.*.model.aggregate..`；`*Port` 必须是 `..domain.*.adapter.port` 接口；值对象不得依赖仓储/Port；HTTP DTO 不得嵌入内部模型；trigger 不得开事务/持有仓储；`CheckoutCases` 不得直接调用 `InventoryItem.reserve`；domain/case/trigger/infra 的传统方向规则。
- 当前生产源码约 196 个 Java 文件（`tools/verify.py` 统计），7 个 Maven 模块。

## 2. 运行时与调用内核

| 关注点 | 实现 |
|---|---|
| 路由内核 | `market-trigger/.../ApiRouter.java`（944 行） |
| 命令注册 | `CommandCatalog.standard(...)` 组合 9 个注册表（Merchant/Supplier/Listing/Commerce/Payment/Fulfillment/AfterSales/Governance/Invoice） |
| 请求/响应契约 | `CommandRequestMapper`、`CommandResponseMapper`、`ReadContracts`、`ReadModelMapper`、`TradeResponseMapper`、`HttpEnvelope` |
| 用例执行 | `CaseSupport.write(...)`：用户校验 → 回执重放（含现时授权 `receiptGuard`）→ guard → 领域动作 → 回执/审计 → 提交（`CaseSupport.java:123-208`） |
| 查询门面 | `QueryFacade` → Identity/Catalog/Dashboard/Resource/SupplierReconciliation 查询服务 |
| 存储 | `MemoryUnitOfWork` / `FileUnitOfWork` / JDBC 持久化（DDD 拆分后含 `Jdbc*`/DAO） |
| 宿主 | Spring `MarketApplication`（HikariCP + Flyway）与 JDK `LocalServer`，共用 `ApiRouter` |

## 3. 持久化

- 聚合快照：`aggregate_snapshot(aggregate_type, aggregate_id, owner_id, merchant_id, aggregate_state, version, payload)`（`db/migration/V1__market_aggregate_store.sql`）。
- 唯一认领：`unique_claim(claim_namespace, claim_key, owner_id)`（同迁移）。
- 目录读投影：`catalog_projection`（`V2`），由写入侧同事务维护。
- 快照 schema 版本：`V3`；更新时间索引：`V4`。
- 稳定类型编码：`@AggregateCode` + `Aggregate.typeCode(Class)`（`domain/shared/Aggregate.java`），`AggregateTypes.ALL` 为唯一注册表；历史快照通过 `SnapshotUpcasters` 演进。
- 敏感聚合 AES-256-GCM 信封加密；加密 AAD 绑定类型/ID。

## 4. 聚合与所有权（37 个已注册聚合）

| 上下文 | 聚合 |
|---|---|
| identity | `UserAccount` `Session` `RoleDefinition` `RoleBinding` `PermissionRevision` |
| merchant | `Merchant` `Storefront` `PickupPoint` `Supplier` |
| catalog | `Category` `ClearanceLot` `Listing` |
| wholesale | `WholesaleOffer` `MixedBatchPolicy` |
| inventory | `InventoryItem` `StockReservation` |
| cart / quotation | `Cart` `Quotation` |
| trade | `TradeOrder` `CheckoutQuote` |
| payment | `PaymentOrder` `PaymentVoucher` `RefundOrder` |
| fulfillment | `Shipment` `FulfillmentDispatch` `WechatShippingSync` |
| aftersales | `AfterSalesCase` |
| invoice | `InvoiceProfile` `InvoiceRequest` |
| operations | `CommandReceipt` `AuditEntry` `OutboxEvent` `InboxEntry` `Evidence` `Appointment` `Reconciliation` `ReviewRecord` |

## 5. 关键链路

### 结算/下单
`checkout.preview`（服务端定价、绑定版本、持久化 `CheckoutQuote`）→ `order.place`（复核绑定版本 → 锁库存 → 预占 → `TradeOrder` + `StockReservation` → 扣车）→ 支付事实 → 发货/自提/收货。

### 支付/退款
`payment.create` → 银行水单/微信意图 → 渠道事实 → `PaymentCases.applyFact` 确认预占并转 ACTIVE；退款经 `refund.request` → 授权/执行 → `AfterSalesCases`/`HistoricalRefundAllocation` 落实守恒。

### 售后/履约
`AfterSalesCases` + `RefundFulfillmentAllocation` + `HistoricalParcelRefunds`；`Shipment`/`FulfillmentDispatch`/`WechatShippingSync` 分别维护包裹、代发与微信发货事实。

## 6. 授权

- 权限码唯一来源：`domain/identity/service/PermissionCatalog.java`。
- 动态授权：`AccessPolicy` 从 `RoleBinding` + `RoleDefinition` 每次重算；商家 owner 隐式拥有 `merchant.*`。
- 读侧授权矩阵：`market-case/.../ReadAccessPolicy.java`（362 行）仍以 4 种形态编码同一张表：
  - `listScope(...)`（`:38-101`）
  - `authorizeResource(...)`（`:103-245`）
  - `platformRead(...)`（`:247-303`）
  - `merchantReadPermissions(...)`（`:305-361`）

## 7. 契约与生成物

- `docs/api/openapi.json`、`docs/api/command-registry.json`、`clients/admin-web/src/generated/contracts.ts`、`clients/mini-program/generated/commands.js`、`tools/legacy-operator/contracts.js` 由 `tools/verify.py` 生成；CI 强制零漂移。
- 响应侧当前以 `ReadContracts`/`ReadModelMapper` 投影，但客户端查询 DTO 仍大量手写（见 `02-problem-inventory.md` GOV-19）。

## 8. 验证体系（当前主线基线）

| 层 | 入口 | 实测 |
|---|---|---|
| Java 行为 | `python tools/verify.py` | **225 passed / 0 failed**（Core 173、WeChat 42、Round4 10）；Memory + File；微信 fake Wire |
| Spring/JUnit | `mvn -B -ntp test` | Surefire 123 项（phase2 基线）；含 ArchUnit、`OfflineVerificationTest`、`MarketApplicationTests` |
| MySQL IT | `mvn -B -ntp -Pmysql-it verify` | Failsafe 16 项（phase2 基线，需隔离 `*_test` 库） |
| HTTP | `python tools/http_acceptance.py --spawn` | H001–H073 |
| 浏览器 | `node verification/js/live-behavioral-e2e.cjs --spawn` / `--spring-mysql` | B001–B009 |
| 客户端契约 | `node verification/js/client-verification.cjs` | C001–C044 |

## 9. 当前主要张力

1. 读授权矩阵四处编码，且 `shipments` 列表/资源权限已分叉（GOV-01）。
2. `CaseSupport` 仍暴露 39 个公共方法，用例依赖面过宽（GOV-02）。
3. API-Key 发货命令手工复制幂等/审计管线（GOV-03）。
4. 三套存储实现缺少同一份契约测试；目录投影仍依赖 `id == stockId == listingId` 的隐含约定（GOV-07）。
5. 文档与代码漂移：README 的命令/路径/Schema/页面计数、HANDOFF 的包路径与注册表数量、SDD-000 的 `unique_claim` 列名（GOV-15）。
6. 交付门禁可被“近空套件 + 陈旧 summary”满足（GOV-16）。
7. 多 Agent 并行开发的冲突面：`ApiRouter`、注册表、5 个生成物、巨型验证文件（GOV-18）。
8. 前端三套传输/错误映射/业务规则副本与大量死代码（GOV-19）。
