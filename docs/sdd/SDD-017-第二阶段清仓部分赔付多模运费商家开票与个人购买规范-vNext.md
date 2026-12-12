> **文档定位（2026-12-12）：** 本文是面向**第二阶段市场核心交易能力演进（及第三阶段轻量清仓委托接口预留）**的专项系统设计规范（vNext 候选设计稿）。遵循七模块 DDD 与 `ArchUnit` 39 条强守卫，在**绝不篡改已锁定基线迁移 `db/migration-v2/V1__baseline.sql`** 的前提下，以增量 Flyway 迁移（`V2+`）与向后兼容契约扩展现有模型。第一阶段交易可信加固（`P0-01`～`03`、`P1-01`～`03`、`#07`）正在独立分支并行合入；本文定义的第二阶段写命令与新表须待业务拍板后按独立 PR 切片落地。

# SDD-017｜第二阶段清仓部分赔付、多模运费、商家开票与个人购买规范（vNext）

> 上游依据：[第二阶段市场能力与差异化演进规划](../product/03-第二阶段市场能力与差异化演进规划.md)、[产品现状与规划](../product/00-产品现状与规划.md)、[01-产品PRD-v1.1](../01-产品PRD-v1.1-工程评审修订版.md)、[02-四色建模与DDD确认-v1.1](../02-四色建模与DDD确认-v1.1.md)、[SDD-007](SDD-007-支付凭证退款与微信候选接入.md)、[SDD-009](SDD-009-售后申诉与退款额度.md)、[SDD-015](SDD-015-综合B2B领域边界与数据迁移-vNext.md)、[SDD-016](SDD-016-P0付款验收结算与费用契约-vNext.md)。

---

## 1. 架构演进总原则：保持模块化单体，收敛跨端规则

1. **不拆微服务、不引分布式事务（Seata/TCC）或重型 MQ**：当前七模块 Spring Boot `3.5.16` + MySQL `8.4` 关系型引擎 + `Outbox/JobLeaseCoordinator` 足以支撑相当长周期的 B2B/清仓交易体量。所有新增能力继续遵循 `market-trigger → market-case → market-domain ← market-infrastructure` 单向依赖。
2. **服务端唯一业务规则源（Thin Client, Authoritative Server）**：起订量、步长、混批豁免、起批命中单价、最低起批总额、清仓过期可售态、运费试算、可开票资格与可退金额上限，全部由 `market-domain` / `market-case` 计算并随响应 DTO 显式下发，消除 Java、PC Web、微信小程序三端重复维护相似公式引发的口径漂移。
3. **只增不改迁移铁律**：`V1__baseline.sql`（42 表）永久锁定 SHA-256；第二阶段所有表结构演进均通过增量 `V2__*.sql`～`V6__*.sql` 实施，且历史订单快照保持 100% 可读。

---

## 2. 整批清仓（`TAKE_ALL`）部分折价与定额协商赔偿模型（对应路线图 #10）

### 2.1 现有模型瓶颈诊断

- `ClearanceLot.sellableUnits()` 对 `TAKE_ALL` 返回 `1`（整个批次作为 1 个销售单位，冻结多行 `AssetLine` 清单，如“100 把办公椅，整批成交价 1,200,000 分”）。
- 现行 `RefundBudget.reserve(lines, requestedQtyByLine, includeFreight, freightTotal)` 强制 `qty = Checks.qty(entry.getValue()) >= 1`，并按 `line.goodsCents() * qty / line.quantity()` 推导退款金额。当 `line.quantity() == 1` 时，`qty` 只能取 `1`，退款金额恒为 `100%` 整批货款，无法表达**“其中 5 把椅子损坏，双方协商不退货仅赔偿 60,000 分（600 元）”**或**“退回部分子资产并退赔约定金额”**。

### 2.2 三层概念物理分离

| 维度 | 承载领域对象 | 职责与粒度 |
|---|---|---|
| **销售结算单位** | `TradeOrder` → `OrderLine`（`quantity`） | `TAKE_ALL` 为 `1`（批），`PIECE` / `WHOLESALE` 为销售单位整数数量；决定库存预占与扣减（`InventoryItem`） |
| **物理资产组成** | `ClearanceLot.AssetLine`（冻结于订单披露快照 `clearance_lot_asset`） | 记录该批次内含的真实物理明细（如 `assetRef=CHAIR-A, qty=100, unit=把` + `assetRef=DESK-B, qty=20, unit=张`） |
| **售后处理与资金预算** | `AfterSalesCase` + `RefundBudget`（扩展版） | 支持**按销售数量比例退（既有模式）**与**按协商/仲裁定额分币退（新增模式）**双轨并存，严守订单行净实收金额上限 |

### 2.3 领域对象与不变量设计（`market-domain`）

1. **新增售后赔付结算模式枚举 `AfterSalesResolutionMode`**：
   - `QUANTITY_REFUND`（默认，100% 兼容既有接口）：按 `OrderLine` 整数退货/仅退款数量计算金额，占用可退数量 `heldQty / paidQty`；
   - `NEGOTIATED_COMPENSATION`（瑕疵折价 / 少货赔付 / 配件缺失定额补偿，**不退还销售单位**）：`refundQty = 0`，直接按申请金额 `requestedAmountCents`（或商家还价经买家确认金额 / 平台仲裁核定金额 `approvedAmountCents`）占用该订单行的金额预算 `heldCents`，**不占用 `OrderLine` 销售单位数量（除非整行金额被 100% 退清），也绝不触发库存回补**；
   - `PARTIAL_ASSET_RETURN`（整批内部分子资产退回）：记录退回的子资产明细 `List<DamagedAssetClaim>(assetRef, damagedQty, agreedAmountCents)`，走退货运单与商家收货验收状态机（`RETURN_REQUIRED → RETURN_IN_TRANSIT → APPROVED`），验收通过后按 `agreedAmountCents` 生成 `RefundOrder`；退回的残损子资产进入线下处置台账，**不恢复原 `TAKE_ALL` 批次的 `InventoryItem.available`**。

2. **`RefundBudget` 核心守恒不变量（任意并发与多轮售后下恒成立）**：
   对于任意订单行 $L$：
   $$\text{heldCents}(L) + \text{paidCents}(L) \le L.\text{goodsCents}$$
   $$\text{heldQty}(L) + \text{paidQty}(L) \le L.\text{quantity}$$
   - **混合售后互斥与上限修正**：若订单行 $L$ 先发生过一笔 `60,000` 分的 `NEGOTIATED_COMPENSATION`（此时 `paidQty = 0, paidCents = 60,000`），后续买家又因故申请整批退货（`qty = 1`），则剩余最大可退金额严格封顶于 `moneyRemaining = L.goodsCents - heldCents(L) - paidCents(L) = 1,140,000` 分，绝不可能因 `qty = 1` 再退 `1,200,000` 分导致超退！
   - 若某笔 `QUANTITY_REFUND` 之后剩余可退数量 `remainingQty == 0`，则禁止再对该行发起任何 `NEGOTIATED_COMPENSATION`。

3. **协商与平台仲裁状态机**：

```mermaid
stateDiagram-v2
    [*] --> APPLIED: "买家发起（按数量退 或 瑕疵定额索赔+凭证）"
    APPLIED --> APPROVED: "商家直接同意原诉求金额（不退货补偿/仅退款）"
    APPLIED --> COUNTER_OFFERED: "商家提出协商赔偿金额及方案"
    COUNTER_OFFERED --> APPROVED: "买家确认接受协商金额（差额预算即时释放）"
    COUNTER_OFFERED --> REJECTED: "买家拒绝还价"
    APPLIED --> RETURN_REQUIRED: "需退回整批或约定子资产"
    APPLIED --> REJECTED: "商家驳回（保留申请冻结额度进入7天申诉窗）"
    REJECTED --> DISPUTED: "买家在申诉窗内发起平台介入"
    DISPUTED --> APPROVED: "平台SUPPORT核定最终仲裁金额（<=原冻结或补充校验剩余预算）"
    DISPUTED --> CLOSED: "平台维持驳回并释放冻结额度"
    RETURN_REQUIRED --> RETURN_IN_TRANSIT: "买家回填退货运单/交接凭证"
    RETURN_IN_TRANSIT --> APPROVED: "商家确认验收退回实物"
    APPROVED --> REFUNDING: "refund.request 落库唯一退款单"
    REFUNDING --> REFUNDED: "渠道/财务可信回执确认到账"
```

4. **向后兼容 API 与持久化增量（`V2__aftersales_partial_compensation.sql`）**：
   - `AfterSalesOpenRequestDTO` 保留既有字段，可选扩展 `resolutionMode`、`requestedLineAmountsCents`（`Map<String, Long>`）、`assetClaims`（并在 `fingerprintFields()` 中按非空条件纳入幂等指纹，保持历史请求 100% 兼容）；
   - `after_sales_case` 新增 `resolution_mode VARCHAR(32) NOT NULL DEFAULT 'QUANTITY_REFUND'`、`counter_amount_cents BIGINT NULL`；`after_sales_line` 允许 `quantity = 0`（当 `resolution_mode = 'NEGOTIATED_COMPENSATION'` 且 `amount_cents > 0` 时，相应调整 `CHECK` 约束为 `(quantity > 0 OR (quantity = 0 AND amount_cents > 0))`），并新增子表 `after_sales_asset_item` 记录清仓子资产损坏明细。

---

## 3. 六模式运费体系与大宗协商运费状态流（对应路线图 #11）

### 3.1 领域模型扩展（`FreightPolicy` 替代单一 `deliveryFeeCents`）

在不破坏既有固定运费商品（默认映射为 `FreightMode.FIXED`）的前提下，于 `market-domain/trade` 引入不可变值对象 `FreightPolicy`：

| `FreightMode` | 关键参数 | `CheckoutFreight` 试算行为 | 是否允许直接进入 `PENDING_PAYMENT` |
|---|---|---|---|
| `FIXED` | `fixedFeeCents` | 现行逻辑：自提 `0`；快递同 SPU 取最大固定运费、跨 SPU 累加 | 是 |
| `FREE` | 无 | 恒为 `0` 分 | 是 |
| `PER_UNIT` | `firstUnits, firstFeeCents, nextUnits, nextFeeCents` | 自提 `0`；快递按该行销售单位数量阶梯求值 | 是 |
| `BY_WEIGHT` | `unitGrossWeightGrams, firstWeightGrams, firstFeeCents, stepWeightGrams, stepFeeCents` | 自提 `0`；按同商家计重商品累计毛重阶梯求值 | 是 |
| `FREIGHT_COLLECT` | `estimatedMinCents, estimatedMaxCents, logisticsNote` | 线上应收 `freightCents = 0`，但 `TradeOrder` 冻结 `freightSettlement = COLLECT_ON_DELIVERY` 与装卸说明，前端收银台强制展示“运费到付（线下付给物流商）”标签 | 是 |
| `NEGOTIATED_FREIGHT` | `handlingTerms`（装卸/吊装/叉车责任枚举） | 试算返回 `freightPendingConfirmation = true`；下单先锁库存进入 **`AWAITING_FREIGHT_QUOTE`**，禁止创建 `PaymentOrder` | **否（须经商家报价 + 买家确认后解锁）** |

### 3.2 协商运费订单前置状态流

```mermaid
flowchart LR
    P["买家提交大宗/设备订单 order.place"] --> L["TradeOrder: AWAITING_FREIGHT_QUOTE（已原子预占库存）"]
    L --> M["商家核定运费与装卸条款 order.quoteFreight"]
    M --> C["TradeOrder: AWAITING_FREIGHT_CONFIRM"]
    C --> B["买家确认到手总价 order.confirmFreight"]
    B --> W["TradeOrder: PENDING_PAYMENT（锁定最终 freightCents + totalCents，开放支付）"]
    L -. "超时未报价 / 买家取消" .-> X["CANCELLED（无资金在途，安全原子释放库存）"]
    C -. "买家拒绝运费 / 超时未确认" .-> X
```

- **安全边界**：在 `AWAITING_FREIGHT_QUOTE` 与 `AWAITING_FREIGHT_CONFIRM` 阶段，`PaymentCases.create` 严格拒绝（`ORDER_NOT_PAYABLE`），从根源上杜绝“一边付了不含运费的货款，一边为跨省吊装运费扯皮取消”的资金异常。

---

## 4. 商家经营就绪状态机与多商家税票协同（对应 P0-02 深化 & 路线图 #12）

### 4.1 商家经营就绪能力分层（`MerchantReadiness`）

在保持 `Merchant.state`（`APPLIED / ACTIVE / REJECTED / SUSPENDED`）与既有审核链路兼容的基础上，引入可计算的权威经营就绪视图与上架/接单门禁 `MerchantReadinessPolicy`：

| 经营阶段 | 资质状态 | 收款通道就绪 | 税票与履约配置 | 允许执行的业务动作 |
|---|---|---|---|---|
| **已申请（`APPLIED`）** | 待审 | 未就绪 | 未配置 | 查看审核进度、补充入驻资料 |
| **资质已核准·待配收款（`APPROVED_PENDING_PAYEE`）** | `ACTIVE` | **未就绪**（无任何启用且已绑定该 `payeeRef` 的合规支付通道） | 可编辑 | 装修店铺、录入商品草稿、配置自提点/代发商；**禁止商品正式对外可购买，试算/下单 fail-closed 拦截并在商家工作台顶部高亮缺失项** |
| **经营就绪（`READY_FOR_TRADE`）** | `ACTIVE` | **已就绪**（自营已开对公/直连微信，或入驻商家已配妥获批微信收款账户） | 已声明开票能力与发货方式 | 正式上架销售、承接议价与正式订单 |
| **收款通道异常（`PAYEE_SUSPENDED`）** | `ACTIVE` | 通道证书失效或被支付机构停用 | 已配置 | **自动熔断新增下单锁货**；已付款存量订单正常发货、核销与售后 |
| **暂停经营（`SUSPENDED`）** | `SUSPENDED` | 冻结新交易 | 冻结新上架 | 禁止一切新成交；保留历史订单履约、对账与售后处理权限 |

### 4.2 入驻商家开票与企业采购单据扩展（解除 `INVOICE_SELF_OPERATED_ONLY` 的合规前提）

当业务从 Mode-A（纯自营）扩展开放 Mode-C（入驻商家独立收款）时：

1. **商品与店铺税票契约字段**：
   - 商家维度配置默认税票政策 `MerchantTaxPolicy(supportedInvoiceTypes: NONE|VAT_NORMAL|VAT_SPECIAL, priceTaxInclusive: boolean, freightInvoicable: boolean, issueLeadDays: int)`，支持单商品级覆盖；
   - 商品详情 DTO、结算预览 `CheckoutQuote` 与成交订单 `TradeOrder` 冻结成交当时的 `TaxPromiseSnapshot`，买家在下单前即可筛选“可开专票”并明确含税口径。
2. **`InvoiceCases` 多销售主体路由（严守主体一致性）**：
   - `order.sellerType == SELF_OPERATED`：保持现行路径，仅平台 `PLATFORM_FINANCE` 权限角色在 `#platform` 开具/上传蓝票与核验红冲；
   - `order.sellerType in (MERCHANT, FACTORY)`：**仅当该订单资金确实直入该商家自有 `payeeRef`（Mode-C）时**，允许买家对该订单发起 `invoice.request`，工单严格按 `order.merchantId` 路由至该商家的 `#merchant` 工作台（新增细粒度权限 `MERCHANT_INVOICE_ISSUE`），由商家上传数电票 PDF；**严禁平台财务替独立收款的第三方商家开具平台抬头销项发票，也严禁第三方商家查看或操作非本店铺开票申请**；
   - 退款红冲联动对自营与入驻商家统一生效：已开蓝票订单一旦发生真实退款（含第 2 节的整批部分折价退款），`InvoiceRequest` 自动流转为 `RED_FLUSH_REQUIRED`，锁定红冲待办并纳入店铺信用考核。
3. **标准化企业交易单据（只读权威渲染）**：
   - 基于 `CheckoutQuote` / `Quotation` 渲染 **《采购报价单 PDF》**（含报价编号、有效期、商品规格/清仓成色披露、阶梯单价、运费模式、税票承诺与卖家主体信息）；
   - 基于已生效 `TradeOrder` + `Shipment` 渲染 **《采购订单确认函 / 资产交接验收单 PDF》**。

---

## 5. 统一计量换算（`PackagingRule`）与“一件起购/个人可买”合规模型（对应路线图 #08 / #16）

### 5.1 双层计量与包装换算（分步演进，先整数换算后小数称重）

为彻底消除“1 箱 = 24 瓶，120 元/箱究竟折合多少一瓶”的批发歧义，在 `WholesaleOffer` 与 `ClearanceLot`（按件模式）引入可选不可变值对象 `PackagingRule`：

```text
PackagingRule {
  baseUnit: String,          // 基础最小物理单位，如 "瓶"、"个"、"双"
  saleUnit: String,          // 销售计价与库存扣减单位，如 "箱"、"包"、"打"
  unitsPerPackage: int       // 固定正整数换算比，如 24（代表 1 箱 = 24 瓶；单层单位时为 1）
}
```

- **第一期（零浮点风险）**：所有加购、库存 `InventoryItem`、订单行 `quantity` 与阶梯阈值均严格以 **`saleUnit`（如“箱”）整数** 作为唯一交易计算基准；服务端统一附带计算参考折合单价（`referenceBaseUnitPriceText = "折合 ¥5.00/瓶"`）与总基础数量（`totalBaseUnits = quantity * unitsPerPackage = 120 瓶`）供三端一致展示，仓库拣货单与发货单同时打印 `5 箱（共 120 瓶）`。
- **第二期（真实称重品类解锁后）**：按 [SDD-015 §2 `MeasurementRule`](SDD-015-综合B2B领域边界与数据迁移-vNext.md) 启用 `0～3` 位十进制字符串小数数量与 `6` 位小数单价。

### 5.2 统一账号多购买用途与消保披露确认留痕

1. **商品销售策略显式标签（服务端派生，支持 `/api/catalog` 下推筛选）**：
   - `supportsSingleUnit`（一件起购）：`CLEARANCE + PIECE` 或 `WHOLESALE + minOrderQty == 1`；
   - `supportsSampleBuy`（支持拿样）：商家为高起批批发商品额外开启可选 `SamplePolicy(sampleUnitPriceCents, maxSampleQty)`，允许新买家先按样品价买 1～N 件验货；
   - `supportsMixedBatch`（支持同店混批）、`supportsInspection`（支持预约现场看货）、`supportsVatSpecialInvoice`（可开增值税专票）。
2. **订单购买用途与瑕疵知情确认快照（`BuyerDeclarationSnapshot`）**：
   - 结算下单支持标记本次采购场景：`PERSONAL_USE`（个人自用）、`STORE_RESTOCK`（个体/门店进货）、`ENTERPRISE_PROCUREMENT`（企业采购）；
   - **清仓与瑕疵商品强制知情确认守卫**：当订单包含成色非全新、带有 `knownDefects` 瑕疵说明或标注“仅供拆件/临期尾货”的商品时，`order.place` 要求请求体携带买家显式勾选的 `disclosureAckDigest`（与当前商品版本披露摘要一致），服务端将其连同确认时间戳一并写入 `trade_order` 审计快照。任何时候平台条款均不得违法排除个人生活消费依法享有的法定权利；而对于已充分明示具体瑕疵并经买家逐项确认的清仓尾货/旧设备，该不可篡改确认记录构成争议仲裁对“已明示瑕疵部分”免责判定的核心合规证据。

---

## 6. 差异化核心模块预留：企业库存处置中心（“我要清仓”委托单，对应路线图 #17）

针对无意长期经营网店的一次性清仓企业（搬迁、关店、设备更新、项目余料），在 `catalog / quotation` 上游新增轻量限界上下文 **`ClearanceConsignment`（清仓处置委托）**：

```mermaid
flowchart TD
    A["处置企业免开店提交 consignment.submit"] --> B["ClearanceConsignment: SUBMITTED（清仓原因/地区/最晚处理日/Excel或实拍清单/搬运责任/期望回款）"]
    B --> C["平台清仓顾问审核与现场/视频初核 consignment.review"]
    C -->|路径 A：契合首期 Mode-A| D["转为平台自营托管/代销 ClearanceLot 上架（公司统一收款、开票与履约结算）"]
    C -->|路径 B：多买家竞价撮合| E["发布至企业处置专场，定向邀请认证采购商看货与在线报价"]
    E --> F["货主确认中标报价 → 自动生成正式受控 ClearanceLot + 锁定买家 Quotation 转单"]
```

- **为什么这个架构最契合当前仓库**：在第一阶段公司缺少外部入驻清仓商家（见 [老板需求确认清单 Q1](../product/01-老板需求确认清单.md)）的情况下，“我要清仓”收集到的企业处置货源可以直接走**路径 A**由平台运营一键转为 `SELF_OPERATED` 清仓批次上架，无需等第三方分账牌照即可立刻跑通高客单价清仓业务！

---

## 7. 增量迁移与实施切片顺序（建议排期）

每个切片均须在独立 Git Worktree 中遵循 `Spotless → OpenAPI 自动重导出 → 生成前端契约 → Maven 全量测试 + ArchUnit + MySQL 8.4 Explain 门禁 → 无头浏览器/小程序验证` 闭环交付：

| 切片编号 | 对应路线图项 | 数据库迁移 | 影响模块 | 前置依赖 |
|---|---|---|---|---|
| **Slice-2A** | `#10` 整批清仓部分折价与定额协商赔偿 | `V2__aftersales_partial_compensation.sql` | `domain(trade/aftersales)`、`case(aftersales/payment/invoice)`、`api`、`infrastructure`、三端售后页 | 第一阶段 P0 全部合入 |
| **Slice-2B** | `#11` 六模式运费与大宗协商运费确认流 | `V3__freight_policy_and_confirmation.sql` | `domain(catalog/wholesale/trade)`、`case(commerce/payment)`、三端商品发布/结算/订单页 | 第一阶段 P0-01 合入 |
| **Slice-2C** | `#12` 商家经营就绪看板与多商家税票/单据闭环 | `V4__merchant_tax_policy_and_invoice_routing.sql` | `domain(merchant/invoice)`、`case(merchant/invoice/catalog)`、`#merchant` 开票台、商品详情/结算税票展示 | 老板拍板开启 Mode-C 入驻直收 |
| **Slice-2D** | `#08 + #16` 双单位包装换算、一件起购/拿样筛选与清仓瑕疵确认留痕 | `V5__packaging_sample_and_disclosure_ack.sql` | `domain(catalog/wholesale/trade)`、`mybatis/catalog/query`、PC 商城与小程序筛选栏及结算页 | 第一阶段 P1-01～03 合入 |
| **Slice-2E** | `#09 + #13 + #14 + #15` 订阅通知、批量导品、常购复购与微信分享 | `V6__wechat_subscription_and_frequent_items.sql`（或纯投影） | `infrastructure(wechat)`、`case(catalog/operations)`、`#merchant` 导品台、小程序分享与常购页 | 正式小程序 AppID 就绪 |
| **Slice-3A** | `#17 + #22` 企业库存处置中心（“我要清仓”）与看货验收证据链 | `V7__clearance_consignment_and_inspection.sql` | 新增 `consignment` 子域包、三端“我要清仓”向导与平台处置撮合台 | 第一阶段自营试点跑通 |
