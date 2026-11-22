> **2026-11-22 状态更正：** 本文是候选设计，不是已批准的当前开发范围。当前优先级见 [产品现状与规划](../product/00-产品现状与规划.md)。

# SDD-015｜综合 B2B P0 领域边界、交易主数据与数据迁移（PR-00 设计稿）

> 设计输入：`docs/baseline/06-b2b-p0-prd-vnext-dev-baseline.md`、04 差异、05 迁移计划；代码参照 `main@7c618a3`。**本文件仅为开发契约，不代表已有 API、表或业务代码实现。** 原 SDD-000～014 的现有安全不变量仍然有效；冲突的旧工程默认值以后续已确认用户业务规则为准。

## 1. 分层与上下文（延续七 Maven 模块）

| 限界上下文 | 核心职责 | 已有资产 | P0 待补足 |
|---|---|---|---|
| Identity / Buyer Organization | 自然人、个人采购主体、企业组织、会员/权限/撤权 | `UserAccount`、`AccessContext`、`RoleDefinition/RoleBinding` | `BuyerOrganization`、`BuyerMembership`、`BuyerRef`、买方数据作用域及凭证权限 |
| Catalog / Offer | 可维护商品/SPU、SKU、计量规格、商家报价策略及可见性 | `WholesaleOffer`、`Listing`、`MixedBatchPolicy` | `Product`、`Sku`、`OfferPolicy`、`MeasurementRule`、运费模板 |
| Clearance / Asset Allocation | 源资产权威、清仓销售计划、子批次、披露及审查 | `ClearanceLot`、`Disclosure`、`Listing` | `AssetPool`、`AssetAllocation`、整包/拆包互斥状态 |
| Inventory Authority | 货主/保管方/权威、预占/释放、外部库存适配 | `InventoryItem`、`StockReservation` | `StockSource`、`InventoryReservationPort`、UNKNOWN 恢复 |
| Quote / Cart / Trade | 单 SKU 报价、采购车、逐组报价/下单、订单快照 | `Quotation`、`Cart`、`CheckoutQuote`、`TradeOrder` | `WholesaleQuotation`、`OrderSubmission`、组织归属、精确数量与单价 |
| Payment / Fulfillment / Acceptance | 可信资金状态、自营银行转账、发货/验收/争议 | `PaymentOrder`、`Shipment`、`AfterSalesCase` | `BankHoldPlan`、`AcceptanceFact`、有效送达与证据 |
| Settlement / Invoice / Governance | 可结算资格、合同费率、账本、开票登记和审计 | 基础 `Reconciliation`、`Audit`、`Outbox` | `FeePolicySnapshot`、`SettlementStatement`、`InvoiceRecord`、结算冻结 |

**应用编排：** `market-trigger` 认证与参数转换 → `market-api` 请求/响应 → `market-case` 同一业务用例编排 → `market-domain` 不变量/决策 → `market-infrastructure` 本地数据与外部 Port 实现。域对象不直接调用 HTTP/DAO，跨域组合在 Case 执行。不为每个小实体创建强制空策略/责任链；有多种实质履约策略才使用相应策略实现。

## 2. 模型定义与关键字段（**建议模型，不等于已创建类/表**）

- **`BuyerRef`（不可变 VO）**：`type=PERSONAL|ORGANIZATION`、`id`；作用域必须同时参与查询授权、购物车/报价/订单归属、命令幂等范围。企业成员仅凭前端输入 `organizationId` 无权执行命令。
- **`BuyerOrganization` / `BuyerMembership`**：组织身份与审核状态；会员加入、离开、停用、角色绑定，权限修订版本；销售成员与平台管理员不因此自动取得采购企业操作权。
- **`Product / Sku / Offer`**：商品/SPU 主数据与 SKU 规格；Offer 关联 `sellerOrgId`、有效期、`visibility=PUBLIC|VERIFIED|INQUIRY`、经营模式、交付政策、费率/税务合同引用与版本。已有 `WholesaleOffer` 的 `spuId` 只作分组引用，不能当作完整 Product 聚合。
- **`MeasurementRule`**：`baseUnit`、`purchaseUnit`、`factor`（固定正十进制）、`quantityScale`（0～3）、`minQty`、`stepQty`、`unitPrice`（最多 6 位小数）；`quantity` 在 JSON 建议按十进制字符串传输，避免小程序浮点误差。换算限同一 SKU 可验证单位，基准单位精度与舍入/残量应设计正向和负向测试。
- **`SourceInventory`**：`sourceId`、`ownerOrgId`、`custodianOrgId`、`authority=LOCAL|WMS|SUPPLIER`、`authorityRef`、`version`；给定商品/源资产/仓储范围只有一个权威，外部 UNKNOWN 不可转成功事实。
- **`AssetPool / AssetAllocation`**：源资产稳定编号/真实数量和单位、不可重叠的分配计划，子 `lotId`→明确份额；整包与拆售活动计划互斥。**分配量包含预占/已售状态：`sum(active allocations)<=source total`，`reserved+sold<=allocated`，不能把三个量直接相加。**
- **`OrderSubmission`**：用户一次采购车提交的根请求 ID、`BuyerRef`、操作人、幂等键/请求指纹、各销售组分组键 `sellerId + scene + deliveryCompatibility`、组结果 `CREATED|FAILED|RETRYABLE`、子订单 ID/原因；**不是跨卖家资金订单**。
- **`TradeOrder`**：保留 **一个实际销售方 + 一种场景 + 一个合法收款引用** 不变量；新增买方采购主体、创建/支付授权人、来源提交组、不可变 SKU/数量/单位/原成交单价及金额、运费模板/报价版本、经营模式、所有权/保管方引用、接受事实链接。清仓首期每订单一 lot。
- **`WholesaleQuotation`**：一报价单绑定一个 Offer/SKU、`BuyerRef`、数量与计量、货物价/单位价、版本、交货条件、有效期和单次消费指针；报价接受不是库存占用。清仓 `Quotation` 保留已有 lot 语义，不能不加区分直接复用 `lotId` 为 SKU。
- **`AcceptanceFact`**：`orderId`、`source=MANUAL|AUTO`、`fullDeliveryEvidenceAt`、`noticeDeliveredAt`、`effectiveAcceptedAt`、`policyVersion`、`evidenceRefs`、`actor/automationKey`；单订单唯一当前有效验收事实且更正有不可删审计。
- **`FeePolicySnapshot` / `SettlementStatement` / `InvoiceRecord`**：合同费率版本与计费税基、订单净实收及退款回冲、平台服务费/商家应结/争议冻结、可信放款/开票数据；实际税基/费率不得从模板默认值推断。

## 3. 领域一致性与跨域事件

1. **订单组内部**：版本复核 → 报价唯一消费 → 本地权威库存原子预占 → 单个 `TradeOrder`、`StockReservation`、审计、Outbox、幂等回执在一个数据库事务提交。多订单组**不强制共同原子**，需 `OrderSubmission` 记录成功/失败并允许幂等恢复。
2. **源资产层**：商品或源资产创建前占用来源资产的受控唯一引用；分配与撤销/预占的条件更新保持不重卖，不能复制不同编号绕过 `physicalAsset` 原唯一性。
3. **外部 WMS/供应商**：`InventoryReservationPort` 明确 `RESERVED|REJECTED|UNKNOWN` 和查询状态/释放幂等；跨外部服务采用状态机/Outbox/补偿，不谎称一条 DB 事务可覆盖远端锁货。
4. **身份**：查询与写均按采购企业作用域校验；撤权时在事务内修订版本，命令幂等重放也重新进行有效权限检查。
5. **资金**：自营银行回单 ≠ 可信到账；自动验收事实 ≠ 可结算资格 ≠ 已实际到账；出站放款不可置于本地事务持锁期间。
6. **领域事件（建议）**：`BuyerMemberChanged`、`OfferPolicyPublished`、`SourceAssetAllocated`、`OrderSubmissionGroupCreated/Failed`、`StockReservationUnknown`、`DeliveryEvidenceCompleted`、`AcceptanceRecorded`、`SettlementEligibilityReached`、`SettlementFrozen`、`InvoiceDelivered`。事件名代表**事实**，不可先发“成功”再完成操作。

## 4. 迁移策略（保持 v2.1 不被破坏）

- **现有现状**：7 Maven 模块、`aggregate_snapshot` / `unique_claim` 与 `V1/V2` 迁移、现有依身份 `ownerId` 和整数数量存储。需先回归，不能原地修改已部署 `V1/V2`。
- **兼容先行**：旧个人交易回填/解释为 `BuyerRef(PERSONAL,userId)`，但不能凭空修改历史订单主体为企业。旧整数数量映射 Decimal 原单位无损，旧 `OrderLine` 需要兼容反序列化或只读历史投影。
- **数据库**：以新版本迁移（例如 `V3+`，具体编号与迁移工具兼容后确定）新增采购组织/成员索引、源资产可分配量与独立约束、组级提交记录、后续资金与发票账本。对高风险并发唯一性采用必要专用关系表，保留旧 snapshot 读取路径，按测试迁移。
- **双写/回填**：若引入读写新旧兼容，只有一个权威写入口；双写有一致性证明/补偿，不允许两个系统分别认为自己是库存事实来源。迁移采用可验证回填 + 对账 + 切换，不许在迁移中同时售卖同一资产的两种模式。
- **撤回**：有新成交后的数据库回滚不能只靠还原代码与旧快照，应制定数据兼容、只读保护与升级后的前滚策略。迁移失败停止新流量且不丢资金审计。

## 5. 权限与数据泄露防线

- 任何企业价查询按 `BuyerRef`、组织认证级别和角色验证；未授权的价格不出现在 JSON DTO、搜索索引或客户端缓存，返回可预期空态而不泄露阶梯。
- `actorId` 只从认证会话解析；`BuyerRef` 是待核验的执行作用域，不由客户端信息直接认证。买方 A 不得访问 B 的报价、购物车、银行凭证、发票和订单。
- 完整物理仓地址、银行凭证、手机号及商家营业资质不得出现在公开商品/事件或其他商家的审计视图。审计日志可追溯但不得暴露密钥/原始微信数据。

## 6. 完成标准（下一 PR 必须交付）

| 目标 PR | 最小新增测试 | 既有能力回归 |
|---|---|---|
| PR-01 | 同账号多企业身份/撤权、企业代付授权、订单归属 | 现有商家 RBAC/平台审核不越权 |
| PR-02 | 0～3 位 SKU 数量、6 位单价、单位换算/阶梯价/认证报价及固定运费升级 | 旧整数订单/混批定价 |
| PR-03/04 | WMS UNKNOWN/可靠查询、父源资产分配守恒、拆包互斥及并发抢占 | `PIECE/TAKE_ALL`、`physicalAsset` 防重 |
| PR-05 | 多销售方拆单组成功/失败/幂等、报价唯一消费 | v2.1 单商家结算/库存预占 |
| PR-06/07 | 可信资金、双阶段银行、7 天自动验收/7 天结算、合同计费/退款回冲 | 迟到支付、售后、未知状态不乱放款 |

**PR-00 状态：设计稿完成≠代码完成。** 对应具体类名、方法、数据库索引会在 PR-01～07 的实现与测试中逐步落地，不用本设计稿代替实际代码审查。
