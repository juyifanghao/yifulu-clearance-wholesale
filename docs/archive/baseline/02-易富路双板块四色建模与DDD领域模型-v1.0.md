> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../README.md)。

# 易富路独立交易平台｜四色建模（事件风暴）与 DDD 领域模型 v1.0

> **状态**：业务/架构评审稿（非代码实现完成声明）　**日期**：2026-11-15　**上游**：`01-易富路双板块产品PRD-v1.0.md`。
>
> **目标**：先把“企业清仓”“批发市场”真实业务通过事件风暴串起来，再从命令、领域事件、业务规则中识别聚合、状态机、限界上下文和 Case。不能为迁就旧版 `PurchaseOrderAggregate` 而倒推需求。
>
> **方法说明**：采用小傅哥公开的“四色建模/事件风暴”习惯表达。其图例实际上使用**六种颜色**：蓝=决策命令，黄=领域事件，红=业务流程/规则，棕=领域对象，绿=只读模型，粉=外部系统。原方法说明：https://bugstack.cn/md/road-map/ddd-guide-02.html 。这里的命令/聚合/事件是**设计提案**，不是现有 v1.7 已存在的类。

## 1. 模型边界与统一语言

### 1.1 已确定的系统结构

```mermaid
flowchart TB
  OLD["原易富路微信小程序：只提供两个跳转入口"]
  APP["新独立微信小程序：清仓 + 批发买家端"]
  API["新交易平台 API / 身份边界"]
  M["新商家 Web 端"]
  A["新平台管理 Web 端"]
  CORE["新交易业务后端：DDD 模块化单体"]
  DB[("独立业务数据库")]
  WX["微信登录/微信支付（外部）"]
  OLD -->|跨小程序跳转| APP
  APP --> API
  M --> API
  A --> API
  API --> CORE
  CORE --> DB
  CORE <-->|适配器| WX
  WMS["现有 WMS / 本地生活系统（独立）"]
  classDef core fill:#EFF6FF,stroke:#2563EB,color:#1D4ED8
  classDef ext fill:#FCE7F3,stroke:#DB2777,color:#831843
  class APP,API,M,A,CORE core
  class WX,WMS ext
```

- `原易富路 → 新小程序` 是导航关系，不是默认单点登录或业务数据库关系。
- 新系统**本身**实现买家登录、卖家入驻、订单交易、支付、商品、库存等完整能力。
- `WMS` 与新系统同级但不形成首期调用链；`AlibabaGateway` 可保留为未来的可选 Adapter。

### 1.2 五组必须严格区分的概念

| 需要区分 | 本模型的定义 | 如果混为一谈会出现的问题 |
|---|---|---|
| `User` vs `Merchant` | User 是自然人账户，Merchant 是在平台经营、作为卖方负责交易的主体；User 可以是 Merchant 成员 | 普通用户无法买；同一个人不能同时购买和经营 |
| `Merchant` vs `Supplier` | Merchant 对买家销售；Supplier 是对平台/商家供货的上游关系（如以后自营采购） | 误把供应商采购单当作买家交易订单 |
| `ClearanceLot` vs `WholesaleSKU` | 清仓 lot 是可封存、一次性或按件出售的资产批次；WholesaleSKU 是可持续补货的销售规格 | 清仓整批会被当作 SKU 单件扣数；混批价错算 |
| `Quote` vs `TradeOrder` | 报价是有条件的价格承诺；订单是买卖双方成交快照 | 接受报价被误当作已付款/已锁货 |
| `Order` vs `PaymentOrder` | 订单规定双方交易义务；支付单是某一支付渠道的资金指令 | 支付回调重复造成重复成交或重复退款 |

### 1.3 模型约束总览

- 任意普通用户可以浏览和购买符合公开资格的清仓与批发商品；**不要求企业认证才可下单**。
- 只有获得对应品类经营权限的商家可以发布商品；平台审核后才能对公众可售。
- 清仓允许 `PIECE` 与 `TAKE_ALL`；交易数量策略与是否可议价是**正交维度**。
- 批发规则属于 SKU Offer 与商家混批规则，不允许前端以自己传入的折扣或总价覆盖。
- 首期一个 `TradeOrder` 关联一个卖方 Merchant，来自两个板块的订单属于同一交易内核但执行不同校验器。
- 一笔实际资金支付必须明确收款商户与对应支付平台授权；资金流未批准之前不能模拟“平台代收 + 自动分账”。

## 2. 四色建模图例

| 类别 | 颜色 | 定义 | 命名建议 |
|---|---|---|---|
| 蓝：决策命令 | <span style="color:#2563EB">■ 蓝</span> | 人或系统主动发起的改变状态的意图 | `SubmitMerchantApplication`、`ReserveClearanceLot` |
| 黄：领域事件 | <span style="color:#D97706">■ 黄</span> | 业务已发生、过去时态、不可当命令 | `MerchantApproved`、`TradeOrderCreated` |
| 红：业务规则/过程 | <span style="color:#DC2626">■ 红</span> | 命令与事件间的条件、政策、审核、事务过程 | 起批量、整批独占、价格策略、支付验签 |
| 棕：领域对象 | <span style="color:#92400E">■ 棕</span> | 拥有不变量的聚合、实体、值对象 | `ClearanceLot`、`TradeOrder` |
| 绿：只读模型 | <span style="color:#16A34A">■ 绿</span> | 面向 UI 的查询投影，不承担写操作 | 商品详情、订单详情、商家商品列表 |
| 粉：外部系统 | <span style="color:#DB2777">■ 粉</span> | 系统以外的依赖或提供结果的能力 | 微信支付、微信身份、原易富路导航 |

**画图规则**：颜色表示事件风暴中的角色，并不代表系统是否已经开发；一个命令可以被多条策略拒绝，一个事件可以触发一个或多个只读投影/异步流程，但跨聚合写入须明示事务边界与一致性策略。

## 3. 商家入驻、清仓/批发发布与平台审核（流程一）

**图：01-商家准入与商品审核**（可编辑）

```mermaid
flowchart TB
  A["提交入驻资料"]
  M["Merchant 商家聚合"]
  P["资质必填/主体去重/风险准入"]
  E1["MerchantApplicationSubmitted"]
  B["平台审核商家"]
  P2["审核人权限/证照合规"]
  E2["MerchantApproved"]
  ER["MerchantRejected"]
  R["商家经营权限视图"]
  C["创建清仓发布"]
  L["ClearanceListing + Lot"]
  P3["瑕疵披露/整批规则/权属承诺"]
  E3["ClearanceListingSubmitted"]
  D["创建批发商品"]
  W["WholesaleProduct + Offer"]
  P4["起批量/阶梯价/类目准入"]
  E4["WholesaleOfferSubmitted"]
  F["审核发布信息"]
  P5["审核前不可售/版本锁定"]
  E5["ListingPublished"]
  EJ["ListingRejected"]
  CATA["公开商品目录视图"]
  A --> M
  M --> P
  P --> E1
  E1 --> B
  B --> P2
  P2 --> E2
  P2 --> ER
  E2 --> R
  R --> C
  C --> L
  L --> P3
  P3 --> E3
  R --> D
  D --> W
  W --> P4
  P4 --> E4
  E3 --> F
  E4 --> F
  F --> P5
  P5 --> E5
  P5 --> EJ
  E5 --> CATA
  classDef cmd fill:#DBEAFE,stroke:#2563EB,stroke-width:1.5px,color:#1E3A8A
  classDef event fill:#FEF3C7,stroke:#D97706,stroke-width:1.5px,color:#78350F
  classDef policy fill:#FEE2E2,stroke:#DC2626,stroke-width:1.5px,color:#7F1D1D
  classDef aggregate fill:#EED8C9,stroke:#92400E,stroke-width:1.5px,color:#78350F
  classDef read fill:#DCFCE7,stroke:#16A34A,stroke-width:1.5px,color:#14532D
  classDef external fill:#FCE7F3,stroke:#DB2777,stroke-width:1.5px,color:#831843
  class A,B,C,D,F cmd
  class E1,E2,ER,E3,E4,E5,EJ event
  class P,P2,P3,P4,P5 policy
  class M,L,W aggregate
  class R,CATA read
```

[查看 SVG 预览](diagrams/01-商家准入与商品审核.svg) · [查看 PNG 预览](diagrams/01-商家准入与商品审核.png) · [单独下载 Mermaid 源码](diagrams/01-商家准入与商品审核.mmd)

### 3.1 命令—规则—事件

| 步骤 | 决策命令（蓝） | 聚合/对象（棕） | 业务政策（红） | 领域事件（黄） | 查询/外部 |
|---|---|---|---|---|---|
| M01 | `SubmitMerchantApplication` | `MerchantApplication` | 资质材料、主体去重、经营类目 | `MerchantApplicationSubmitted` | 入驻进度读模型 |
| M02 | `ReviewMerchantApplication` | `Merchant` | 平台审核权限、资质有效性、风险限制 | `MerchantApproved` 或 `MerchantRejected` | 商家权限视图 |
| M03 | `CreateClearanceListing` | `ClearanceListing` + `ClearanceLot` | 资产明细、权属与成色披露、销售方式 | `ClearanceListingSubmitted` | 商家清仓商品列表 |
| M04 | `CreateWholesaleOffer` | `WholesaleProduct` + `WholesaleOffer` | SPU/SKU、阶梯价、起批量/购买倍数 | `WholesaleOfferSubmitted` | 商家批发商品列表 |
| M05 | `ReviewListing` | 发布审核聚合 | 品类/图片/描述审核、变更版本 | `ListingPublished` 或 `ListingRejected` | 公共清仓/批发商品检索 |
| M06 | `SuspendMerchant` | `Merchant` | 平台审核/风控权限、原因记录 | `MerchantSuspended` | 禁新交易，存量订单仍需服务 |

**聚合边界**：商家审核不等于商品审核。商家 `ACTIVE` 只能代表可提交商品；商品必须各自 `PUBLISHED` 才能被购买。商家冻结后商品可从公开交易入口下架，但存量支付、发货、退款不能删除。

## 4. 企业清仓四色建模（流程二）

**图：02-企业清仓按件整批议价**（可编辑）

```mermaid
flowchart TB
  L["可售清仓详情/批次快照"]
  Q["发起清仓询价（可选）"]
  QR["ClearanceQuoteRequested"]
  QA["Quotation 报价聚合"]
  ISSUE["商家提交报价"]
  QP["买家绑定/报价期限/金额校验"]
  QI["ClearanceQuoteIssued"]
  ACCEPT["买家接受报价"]
  QE["ClearanceQuoteAccepted"]
  BUY["提交清仓购买请求"]
  LOT["ClearanceLot 批次聚合"]
  S["校验发布/报价/成色披露"]
  MODE["规则：PIECE 或 TAKE_ALL"]
  INV["StockReservation 库存预占"]
  LOCK["事务内原子预占：整批独占/按件扣量"]
  E1["ClearanceStockReserved"]
  O["TradeOrder 交易订单"]
  E2["TradeOrderCreated"]
  FAIL["ClearancePurchaseRejected"]
  R["清仓订单详情视图"]
  L --> BUY
  L --> Q
  Q --> QA
  QA --> QR
  QR --> ISSUE
  ISSUE --> QP
  QP --> QI
  QI --> ACCEPT
  ACCEPT --> QE
  QE --> BUY
  BUY --> LOT
  LOT --> S
  S --> MODE
  MODE --> INV
  INV --> LOCK
  LOCK --> E1
  E1 --> O
  O --> E2
  E2 --> R
  S --> FAIL
  LOCK --> FAIL
  classDef cmd fill:#DBEAFE,stroke:#2563EB,stroke-width:1.5px,color:#1E3A8A
  classDef event fill:#FEF3C7,stroke:#D97706,stroke-width:1.5px,color:#78350F
  classDef policy fill:#FEE2E2,stroke:#DC2626,stroke-width:1.5px,color:#7F1D1D
  classDef aggregate fill:#EED8C9,stroke:#92400E,stroke-width:1.5px,color:#78350F
  classDef read fill:#DCFCE7,stroke:#16A34A,stroke-width:1.5px,color:#14532D
  classDef external fill:#FCE7F3,stroke:#DB2777,stroke-width:1.5px,color:#831843
  class Q,ISSUE,ACCEPT,BUY cmd
  class QR,QI,QE,E1,E2,FAIL event
  class QP,S,MODE,LOCK policy
  class QA,LOT,INV,O aggregate
  class L,R read
```

[查看 SVG 预览](diagrams/02-企业清仓按件整批议价.svg) · [查看 PNG 预览](diagrams/02-企业清仓按件整批议价.png) · [单独下载 Mermaid 源码](diagrams/02-企业清仓按件整批议价.mmd)

### 4.1 主流程

1. 商家创建 `ClearanceListing`，在 `ClearanceLot` 中列明资产组成、库存、出售方式（`PIECE`/`TAKE_ALL`）、售价/整批价、瑕疵和交付方式。
2. 平台审核通过，生成 `ClearanceListingPublished`，更新公共清仓商品读模型。
3. 买家查看详情：可直接购买；如卖家允许，也可以询价、接受有效报价后购买。报价接受**不自动锁货**。
4. 买家 `PlaceClearanceOrder` → 校验身份、发布状态、lot 版本、销售方式、报价归属与过期时间、地址/自提条件。
5. `ReserveClearanceLot`：
   - `PIECE`：原子预占合法件数；
   - `TAKE_ALL`：以整个 lot 的当前可售组成做不可拆分原子预占；同一 lot 同时最多一个有效整批预占；整批金额为 lot 总价。
6. 预占成功 `ClearanceStockReserved` → `TradeOrderCreated`（待付款）；失败 `OutOfStock/QuoteExpired/PriceChanged` 等返回可解释冲突，不能先记成功订单再漏扣库存。
7. 后续付款、交付、售后走公共交易链路（第 6 节）。

### 4.2 清仓命令与事件表

| ID | 蓝色命令 | 棕色聚合 | 红色不变量/决策 | 黄色结果事件 | 失败情形 |
|---|---|---|---|---|---|
| C01 | `CreateClearanceLot` | `ClearanceLot` | 数量正值、资产行一致、权属承诺 | `ClearanceLotCreated` | 缺少清单、单位非法 |
| C02 | `PublishClearanceListing` | `ClearanceListing` | 商家及商品审核通过才公开在售 | `ClearanceListingPublished` | 主体冻结、资质过期 |
| C03 | `RequestClearanceQuote` | `Quotation` | 买家身份、在售状态、允许议价 | `ClearanceQuoteRequested` | 禁止议价或下架 |
| C04 | `IssueClearanceQuote` | `Quotation` | 卖方授权、报价金额合法、截止时间 | `ClearanceQuoteIssued` | 卖家越权、非法金额 |
| C05 | `AcceptClearanceQuote` | `Quotation` | 仅指定买家、尚未过期 | `ClearanceQuoteAccepted` | 重复接受/他人报价 |
| C06 | `PlaceClearanceOrder` | `TradeOrder` | 根据 lot 售卖模式、服务端价格与库存 | `TradeOrderCreated` | 价变、停售、库存不足 |
| C07 | `ReserveClearanceLot` | `StockReservation`/`ClearanceLot` | 原子独占、快照锁定、版本检查 | `ClearanceStockReserved` | 并发被另一订单占用 |
| C08 | `ReleaseClearanceReservation` | `StockReservation` | 仅待付已取消/超时可释放，同一锁仅释放一次 | `ClearanceStockReleased` | 重复释放、付款确认中 |
| C09 | `ChangeClearanceListing` | `ClearanceListing` | 已售/已占用部分不可被破坏性修改 | `ClearanceListingChanged` | 违规改变整批组成 |
| C10 | `ReserveViewingAppointment` | 看货预约对象（可选） | 不自动锁货、不支付、不泄露联系方式 | `ViewingAppointmentRequested` | 无效时间/已下架 |

### 4.3 清仓批次不变量（Invariant）

- `lotId` 在同一时刻至多一个有效 `TAKE_ALL` 预占；整批交易的业务单位是 lot，而非把所有组成行当独立 SKU 下单。
- `available = total - confirmedSold - activeReserved - lockedForOtherReasons`（可进一步细分损耗/冻结）；**同一物理资产不可双重上架**。
- `TAKE_ALL` 成交记录必须固化 `assetCompositionSnapshot、lotVersion、disclosureVersion、lotTotalPrice`。
- `PIECE` 可设置 SKU/单项出售单位，但如果混合批次内部资产有异构构成，必须明确可拆售的具体资产行，不允许用一个总数量掩盖组成。
- 价格快照来自服务端在售价格或者指定买家的有效报价；不能由前端传 `price=0` 并创建已确认交易。
- 单个询价不自动改变库存；报价接受仍然需要独立结算和库存校验。
- 已有有效订单的相关披露、成色照片、议价记录不能被卖家修改后覆盖历史证据。

### 4.4 清仓建议状态机

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> PENDING_REVIEW: 提交审核
  PENDING_REVIEW --> PUBLISHED: 审核通过
  PENDING_REVIEW --> REJECTED: 驳回
  REJECTED --> DRAFT: 修改
  PUBLISHED --> SUSPENDED: 平台冻结/商家下架
  SUSPENDED --> PUBLISHED: 重新审批/上架
  PUBLISHED --> RESERVED: 整批或全部可售量被预占
  RESERVED --> PUBLISHED: 预占失效且仍可售
  RESERVED --> SOLD_OUT: 有效成交完成占用
  PUBLISHED --> SOLD_OUT: 可售量归零
  PUBLISHED --> EXPIRED: 发布到期
  SOLD_OUT --> [*]
  EXPIRED --> [*]
```

> 注意：`PIECE` 模式会多笔部分预占，因此 `listingStatus` 可能仍为 PUBLISHED；实际精确库存状态必须查询 lot/inventory 台账，**不能仅以 `RESERVED` 单一枚举表达全部库存占用**。上述图是发布可售视图的简化状态机，库存聚合另有独立状态。

## 5. 批发市场四色建模（流程三）

**图：03-批发市场进货车下单**（可编辑）

```mermaid
flowchart TB
  P["批发商品/SKU/价格只读视图"]
  ADD["添加或修改进货车"]
  CART["Cart 进货车聚合"]
  S1["商家/商品归属与数量合法性"]
  CE["CartUpdated"]
  CHECK["确认单商家结算"]
  OFFER["WholesaleOffer + PricePolicy"]
  PRICE["起批量/倍数/混批/阶梯价"]
  E1["CheckoutPriceQuoted"]
  STOCK["InventoryReservation"]
  P2["版本/库存/预占/幂等"]
  E2["WholesaleStockReserved"]
  ORDER["TradeOrder 交易订单"]
  E3["TradeOrderCreated"]
  ERR["商品失效/凑单不足/变价确认"]
  R["订单确认/金额快照只读视图"]
  P --> ADD
  ADD --> CART
  CART --> S1
  S1 --> CE
  CE --> CHECK
  CHECK --> OFFER
  OFFER --> PRICE
  PRICE --> E1
  E1 --> STOCK
  STOCK --> P2
  P2 --> E2
  E2 --> ORDER
  ORDER --> E3
  E3 --> R
  PRICE --> ERR
  P2 --> ERR
  classDef cmd fill:#DBEAFE,stroke:#2563EB,stroke-width:1.5px,color:#1E3A8A
  classDef event fill:#FEF3C7,stroke:#D97706,stroke-width:1.5px,color:#78350F
  classDef policy fill:#FEE2E2,stroke:#DC2626,stroke-width:1.5px,color:#7F1D1D
  classDef aggregate fill:#EED8C9,stroke:#92400E,stroke-width:1.5px,color:#78350F
  classDef read fill:#DCFCE7,stroke:#16A34A,stroke-width:1.5px,color:#14532D
  classDef external fill:#FCE7F3,stroke:#DB2777,stroke-width:1.5px,color:#831843
  class ADD,CHECK cmd
  class CE,E1,E2,E3,ERR event
  class S1,PRICE,P2 policy
  class CART,OFFER,STOCK,ORDER aggregate
  class P,R read
```

[查看 SVG 预览](diagrams/03-批发市场进货车下单.svg) · [查看 PNG 预览](diagrams/03-批发市场进货车下单.png) · [单独下载 Mermaid 源码](diagrams/03-批发市场进货车下单.mmd)

### 5.1 主流程

1. 商家发布 `WholesaleProduct`、SKU 与 `WholesaleOffer`，配置每个 SKU 的起批量、步进、价格阶梯、供货库存；如启用同商家混批，明确混批分组和豁免规则。
2. 平台审核发布，买家在新小程序查看商品及价规。
3. 买家在 `Cart` 中增减 SKU，服务端持久化并按商家分组；加车不预占库存，也不承诺价格永久有效。
4. 结算时，服务端读取最新 Offer、商家状态、价格和库存，执行 `PriceWholesaleCheckout`，不合法则回显“数量不足/未达起批/已变价”。
5. 每个商家形成一个 `TradeOrder`，在事务中预占 SKU 库存并保存订单价格/运费快照；不同商家不默认合并收银。
6. 进入公共支付、发货、收货、售后链路。

### 5.2 批发命令—事件目录

| ID | 命令（蓝） | 聚合（棕） | 规则（红） | 事件（黄） |
|---|---|---|---|---|
| W01 | `CreateWholesaleProduct` | `WholesaleProduct` | 有效商家、类目、规格合法 | `WholesaleProductCreated` |
| W02 | `PublishWholesaleOffer` | `WholesaleOffer` | 正常商家、SKU、阶梯单调不交叉 | `WholesaleOfferPublished` |
| W03 | `UpdateWholesaleStock` | `Inventory` | 不允许以手工调整抹掉已预占数；留存调整原因 | `WholesaleStockAdjusted` |
| W04 | `AddCartItem` | `Cart` | 登录用户、店铺、SKU、数量合法 | `CartItemAdded` |
| W05 | `ChangeCartQuantity` | `Cart` | 并发版本和数量校验，不承诺库存 | `CartItemQuantityChanged` |
| W06 | `PreviewWholesaleCheckout` | Pricing 领域服务（只读行为） | 起批量、步进、阶梯价、混批资格、运费 | `CheckoutPriceQuoted`（可作为短期报价事实） |
| W07 | `PlaceWholesaleOrder` | `TradeOrder` | 重新校验商品/价规/卖家/买家/收货地址 | `TradeOrderCreated` |
| W08 | `ReserveWholesaleStock` | `StockReservation` | 库存原子预占、订单幂等 | `WholesaleStockReserved` |
| W09 | `ReleaseWholesaleStock` | `StockReservation` | 订单取消/超时，无重复释放 | `WholesaleStockReleased` |
| W10 | `UnpublishWholesaleOffer` | `WholesaleOffer` | 停售新单，但存量订单履约继续 | `WholesaleOfferUnpublished` |

### 5.3 定价约束与示例

**普通 SKU 基础规则**：`qty >= minOrderQty` 且 `(qty - minOrderQty) % purchaseStep == 0`。例：起批 20、步进 10，则 20、30、40 合法，25 不合法。

**阶梯价**（示例业务规则，非商家真实报价）：

| SKU 数量区间 | 每件成交价（示例） |
|---|---:|
| 20–49 件 | 10.00 元 |
| 50–99 件 | 9.50 元 |
| ≥100 件 | 9.00 元 |

单 SKU 49 件与 50 件分别采用不同档位；计算基于**该 SKU 当前采购数量**，不自动把多个 SKU 的数量混成一个 SKU 的阶梯价。

**混批例**：商家要求“同一 mixedBatchGroup 下 SKU A + SKU B 总件数≥30”，不等价于自动豁免 SKU 的最低购买量与步进。混批规则需要声明究竟是“组合金额门槛”“组合数量门槛”还是“豁免每 SKU 起批门槛”，并在服务端执行。

### 5.4 批发出价与购物车不变量

- `CartItem` 由用户和商家及 SKU 组合唯一，加入购物车只保存意图，**不减实际可售库存**。
- 结算重新校验 `merchantActive + offerPublished + SKUActive + pricePolicyVersion + minQty/step + mixedBatchEligibility + availableQty`。
- 结算价格来自 `WholesaleOffer/PricePolicy` 服务端裁决；每次变价都要展示差异并获得重新确认。
- 一个商家一张订单；一个订单可包含多个 SKU。运费、促销抵扣与价规必须有唯一快照算法，不能让同一种金额被双重折扣。
- 不同商家不得读取其他商家的后台商品、价格政策（非公开部分）、库存操作与订单明细。

## 6. 支付、发货、自提、售后公共四色建模（流程四）

**图：04-支付履约售后公共链路**（可编辑）

```mermaid
flowchart TB
  O["待付款订单视图"]
  PAY["发起付款"]
  PO["PaymentOrder 支付指令"]
  CHECK["支付金额/商户号/有效期校验"]
  WX["微信支付或银行人工核验"]
  CB["接收已验证付款事实"]
  OK["签名/金额/交易号/去重"]
  EP["PaymentConfirmed"]
  TO["TradeOrder 订单聚合"]
  E2["OrderPaid"]
  SHIP["商家发货或自提核销"]
  FUL["Fulfillment 履约聚合"]
  SR["授权/数量/核销码唯一性"]
  E3["GoodsShipped / GoodsHandedOver"]
  GET["买家确认收到货"]
  E4["GoodsReceived"]
  REF["提交售后申请（可选）"]
  AF["AfterSalesCase 售后聚合"]
  ARP["证据/可退金额/退款审批"]
  E5["AfterSalesApproved"]
  RF["支付渠道退款或银行核验"]
  E6["RefundConfirmed"]
  READ["订单/退款追踪视图"]
  O --> PAY
  PAY --> PO
  PO --> CHECK
  CHECK --> WX
  WX --> CB
  CB --> OK
  OK --> EP
  EP --> TO
  TO --> E2
  E2 --> SHIP
  SHIP --> FUL
  FUL --> SR
  SR --> E3
  E3 --> GET
  GET --> E4
  E4 --> READ
  E2 --> REF
  E4 --> REF
  REF --> AF
  AF --> ARP
  ARP --> E5
  E5 --> RF
  RF --> E6
  E6 --> READ
  classDef cmd fill:#DBEAFE,stroke:#2563EB,stroke-width:1.5px,color:#1E3A8A
  classDef event fill:#FEF3C7,stroke:#D97706,stroke-width:1.5px,color:#78350F
  classDef policy fill:#FEE2E2,stroke:#DC2626,stroke-width:1.5px,color:#7F1D1D
  classDef aggregate fill:#EED8C9,stroke:#92400E,stroke-width:1.5px,color:#78350F
  classDef read fill:#DCFCE7,stroke:#16A34A,stroke-width:1.5px,color:#14532D
  classDef external fill:#FCE7F3,stroke:#DB2777,stroke-width:1.5px,color:#831843
  class PAY,CB,SHIP,GET,REF cmd
  class EP,E2,E3,E4,E5,E6 event
  class CHECK,OK,SR,ARP policy
  class PO,TO,FUL,AF aggregate
  class O,READ read
  class WX,RF external
```

[查看 SVG 预览](diagrams/04-支付履约售后公共链路.svg) · [查看 PNG 预览](diagrams/04-支付履约售后公共链路.png) · [单独下载 Mermaid 源码](diagrams/04-支付履约售后公共链路.mmd)

### 6.1 核心事件链

`TradeOrderCreated` → `PaymentOrderCreated` → [微信支付签名回调/银行人工核验] → `PaymentConfirmed` → `OrderPaid` → `GoodsShipped / GoodsHandedOver` → `GoodsReceived` → `OrderCompleted`。如售后：`AfterSalesOpened` → `AfterSalesApproved` → `RefundRequested` → [支付通道确认/银行退款核验] → `RefundConfirmed` → `AfterSalesClosed`。

### 6.2 公共命令—事件表

| ID | 决策命令 | 聚合 | 核心规则 | 领域事件/外部 |
|---|---|---|---|---|
| T01 | `CreateTradeOrder` | `TradeOrder` | 买家登录、单卖方、场景价规和库存预占 | `TradeOrderCreated` |
| T02 | `CreatePaymentOrder` | `PaymentOrder` | 合法收款主体、订单待付、金额一致 | `PaymentOrderCreated` |
| T03 | `InitiateWechatPay` | `PaymentOrder` | AppID/MchID 绑定与通道授权 | 外部微信支付 |
| T04 | `HandlePaymentNotification` | `PaymentOrder` | 验签/金额/商户/交易号/幂等，迟到回调冲突处理 | `PaymentConfirmed` 或 `PaymentExceptionDetected` |
| T05 | `SubmitBankTransferVoucher` | `PaymentVoucher` | 文件/付款引用/授权；上传≠付款成功 | `VoucherSubmitted` |
| T06 | `ConfirmBankTransferReceipt` | `PaymentOrder` | 财务权限+核对真实银行流水 | `PaymentConfirmed` 或 `VoucherRejected` |
| T07 | `CancelTradeOrder` | `TradeOrder` | 付款/预占状态与超时规则 | `OrderCancelled`, `StockReleased` |
| T08 | `ShipTradeOrder` | `Fulfillment` | 本商家权限、发货数量不超可发数 | `GoodsShipped` |
| T09 | `VerifyPickupCode` | `Fulfillment` | 一次性、时间/地点/订单状态校验 | `GoodsHandedOver` |
| T10 | `ConfirmReceipt` | `Fulfillment` | 仅买家/授权收货者、累计数量幂等 | `GoodsReceived` |
| T11 | `OpenAfterSalesCase` | `AfterSalesCase` | 售后资格、数量/金额、材料、规则 | `AfterSalesOpened` |
| T12 | `ApproveAfterSalesCase` | `AfterSalesCase` | 商家/平台审批权限、理由、金额上限 | `AfterSalesApproved` |
| T13 | `RequestRefund` | `RefundOrder` | 对应已收款事实、余额可退、唯一请求键 | `RefundRequested` |
| T14 | `HandleRefundNotification` | `RefundOrder` | 通道响应可信、验签/查单、幂等 | `RefundConfirmed` 或 `RefundFailed` |
| T15 | `OpenTradeDispute` | `Dispute` | 证据快照、平台审核权限 | `TradeDisputeOpened` |
| T16 | `ReconcilePaymentLedger` | `ReconciliationRun` | 订单/微信/银行/退款流水差异核查 | `ReconciliationMismatchDetected` 或 `ReconciliationPassed` |

### 6.3 关键状态机

**订单可见主状态（示意，实际支付与履约须分别建子状态）**

```mermaid
stateDiagram-v2
  [*] --> PENDING_PAYMENT: 创建订单与占用库存
  PENDING_PAYMENT --> PAID: 真实支付确认
  PENDING_PAYMENT --> CANCELLED: 超时/主动取消并释放
  PAID --> TO_FULFILL: 确认履约
  TO_FULFILL --> PARTIALLY_FULFILLED: 部分发货
  PARTIALLY_FULFILLED --> FULFILLED: 全量发货
  TO_FULFILL --> FULFILLED: 一次发货/自提交接
  FULFILLED --> RECEIVED: 买家收货或已完成交付确认
  RECEIVED --> COMPLETED: 结单
  PAID --> AFTER_SALES: 满足售后条件
  TO_FULFILL --> AFTER_SALES: 满足售后条件
  RECEIVED --> AFTER_SALES: 满足售后条件
  AFTER_SALES --> COMPLETED: 处理完毕或关闭
  CANCELLED --> [*]
  COMPLETED --> [*]
```

**库存预占状态**

```mermaid
stateDiagram-v2
  [*] --> RESERVED
  RESERVED --> CONFIRMED: 有效支付/成交确认
  RESERVED --> RELEASED: 取消/超时且未付款
  RESERVED --> EXCEPTION: 迟到支付/乱序事实/对账差异
  EXCEPTION --> CONFIRMED: 人工核实且库存可用
  EXCEPTION --> RELEASED: 已退款/释放处理完成
  CONFIRMED --> [*]
  RELEASED --> [*]
```

**支付状态**

```mermaid
stateDiagram-v2
  [*] --> INITIATED
  INITIATED --> PENDING: 微信预支付/等待银行转账
  PENDING --> SUCCEEDED: 验签回调或真实到账核验
  PENDING --> CLOSED: 关闭且确认未支付
  PENDING --> EXCEPTION: 不一致/超时争议
  EXCEPTION --> SUCCEEDED: 查单确认确实付款
  EXCEPTION --> CLOSED: 查单确认未付款且关闭
  SUCCEEDED --> PARTIALLY_REFUNDED: 部分退款成功
  SUCCEEDED --> REFUNDED: 全部退款成功
  PARTIALLY_REFUNDED --> REFUNDED: 余款退款成功
```

**售后状态**

```mermaid
stateDiagram-v2
  [*] --> APPLIED
  APPLIED --> REVIEWING: 商家受理
  REVIEWING --> REJECTED: 有依据驳回
  REVIEWING --> APPROVED: 退款/退货处理批准
  REJECTED --> DISPUTED: 买家提出平台申诉
  DISPUTED --> APPROVED: 平台支持买家
  DISPUTED --> CLOSED: 平台结案
  APPROVED --> REFUNDING: 向真实通道发起退款
  REFUNDING --> REFUNDED: 通道确认
  REFUNDING --> REFUND_EXCEPTION: 通道异常待补偿
  REFUND_EXCEPTION --> REFUNDING: 查单/有界重试
  REFUNDED --> CLOSED: 售后关闭
  CLOSED --> [*]
```

> **重要限制**：真实资金通道是否可用，取决于审核通过的微信支付商户模式和账户授权。线下银行水单只是待核验事件，不是 `PaymentConfirmed`。

### 6.4 跨聚合事务与失败恢复

| 场景 | 强一致范围 | 跨服务/异步方式 | 必须保护的规则 |
|---|---|---|---|
| 下单 + 锁货 | 新交易单与库存预占同数据库事务，或显式 Saga（首期建议前者） | 订单创建后 Outbox | 不得产生无库存且对外显示成功的待付款订单 |
| 支付通知 | 验证后更新 PaymentOrder 与 TradeOrder 相关本地记录 | Outbox 更新订单/通知 | 同外部交易只一次入账；不倒退状态 |
| 订单超时取消 | 订单关闭 + 预占释放 | 延迟任务重试、支付关单/查单 | 先确认支付事实，处理迟到回调 |
| 发货/自提 | Fulfillment/Shipment 事实入库 | 物流通知可异步 | 不超发、不重复核销 |
| 退款 | 售后批准 → 退款意图持久化 | 外部退款异步，查单/补偿 | 批准不等于退款成功，退款不得超额 |
| 对账 | 系统内部账本快照 | 微信/银行文件/接口核对 | 差异生成待办，可人工介入 |

## 7. 限界上下文及上下文地图

### 7.1 Context Map

```mermaid
flowchart TB
  subgraph Foundation["平台基础域"]
    ID["Identity 用户与会话"]
    MER["Merchant 商家与经营权限"]
    OPS["PlatformOps 审核/风控/审计"]
  end
  subgraph Core["核心销售域"]
    CL["Clearance 清仓发布/批次"]
    WH["Wholesale 批发商品/报价"]
    PR["Pricing 定价与报价"]
    CA["Cart 进货车"]
  end
  subgraph Trading["共享交易域"]
    CO["Checkout 成交校验"]
    IN["Inventory 库存及锁货"]
    ORD["TradeOrder 交易订单"]
    PAY["Payment 支付与退款"]
    FU["Fulfillment 履约"]
    AS["AfterSales 售后/纠纷"]
    REC["Reconciliation 对账"]
  end
  ID --> CO
  MER --> CL
  MER --> WH
  OPS --> MER
  OPS --> CL
  OPS --> WH
  CL --> CO
  WH --> PR
  PR --> CO
  CA --> CO
  CO --> IN
  CO --> ORD
  ORD --> PAY
  ORD --> FU
  ORD --> AS
  PAY --> REC
  AS --> REC
  classDef b fill:#EFF6FF,stroke:#2563EB,color:#1E3A8A
  class CL,WH,CO,IN,ORD b
```

**箭头表示用例层的事实查询、政策调用或事件依赖方向，不代表可跨上下文直接引用对方 JPA/PO/DAO 或跨库任意更新。** `Checkout` 是跨聚合应用服务/领域策略编排，不必一定做成独立微服务。

### 7.2 上下文职责表

| Context | 核心聚合/模型 | 管理的数据所有权 | 不应该承担 |
|---|---|---|---|
| Identity | `UserAccount`, `Session` | 新小程序用户、OpenID 映射、会话与权限 | 商品价格/订单状态 |
| Merchant | `Merchant`, `MerchantApplication`, `Storefront` | 商家资质、经营资格、成员与权限 | 买家采购组织强制身份 |
| Clearance | `ClearanceListing`, `ClearanceLot`, `AssetItem` | 清仓发布、资产清单、披露与销售模式 | 微信实际支付流水 |
| Wholesale | `WholesaleProduct`, `WholesaleOffer` | SPU/SKU、商家供货规则、混批归属 | 商家资金余额 |
| Pricing | `PricePolicy`, `Quotation` | SKU 阶梯价、报价有效性、报价快照 | 直接扣库存 |
| Cart | `Cart`, `CartItem` | 买家暂存意图与商家分组 | 扣减真实库存、支付账本 |
| Checkout | `CheckoutPolicy` / `PlaceOrderCase` | 交易场景选择、规则调用与快照生成 | 成为第二套订单仓储 |
| Inventory | `InventoryItem`, `StockReservation` | 现货、整批锁、库存流水/版本 | 支付通道状态 |
| TradeOrder | `TradeOrder`, `OrderLine` | 成交合同快照、主订单状态 | 直接修改商家资质或外部账单 |
| Payment | `PaymentOrder`, `PaymentTransaction`, `RefundOrder`, `PaymentVoucher` | 支付意图、支付渠道回执、退款事实 | 把图片凭证自动认定到账 |
| Fulfillment | `Shipment`, `PickupHandover`, `Receipt` | 发货、自提核销和收货证据 | 更新商品初始报价 |
| AfterSales | `AfterSalesCase`, `TradeDispute` | 售后请求、证据、责任审核与处理过程 | 未经真实付款确认自行生成已退款事实 |
| Reconciliation | `ReconciliationRun`, `SettlementView` | 差异报告、对账结果与付款风险告警 | 未获资质自动资金归集和分账 |
| PlatformOps | `ReviewTask`, `AuditEntry`, `RiskFlag` | 审核、处罚、审计、平台管理配置 | 直接绕过领域业务修改订单表 |

## 8. 核心聚合、实体与值对象建议

| 聚合根 | 包含/引用 | 不变量/主要行为 | 事务边界参考 |
|---|---|---|---|
| `MerchantAggregate` | Owner/成员、资质状态、经营授权 | 只有获权类目可提交发布，冻结后不能产生新交易 | 审核商家 |
| `ClearanceLotAggregate` | `AssetLine`、`AssetConditionVO`、`SaleModeVO`、`DisclosureVersion` | 整批不可拆分、组成快照、可售与占用一致 | 发布/调整批次 |
| `ClearanceListingAggregate` | 文案图、审核状态、指向 lot | 未审核不可公开；历史披露版本不可丢 | 审核发布 |
| `WholesaleOfferAggregate` | `SkuRef`、`MinQty`、`StepQty`、`TierPriceVO`、`MixedBatchGroup` | 有效阈值、阶梯排序、无矛盾促销 | 发布价规 |
| `CartAggregate` | `CartItem`、商品/卖家引用、版本 | 只存购买意图；本人写、可跨设备读取 | 加车、改量 |
| `StockReservationAggregate` | `lotId/skuId`、订单、数量、到期、状态 | 唯一有效整批锁、不超卖、不重复释放 | 下单锁库/取消 |
| `TradeOrderAggregate` | 订单行、买卖方、成交价规/瑕疵/运费快照 | 一单一卖方；业务不被支付乱序状态破坏 | 创建/付款/关闭 |
| `PaymentOrderAggregate` | 通道、商户、金额、交易号、支付回执 | 金额/收款主体一致；通知幂等 | 支付确认 |
| `ShipmentAggregate` | 发货行、单号、累计交接/收货量 | 不超发、不重复核销 | 发货/确认交付 |
| `AfterSalesAggregate` | 请求行、证据、可退金额、审批结果 | 不超已支付/可退额度、无证据状态不可跳过 | 售后/退款 |

**特别要求**：实体和聚合的选择不应仅因 Java 类存在而做映射。若一笔单里两种场景都要交易，可共享 `TradeOrder` 的通用结构，但场景差异通过策略组合和业务快照解决，严禁在一个无边界的 `if/else` 超大服务中夹杂所有库存/价格规则。

## 9. 关键领域事件契约（建议）

### 9.1 事件最小字段

```json
{
  "eventId": "uuid",
  "eventType": "ClearanceStockReserved",
  "eventVersion": 1,
  "occurredAt": "ISO-8601 time",
  "aggregateType": "StockReservation",
  "aggregateId": "reservation-id",
  "aggregateVersion": 3,
  "actorId": "authenticated-user-id",
  "merchantId": "selling-merchant-id",
  "tradeScene": "CLEARANCE",
  "traceId": "correlation-id",
  "payload": {
    "lotId": "lot-id",
    "tradeOrderId": "order-id",
    "mode": "TAKE_ALL"
  }
}
```

此结构为事件契约提案，不是可直接用于公开 API 的数据响应。`actorId` 与 `merchantId` 必须从可信上下文/资源权属获取；不将敏感地址/证件全文放在公共事件中。

### 9.2 事件消费与投影

| 事件 | 所有者 | 消费者/用途 | 去重键 |
|---|---|---|---|
| `MerchantApproved` | Merchant | 发布权限查询投影、通知 | eventId |
| `ClearanceListingPublished` | Clearance | 清仓搜索详情读模型 | eventId + version |
| `WholesaleOfferPublished` | Wholesale | 批发商品搜索索引 | eventId + version |
| `ClearanceStockReserved` | Inventory | 商品可售量投影、订单追踪 | eventId |
| `WholesaleStockReserved` | Inventory | 进货车可售提示、订单追踪 | eventId |
| `TradeOrderCreated` | TradeOrder | 付款待办、买家消息 | eventId |
| `PaymentConfirmed` | Payment | 订单已付款状态、发货待办、对账 | providerTradeNo + eventId |
| `GoodsShipped` | Fulfillment | 订单查询、买家通知 | eventId |
| `GoodsReceived` | Fulfillment | 售后资格及完成判断 | eventId |
| `RefundConfirmed` | Payment | 售后关闭、商家应收调整、对账 | providerRefundNo + eventId |

## 10. 对照 PRD 的端到端领域测试

| 业务故事 | 领域对象与触发命令 | 关键断言 | 对应 PRD 验收 |
|---|---|---|---|
| 原易富路进清仓 | Navigator + App Entry | 路由正确、不复用原 AppID OpenID 作为认证凭证 | AC-01/02/04 |
| 普通用户购买 | User + PlaceOrderCase | 未认证企业用户可下单，卖方经营资格另校验 | AC-03/04 |
| 商家入驻审核 | Merchant + ReviewMerchantApplication | 未审核卖家不得产生已发布商品 | AC-05 |
| 清仓整批抢购 | ClearanceLot + StockReservation | 多线程/多实例只成功一个整批锁定；快照一致 | AC-07/08 |
| 清仓议价有效期 | Quotation + PlaceClearanceOrder | 过期、他人报价、撤回报价都不能成交 | AC-09 |
| 二手清仓披露 | ClearanceListing + OrderSnapshot | 订单保留购买时的瑕疵和照片版本 | AC-10 |
| 批发起批/阶梯 | WholesaleOffer + PricePolicy | 25 件非法，49/50 档价正确 | AC-11/12 |
| 混批策略 | MixedBatchPolicy + Cart | 不同商家不得互混；SKU 规则不可被无授权跳过 | AC-13/16 |
| 进货车重进 | Cart + User | 服务端数据持久化，跨设备/会话一致 | AC-14/15 |
| 库存竞争 | Inventory + PlaceTradeOrder | 无负库存、无库存双售、无孤儿订单 | AC-17 |
| 订单幂等 | TradeOrder + IdempotencyRecord | 同 key 同结果，异内容冲突 | AC-18 |
| 支付回调/线下凭证 | PaymentOrder + PaymentVoucher | 验签幂等、未核验不显示已付 | AC-19/20/21 |
| 自提核销 | PickupHandover + VerifyPickupCode | 不能重复核销或重复完成订单 | AC-22 |
| 退款 | AfterSales + RefundOrder | 不超退、批准≠成功到账、退款回执可对账 | AC-23 |
| 数据隔离 | Merchant/User/Order | 只允许查本人/本商家资源 | AC-24/25 |
| 重启恢复 | TradeOrder + Inventory + Outbox | DB 事实不丢、异步任务能继续 | AC-26 |

## 11. 旧 v1.7 与新产品的模型对照

| 原 v1.7 建模概念 | 新版本处理 | 原因 |
|---|---|---|
| `EnterpriseAggregate` | 不再是个人买家下单必需的身份；企业资料作为可选 Organization 扩展 | 普通消费者允许购买 |
| `SupplierAggregate` | 与新 `MerchantAggregate` 分清职责；原 Supplier 可在未来自营供应链中使用 | 面向买家销售主体应是 Merchant |
| `ProductAggregate` | 拆清仓发布/批次与批发 SKU/Offer 的业务所有权 | 两个场景库存/定价差异巨大 |
| `PricePolicyAggregate` | 保留核心定价思想，按批发价规、清仓报价分别策略实现 | 不能一套阶梯价处理整批价格 |
| `PurchaseOrderAggregate`/`SupplierOrderAggregate` | 不再作为普通买家交易订单主模型 | 原来面向企业门店采购+供应商拆单 |
| `I1688OrderPort`/`AlibabaGateway` | 可选 ACL，关闭核心依赖 | 不是阿里 1688 的商品对接平台 |
| 银行人工核验 | 可作为受控支付方式之一 | 新平台默认应评估真正的小程序支付 |
| HTML 三工作台 | 仅保留参考/调试价值 | 无微信小程序买家端，不能替代本次 PRD |
| DDD 七模块/Outbox/事务/权限 | 经过专项审查后复用实现或设计思路 | 仍有工程价值，但不能假定现成全部通过集成测试 |

## 12. 新的 SDD 拆解与研发顺序（候选）

| SDD | 内容 | 必须先完成的业务决策 | 关键验证 |
|---|---|---|---|
| SDD-000 | 系统边界、跳转与三端职责矩阵 | 独立小程序 AppID、入口负责人 | 易富路跳转两板块 |
| SDD-001 | User/Merchant/权限与商家准入 | 商家主体准入类型 | 普通用户下单、商家审核/隔离 |
| SDD-002 | ClearanceListing/Lot/披露 | 可售类目、成色要求 | 清仓发布/审核/版本快照 |
| SDD-003 | 清仓按件、整批锁货、议价 | 议价有效期/锁货时限 | 两买家整批抢购仅一单 |
| SDD-004 | Wholesale SPU/SKU/Offer | 数量单位与价规规则 | 起批、步进、阶梯价准确 |
| SDD-005 | Cart、同商家混批与结算预览 | 混批规则是否豁免 SKU 起批 | 重启数据不丢、价变提示 |
| SDD-006 | TradeOrder、库存事务、幂等 | 首期每单单卖方原则 | 并发无超卖，无孤儿订单 |
| SDD-007 | Payment/Refund/银行转账 | **收款商户与资金模式（P0）** | 微信回调验签/对账与异常恢复 |
| SDD-008 | Fulfillment、发货、自提 | 交付与装卸责任、核销制度 | 不超发/不重复核销 |
| SDD-009 | AfterSales/Dispute | 售后责任、期限/合规 | 证据审计与退款回执 |
| SDD-010 | 平台审核、商家管理和资金对账 | 经营资质/平台服务费 | 商家权限及异常审计 |
| SDD-011 | 微信买家小程序 | 新 AppID、UI 设计规范 | 买家真实走通双场景 |
| SDD-012 | 商家 Web / 平台 Web | 菜单/权限角色矩阵 | 商家/平台端从页面完成操作 |
| SDD-013 | 部署、回滚、压力、生产验收 | 服务等级、数据保留/备份政策 | 重启/恢复/并发/安全回归 |

**研发门槛**：SDD-000～006 不等于可以真实上线收款；支付模式和法务类目决策必须在 SDD-007 接真实支付前确认。每个 SDD 必须写到 `命令 → 聚合/规则 → 事件 → 事务/接口 → 负向测试 → UI 验收` 的程度，而不是只新建 DTO 或接口。

## 13. 产品与技术评审的未决问题

1. 清仓混合 lot 是否允许按组成行拆售？当前建议：`TAKE_ALL` 不拆，`PIECE` 只在结构可分割时卖具体资产行，不能从混合 lot 里任意买模糊的一件。
2. 一口价与议价支持同时开启吗？本稿建议同时支持，最终成交只能选一个有效报价依据。
3. 商家是否可以是个人自然人？当前没有确认，必须与准入资质/可售品类统一评审。
4. 线下转账是否首期直接上线？必须先确认实际收款主体和银行对账责任。
5. 交易资金按谁的商户号收、是否收平台佣金、是否开平台型分账？必须确认后才能建清分结算账本。
6. 物流/自提的真实责任主体、验货内容、二手设备质量责任如何约定？需要运营/法务参与。
7. “同商家混批”是否豁免每 SKU 起批？本稿将它设为显式参数，不做默认推断。
8. 平台自营是否一期实际入驻？模型预留即可，经营流程仍需经营方决策。

## 14. 交付文件与维护规则

- 四张图的 Mermaid 源码：`diagrams/01～04*.mmd`。
- 同内容 Graphviz 源码：`diagrams/01～04*.dot`。
- 可直接在浏览器浏览的 SVG / PNG：`diagrams/01～04*.svg|png`。
- 颜色规则和全部图的自动生成脚本：`diagrams/README.md`、`generate_diagrams.py`。
- 事件/需求关联在本文第 10、12 节；PRD 中需求号从 `FR-001` 到 `FR-023`，验收号从 `AC-01` 到 `AC-28`。

每次业务评审修改的顺序：**修改 PRD 需求与决策 → 更新四色图和命令事件表 → 调整聚合/状态机 → 更新 SDD 与测试**。禁止跳过模型直接为旧项目增添字段。
