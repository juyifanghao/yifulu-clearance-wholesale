# 易富路独立双板块平台｜四色模型与 DDD 修订确认 v1.1

> **状态更正（2026-12-29 / `main @ 618ad136`）：** 本文件为 **v1.1 核心四色建模历史基线**（对应早期 PRD v1.1 与 `v2.0` 核心实现），原 v1.0 保留在 `archive/baseline/`，旧 PNG 不作为本版图。现行代码已演进至 **`market-domain` 14 子域**、**MyBatis 41 份分域 XML + Flyway `db/migration-v2/V1–V11`（44 张业务表）** 以及 **18 个 Spring MVC `@RestController`（88 个写命令 / 138 条 HTTP 路径 / 248 个 Schema）**；增量架构与二/三阶段领域扩展详见 [七模块 DDD 全景架构](architecture/01-ddd-7module-architecture.md) 与 [SDD-017](sdd/SDD-017-第二阶段清仓部分赔付多模运费商家开票与个人购买规范-vNext.md)。本文不是经营方/财务/法务批准。

## 1. 系统边界与方法

原易富路只有两个跳转入口；新独立小程序、商家 Web、平台 Web 使用本系统自己的认证和交易数据。WMS 和阿里1688 API 不在首期调用链。普通个人可购买，卖家经营资格独立审核。

沿用原稿小傅哥事件风暴表达：蓝=命令、黄=已提交事实、红=规则、棕=领域对象、绿=读模型、粉=外部依赖。**拒绝请求是错误响应，不伪装成已发生的交易领域事件。** 本版四张图源文件是可编辑 Mermaid，不把编译成功视为业务验收。

## 2. 四条业务链

### 2.1 准入发布审核

```mermaid
flowchart TD
  C1["用户提交商家申请 merchant.apply"]:::cmd --> R1["材料归属 / 类目白名单 / 不授予平台角色"]:::rule
  R1 --> M["Merchant：APPLIED"]:::aggregate --> E1["MerchantApplicationSubmitted"]:::event
  E1 --> C2["独立审核员 merchant.review"]:::cmd --> R2["禁止自审 / 收款引用须明确"]:::rule
  R2 --> M2["Merchant：ACTIVE 或 REJECTED"]:::aggregate --> E2["MerchantApproved / MerchantRejected"]:::event
  E2 --> C3["商家发布 clearance.create 或 wholesale.create"]:::cmd
  C3 --> R3["图像用途 PRODUCT / 成色和权属 / 量价校验"]:::rule
  R3 --> O["ClearanceLot 或 WholesaleOffer；Listing：PENDING_REVIEW"]:::aggregate
  O --> C4["审核员 listing.review"]:::cmd --> R4["审核的内容版本必须仍相同"]:::rule
  R4 --> E3["ListingPublished"]:::event --> V["公开目录 + 库存可售投影"]:::read
  C5["listing.suspend → revise → resubmit"]:::cmd --> R5["先下架 / 改价或披露触发重新审核 / 历史快照不变"]:::rule --> O
  C6["平台冻结商家"]:::cmd --> E4["MerchantSuspended"]:::event --> R6["禁止新成交；已有订单仍履约及售后"]:::rule
  classDef cmd fill:#DBEAFE,stroke:#2563EB,color:#1E3A8A
  classDef event fill:#FEF3C7,stroke:#D97706,color:#78350F
  classDef rule fill:#FEE2E2,stroke:#DC2626,color:#7F1D1D
  classDef aggregate fill:#EED8C9,stroke:#92400E,color:#78350F
  classDef read fill:#DCFCE7,stroke:#16A34A,color:#14532D
  classDef external fill:#FCE7F3,stroke:#DB2777,color:#831843
```

独立源码：`diagrams/01-准入发布审核.mmd`。

### 2.2 清仓整批按件议价

```mermaid
flowchart TD
  V["清仓详情：发布与库存状态分开"]:::read --> C1["直接选择或 quotation.request"]:::cmd
  C1 --> Q["Quotation：买家+lot版本+模式+数量+总价+期限"]:::aggregate
  Q --> C2["商家报价 / 买家接受"]:::cmd --> R1["接受不锁货；报价最多消费一次"]:::rule
  R1 --> E1["ClearanceQuoteAccepted"]:::event --> C3["checkout.preview"]:::cmd
  V --> C3
  C3 --> R2["PIECE：单一同质资产数量；TAKE_ALL：1个销售单位=固定整批清单"]:::rule
  R2 --> CQ["CheckoutQuote：价格/披露/运费/版本/收款引用快照"]:::aggregate
  CQ --> E2["CheckoutPriceQuoted"]:::event --> C4["order.place + Idempotency-Key"]:::cmd
  C4 --> R3["复核版本/买家/商家/期限/报价；同事务锁库存"]:::rule
  R3 --> IV["InventoryItem + StockReservation"]:::aggregate
  IV --> O["TradeOrder：PENDING_PAYMENT"]:::aggregate
  O --> E3["TradeOrderCreated + Outbox（提交后可见）"]:::event --> OV["待付款订单"]:::read
  R3 --> ERR["409/422：变价/无库存/报价不符；事务整体回滚"]:::read
  classDef cmd fill:#DBEAFE,stroke:#2563EB,color:#1E3A8A
  classDef event fill:#FEF3C7,stroke:#D97706,color:#78350F
  classDef rule fill:#FEE2E2,stroke:#DC2626,color:#7F1D1D
  classDef aggregate fill:#EED8C9,stroke:#92400E,color:#78350F
  classDef read fill:#DCFCE7,stroke:#16A34A,color:#14532D
  classDef external fill:#FCE7F3,stroke:#DB2777,color:#831843
```

独立源码：`diagrams/02-清仓整批按件议价.mmd`。

### 2.3 批发进货车计价下单

```mermaid
flowchart TD
  V["批发SKU详情 / 起批步进 / 各SKU阶梯"]:::read --> C1["cart.change（带车版本）"]:::cmd
  C1 --> CA["Cart：只存意图，不锁库存"]:::aggregate --> E1["CartUpdated"]:::event
  E1 --> C2["checkout.preview：单商家单场景"]:::cmd
  C2 --> R1["不豁免：(q-min)%step=0；豁免：q%step=0；均q>0"]:::rule
  R1 --> R2["SKU独立阶梯；同组数量单位一致；金额混批不含运费"]:::rule
  R2 --> Q["CheckoutQuote：5分钟版本绑定快照"]:::aggregate
  Q --> C3["order.place"]:::cmd --> R3["重验全部政策版本与可售库存；拒绝静默改价"]:::rule
  R3 --> I["InventoryItem + StockReservation"]:::aggregate --> O["TradeOrder：1商家×1场景，多SKU"]:::aggregate
  O --> E2["TradeOrderCreated"]:::event --> V2["订单金额与披露快照"]:::read
  R1 --> ERR["解释起批/步进/凑单错误"]:::read
  R3 --> ERR2["版本变化或库存不足：原子失败，重新预览"]:::read
  classDef cmd fill:#DBEAFE,stroke:#2563EB,color:#1E3A8A
  classDef event fill:#FEF3C7,stroke:#D97706,color:#78350F
  classDef rule fill:#FEE2E2,stroke:#DC2626,color:#7F1D1D
  classDef aggregate fill:#EED8C9,stroke:#92400E,color:#78350F
  classDef read fill:#DCFCE7,stroke:#16A34A,color:#14532D
  classDef external fill:#FCE7F3,stroke:#DB2777,color:#831843
```

独立源码：`diagrams/03-批发进货车计价下单.mmd`。

### 2.4 支付履约售后异常

```mermaid
flowchart TD
  C1["payment.create"]:::cmd --> P["PaymentOrder：每单一个活动渠道"]:::aggregate
  P --> X["获权微信API或银行核验；TEST仅非生产"]:::external
  X --> C2["已验证收款事实"]:::cmd --> R1["验签/解密/商户/AppID/付款人/金额/交易号唯一"]:::rule
  R1 --> RP["是否仍有本订单有效预占"]:::rule
  RP --> E1["PaymentConfirmed → order.paymentState=PAID"]:::event
  RP --> E2["PaymentExceptionDetected：不复活订单，不抢别人库存"]:::event
  E2 --> RF["持久化全额原路退款意图"]:::aggregate
  C3["取消或超时"]:::cmd --> CL["CLOSING；查单/关单/银行未到账核验"]:::aggregate
  CL --> X
  CL --> R2["仅确定未付且已关闭时释放预占"]:::rule --> E3["OrderCancelled / StockReleased"]:::event
  E1 --> C4["shipment.create / shipment.pickup"]:::cmd
  C4 --> R3["本商家履约权限 / 退款占用不发货 / 数量上限 / 一次性提货码"]:::rule
  R3 --> S["Shipment"]:::aggregate --> C5["shipment.receive：累计数量"]:::cmd
  C5 --> R4["只把累计变化的增量写到订单"]:::rule --> E4["GoodsReceived"]:::event
  E1 --> C6["aftersales.open"]:::cmd
  E4 --> C6
  C6 --> A["AfterSalesCase + 订单RefundBudget预留"]:::aggregate
  A --> C7["审核 / 申诉 / 必要时退货验收"]:::cmd --> R5["并发不得超退；驳回申诉期限从驳回开始"]:::rule
  R5 --> C8["refund.request"]:::cmd --> RF
  RF --> X2["真实退款请求与查询；未知结果复用原退款单号"]:::external
  X2 --> C9["可信退款回执"]:::cmd --> E5["RefundConfirmed；释放额度占用并累计已退"]:::event
  E5 --> R6["不自动回可售库存；退回需另行验收盘点"]:::rule
  E1 --> V["订单、支付、退款、对账视图"]:::read
  E5 --> V
  classDef cmd fill:#DBEAFE,stroke:#2563EB,color:#1E3A8A
  classDef event fill:#FEF3C7,stroke:#D97706,color:#78350F
  classDef rule fill:#FEE2E2,stroke:#DC2626,color:#7F1D1D
  classDef aggregate fill:#EED8C9,stroke:#92400E,color:#78350F
  classDef read fill:#DCFCE7,stroke:#16A34A,color:#14532D
  classDef external fill:#FCE7F3,stroke:#DB2777,color:#831843
```

独立源码：`diagrams/04-支付履约售后异常.mmd`。

## 3. 聚合边界、权威数据与不变量

| 上下文 | 本版聚合/对象 | 权威数据与不变量 | 明确不承担 |
|---|---|---|---|
| Identity | UserAccount / Session | 新AppID OpenID映射、会话hash、实时角色 | 原易富路/WMS SSO；浏览者自动获商家权限 |
| Merchant | Merchant | 准入、类目、owner/member、payeeRef；冻结只禁新交易 | 传统 Supplier采购与应付 |
| Clearance | ClearanceLot / Listing / Disclosure | lot固定组成、PIECE/TAKE_ALL、独立审核、内容版本 | 第二套库存余额 |
| Wholesale | WholesaleOffer / MixedBatchPolicy | SKU政策、阶梯、混批、SPU分组引用 | 企业采购审批、授信 |
| Quotation | Quotation | 买家绑定、完整目标/数量/模式/版本、失效、一次消费 | 自动预留库存 |
| Cart | Cart | 买家意图、版本；删除用quantity=0 | 价格承诺与库存账 |
| Checkout | CheckoutQuote / CheckoutCases | 持久短期快照 + 全依赖版本；校验后提交 | 永久合同价或已锁库存 |
| Inventory | InventoryItem / StockReservation | onHand含reserved；available=onHand-reserved；按单锁、付、放 | 决定商品审核或资金真实性 |
| Trading | TradeOrder / OrderLine / RefundBudget | 合同快照、一卖方一场景、数量/金额退款预算 | 支付平台余额、跨商家清分 |
| Payment | PaymentOrder / PaymentVoucher / RefundOrder | 指令与可信渠道事实、唯一交易号、退款实际状态 | 水单图片自动到账、获批前资金归集 |
| Fulfillment | Shipment | 发货与累计收货、一次核销码 | 商家私自覆盖订单库存 |
| AfterSales | AfterSalesCase | 审批、申诉、退回事实、预算占用 | 审批直接等于已退款 |
| Operations | Evidence / Appointment / Reconciliation / Audit / Outbox / Inbox | 证据权限、看货不锁货、差异报告、可追踪消息 | 未实现的MQ、自动银行对账、虚假提现 |

`spuId` 是当前SKU分组标识，完整SPU管理聚合未独立实现；商家首期一经营单元，`Storefront` 不是新增的空聚合。以上是对原提案的显式收敛，不声称原图每个名词都已对应一个独立服务。

## 4. 关键修订及可计算规则

**整批**：1个可售销售单位绑定一份冻结资产清单，12台设备可以只占1个lot销售单位；不是“读取当前还剩多少就卖多少”。组成、模式不能用修改命令更换；新组成须另建批次，物理资产引用唯一。PIECE首期仅单一同质资产，混合包不能模糊拆一件。

**数量/阶梯**：数量正整数。无起批豁免：`q>=min && (q-min)%step==0`；豁免仍须`q%step==0`。阶梯价对每SKU独立计算，首档从1开始以覆盖豁免数量。49/50的价格测试使用min=1/step=1，与min20/step10拒绝25是不同测试数据。

**审核与版本**：Listing只有审核/上架状态；RESERVED/SOLD_OUT由库存投影推导。审核使用expectedContentVersion。内容修订先下架、CAS更新、重新审核；旧订单披露、图片、货价、运费不可被覆盖。已锁清仓不能修订。

**库存**：InventoryItem唯一维护余额；Lot只有清单与销售规则。下单`reserved+=q`；支付确认`onHand-=q,reserved-=q,sold+=q`；未付取消`reserved-=q`。退款不直接增加可售数。每单StockReservation同事务更新。

**资金**：Money只用CNY整数分；Java long加乘使用溢出保护。所有客户端金额仅用于确认，不参与定价。未核准支付模式不自动分账。TEST在LIVE_MODE禁止；BANK默认关闭；WECHAT需要审批引用及每商家账户配置，支持DIRECT/PARTNER候选适配，不宣称已实现平台收付通。

**退款**：`已成功退款+进行中退款占用<=已收款`；每订单行数量同样守恒。退货退款先有退回与验收事实；仅退款不伪造退回事实。金额按行快照分配，最后一次数量退回吸收分币余数；货款与运费分别记账。退款审批占用额度，但不能直接写渠道成功。

## 5. 状态机：事实分开，不混成一个巨型枚举

### 5.1 商品发布与库存显示

`Listing: PENDING_REVIEW → PUBLISHED / REJECTED → SUSPENDED → PENDING_REVIEW`。

`availability: AVAILABLE / RESERVED / SOLD_OUT` 是实时查询投影。`ClearanceLot.expiresAt` 到期禁止购买，不靠一次定时任务“恰好已经下架”。

### 5.2 订单、支付、履约

```mermaid
stateDiagram-v2
  [*] --> PENDING_PAYMENT
  PENDING_PAYMENT --> ACTIVE: 可信收款+有效预占
  PENDING_PAYMENT --> CLOSING: 有未查清支付单的取消/超时
  PENDING_PAYMENT --> CANCELLED: 没有付款指令且安全释放
  CLOSING --> CANCELLED: 查明未付且关闭
  CLOSING --> PAYMENT_EXCEPTION: 迟到或冲突收款
  CANCELLED --> PAYMENT_EXCEPTION: 迟到真实收款
  PENDING_PAYMENT --> PAYMENT_EXCEPTION: 预占/支付时序冲突
  ACTIVE --> COMPLETED: 全部交付或货物处理完毕
  ACTIVE --> CLOSED: 全额退款
  COMPLETED --> CLOSED: 完成后全额退款
  PAYMENT_EXCEPTION --> CANCELLED: 全额冲突退款已确认（REFUNDED_EXCEPTION）
```

订单paymentState另记UNPAID/PAID/CAPTURED_EXCEPTION/REFUNDED_EXCEPTION；PaymentOrder的PENDING/SUCCEEDED/CLOSED另有refundedCents。履约由每行shipped/received与售后预算投影，不拿订单的ACTIVE冒充尚未支付。

### 5.3 售后

`APPLIED → APPROVED / REJECTED`；REJECTED在申诉期可DISPUTED，平台处理；退货路径`RETURN_REQUIRED → RETURN_IN_TRANSIT → APPROVED`；`APPROVED → REFUNDING → REFUNDED`。未决APPLIED不因为商家不处理而自动释放权益；拒绝申诉期从驳回时起算。未知渠道结果保留同一RefundOrder待查询。

### 5.4 取消协议

1. 本地订单标CLOSING，但不立即释放未知资金下的库存。
2. 外部查单、关单在本地事务外执行；只用可信结果推进。
3. 证实未付款且已关闭，事务中取消、释放、写Outbox。
4. 收到迟到真实付款，记账并标异常，不抢占已卖给别人的货；持久化冲突退款意图。

## 6. 事务与依赖方向

`Trigger → API/Case → Domain ← Infrastructure`；App负责装配。领域无Spring/JDBC依赖。不可变record的公开重建是持久化需要，写入口仍只能通过授权Case执行行为。

| 用例 | 同库原子提交内容 | 事务外事项 | 幂等及锁 |
|---|---|---|---|
| 发布审核 | Merchant/Listing/内容、Audit、Outbox | 图像文件写入先完成；失败的孤儿文件需清理策略 | 版本CAS、独立审核 |
| 下单 | Quote消费、StockReservation、Inventory、TradeOrder、命令回执、Outbox | 无远程支付 | 报价一次消费、同键同结果、冲突全回滚 |
| 收款 | 外部唯一索引、PaymentOrder、Order、Inventory、Audit、Outbox | 微信查单/通知校验先执行 | account+transaction唯一 |
| 发货/收货 | Shipment+订单行累计量+审计事件 | 物流实签回传未接 | 商家范围、累计差量 |
| 售后/退款 | 订单RefundBudget+AfterSalesCase+RefundOrder+回执事实 | 微信退款HTTP | 额度行锁/CAS、原退款单号重试 |
| 事件投递 | Outbox进度+各Inbox去重记录 | 首期同库本地Inbox；不是MQ | 至少一次+接收者/eventId唯一 |

> **现行持久化注记（2026-12-29 / `main @ 618ad136`）**：早期 `JdbcUnitOfWork` 手写 JDBC 已演进为 **MyBatis 41 份分域 XML 映射（零动态 `SqlProvider`）+ Flyway `db/migration-v2/V1–V11`（44 张业务表）**，`market-domain` 现包含 **14 个子域**（`aftersales`、`cart`、`catalog`、`fulfillment`、`identity`、`inventory`、`invoice`、`merchant`、`operations`、`payment`、`quotation`、`shared`、`trade`、`wholesale`）。

生产 MySQL 8.4 持久化继续维持事务、`FOR UPDATE` 及版本条件更新（保存新 `version`、匹配旧 `expectedVersion`），本地内存/文件仓储测试不冒充分布式验证。

## 7. 事件契约

Outbox含id/type/aggregateId/aggregateVersion/actorId/merchantId/occurredAt/payload/接收者与重试字段；稳定eventId作为Inbox去重键。敏感图、会话令牌、提货码原文不得作为公共事件传播。事件承载站内通知、审计与微信订阅消息通知网关触发（`ConfigurableWechatSubscriptionNotifier`，待配生产正式模板 ID），不承诺已接 RocketMQ。

命令表以现行 [openapi.json](api/openapi.json) 与 [command-registry.json](api/command-registry.json)（**18 个 Spring MVC `@RestController`、88 个写命令、138 条 HTTP 路径**；原 `ApiRouter.commandTypes()` 已随 Spring MVC 迁移退役）为唯一权威输入契约，模型不另外维护一套未使用 DTO。对应蓝命令、棕聚合、黄色事件与负向用例见各 SDD。

## 8. 复审结论

领域不变量、交易状态、权限、失败恢复和可执行用例已形成映射，本轮允许候选实现。资金主体与品类批准、真实MySQL/多实例/微信实付、小程序真机和完整隐私页面仍是独立验收门槛。原稿FR014、B13等不能仅因有端口或页面文件就标成全部已验收。
