> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# 资金、库存、清仓资产与履约守恒方程及全站业务规则追踪矩阵

> 返回索引：[README.md](README.md) · 基线 Commit：`5c53df979bc944b17da439529c58614779a67870`

## 一、库存与清仓实物资产守恒代数体系（专项 C）


### 1.1 核心模型字段级源码语义剖析

#### （1）`InventoryItem`（`market-domain/.../inventory/model/aggregate/InventoryItem.java:7-65`）

| 字段 / 派生方法 | Java 类型 | 真实源码语义（严禁按字面猜测） | 构造器强约束（L10-11，每次实例化与快照反序列化均执行） |
|---|---|---|---|
| `id` | `String` | 库存聚合主键。现行创建路径（`ListingLifecycleCases.java:71,171`）下恒满足 `stock.id == lot.id == listing.id`（清仓）或 `stock.id == offer.id == listing.id`（批发）。 | `@AggregateCode("InventoryItem")` |
| `version` | `long` | 乐观锁版本号。新建为 `0`（`expectedVersion = -1`），每次状态变迁显式 `version + 1`；`JdbcRepository.save`（L36,49）执行 `WHERE ... AND version=?` 原子 CAS。 | `ck_version CHECK (version >= 0)` |
| `merchantId` | `String` | 货权/经营归属商家 ID（落库至 `aggregate_snapshot.merchant_id`）。`ownerId()` 继承默认空串 `""`。 | — |
| `onHand` | `int` | **未完成付款确认的账面在库销售单位数（含未付订单已预占的 `reserved` 部分）**。仅在**按时付款确认**（`confirm`: `onHand - qty`）或**手工负向调库**（`adjust(delta<0)`: `onHand + delta`）时减少；仅在**手工正向调库**（`adjust(delta>0)`: `onHand + delta`）时增加。**任何售后退款（含未发货仅退款）均不直接增加 `onHand`**。 | `onHand >= 0`；正向调库上限 `<= 1_000_000`（`STOCK_LIMIT`） |
| `reserved` | `int` | 当前处于活跃预占态（`StockReservation.state == "RESERVED"`）的未付款锁定单位数。`reserve` 时 `+qty`，`release` 或 `confirm` 时 `-qty`。 | `0 <= reserved <= onHand` |
| `available()` | `int`（派生） | **实时可售库存**，精确定义为 `onHand - reserved`（L17-19）。注意：`confirm(qty)` 同时扣减 `onHand` 与 `reserved`，故**付款确认瞬间 `available()` 不变**（在下单 `reserve` 时已提前扣减）。 | 恒满足 `available() >= 0` |
| `sold` | `int` | **累计已付款捕获、且尚未被手工正向调库核销退货配额的单位数**。`confirm(qty)` 时 `sold + qty`；售后退款确认 `recordRefundAllowance(qty)` 时 **`sold` 原值不变**；仅当执行正向 `adjust(delta > 0)` 消耗配额 `consumedQuota` 时，`sold` 才扣减 `consumedQuota`（L51, L62）。 | `sold >= 0` |
| `replenishable` | `boolean` | 是否允许无退货配额支撑的常规补货。批发 `WholesaleOffer` 恒为 `true`（L178）；清仓 `ClearanceLot`（无论 `PIECE` 还是 `TAKE_ALL`）恒为 `false`（L71）。终生不可变。 | — |
| `refundRestockQuota` | `int` | **待人工核验返架的售后已退配额池**（历史快照缺省由 `SnapshotUpcasters.java:32` 补 `0`）。售后退款确认（`AfterSalesCases.applyRefundFact` L380）时 `+qty`；正向 `adjust(delta > 0)` 时消耗 `delta`（清仓）或 `min(delta, refundRestockQuota)`（批发）。 | `0 <= refundRestockQuota <= sold` |

#### （2）`StockReservation`（`market-domain/.../inventory/model/aggregate/StockReservation.java:8-33`）

- **聚合粒度与主键**：一笔 `TradeOrder` 唯一对应一份 `StockReservation`，且 **`StockReservation.id == TradeOrder.id`**（`CheckoutCases.java:280`）。
- **`quantities`**：`Collections.unmodifiableMap(new TreeMap<>(quantities))`（L11），构造及反序列化时强制按 `stockId` 字典序升序归一化，非空且每项经 `Checks.qty` 校验满足 `1 <= qty <= 1_000_000`。这保证了后续 `confirm` / `release` 遍历锁 `InventoryItem` 时严格按 `stockId ASC` 加锁，消除多 SKU 交叉死锁。
- **状态机（3 态单向无环 DAG，终态不可逆）**：
  - `RESERVED`（初始活跃态，`isReserved() == true`）：
    - `extendDeadline(candidateExpiresAt)`（L26-32）：仅 `RESERVED` 可调，且单调只增不减（`!candidateExpiresAt.isAfter(expiresAt)` 时直接返回 `this` 不升版）。仅用于 `BANK` 创建支付单（延至 `createdAt + 24h`）和首次提交水单（延至 `now + 72h`）。
    - `confirm()`（L18-21）：`RESERVED -> CONFIRMED`（要求 `isReserved()`，否则抛 `RESERVATION_NOT_ACTIVE`）。
    - `release()`（L22-25）：`RESERVED -> RELEASED`（要求 `isReserved()`，否则抛 `RESERVATION_NOT_ACTIVE`）。
  - `CONFIRMED`（终态）、`RELEASED`（终态）：无任何出边迁移方法。

#### （3）`ClearanceLot` 与 `unique_claim("physicalAsset")`（`ClearanceLot.java:13-92`, `ListingLifecycleCases.java:62-68`）

- **模式与销售单位映射（`sellableUnits()`，L84-86）**：
  - `PIECE`（按件清仓）：强制 `assets.size() == 1`（`PIECE_REQUIRES_HOMOGENEOUS_ASSET`，L36），`sellableUnits() == assets.get(0).quantity()`（`1..1_000_000`），每 1 个库存单位代表 1 件同质实物。
  - `TAKE_ALL`（整批买断）：允许 `1..100` 行异构资产明细（每行 `assetRef` 批内去重），**`sellableUnits() == 1`**，且 `total(units)` 强制 `units == 1`（`TAKE_ALL_REQUIRES_ONE_LOT`，L89）。即整个资产包作为一个不可拆分的原子批次（库存恒为 `1` 批），总价不随资产行件数倍乘。
- **物理资产唯一认领（`unique_claim` 表）**：
  - 在 `ListingLifecycleCases.clearance`（L62-68）创建批次时（审核前），对每个 `AssetLine` 执行：
    `tx.claim("physicalAsset", sha256(merchantId + ":" + assetRef.strip().toUpperCase(Locale.ROOT)), lot.id())`。
  - 数据库主键 `(claim_namespace, claim_key)` 保证同一商家下同一 `assetRef` 最多被一个 `lot.id` 认领；**但全仓没有任何 `releaseClaim("physicalAsset", ...)` 调用**（见 `C-03`）。

#### （4）`catalog_projection.available_qty`（`V2__catalog_search_projection.sql:12`, `JdbcCatalogProjection.java:18-66`, `CatalogProjectionDao.java:25-89`）

- **同步机制**：`JdbcRepository.save`（L50）在执行 `aggregate_snapshot` 的 `INSERT`/`UPDATE` 后，在**同一 JDBC 连接与本地事务内**调用 `JdbcCatalogProjection.sync`：
  - 保存 `InventoryItem` 时执行 `UPDATE catalog_projection SET available_qty=? WHERE listing_id=?`（传入 `stock.id()` 与 `stock.available()`）。
  - 保存 `Listing` 时执行 `INSERT INTO catalog_projection(...) VALUES(...) ON DUPLICATE KEY UPDATE ...`（首次插入时通过 `related.find(InventoryItem.class, listing.targetId())` 填入 `available_qty`；后续更新 `Listing` 时 `ON DUPLICATE KEY UPDATE` **刻意不包含 `available_qty` 与 `merchant_state`**，防止 `READ COMMITTED` 下未锁库存的 `Listing` 上下架覆盖并发库存变更，见 `M014`）。
- **读写实况**：当前生产查询 `JdbcQueries.searchCatalogIds`（L208）仅过滤 `listing_state='PUBLISHED' AND merchant_state='ACTIVE' AND (expires_at_ms IS NULL OR expires_at_ms>?)`，**生产代码从未读取或过滤 `catalog_projection.available_qty`**（前台商品列表与详情实时从 `InventoryItem` 快照读取 `stock.available()`）。

---

### 1.2 三类库存模型的精确代数守恒不变量

对任意库存项 $s$（`InventoryItem.id = s`），记任意已提交事务时刻 $t$ 的历史累积量为：
- $I_0 \in [0, 10^6]$：创建时的初始 `onHand`；
- $\mathcal{H}_{\text{RESERVED}}(s), \mathcal{H}_{\text{CONFIRMED}}(s), \mathcal{H}_{\text{RELEASED}}(s)$：包含库存 $s$ 的三态 `StockReservation` 集合，$q_h(s) = h.\text{quantities}[s] \ge 1$；
- $\mathcal{O}_{\text{PAID}}(s)$：`paymentState == "PAID"` 的 `TradeOrder` 集合（注：`PENDING_PAYMENT`/`CLOSING`/`CANCELLED` 为 `UNPAID`；迟到付款异常单为 `CAPTURED_EXCEPTION` 或 `REFUNDED_EXCEPTION`，其预占从不进入 `CONFIRMED`）；
- $Q_{\text{captured}}(s) \triangleq \sum_{h \in \mathcal{H}_{\text{CONFIRMED}}(s)} q_h(s)$：累计按时付款确认扣减量；
- $Q_{\text{refunded}}(s) \triangleq \sum_{o \in \mathcal{O}_{\text{PAID}}(s)} \sum_{\ell \in o.\text{lines},\, \ell.\text{stockId}=s} o.\text{refundBudget}.\text{paidQty}[\ell.\text{lineId}]$：累计已确认售后退款总件数（不含迟到付款异常冲正单 `late_<orderId>`，因后者 `afterSalesId == null` 且从未计入 `sold`）；
- 对每笔已付订单行 $(o, \ell)$，其已退数量在 `RefundBudget` 中精确分解为三部分：
  $$o.\text{paidQty}[\ell] = \underbrace{o.\text{unshippedRefundedQty}[\ell]}_{\text{未出库退 + 未核销自提退}} + \underbrace{o.\text{inTransitRefundedQty}[\ell]}_{\text{快递在途退}} + \underbrace{q_{\text{postReceipt}}(o, \ell)}_{\text{签收后退（退货退款 + 签收后仅退款）}}$$
- 记手工调库序列 $\Delta_1, \dots, \Delta_m$ 中正向调增总量 $\Delta^+ = \sum_{\Delta_k > 0} \Delta_k$，负向盘亏核减总量 $\Delta^- = \sum_{\Delta_k < 0} |\Delta_k|$，历次正向调库实际核销的退货配额总和 $C_{\text{quota}}(s) = \sum_{\Delta_k > 0} c_k$。

#### 公理组 A：全类型通用跨聚合守恒等式（批发 / 清仓 PIECE / 清仓 TAKE_ALL 均严格成立）

1. **内部非负与上界不变量**：
   $$0 \le \text{reserved} \le \text{onHand} \le 1{,}000{,}000, \qquad \text{available}() = \text{onHand} - \text{reserved} \ge 0, \qquad 0 \le \text{refundRestockQuota} \le \text{sold}$$
2. **预占总量跨聚合精确守恒**（现行 `1 Listing : 1 InventoryItem` 且单笔结算禁重选 `DUPLICATE_SELECTION` 前提下）：
   $$\text{InventoryItem}[s].\text{reserved} = \sum_{h \in \mathcal{H}_{\text{RESERVED}}(s)} q_h(s)$$
3. **付款捕获与已付订单行总量恒等式**：
   $$Q_{\text{captured}}(s) = \sum_{h \in \mathcal{H}_{\text{CONFIRMED}}(s)} q_h(s) = \sum_{o \in \mathcal{O}_{\text{PAID}}(s)} \sum_{\ell \in o.\text{lines},\, \ell.\text{stockId}=s} \ell.\text{quantity}$$
4. **`sold`、`refundRestockQuota` 与净未退已售量恒等式**（由 `AfterSalesCases.applyRefundFact` L380 推导）：
   $$\text{InventoryItem}[s].\text{sold} = Q_{\text{captured}}(s) - C_{\text{quota}}(s)$$
   $$\text{InventoryItem}[s].\text{refundRestockQuota} = Q_{\text{refunded}}(s) - C_{\text{quota}}(s)$$
   两式相减消去 $C_{\text{quota}}(s)$，得到与人工调库次数无关的**净销量守恒不变量**：
   $$\text{InventoryItem}[s].\text{sold} - \text{InventoryItem}[s].\text{refundRestockQuota} = Q_{\text{captured}}(s) - Q_{\text{refunded}}(s) \ge 0$$
5. **目录投影同步恒等式**（在 `Listing` 创建事务提交后，现行 `listing.id == targetId == stockId` 下）：
   $$\text{catalog\_projection}[\ell.\text{id}].\text{available\_qty} = \text{InventoryItem}[\ell.\text{stockId}].\text{available}()$$

---

#### 公理组 B1：【普通批发库存】（`WholesaleOffer`，`replenishable == true`）精确代数不变量

- 初始条件：$I_0 = \text{WholesaleCreate.stock} \in [0, 10^6]$，$\text{replenishable} = \text{true}$。
- 配额消耗规则：$c_k = \min(\Delta_k, \text{refundRestockQuota}_{k-1})$，记净新增外部补货量 $\Delta^+_{\text{fresh}} \triangleq \Delta^+ - C_{\text{quota}}(s) \ge 0$。
- **数量平衡方程**：
  $$\text{onHand} = I_0 + \Delta^+ - \Delta^- - Q_{\text{captured}}(s)$$
  $$\text{onHand} + \text{sold} = I_0 + \Delta^+_{\text{fresh}} - \Delta^-$$
  $$\text{available}() + \sum_{h \in \mathcal{H}_{\text{RESERVED}}(s)} q_h(s) + \big(Q_{\text{captured}}(s) - Q_{\text{refunded}}(s)\big) + \text{refundRestockQuota} = I_0 + \Delta^+_{\text{fresh}} - \Delta^-$$
- **订单行履约子守恒**（对每笔 $o \in \mathcal{O}_{\text{PAID}}(s)$ 的行 $\ell$，`TradeOrder.java:30-37`）：
  $$0 \le \text{received}[\ell] + \text{inTransitRefundedQty}[\ell] \le \text{shipped}[\ell] \le \ell.\text{quantity} - \text{unshippedRefundedQty}[\ell]$$

---

#### 公理组 B2：【清仓按件 PIECE】（`ClearanceLot.saleMode == "PIECE"`，`replenishable == false`）精确代数不变量

- 初始条件：$\text{lot.assets.size}() = 1$，$I_0 = \text{lot.assets}[0].\text{quantity} \in [1, 10^6]$，$\text{replenishable} = \text{false}$。
- 禁补货强约束：任意正向调库 $\Delta_k > 0$ 必须满足 $\Delta_k \le \text{refundRestockQuota}_{k-1}$（`CLEARANCE_CANNOT_REPLENISH`），故恒有 $\Delta^+_{\text{fresh}} \equiv 0$、$C_{\text{quota}}(s) \equiv \Delta^+ \le Q_{\text{refunded}}(s)$。
- **五项闭合守恒方程（总和恒等于初始清仓批次申报件数 $I_0$）**：
  $$\underbrace{\text{available}()}_{\text{当前可售}} + \underbrace{\sum_{h \in \mathcal{H}_{\text{RESERVED}}(s)} q_h(s)}_{\text{未付锁定}} + \underbrace{\big(Q_{\text{captured}}(s) - Q_{\text{refunded}}(s)\big)}_{\text{已付未退净销量}} + \underbrace{\text{refundRestockQuota}}_{\text{已退待返架池}} + \underbrace{\Delta^-}_{\text{不可逆手工核减}} = \text{lot.assets}[0].\text{quantity}$$
  推论：$\text{onHand} + \text{sold} = \text{lot.assets}[0].\text{quantity} - \Delta^- \le \text{lot.assets}[0].\text{quantity}$。
- **修订门禁不变量**（`ListingLifecycleCases.java:340-342`）：当且仅当 `Listing.state != "PUBLISHED"` 且 `reserved == 0` 时允许 `reviseClearance`。

---

#### 公理组 B3：【清仓整批 TAKE_ALL】（`ClearanceLot.saleMode == "TAKE_ALL"`，`replenishable == false`）精确代数不变量

- 初始条件：$I_0 = \text{lot.sellableUnits}() \equiv 1$（代表 `lot.assets[0..k-1]` 整包异构物理资产），每笔关联订单行必有 $\ell.\text{quantity} \equiv 1$。
- **五态独热（One-Hot）互斥守恒定理**：
  $$\text{available}() + \text{reserved} + \big(Q_{\text{captured}}(s) - Q_{\text{refunded}}(s)\big) + \text{refundRestockQuota} + \Delta^- = 1$$
  因五项均为非负整数且和为 $1$，**任意时刻必有且仅有一项等于 $1$，其余四项全为 $0$**。即 `TAKE_ALL` 在全生命周期内严格处于以下 **5 个互斥微观状态之一**：
  1. **在架可售态**：`(onHand=1, reserved=0, sold=0, quota=0)`，$\Delta^-=0 \implies \text{available}=1$；
  2. **待付预占态**：`(onHand=1, reserved=1, sold=0, quota=0)` $\implies \text{reserved}=1$；
  3. **已售成交态**：`(onHand=0, reserved=0, sold=1, quota=0)` $\implies Q_{\text{captured}} - Q_{\text{refunded}} = 1$；
  4. **已退待返架态**：`(onHand=0, reserved=0, sold=1, quota=1)` $\implies \text{refundRestockQuota} = 1$（注意此时 `sold == 1`，触发 `reviseClearance` 的 `LOT_ALREADY_SOLD` 拦截，且 `available == 0`）；
  5. **核减报废态**：`(onHand=0, reserved=0, sold=0, quota=0)`，$\Delta^-=1 \implies$ 永久归零（不可售且不可调回）。

---

### 1.3 全部库存与资产写入口全量矩阵

下表覆盖 `phase2-baseline` 中**全部触碰 `InventoryItem`、`StockReservation`、`unique_claim("physicalAsset")` 或 `catalog_projection.available_qty` 的写路径**（同时列出经核查**不写库存**的履约路径以供交叉印证）：

| # | 用例入口（命令 / 调度器） | 源码定位 | 加锁方式、CAS 与精确全局锁顺序 | 前置状态与业务门禁检查 | 字段增减精确公式 | `catalog_projection` 同步行为 |
|---|---|---|---|---|---|---|
| W1 | `ListingLifecycleCases#clearance`<br>(`clearance.create`) | `ListingLifecycleCases.java:27-89` | 1. `unique_claim("physicalAsset", hash(merchantId:assetRef), lotId)` PK 唯一插入锁<br>2. `ClearanceLot` / `InventoryItem` / `Listing` 均 `expected=-1` 插入 | 商家 `ACTIVE` 且具类目权限；`now < expiresAt`；`PIECE` 仅 1 资产行；代发校验 `Supplier.active` | 新建 `InventoryItem`：<br>`onHand = (TAKE_ALL ? 1 : assets[0].qty)`<br>`reserved=0, sold=0, replenishable=false, quota=0` | `save(InventoryItem)` 时投影行尚未创建（UPDATE 0 行）；紧随其后 `save(Listing)` 执行 `upsert` 写入 `available_qty = stock.available()`（**同事务同步**） |
| W2 | `ListingLifecycleCases#wholesale`<br>(`wholesale.create`) | `ListingLifecycleCases.java:119-196` | 1. `unique_claim("merchantSku", hash(merchantId:skuCode), offerId)`<br>2. `WholesaleOffer` / `InventoryItem` / `Listing` 均 `expected=-1` 插入 | 商家 `ACTIVE`；混批组单位一致；`0 <= stock <= 1_000_000`；代发校验 `Supplier.active` | 新建 `InventoryItem`：<br>`onHand = cmd.stock()`<br>`reserved=0, sold=0, replenishable=true, quota=0` | 同 W1，`save(Listing)` `upsert` 写入 `available_qty = cmd.stock()`（**同事务同步**） |
| W3 | `ListingLifecycleCases#reprice` / `reviseClearance` | `ListingLifecycleCases.java:280-394` | `reprice`: `InventoryItem(stockId) FOR UPDATE` -> `WholesaleOffer` CAS -> `Listing` CAS<br>`reviseClearance`: `InventoryItem(lotId) FOR UPDATE` -> `ClearanceLot` CAS -> `Listing` CAS | `reviseClearance` 要求 `Listing != PUBLISHED`、`stock.reserved() == 0`、`!TAKE_ALL \|\| stock.sold() == 0` | **只锁不改 `InventoryItem`**（防止与并发结算错位） | `upsert(Listing)` 的 `ON DUPLICATE KEY UPDATE` **不改 `available_qty`**（保持原值一致） |
| W4 | `InventoryCases#stock`<br>(`inventory.adjust`) | `InventoryCases.java:18-39`<br>`InventoryItem.java:44-64` | `InventoryItem(stockId) FOR UPDATE` + 显式双重版本校验（`item.version == cmd.expectedVersion` + SQL `WHERE version=?`） | `merchant.inventory.adjust`；`delta != 0`；`onHand + delta >= reserved`；`<= 1_000_000`；若 `!replenishable && delta > 0` 要求 `delta <= quota` | • `!replenishable, delta>0`: `onHand+=delta, sold-=delta, quota-=delta`<br>• `!replenishable, delta<0`: `onHand+=delta`<br>• `replenishable`: `c = delta>0 ? min(delta,quota) : 0`; `onHand+=delta, sold-=c, quota-=c` | `JdbcRepository.save(InventoryItem)` 同事务执行 `UPDATE catalog_projection SET available_qty = next.available() WHERE listing_id = stock.id`（**同步**） |
| W5 | `CheckoutCases#place`<br>(`order.place`) | `CheckoutCases.java:222-305`<br>`TransactionalCheckoutStockRepository.java:20-28` | 1. `UserAccount(buyer) FOR UPDATE`<br>2. `unique_claim("checkoutQuote", quoteId, orderId)`<br>3. 按 `stockId ASC` 遍历：`InventoryItem(stockId) FOR UPDATE` + CAS `save` -> (若有) `Quotation FOR UPDATE` + `claim("quotationUse")`<br>4. `StockReservation` / `TradeOrder` 插入 (`expected=-1`)<br>5. (若购物车) `Cart(buyer) FOR UPDATE` | `now < quote.expiresAt`；前后两次 `validateBoundVersions`；`Listing == PUBLISHED`；`Merchant == ACTIVE`；`available() >= qty` | • `InventoryItem`: `reserved += qty`（`available` 减 `qty`）<br>• 新建 `StockReservation(orderId, state="RESERVED", expiresAt=now+30m)` | 每保存一个 `InventoryItem` 同事务同步 `UPDATE catalog_projection SET available_qty = onHand - reserved`（**同步**） |
| W6 | `PaymentCases#create` (`BANK`) & `PaymentCases#voucher` | `PaymentCases.java:30-124` | 1. `UserAccount(buyer) FOR UPDATE`<br>2. `TradeOrder(orderId) FOR UPDATE`<br>3. `PaymentOrder(pay_orderId) FOR UPDATE`/插入<br>4. `StockReservation(orderId) FOR UPDATE` + CAS `save` | `order == PENDING_PAYMENT && now < order.expiresAt`；水单首次上传要求 `now < voucherDeadlineAt` | **不改 `InventoryItem` 数量**；仅单调顺延 `TradeOrder.expiresAt` 与 `StockReservation.expiresAt`（`create`: `+24h`；首次 `voucher`: `+72h`） | `available()` 未变，无需更新 |
| W7 | `PaymentCases#applyFact`<br>(`verifyBank(true)` / `claimBank` / `testConfirm` / `WechatPaymentCases#applyPayment`) | `PaymentCases.java:270-300`<br>`TransactionalPaymentReservationRepository.java:22-25` | 1. `UserAccount(owner) FOR UPDATE`<br>2. `TradeOrder(orderId) FOR UPDATE`<br>3. `PaymentOrder(pay_orderId) FOR UPDATE`<br>4. (`verifyBank` 含 `PaymentVoucher FOR UPDATE`)<br>5. `unique_claim("paymentProvider", ...)`<br>6. `StockReservation(orderId) FOR UPDATE`<br>7. (若按时) 按 `stockId ASC` 锁 `InventoryItem FOR UPDATE` + CAS `save` | 金额/收款方/微信 `openId` 匹配；若 `PaymentOrder == SUCCEEDED` 校同单号幂等返回。<br>**分支条件**：`hold.isReserved() && (order in {PENDING_PAYMENT, CLOSING}) && !paidAt.isAfter(order.expiresAt)` | • **分支真（按时有效付款）**：`InventoryItem`: `onHand -= qty, reserved -= qty, sold += qty`（`available` 不变）；`StockReservation -> CONFIRMED`；`TradeOrder -> ACTIVE/PAID`<br>• **分支假（超时/已取消迟到款）**：**不改 `InventoryItem` 与 `StockReservation`**；`TradeOrder -> PAYMENT_EXCEPTION/CAPTURED_EXCEPTION` | 分支真下 `save(InventoryItem)` 同步重写 `available_qty`（数值不变）；分支假下 `available()` 未变（**同步一致**） |
| W8 | `PaymentCases#cancelAndRelease`<br>(`order.cancel` 无待决支付单 / `payment.closeUnpaid` / `WechatPaymentCases#closeVerified` & `closeUncreatedVerified` / `ReliabilityJobs#expire`) | `PaymentCases.java:301-347`<br>`WechatPaymentCases.java:181-267`<br>`ReliabilityJobs.java:81-132` | 1. (`order.cancel` 含 `UserAccount FOR UPDATE`)<br>2. `TradeOrder(orderId) FOR UPDATE`<br>3. `PaymentOrder(pay_orderId) FOR UPDATE` (若有)<br>4. `StockReservation(orderId) FOR UPDATE`<br>5. 按 `stockId ASC` 锁 `InventoryItem FOR UPDATE` + CAS `save` | • 无 `PaymentOrder` 或已 `CLOSED`：直接释放<br>• `TEST` 超时或 `BANK` 未交水单超时：关支付单并释放<br>• 财务 `confirmUnpaid`：`CLOSING` 态人工关单释放<br>• 微信：查单确认为 `CLOSED`（或无预付/超 120s 404 双查确认）才释放；否则留 `CLOSING` | • `InventoryItem`: `reserved -= qty`（`available` 加回 `qty`）<br>• `StockReservation -> RELEASED`<br>• `TradeOrder -> CANCELLED` | `save(InventoryItem)` 同事务同步更新 `catalog_projection.available_qty += qty`（**同步**） |
| W9 | `AfterSalesCases#applyRefundFact` — **分支 A：正常售后退款**<br>(`afterSalesId != null`：`confirmRefund` / `WechatPaymentCases#applyRefund` / `resolveAbnormalRefund`) | `AfterSalesCases.java:343-391` | 1. (`resolveAbnormalRefund` 含 `UserAccount(finance) FOR UPDATE`)<br>2. `TradeOrder(orderId) FOR UPDATE`<br>3. `PaymentOrder(pay_orderId) FOR UPDATE`<br>4. `RefundOrder(refundId) FOR UPDATE`<br>5. `unique_claim("refundProvider", ...)`<br>6. `AfterSalesCase(afterSalesId) FOR UPDATE`<br>7. 按 `stockId ASC` 锁 `InventoryItem FOR UPDATE` + CAS `save`<br>8. `FulfillmentDispatch` / `Shipment(PICKUP)` / `InvoiceRequest FOR UPDATE` | 双人复核 `requireIndependentApprover`；`amount == refund.amountCents`；`nextQuota <= sold` | • `InventoryItem`: **`onHand` 不变、`reserved` 不变、`sold` 不变、`refundRestockQuota += qty`**（`available()` **不增加**！）<br>• `TradeOrder.refundBudget`: `held -> paid`，按 `forRefundOnly` 记 `unshippedRefundedQty` / `inTransitRefundedQty` 并核减待自提 `Shipment` | `save(InventoryItem)` 同事务写入 `available_qty`（仍为未加回的旧 `available()`，同步但未回补可售） |
| W10 | `AfterSalesCases#applyRefundFact` — **分支 B：迟到付款异常冲正**<br>(`afterSalesId == null`，即 `late_<orderId>`) | `AfterSalesCases.java:391-400` | 1~5 同 W9 -> 6. `StockReservation(orderId) FOR UPDATE` -> 7. (若 `hold.isReserved()`) 按 `stockId ASC` 锁 `InventoryItem FOR UPDATE` + CAS `save` | `TradeOrder.state == PAYMENT_EXCEPTION`；全额冲正 | • 若此前为 `CLOSING -> PAYMENT_EXCEPTION`（`hold == RESERVED`）：`InventoryItem.reserved -= qty`（`available += qty`），`hold -> RELEASED`<br>• 若此前已 `CANCELLED -> PAYMENT_EXCEPTION`（`hold == RELEASED`）：**不改库存**（防重复释放） | 若触发释放，`save(InventoryItem)` 同事务同步更新 `catalog_projection.available_qty`（**同步**） |
| N/A | `CheckoutCases#preview` & `FulfillmentCases`（`ship` / `dispatchShip` / `supplierApiShip` / `receive` / `pickup`） | `CheckoutCases.java:42-221`<br>`FulfillmentCases.java:47-491` | `preview` 仅无锁读 `availableQuantity`；`FulfillmentCases` 仅锁 `TradeOrder`、`FulfillmentDispatch`、`Shipment` | `ship` 校验 `shipped + qty <= ordered - unshippedRefunded` 且 `held() == 0`；`pickup` 校验 `held() == 0`；**`receive` 漏检 `held() == 0`（见 `C-01`）** | **对 `InventoryItem` 与 `StockReservation` 零写操作**（实物扣库已在 W7 付款确认时前置完成） | 无库存变动 |

---

---

## 二、订单金额、支付事实、退款预算与渠道流水守恒体系（专项 D & G）


设单笔交易订单 $O$（`TradeOrder`），其订单行集合为 $L = \{l_1, \dots, l_n\}$，唯一关联支付单（若已创建）为 $P = \text{PaymentOrder}(\text{"pay\_"} + O.\text{id})$，售后单集合为 $A_O$，关联退款单集合为 $R_O = \{r \in \text{RefundOrder} \mid r.\text{orderId} = O.\text{id}\}$（含售后退款 `refund_<asId>` 与迟到款冲正退款 `late_<orderId>`）。所有金额单位严格为整数人民币分（`long`），采用 `Math.addExact` / `Math.multiplyExact` 防溢出。

### 1.1 订单定价与构成守恒（`TradeOrder.java:18-38`）
$$\forall l \in L:\quad l.\text{quantity} > 0,\quad l.\text{goodsCents} > 0$$
$$O.\text{goodsCents} = \sum_{l \in L} l.\text{goodsCents}, \qquad O.\text{totalCents} = O.\text{goodsCents} + O.\text{freightCents} \quad (O.\text{freightCents} \ge 0)$$

### 1.2 支付事实与退款累计守恒（`PaymentOrder.java:13-18, 71-91`）
- **一单一支付单与应收对齐**：
  $$P.\text{id} = \text{"pay\_"} + O.\text{id}, \qquad P.\text{amountCents} = O.\text{totalCents} > 0, \qquad P.\text{payeeRef} = O.\text{payeeRef}$$
- **到账事实状态与累计退款上界**：
  $$P.\text{state} \in \{\text{PENDING}, \text{CLOSED}\} \implies P.\text{paidAt} = \text{null} \land P.\text{providerTradeNo} = \text{null} \land P.\text{refundedCents} = 0$$
  $$P.\text{state} = \text{SUCCEEDED} \implies P.\text{paidAt} \neq \text{null} \land P.\text{providerTradeNo} \neq \text{null} \land 0 \le P.\text{refundedCents} \le P.\text{amountCents}$$
- **已确认退款总额强等式**（由 `AfterSalesCases.applyRefundFact:363` 在同一数据库事务内原子更新 `PaymentOrder.refund`、`TradeOrder.refundBudget` 与 `RefundOrder.confirm*` 保证）：
  $$P.\text{refundedCents} = O.\text{refundBudget}.\text{refunded()} = \sum_{r \in R_O,\; r.\text{state} = \text{SUCCEEDED}} r.\text{amountCents}$$

### 1.3 `RefundBudget` 预占—释放—确认三态守恒（`RefundBudget.java:24-153`）
对任意订单行 $l \in L$：
$$0 \le \text{heldQty}[l] + \text{paidQty}[l] \le l.\text{quantity}$$
$$0 \le \text{unshippedRefundedQty}[l] + \text{inTransitRefundedQty}[l] \le \text{paidQty}[l]$$
$$0 \le \text{heldCents}[l] + \text{paidCents}[l] \le l.\text{goodsCents}$$
$$0 \le \text{freightHeld} + \text{freightPaid} \le O.\text{freightCents}$$
定义预占总额与已退总额：
$$O.\text{refundBudget}.\text{held()} = \sum_{l \in L} \text{heldCents}[l] + \text{freightHeld}, \qquad O.\text{refundBudget}.\text{refunded()} = \sum_{l \in L} \text{paidCents}[l] + \text{freightPaid}$$
恒满足全局上限不变量（`TradeOrder.java:37`）：
$$0 \le O.\text{refundBudget}.\text{held()} + O.\text{refundBudget}.\text{refunded()} \le O.\text{totalCents}$$

- **与在途售后/退款单的守恒映射**：
  - 正常履约订单（$O.\text{paymentState} = \text{PAID}$）：
    $$O.\text{refundBudget}.\text{held()} = \sum_{a \in A_O,\; a.\text{state} \notin \{\text{CLOSED}, \text{REFUNDED}\}} a.\text{allocation}.\text{total()} \;\ge\; \sum_{r \in R_O,\; r.\text{state} \in \{\text{REQUESTED}, \text{EXECUTING}, \text{UNKNOWN}, \text{ABNORMAL}\}} r.\text{amountCents}$$
    （注：售后单从 `APPLIED` 到 `APPROVED` 期间已预占 `held()`，在 `refund.request` 进入 `REFUNDING` 后生成等额 `RefundOrder`。）
  - 迟到款异常订单（$O.\text{state} = \text{PAYMENT\_EXCEPTION},\; O.\text{paymentState} = \text{CAPTURED\_EXCEPTION}$）：
    - 未调用 `payment.reverseLate` 前：$\text{held()} = 0,\; \text{refunded()} = 0,\; R_O = \emptyset$；
    - 调用 `payment.reverseLate` 后、退款确认前：$R_O = \{r_{\text{late}}\},\; r_{\text{late}}.\text{amountCents} = O.\text{totalCents},\; \text{held()} = O.\text{totalCents},\; \text{refunded()} = 0$；
    - 退款确认后（$O.\text{state} = \text{CANCELLED},\; O.\text{paymentState} = \text{REFUNDED\_EXCEPTION}$）：$\text{held()} = 0,\; \text{refunded()} = P.\text{refundedCents} = O.\text{totalCents}$。

### 1.4 履约数量、开票净额与供应商参考结算联动不变量
- **履约与售后数量耦合不变量**（`TradeOrder.java:30-36`）：
  $$\forall l \in L:\quad 0 \le \text{shipped}[l] + \text{unshippedRefundedQty}[l] \le l.\text{quantity}, \qquad 0 \le \text{received}[l] + \text{inTransitRefundedQty}[l] \le \text{shipped}[l]$$
- **自营电子发票净额守恒**（`InvoiceCases.java:70-75, 146-148`，仅当 $\text{held()} = 0$ 时允许开票）：
  $$\text{invoicableCents} = O.\text{totalCents} - O.\text{refundBudget}.\text{refunded()}$$
  若开票后发生任意确认退款（`AfterSalesCases.java:413-425`），`ISSUED` 发票自动转 `RED_FLUSH_REQUIRED`，`REQUESTED` 发票自动 `REJECTED`。

### 1.5 外部渠道流水号唯一认领不变量与已发现破口
- **设计目标**：同一外部收款流水号或退款单号至多认领一笔本地单据：
  $$\text{unique\_claim}(\text{"paymentProvider"},\; \text{SHA256}(\text{channel} + \text{":"} + \text{payeeRef} + \text{":"} + \text{providerTradeNo})) \mapsto P.\text{id}$$
  $$\text{unique\_claim}(\text{"refundProvider"},\; \text{SHA256}(\text{channel} + \text{":"} + \text{payeeRef} + \text{":"} + \text{providerRefundNo})) \mapsto R.\text{id}$$
- **审计发现的守恒破口**：
  1. **跨渠道命名空间错位（见 `D-02`）**：微信异常退款线下公户打款收口（`resolveAbnormalRefund`）仍以父单 `payment.channel() = "WECHAT"` 计算 `refundProvider` 哈希，导致同一张企业网银付款回单号可同时在 `resolveAbnormalRefund`（占 `WECHAT` 桶）和 `confirmRefund`（占 `BANK` 桶）各核销一笔退款，打破“一笔外部出金至多核销一笔本地退款”的资金守恒。
  2. **大小写未规范化与公户跨商家 `payeeRef` 分桶（见 `D-03`）**：人工录入的 `bankReference` / `externalReference` / `offlineReference` 未统一大小写，`"cmb001"` 与 `"CMB001"` 可认领两笔不同订单或两笔退款；且单一共享公户下不同 `payeeRef` 分桶允许同一银行流水号跨商家重复认领。
  3. **第三方商家误绑自营公户（见 `D-01`）**：`BANK` 渠道未限制 `SELF_OPERATED`，导致第三方商家订单引导买家向平台自营公户汇款，实际资金流入账户与账面 `payeeRef` 主体不一致。

---

### 2.6 支付退款状态机、全局锁序与历史 PR #95 主线保持性核查

### 2.1 状态机全景

```mermaid
stateDiagram-v2
    state "TradeOrder (state / paymentState)" as TO {
        [*] --> PENDING_UNPAID: checkout.place (锁库存 RESERVED)
        PENDING_UNPAID: PENDING_PAYMENT / UNPAID
        CLOSING_UNPAID: CLOSING / UNPAID
        ACTIVE_PAID: ACTIVE / PAID
        COMPLETED_PAID: COMPLETED / PAID
        CLOSED_PAID: CLOSED / PAID (100% 售后退完)
        CANCELLED_UNPAID: CANCELLED / UNPAID
        PAY_EX: PAYMENT_EXCEPTION / CAPTURED_EXCEPTION
        CANCELLED_REF_EX: CANCELLED / REFUNDED_EXCEPTION

        PENDING_UNPAID --> ACTIVE_PAID: applyFact (hold=RESERVED && paidAt<=expiresAt)
        CLOSING_UNPAID --> ACTIVE_PAID: applyFact (hold=RESERVED && paidAt<=expiresAt)
        PENDING_UNPAID --> CLOSING_UNPAID: order.cancel(有PENDING支付单) / expire(WECHAT或有水单BANK)
        PENDING_UNPAID --> CANCELLED_UNPAID: order.cancel(无支付单或CLOSED) / expire(无支付单、TEST、无水单BANK)
        CLOSING_UNPAID --> CANCELLED_UNPAID: payment.closeUnpaid / wechat.close / expire(无水单BANK)
        PENDING_UNPAID --> PAY_EX: applyFact (paidAt > expiresAt)
        CLOSING_UNPAID --> PAY_EX: applyFact (paidAt > expiresAt 或 hold!=RESERVED)
        CANCELLED_UNPAID --> PAY_EX: 迟到微信回调 / verifyBank / claimBank
        PAY_EX --> CANCELLED_REF_EX: reverseLate + (confirmRefund | wechat.refund | refund-abnormal-resolve)
        ACTIVE_PAID --> COMPLETED_PAID: 全部签收或(签收+已退数量==下单量 且 held==0)
        ACTIVE_PAID --> CLOSED_PAID: refunded == totalCents
        COMPLETED_PAID --> CLOSED_PAID: refunded == totalCents
    }
```

- **`PaymentOrder` 状态机**：`PENDING` $\to$ `SUCCEEDED`（`confirm`）或 `PENDING` $\to$ `CLOSED`（`close`）；当发生关单后迟到入账时允许 `CLOSED` $\to$ `SUCCEEDED`（若原为 `CLOSED` 的 `WECHAT` 单且买家改走公户电汇，`claimBank` 允许先执行 `switchClosedChannelToBank()` 再转 `SUCCEEDED`）。
- **`PaymentVoucher` 状态机**：`SUBMITTED` $\to$ `VERIFIED` | `REJECTED`（注意：**缺少在父支付单已被其他水单核验 `SUCCEEDED` 或被 `confirmUnpaid` 关单时的连带终态收口，见 `D-07`**）。
- **`RefundOrder` 状态机**：
  - `BANK` / `TEST`：`REQUESTED` $\to$ `SUCCEEDED`（`confirmRefund` 双人复核一步确认）。
  - `WECHAT`：`REQUESTED` $\xrightarrow{\text{executeRefund 独立财务授权}}$ `EXECUTING` $\to$ `SUCCEEDED` | `UNKNOWN`（网络超时/5xx）| `ABNORMAL`（微信返回 `ABNORMAL` 或 `CLOSED`）；`UNKNOWN` $\xrightarrow{\text{sweep 先查单后原号重发}}$ `EXECUTING` | `SUCCEEDED` | `ABNORMAL`；`ABNORMAL` $\xrightarrow{\text{迟到 REFUND.SUCCESS 回调 或 resolveAbnormalRefund}}$ `SUCCEEDED`（注意：**缺少未出金关闭/撤回并释放 `RefundBudget` 的状态出口，见 `D-05`**）。

### 2.2 全局数据库行锁顺序（Global Lock Ordering）核查
在 `JdbcUnitOfWork`（`READ_COMMITTED` + `SELECT ... FOR UPDATE` + 死锁重试 3 次）下，核查所有并发写路径锁序：
1. **买家侧创建/取消/预支付/传水单/开售后**：`UserAccount(buyer)` $\to$ `TradeOrder` $\to$ `PaymentOrder` $\to$ `StockReservation` $\to$ `InventoryItem (stockId ASC)`（或 `AfterSalesCase`）。
2. **支付入账确认（`applyPayment` / `verifyBank` / `claimBank` / `testConfirm`）**：`UserAccount(ownerId)` $\to$ `TradeOrder` $\to$ `PaymentOrder` $\to$ (`PaymentVoucher`) $\to$ `StockReservation` $\to$ `InventoryItem (stockId ASC)`。
3. **关单释放（`confirmUnpaid` / `closeVerified` / `ReliabilityJobs.expire`）**：`TradeOrder` $\to$ `PaymentOrder` $\to$ `StockReservation` $\to$ `InventoryItem (stockId ASC)`（严格为支付入账锁序列的子序列，方向一致，无环路）。
4. **退款确认（`confirmRefund` / `applyRefund` / `resolveAbnormalRefund`）**：(`UserAccount(financeOperator)`) $\to$ `TradeOrder` $\to$ `PaymentOrder` $\to$ `RefundOrder` $\to$ [`AfterSalesCase` $\to$ `InventoryItem (stockId ASC)` 或 `StockReservation` $\to$ `InventoryItem (stockId ASC)`] $\to$ `FulfillmentDispatch (supplierId ASC)` $\to$ `Shipment (id ASC)` $\to$ `InvoiceRequest`。
5. **结论**：跨聚合行锁均严格遵循 `UserAccount -> TradeOrder -> PaymentOrder -> RefundOrder/Voucher -> AfterSalesCase/StockReservation -> InventoryItem(ASC) -> Dispatch/Shipment/Invoice` 单向拓扑，**不存在锁序反转死锁**。

### 2.3 历史 PR #95（`0032a8b`）及相关支付整改在 `5c53df97` 上的复核
- **PR #76（`e59707a`）+ PR #95（`0032a8b`）**：
  - 将库存预占确认/释放收敛至 `TransactionalPaymentReservationRepository`，并在 `0032a8b` 中移除跨领域服务 `PaymentCapture`，改为由领域聚合自身表达：`StockReservation.isReserved()` + `TradeOrder.acceptsPaymentAt(paidAt)`，并在 `tools/naming/domain-edges.allow` 中彻底切断 `payment -> trade` 与 `payment -> inventory` 依赖。
  - **验证结论**：主干重构在聚合边界与正常/取消竞态准时入账场景下成立（`PaymentReservationVerification` 与 `MySqlVerification.M020` 覆盖了多行库存第二行失败整体回滚及 `unique_claim` 回滚）；但遗留了两个边界死角：
    1. 当 `hold.isReserved() == true` 而 `paidAt > order.expiresAt()`（迟到入账）时，`PaymentCases.applyFact:287-297` 将订单打入不可发货的 `PAYMENT_EXCEPTION`，却**未在原事务内立即释放 `hold`**，导致死单继续占用商家可售库存直至双人财务走完退款闭环（见 `D-07`）；
    2. `TradeOrder.acceptsPaymentAt` 采用 `!paidAt.isAfter(expiresAt)`（`<=`），而 `ReliabilityJobs.expire` 采用 `!now.isBefore(expiresAt)`（`>=`），在 `t == expiresAt` 精确边界上语义相悖（见 `D-08`）。

---

### 2.7 对账、开票可开净额、供应商净结算与看板统计公式核查

### 2.1 订单计价与退款预算守恒公式（`TradeOrder` & `RefundBudget`）
- **下单成交总额**（`CheckoutCases.java` / `TradeOrder.java:36-41`）：
  $$\text{totalCents} = \text{goodsCents} + \text{shippingCents}, \quad \text{goodsCents} = \sum_{i} \text{unitPriceCents}_i \times \text{quantity}_i$$
- **退款资金守恒不变量**（`RefundBudget.java:20-34`、`PaymentOrder.java:28`）：
  $$0 \le \text{held} \le \text{totalCents}, \quad 0 \le \text{refunded} \le \text{totalCents}, \quad \text{held} + \text{refunded} \le \text{totalCents}$$
  $$0 \le \text{paymentOrder.refundedCents} \le \text{paymentOrder.amountCents}$$
- **退款履约阶段数量拆分公式**（`RefundFulfillmentAllocation.java:29-55`）：
  对订单明细行 $i$（下单量 $Q_{\text{ord}}$、当前已发量 $Q_{\text{ship}}$、当前已收量 $Q_{\text{recv}}$，历史累计未发已退 $U_0$、在途已退 $T_0$）：
  $$\text{unshippedCapacity}_i = \max\bigl(0,\; Q_{\text{ord}} - Q_{\text{ship}} - U_0\bigr), \quad \Delta U_i = \min\bigl(\Delta Q_{\text{ref}},\; \text{unshippedCapacity}_i\bigr)$$
  $$\text{inTransitCapacity}_i = \max\bigl(0,\; Q_{\text{ship}} - Q_{\text{recv}} - T_0\bigr), \quad \Delta T_i = \min\bigl(\Delta Q_{\text{ref}} - \Delta U_i,\; \text{inTransitCapacity}_i\bigr)$$
  剩余 $\Delta P_i = \Delta Q_{\text{ref}} - \Delta U_i - \Delta T_i$ 自然归属签收后退货/仅退款量。

### 2.2 财务双模式渠道对账公式（`ReconciliationCases` & `StatementMatching`）
- **模式判定**（`ReconciliationCases.java:106`）：
  $$\text{ledgerMode} = (\text{periodStart} \neq \text{null}) \lor \bigl(\exists r \in \text{rows}:\; \text{entryType}(r) \neq \text{"SUMMARY"}\bigr)$$
- **时间窗口过滤（半开区间）**（`ReconciliationCases.java:205, 221-224, 296-298`）：
  $$\text{inWindow}(t, S, E) \iff (t \neq \text{null}) \land \neg(t < S) \land (t < E) \iff t \in [S, E)$$
  - 支付时间取 $t_{\text{pay}} = \text{payment.paidAt()}$；
  - 退款时间取 $t_{\text{ref}} = \text{refund.providerRefundedAt()} \neq \text{null} \ ? \ \text{refund.providerRefundedAt()} : \text{refund.confirmedAt()}$。
- **比对判定**：
  - **汇总模式（Legacy Summary）**：逐笔比对 `(channel, payeeRef, providerTradeNo)` 下的 `row.paidCents == payment.amountCents` 且 `row.refundedCents == payment.refundedCents`（`StatementMatching.java:45-47`）。
  - **双流明细模式（Ledger Mode）**：
    - 收款流：比对 `(channel, payeeRef, providerTradeNo)` 下 `row.paidCents == payment.amountCents`；
    - 退款流：比对 `(parent.channel, parent.payeeRef, providerRefundNo)` 下 `row.refundedCents == refund.amountCents`；
    - 异常挂账标记：若 `TradeOrder.state == "PAYMENT_EXCEPTION"`，额外追加 `PAYMENT_EXCEPTION:<orderId>`（`StatementMatching.java:49-50`）。

### 2.3 合作供应商代发结算参考成本公式（`SupplierReconciliationQueryService.java:105-136`）
对每个代发派单行 $l$（派单量 $Q_{\text{ord}}$、供应商已发量 $Q_{\text{ship}}$、买家已收量 $Q_{\text{recv}} = \min(Q_{\text{ord}}, \text{order.received}[l])$、已退总件数 $Q_{\text{ref}} = \text{paidQty}[l]$、未发已退 $U = \text{unshippedRefundedQty}[l]$、在途已退 $T = \text{inTransitRefundedQty}[l]$）：
$$P_{\text{post}} = \min\Bigl(Q_{\text{recv}},\; \max\bigl(0,\; Q_{\text{ref}} - U - T\bigr)\Bigr)$$
$$D_{\text{ship}} = \min\bigl(Q_{\text{ship}},\; T + P_{\text{post}}\bigr)$$
$$Q_{\text{netShip}} = \max\bigl(0,\; Q_{\text{ship}} - D_{\text{ship}}\bigr), \qquad Q_{\text{netRecv}} = \max\bigl(0,\; Q_{\text{recv}} - P_{\text{post}}\bigr)$$
$$C_{\text{unit}} = \text{ coalesce}\bigl(\text{orderLine.supplierCostCents},\; \text{dispatchLine.supplierCostCents},\; 0\bigr)$$
$$\text{shippedCostCents} = C_{\text{unit}} \times Q_{\text{netShip}}, \qquad \text{receivedCostCents} = C_{\text{unit}} \times Q_{\text{netRecv}}$$
（当 `resolvedCostCents == null` 时，明细行输出 `unitCostCents = null, shippedCostCents = null, receivedCostCents = null`，汇总 `summary` 按 `0` 累加。）

### 2.4 自营订单净可开票金额公式（`InvoiceCases.java:73-75, 146-148`）
$$\text{前置门禁}: \quad \text{merchant.selfOperated()} = \text{true} \;\land\; \text{order.paymentState} = \text{"PAID"} \;\land\; \text{order.state} \notin \{\text{"CANCELLED"}, \text{"PAYMENT\_EXCEPTION"}\} \;\land\; \text{order.refundBudget().held()} = 0$$
$$\text{invoicableCents} = \text{order.totalCents()} - \text{order.refundBudget().refunded()} > 0$$
- **财务开具复核门禁**：`issue()` 时再次强校验 `order.refundBudget().held() == 0` 且 `currentNet == current.amountCents()`，否则抛 `REFUND_IN_PROGRESS_BLOCKS_INVOICE` 或 `INVOICE_AMOUNT_STALE`。

### 2.5 平台与商家经营看板公式（`DashboardQueryService.java:54-67`）
- $\text{ordersCreated} = |\{o \in \text{TradeOrder} : o.\text{createdAt} \ge W_{\text{start}}\}|$
- $\text{paidOrders} = |\{p \in \text{PaymentOrder} : p.\text{state}=\text{"SUCCEEDED"} \land p.\text{paidAt} \ge W_{\text{start}}\}|$（**存在缺陷 `G-04`：未剔除 `PAYMENT_EXCEPTION` 异常迟到款**）
- $\text{paidGmvCents} = \sum \{p.\text{amountCents} : p.\text{state}=\text{"SUCCEEDED"} \land p.\text{paidAt} \ge W_{\text{start}}\}$（**存在缺陷 `G-04`**）
- $\text{refundedCents} = \sum \{r.\text{amountCents} : r.\text{state}=\text{"SUCCEEDED"} \land r.\text{confirmedAt} \ge W_{\text{start}}\}$（**存在缺陷 `G-13`：使用本地 `confirmedAt` 而非渠道 `providerRefundedAt`，且未输出净实收 `netPaidCents`**）

---

---

## 三、履约、包裹、自提、代发与售后跨 8 域数量守恒体系（专项 E & F）

### 3.1 三种履约模式隔离机制

### 2.1 三种履约场景的建模正交性
系统通过两个正交枚举刻画履约模型：
1. **备货履约归属 `FulfillmentMode`**（`OrderLine` / `WholesaleOffer` / `ClearanceLot` 级）：`COMPANY_WAREHOUSE`（公司仓/商家自有仓） vs `SUPPLIER_DROPSHIP`（合作供应商一件代发）。
2. **交付方式 `DeliveryMethod`**（`TradeOrder.delivery` 整单级）：`SHIP`（快递物流） vs `PICKUP`（门店自提）。
3. **组合约束**：`WholesaleOffer.java:60-63`、`ClearanceLot.java:49-52`、`FulfillmentCases.java:69, 145, 246` 强制禁止 `SUPPLIER_DROPSHIP + PICKUP`（`DROPSHIP_PICKUP_NOT_SUPPORTED`）。因此全系统合法履约组合严格收敛为三类：
   - **场景 1**：`COMPANY_WAREHOUSE` + `SHIP`（自有仓快递发货）
   - **场景 2**：`SUPPLIER_DROPSHIP` + `SHIP`（合作供应商一件代发：支持供应商门户 `dispatch.ship`、供应商 ERP API 回调 `/api/supplier-api/shipments`、商家兜底 `shipment.create`）
   - **场景 3**：`COMPANY_WAREHOUSE` + `PICKUP`（门店自提：下单固化 `PickupPoint` 快照 -> 商家备货 `shipment.create` 签发 `READY` 包裹与 8 位 HMAC 提货码 -> 买家端取码 -> 门店 `lookup` 核查与 `shipment.pickup` 核销）

### 2.2 重点核查：同单多供应商拆单 & “自营仓行 + 代发行”混合批发订单的隔离性与双发风险
当一笔批发订单（`WHOLESALE` + `SHIP`）同时包含自营仓行 $L_W$（`COMPANY_WAREHOUSE`）、供应商 A 代发行 $L_{A}$、供应商 B 代发行 $L_{B}$ 时：

1. **支付成功后派单拆分（`PaymentCases.applyFact:291` -> `SupplierDispatchSettlement.onPayment:28-55`）**：
   - `linesBySupplier(order)` 仅筛选 `fulfillmentMode == SUPPLIER_DROPSHIP && !supplierId.isBlank()` 的订单行，按 `supplierId`（`TreeMap` 字典序）分组。
   - 自营仓行 $L_W$ **不生成** `FulfillmentDispatch`；供应商 A、B 各生成一张独立的 `FulfillmentDispatch`，仅含各自归属的 `DispatchLine` 及收件人姓名/电话/地址，不包含订单总价、买家实付价及其他行信息；读取时 `forSupplierView()`（`FulfillmentDispatch.java:125-129`）进一步抹除 `supplierCostCents`。
   - 幂等性由支付事务内的 `unique_claim`（命名空间 `"orderSupplierDispatch"`，键 `orderId + ":" + supplierId`）保障。

2. **包裹级防混装（`FulfillmentCases.createOrderShipment:215-227`）**：
   - 遍历本次发货 `quantities.keySet()` 对应的 `OrderLine`，强制校验同一 `Shipment` 内所有行的 `(fulfillmentMode, supplierId)` 完全一致，否则抛 `422 MIXED_FULFILLMENT_OWNER_IN_SHIPMENT`。禁止同一包裹混装“自营仓 + 供应商”或“供应商 A + 供应商 B”。

3. **商家误发代发行与双倍发货深度核查（数据层防超发 vs 业务/UI 层物理双发漏洞 — 见缺陷 `E-08`）**：
   - **数据库账本层（不会出现数字双倍记账）**：无论商家调用 `shipment.create`（`trackingSource="OPS_MANUAL"`）、供应商门户调用 `dispatch.ship`（`"SUPPLIER_PORTAL"`）还是 ERP 回调 `/api/supplier-api/shipments`（`"SUPPLIER_API"`），均统一汇聚到 `createOrderShipment`，按固定锁序先 `SELECT ... FOR UPDATE` 锁住 `TradeOrder` 执行 `order.ship(quantities)`，再在 `fulfillmentMode == SUPPLIER_DROPSHIP` 时通过 `TransactionalShipmentRecordingRepository.recordSupplierShipment`（`L17-26`）`FOR UPDATE` 锁住对应的 `FulfillmentDispatch` 并同步累加 `dispatch.shipped`、流转 `PARTIALLY_SHIPPED / SHIPPED`。因此若商家先通过 `shipment.create` 发了 $L_A$，数据库内 `dispatch_A` 立即变为 `SHIPPED`，后续供应商再调接口会被 `OVERSHIP` / `DISPATCH_NOT_SHIPPABLE` 拦截，**数字层 `shipped` 不会超过 `ordered`**。
   - **业务隔离与前端交互层（存在严重误操作与物理双倍发货漏洞 `E-08`）**：
     1. 后端 `FulfillmentCases.ship`（`shipment.create`）将“运营代发兜底”做成了无条件放行——无需任何显式 `overrideSupplierDispatch` 确认标志即可直接发运 `SUPPLIER_DROPSHIP` 行。一旦供应商 ERP 已拉走 `PENDING` 派单甚至已通过 `/api/waybills/issue` 打出面单并将实物交给快递揽收（尚未回传单号），商家仓管误调 `shipment.create` 会抢占额度，导致**线下物理双倍发货**，且真正发了货的供应商回调被 `422 OVERSHIP` 拒之门外。
     2. 更严重的是，商家后台 `merchantApi.ts:1418-1434`（`mapTradeOrderToOrder`）在转换订单行时**彻底丢弃了 `fulfillmentMode` 和 `supplierId` 字段**，`ShippingPage.tsx:1292-1296` 的发货抽屉默认开启“整单齐发”，把自营仓行和代发行全部预填进同一次 `shipment.create` 请求！导致：
        - 对**混合履约订单**（含自营仓 + 代发），商家仓管点击默认“确认发货” **100% 报错 `MIXED_FULFILLMENT_OWNER_IN_SHIPMENT`**（且该错误码未配置中文文案，直接裸露英文码）；
        - 对**纯代发订单**（或混合单发完自营仓行后），商家发货台与普通自营待发单混排且无任何“已派发供应商”标识，直接诱导商家仓管误录单发货。

---

### 3.2 履约与包裹精确数量守恒方程

设订单 $O$ 包含订单行集合 $L(O)$。对任意订单行 $i \in L(O)$，定义以下持久化状态量：

- $Q_{\text{ord}}(i) = \text{line}_i.\text{quantity} \in \mathbb{Z}^+$：成交快照订购数量（`OrderLine.java:6`）。
- $\mathcal{S}(O)$：归属订单 $O$ 的全部 `Shipment` 集合；其中活跃有效包裹子集 $\mathcal{S}_{\text{eff}}(O) = \{ s \in \mathcal{S}(O) \mid s.\text{state} \neq \text{"CANCELLED"} \}$（仅未核销 `PICKUP` 包裹全量退货作废时进入 `CANCELLED`，此时原 `s.quantities` 仅作历史快照保留，`Shipment.java:109-114`）。
- $Q_{\text{ship}}(i) = O.\text{shipped}[i]$：订单级当前有效已发货/已备妥数。
- $Q_{\text{disp}}(i) = D_{O,\text{sup}(i)}.\text{shipped}[i]$（当 $\text{line}_i.\text{fulfillmentMode} = \text{SUPPLIER\_DROPSHIP}$ 时）：对应供应商派单上的已发货数（派单行初始应发量恒为 $D.\text{line}(i).\text{quantity} = Q_{\text{ord}}(i)$）。
- $Q_{\text{recv}}(i) = O.\text{received}[i]$：订单级累计已签收/已自提核销数。
- $Q_{\text{held}}(i) = O.\text{refundBudget}.\text{heldQty}[i]$：未结案售后（`AfterSalesCase.state` $\notin \{\text{CLOSED}, \text{REFUNDED}\}$ 或逾期付款冲正 `late_*`）冻结数量；进一步按活跃售后类型拆分为：
  $$Q_{\text{held}}(i) = Q_{\text{held}}^{\text{RO}}(i) + Q_{\text{held}}^{\text{RR}}(i)$$
  其中 $Q_{\text{held}}^{\text{RO}}(i)$ 为活跃 `REFUND_ONLY` 占用量，$Q_{\text{held}}^{\text{RR}}(i)$ 为活跃 `RETURN_REFUND` 占用量（`AfterSalesCases.java:48-56`）。
- $Q_{\text{paid}}(i) = O.\text{refundBudget}.\text{paidQty}[i]$：渠道已确认成功的累计退款总件数。
- $Q_{\text{ref,unship}}(i) = O.\text{refundBudget}.\text{unshippedRefundedQty}[i]$：已确认退款中冲抵“未发货余量 + 已备妥未核销自提退回量”的件数。
- $Q_{\text{ref,transit}}(i) = O.\text{refundBudget}.\text{inTransitRefundedQty}[i]$：已确认退款中冲抵“快递在途未签收余量”的件数。
- $Q_{\text{ref,post}}(i)$（派生量，无独立持久化字段，`AfterSalesCases.java:65`、`SupplierReconciliationQueryService.java:112-113`）：已确认退款中属于“签收后退货退款（`RETURN_REFUND`）或签收后协商免退货仅退款（`REFUND_ONLY`）”的件数：
  $$Q_{\text{ref,post}}(i) \triangleq Q_{\text{paid}}(i) - Q_{\text{ref,unship}}(i) - Q_{\text{ref,transit}}(i)$$

### 3.1 核心守恒方程组与边界不等式

| 编号 | 守恒方程 / 不等式 | 物理与业务含义 | 代码强制位置与审计验证结果 |
| :--- | :--- | :--- | :--- |
| **Eq-1 (包裹-订单发货守恒)** | $\displaystyle Q_{\text{ship}}(i) = \sum_{s \in \mathcal{S}_{\text{eff}}(O)} s.\text{quantities}[i]$ | 订单有效已发量恒等于所有非 `CANCELLED` 包裹件数之和（含 `PICKUP` 部分退款同步核减 `s.quantities` 与 `O.shipped`） | `FulfillmentCases.java:213,261`、`AfterSalesCases.java:382-385,402-411` — **成立（PASS）** |
| **Eq-2 (派单-订单代发守恒)** | $\forall i \in \text{DROPSHIP}:\; D_{O,\text{sup}(i)}.\text{line}(i).\text{quantity} = Q_{\text{ord}}(i)$ 且 $Q_{\text{disp}}(i) = Q_{\text{ship}}(i)$ | 供应商派单行订购量等于订单行订购量，派单累计已发量与订单行已发量同事务原子演进 | `SupplierDispatchSettlement.java:45-46`、`TransactionalShipmentRecordingRepository.java:17-26` — **数字守恒成立，但 `FulfillmentDispatch` 缺失 $Q_{\text{ref,unship}}(i)$ 字段导致供应商端展示失步（见缺陷 `E-05`）** |
| **Eq-3 (包裹-订单实收守恒)** | $\displaystyle Q_{\text{recv}}(i) = \sum_{s \in \mathcal{S}(O)} s.\text{received}[i]$，且 $\forall s:\; 0 \le s.\text{received}[i] \le s.\text{quantities}[i]$ | 累计收货幂等非减（重复同值 $\Delta=0$ 无副作用），订单实收量恒等于各包裹实收量之和 | `Shipment.java:56-87`、`FulfillmentCases.java:280-285,420-423` — **成立（PASS）** |
| **Eq-4 (发货容量不变量)** | $0 \le Q_{\text{ship}}(i) + Q_{\text{ref,unship}}(i) \le Q_{\text{ord}}(i)$；剩余可发余量 $R_{\text{ship}}(i) = Q_{\text{ord}}(i) - Q_{\text{ship}}(i) - Q_{\text{ref,unship}}(i) \ge 0$ | 已发件数 + 未发已退取消件数 绝不超过订购量；且当 $O.\text{refundBudget}.\text{held}() > 0$ 时冻结一切新发货 | `TradeOrder.java:34,83,90`、`FulfillmentDispatch.java:100` — **成立（PASS）** |
| **Eq-5 (在途与签收容量不变量)** | $0 \le Q_{\text{recv}}(i) + Q_{\text{ref,transit}}(i) \le Q_{\text{ship}}(i)$；快递剩余可签收上限 $R_{\text{recv}}(i) = Q_{\text{ship}}(i) - Q_{\text{ref,transit}}(i) - Q_{\text{recv}}(i) \ge 0$ | 累计实收 + 在途已确认退款件数 绝不超过已发件数 | `TradeOrder.java:34,103-104` — **仅对“已确认”在途退款成立；对“进行中（`held > 0`）”的在途 `REFUND_ONLY` 未拦截签收（见缺陷 `E-02`）** |
| **Eq-6 (退款数量总预算守恒)** | $0 \le Q_{\text{held}}(i) + Q_{\text{paid}}(i) \le Q_{\text{ord}}(i)$，且 $Q_{\text{ref,unship}}(i) + Q_{\text{ref,transit}}(i) \le Q_{\text{paid}}(i)$ | 冻结中售后件数 + 已退款件数 绝不超过订购件数 | `RefundBudget.java:41,76-77,142` — **成立（PASS）** |
| **Eq-7 (退货退款实收约束)** | $Q_{\text{held}}^{\text{RR}}(i) + \max\big(0,\, Q_{\text{held}}^{\text{RO}}(i) - (Q_{\text{ord}}(i) - Q_{\text{recv}}(i) - Q_{\text{ref,unship}}(i) - Q_{\text{ref,transit}}(i))\big) + Q_{\text{ref,post}}(i) \le Q_{\text{recv}}(i)$ | 退货退款申请量不得超过扣除已退及签收后仅退款占用后的净实收保有量 | `AfterSalesCases.java:66-73` — **申请入口成立，但因 `receive` 未防 `held > 0` 抢跑，先申 `REFUND_ONLY` 后点 `receive` 会污染 $Q_{\text{ref,post}}$（见 `E-02`）** |
| **Eq-8 (订购总量全生命周期分解式)** | $\forall i:\; Q_{\text{ord}}(i) = \underbrace{R_{\text{ship}}(i)}_{\text{待发货}} + \underbrace{Q_{\text{ref,unship}}(i)}_{\text{未发已退}} + \underbrace{\big(Q_{\text{ship}}(i) - Q_{\text{recv}}(i) - Q_{\text{ref,transit}}(i)\big)}_{\text{在途待收/待自提}} + \underbrace{Q_{\text{ref,transit}}(i)}_{\text{在途已退}} + \underbrace{\big(Q_{\text{recv}}(i) - Q_{\text{ref,post}}(i)\big)}_{\text{买家净实收保有}} + \underbrace{Q_{\text{ref,post}}(i)}_{\text{签收后已退}}$ | 任意时刻，每行订购量精确守恒分解为 6 个互不重叠的非负物理/财务桶（当无在途抢跑污染时 $Q_{\text{ref,post}} \le Q_{\text{recv}}$） | 见上式各项恒等抵消验证 |
| **Eq-9 (库存与返架配额守恒)** | 设初始库存 $I_0$：下单预占 `reserved += q`；取消释放 `reserved -= q`；支付确认 `onHand -= q, reserved -= q, sold += q`；退款确认 `refundRestockQuota += q`（`onHand` 不自动加回，满足 `0 <= refundRestockQuota <= sold`）；商家核验返架 `adjust(+d)` 扣减 `sold -= consumed, refundRestockQuota -= consumed, onHand += d` | 遵循 `R-T14`：退款绝不自动虚增可售库存，清仓批次仅允许在 `refundRestockQuota` 配额内经实物核验返架 | `InventoryItem.java:9-64`、`AfterSalesCases.java:376-381` — **成立（PASS）** |
| **Eq-10 (金额与分币尾差守恒)** | $0 \le \text{held}() + \text{refunded}() \le \text{totalCents}$；对非整除行（`goodsCents % quantity != 0`）强制同一时刻 `currentHeldQty == 0` 单活跃售后互斥，末笔退清时吸收尾差 `amount = moneyRemaining` | 杜绝并发拆分吃尾差与剩余 1 分钱死锁 | `TradeOrder.java:37`、`RefundBudget.java:73-85` — **成立（PASS）** |

---

### 3.3 履约聚合状态迁移与跨聚合锁序

### 4.1 四大履约相关聚合状态机

```mermaid
stateDiagram-v2
    direction LR
    state "TradeOrder（交易与履约主状态）" as TO {
        [*] --> PENDING_PAYMENT: checkout.place
        PENDING_PAYMENT --> CLOSING: order.cancel(有PENDING支付单) / expire
        PENDING_PAYMENT --> CANCELLED: order.cancel(无活跃支付单) / expire
        CLOSING --> CANCELLED: confirmUnpaid / wechat.close / expire
        PENDING_PAYMENT --> ACTIVE: applyFact(按时且预占有效)
        CLOSING --> ACTIVE: applyFact(按时且预占有效)
        PENDING_PAYMENT --> PAYMENT_EXCEPTION: applyFact(逾期或预占已释放)
        CLOSING --> PAYMENT_EXCEPTION: applyFact(逾期或预占已释放)
        CANCELLED --> PAYMENT_EXCEPTION: claimBank(关单后公户实收到账)
        PAYMENT_EXCEPTION --> CANCELLED: exceptionRefunded(全额冲正退款完成)
        ACTIVE --> COMPLETED: receiveDelta[⚠️缺held==0守卫] / applyRefund[settled && refunded<total]
        ACTIVE --> CLOSED: applyRefund[refunded == totalCents]
        COMPLETED --> CLOSED: applyRefund[签收后全额退满 totalCents]
    }
```

```mermaid
stateDiagram-v2
    direction LR
    state "Shipment（包裹状态机）" as SH {
        [*] --> SHIPPED: createOrderShipment(method=SHIP)
        SHIPPED --> SHIPPED: correctTracking(限1次, count 0->1)
        SHIPPED --> PARTIALLY_RECEIVED: receive(0 < next < quantities)[⚠️在途部分退款后卡死于此]
        PARTIALLY_RECEIVED --> PARTIALLY_RECEIVED: receive(增量收货但未满 quantities)
        SHIPPED --> RECEIVED: receive(next == quantities)
        PARTIALLY_RECEIVED --> RECEIVED: receive(next == quantities)

        [*] --> READY: createOrderShipment(method=PICKUP)
        READY --> READY: reduceOrCancelReadyPickup(部分退款核减 quantities)
        READY --> CANCELLED: reduceOrCancelReadyPickup(待提件数全退归零, 清空pickupHash)
        READY --> RECEIVED: handover(有效期内且8位码匹配)[⚠️过期后无状态出口]
    }
```

```mermaid
stateDiagram-v2
    direction LR
    state "FulfillmentDispatch（代发派单）" as FD {
        [*] --> PENDING: onPayment(按供应商拆单)
        PENDING --> PARTIALLY_SHIPPED: recordShipped(shipped+refunded < qty)
        PENDING --> SHIPPED: recordShipped(shipped+refunded >= qty)
        PARTIALLY_SHIPPED --> PARTIALLY_SHIPPED: recordShipped(shipped+refunded < qty)
        PARTIALLY_SHIPPED --> SHIPPED: recordShipped / syncWithRefunded(anyShipped && 无待发余量)
        PENDING --> CANCELLED: syncWithRefunded(shipped==0 && 全退无余量)
    }

    state "WechatShippingSync（微信发货同步）" as WX {
        [*] --> SKIPPED_NON_WECHAT: 非真实微信支付单
        [*] --> SKIPPED_NOT_CONFIGURED: 真实微信单但未开启上报开关
        [*] --> PENDING: GoodsShipped / GoodsHandedOver 入队
        PENDING --> SYNCED: sweep 上传成功(errcode=0)
        PENDING --> FAILED: sweep 失败(attempts < 8, 指数退避)
        FAILED --> SYNCED: sweep 重试成功
        FAILED --> FAILED: sweep 失败(attempts < 8)
        FAILED --> DEAD: sweep 失败(attempts >= 8)
        FAILED --> PENDING: wechatShipping.retry
        DEAD --> PENDING: wechatShipping.retry
        SKIPPED_NOT_CONFIGURED --> PENDING: wechatShipping.retry
        SYNCED --> PENDING: correctTracking(单号更正重入队)[⚠️部分未发退款完结时未触发!]
    }
```

### 4.2 全局行锁（`SELECT ... FOR UPDATE`）获取顺序审计

在 MySQL InnoDB（`TRANSACTION_READ_COMMITTED`，`JdbcUnitOfWork.java:55`）下，各写事务获取排他行锁的严格顺序如下：

| 用例动作 | 入口方法 | 事务内 `FOR UPDATE` 行锁获取序列 | 死锁风险评估 |
| :--- | :--- | :--- | :--- |
| 支付结果落账与拆派单 | `PaymentCases.applyFact` / `WechatPaymentCases.applyPayment` | `UserAccount` -> `TradeOrder` -> `PaymentOrder` -> `StockReservation` -> `InventoryItem (stockId ASC)`（新建 `FulfillmentDispatch` 为 `INSERT`） | **无环安全** |
| 商家/供应商门户/ERP 发货 | `FulfillmentCases.ship` / `dispatchShip` / `supplierApiShip` | `TradeOrder` -> `FulfillmentDispatch`（新建 `Shipment` 为 `INSERT`） | **无环安全** |
| 买家确认收货 | `FulfillmentCases.receive` | `UserAccount` -> `TradeOrder` -> `Shipment` | **无环安全** |
| 门店自提核销 | `FulfillmentCases.pickup` | `TradeOrder` -> `Shipment` | **无环安全** |
| 物流单号更正 | `FulfillmentCases.correctTracking` | `Shipment` -> `WechatShippingSync` | **无环安全**（不锁 `TradeOrder`，若与 `receive` 并发，先得 `Shipment` 锁者胜出：若 `receive` 先胜则 `correctTracking` 读到 `RECEIVED` 抛 `SHIPMENT_TRACKING_LOCKED`；若 `correctTracking` 先胜则更新单号后 `receive` 正常签收） |
| 买家发起售后/撤回 | `AfterSalesCases.open` / `withdraw` | `UserAccount` -> `TradeOrder`（-> `AfterSalesCase`） | **无环安全** |
| 退款事实确认与履约冲抵 | `AfterSalesCases.applyRefundFact` | `TradeOrder` -> `PaymentOrder` -> `RefundOrder` -> `AfterSalesCase` -> `InventoryItem (stockId ASC)` -> `FulfillmentDispatch (supplierId ASC)` -> `Shipment (shipmentId ASC)` -> `InvoiceRequest` | **无环安全**（严格遵循全局拓扑序：`UserAccount -> TradeOrder -> PaymentOrder -> RefundOrder -> AfterSalesCase -> InventoryItem -> FulfillmentDispatch -> Shipment -> WechatShippingSync/InvoiceRequest`） |

> **锁序审计结论**：后端所有涉及 `TradeOrder`、`FulfillmentDispatch`、`Shipment` 的并发写路径均遵循严格单向锁序，且 `JdbcUnitOfWork.java:66-75` 配置了 MySQL `1213` 死锁最多 3 次退避重试，**数据库行锁层面无死锁闭环**。

---

### 3.4 售后、退货、退款跨 8 域状态联动图与锁序

### 1.1 售后、退货、退款与跨领域副作用总联动图

```mermaid
flowchart TD
    subgraph D1["1. 售后单 AfterSalesCase"]
        AS_OPEN["APPLIED<br/>(aftersales.open)"]
        AS_REJ["REJECTED<br/>(review=false / inspect=false)"]
        AS_DISP["DISPUTED<br/>(aftersales.dispute)"]
        AS_RET_REQ["RETURN_REQUIRED<br/>(RETURN_REFUND 初审/仲裁通过)"]
        AS_RET_TR["RETURN_IN_TRANSIT<br/>(aftersales.return)"]
        AS_APP["APPROVED<br/>(REFUND_ONLY 通过 / 验货通过 / 已填单号仲裁通过)"]
        AS_REFING["REFUNDING<br/>(refund.request)"]
        AS_REFED["REFUNDED<br/>(applyRefundFact)"]
        AS_CLOSED["CLOSED<br/>(withdraw / 平台仲裁驳回 / ReliabilityJobs.expire)"]

        AS_OPEN -->|商家初审同意 REFUND_ONLY| AS_APP
        AS_OPEN -->|商家初审同意 RETURN_REFUND| AS_RET_REQ
        AS_OPEN -->|商家初审驳回| AS_REJ
        AS_REJ -->|有效期内申诉| AS_DISP
        AS_REJ -->|买家撤回 / 超时 expire| AS_CLOSED
        AS_DISP -->|平台仲裁驳回| AS_CLOSED
        AS_DISP -->|平台仲裁通过 且未填退货单号| AS_RET_REQ
        AS_DISP -->|平台仲裁通过 且 REFUND_ONLY 或已填单号| AS_APP
        AS_RET_REQ -->|买家回填退货单号| AS_RET_TR
        AS_RET_REQ -->|买家撤回| AS_CLOSED
        AS_RET_TR -->|商家验货合格 approved=true| AS_APP
        AS_RET_TR -->|商家验货拒收 approved=false| AS_REJ
        AS_APP -->|商家或财务发起退款| AS_REFING
        AS_REFING -->|外部回执确认| AS_REFED
    end

    subgraph D3["3. 退款单 RefundOrder & PaymentOrder"]
        RF_REQ["REQUESTED"]
        RF_EXEC["EXECUTING<br/>(微信财务授权)"]
        RF_UNK["UNKNOWN<br/>(网络超时/5xx)"]
        RF_ABN["ABNORMAL<br/>(微信 ABNORMAL 或 CLOSED!)"]
        RF_SUC["SUCCEEDED<br/>(PaymentOrder.refundedCents += amt)"]

        AS_REFING --> RF_REQ
        RF_REQ -->|BANK/TEST confirmRefund| RF_SUC
        RF_REQ -->|WECHAT executeRefund| RF_EXEC
        RF_EXEC -->|超时| RF_UNK
        RF_EXEC -->|微信 SUCCESS 回调/查单| RF_SUC
        RF_UNK -->|sweep 查单/同单号重发| RF_SUC
        RF_EXEC -->|微信 ABNORMAL / CLOSED| RF_ABN
        RF_UNK -->|微信 ABNORMAL / CLOSED| RF_ABN
        RF_ABN -->|线下打款 resolveAbnormalRefund| RF_SUC
    end

    subgraph D245678["2/4/5/6/7/8. 退款成功同一本地事务跨领域原子联动 (applyRefundFact)"]
        ORD_UPD["2. TradeOrder & RefundBudget<br/>held -> paid; 计算 unshipped/inTransit;<br/>总额退满->CLOSED, 否则 settled->COMPLETED"]
        INV_QUOTA["4. InventoryItem<br/>onHand 不自动加回(R-T14);<br/>refundRestockQuota += confirmedQty (⚠️含未退货!)"]
        PICKUP_CUT["5a. Shipment (PICKUP=READY)<br/>reduceOrCancelReadyPickup -> 扣减或 CANCELLED;<br/>同步扣减 TradeOrder.shipped"]
        DISP_SYNC["5b/6. FulfillmentDispatch & 供应商对账<br/>仅当全部行剩余待发==0 时转 CANCELLED/SHIPPED<br/>(⚠️部分未发退款时 Dispatch 完全不变!)"]
        WX_SHIP["5c. WechatShippingSync<br/>⚠️无 RefundConfirmed 联动!<br/>拆单剩余未发全退后永不补报 is_all_delivered=true"]
        INVOICE_SYNC["7. InvoiceRequest<br/>REQUESTED -> REJECTED;<br/>ISSUED / RED_FLUSH_REQUIRED -> RED_FLUSH_REQUIRED;<br/>(⚠️RED_FLUSHED 静默跳过!)"]
        RECON_SYNC["8. ReconciliationCases<br/>⚠️微信 ABNORMAL 线下银行退款仍挂 WECHAT 渠道,<br/>导致微信与银行双边对账恒定不平!"]
    end

    RF_SUC ==> ORD_UPD
    RF_SUC ==> INV_QUOTA
    RF_SUC ==> PICKUP_CUT
    RF_SUC ==> DISP_SYNC
    RF_SUC -.->|断裂| WX_SHIP
    RF_SUC ==> INVOICE_SYNC
    RF_SUC -.->|渠道错配| RECON_SYNC
```

### 1.2 全局行锁顺序与并发安全核查

在售后与退款核心写事务中，当前代码锁序如下：
- `AfterSalesCases.open`（`L33-79`）：`UserAccount(buyer)` -> `TradeOrder` -> 创建 `AfterSalesCase`。
- `AfterSalesCases.withdraw`（`L172-182`）：`UserAccount(buyer)` -> `TradeOrder` -> `AfterSalesCase`。
- `AfterSalesCases.review(approve=false)`（`L111-127`）：`TradeOrder` -> `AfterSalesCase`。
- `ReliabilityJobs.expire`（`L147-158`）：`TradeOrder` -> `AfterSalesCase`。
- `AfterSalesCases.applyRefundFact`（`L347-425`）：
  - 正常售后退款：`TradeOrder` -> `PaymentOrder` -> `RefundOrder` -> `AfterSalesCase` -> `InventoryItem(stockId ASC)` -> `FulfillmentDispatch(supplierId ASC)` -> `Shipment(shipmentId ASC)` -> `InvoiceRequest`。
  - 迟到付款异常退款（`afterSalesId == null`）：`TradeOrder` -> `PaymentOrder` -> `RefundOrder` -> `StockReservation` -> `InventoryItem(stockId ASC)` -> `FulfillmentDispatch` -> `InvoiceRequest`。

**锁序结论**：各写路径均严格遵守 `UserAccount -> TradeOrder -> PaymentOrder -> RefundOrder -> AfterSalesCase -> StockReservation -> InventoryItem(ASC) -> FulfillmentDispatch -> Shipment -> InvoiceRequest` 的单向无环锁序，未发现死锁环（Cycle Deadlock）。但**快递收货路径 `FulfillmentCases.receive` 漏检 `TradeOrder.refundBudget.held()`**，导致逻辑层并发/先后交错竞态（详见 `F-02`）。

---

### 3.5 `RefundBudget` 分币尾差与 `RefundFulfillmentAllocation` 参数化推导

### 2.1 `RefundBudget` 分币尾差吸收算法与并发互斥推导

给定商品行 $L$，下单总件数 $Q = \text{line.quantity}() \ge 1$，商品行成交总分币 $G = \text{line.goodsCents}() \ge 1$。设当前冻结件数 $h_q$、已退件数 $p_q$、冻结金额 $h_c$、已退金额 $p_c$，本次申请件数 $q \ge 1$：

$$r_q = Q - h_q - p_q, \qquad r_c = G - h_c - p_c, \qquad \text{prop}(q) = \left\lfloor \frac{G \cdot q}{Q} \right\rfloor$$

$$\text{amount}(q) = \begin{cases} r_c, & \text{若 } h_q = 0 \land q = r_q \\ \min(r_c, \text{prop}(q)), & \text{其他} \end{cases}$$

#### （1）常规非整除议价/阶梯行守恒性验证（如 $G = 100$ 分，$Q = 3$ 件，$100 \bmod 3 = 1 \neq 0$）

| 组合场景 | 第 1 笔操作 | 第 2 笔操作 | 第 3 笔操作 | 累计退还件数/金额 | 结论 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **分 3 次各退 1 件（串行）** | $q_1=1, h_q=0, r_q=3 \Rightarrow \lfloor 100/3 \rfloor = 33$ 分（确认后 $p_q=1, p_c=33$） | $q_2=1, h_q=0, r_q=2 \Rightarrow \lfloor 100/3 \rfloor = 33$ 分（确认后 $p_q=2, p_c=66$） | $q_3=1, h_q=0, r_q=1, q_3=r_q \Rightarrow r_c = 100-66 = 34$ 分 | $3\text{ 件} / 33+33+34 = 100\text{ 分}$ | **100% 守恒无残留** |
| **先退 2 件再退 1 件（串行）** | $q_1=2, h_q=0, r_q=3 \Rightarrow \lfloor 200/3 \rfloor = 66$ 分（确认后 $p_q=2, p_c=66$） | $q_2=1, h_q=0, r_q=1, q_2=r_q \Rightarrow r_c = 100-66 = 34$ 分 | — | $3\text{ 件} / 66+34 = 100\text{ 分}$ | **100% 守恒无残留** |
| **先退 1 件（33 分）撤回后再全退 3 件** | $q_1=1 \Rightarrow h_q=1, h_c=33$；`withdraw` 调用 `release` $\Rightarrow h_q=0, h_c=0$ | $q_2=3, h_q=0, r_q=3, q_2=r_q \Rightarrow r_c = 100$ 分 | — | $3\text{ 件} / 100\text{ 分}$ | **释放 100% 可逆** |
| **并发两笔各退 1 件** | Tx1 锁 `TradeOrder`（`AfterSalesCases.java:34`），提交 $h_q=1, h_c=33$ | Tx2 获得 `TradeOrder` 行锁，命中 $G \bmod Q \neq 0 \land h_q=1 \neq 0$（`RefundBudget.java:73-75`） | — | Tx2 被 `NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS` 拒绝 | **PR #64 互斥严密**（另一入口 `resolveLatePayment` 仅在 `PAYMENT_EXCEPTION` 未付款成功态触发，与 `open` 的 `PAID` 态完全正交） |
| **整除行并发两笔（$G=300, Q=3$，先开 $q_1=1$ 未结，再开 $q_2=2$）** | $q_1=1 \Rightarrow h_q=1, h_c=100$ | $q_2=2, h_q=1, r_q=2$：虽不进 `h_q==0` 分支，但因 $G \bmod Q = 0$，$\text{prop}(2)=200 = r_c$ | 两笔均确认 | $3\text{ 件} / 100+200 = 300\text{ 分}$ | **整除行天然无尾差** |

#### （2）`RefundBudget` 边界失效点推导（详见 `F-08`）
1. **清仓 `PIECE` 议价总价低于件数（$0 < G < Q$）时部分售后算术下溢**：
   - `Quotation.issue`（`Quotation.java:19`）仅校验 `amount > 0`，未校验 `amount >= quantity`。
   - 若 `PIECE` 清仓批次 $Q = 100$ 件（如尾货标准件/辅料），商家报价 $G = 50$ 分成交（`OrderLine` 校验 `goodsCents > 0` 通过）。买家申请退 $q = 1$ 件时，$\text{prop}(1) = \lfloor 50 \times 1 / 100 \rfloor = 0$，`RefundBudget.java:85` 触发 `require(amount > 0, "REFUND_AMOUNT_EXCEEDED")`，导致部分退款永久报错失败。
2. **分批退完 100% 未发货商品时运费额度永久锁死**：
   - `AfterSalesCases.open`（`L43-47`）要求 `includeFreight == true` 时单次请求件数总和必须等于整单原始总件数 $\sum Q_i$（而非剩余可退件数 $\sum r_{q,i}$ 且整单累计退满 100% 未发货件数）。
   - 若订单 $Q=3$，运费 $F=500$ 分，买家未发货先退 $1$ 件（`includeFreight=false`），随后商家缺货需再退剩余未发货的 $2$ 件：第二次传 `includeFreight=true` 因 $2 \neq 3$ 被 `FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER` 拒绝；被迫传 `includeFreight=false` 退完后，整单 0 发货却剩余 $500$ 分运费永久无法退还（`EMPTY_REFUND` / `REFUND_QUANTITY_EXCEEDED`），且 `TradeOrder` 因 `refunded(goodsCents) != totalCents` 而误入 `COMPLETED` 而非 `CLOSED`！

---

### 2.2 `RefundFulfillmentAllocation` 履约池归属与返仓配额参数化推导

设商品行 $L$ 下单数 $Q$、当前已发数 $S$（含待自提 `READY` 件数 $P_{\text{ready}} = \sum_{sh \in \text{READY}} sh.\text{qty}[L]$）、当前已收数 $R$、历史未发已退数 $U_0$、历史在途已退数 $T_0$，本次确认退款件数 $q$。

#### （1）`forRefundOnly` 当前代码公式（`RefundFulfillmentAllocation.java:44-73`）
$$\begin{aligned}
u_{\text{raw}} &= \min\big(q,\ \max(0, Q - S - U_0)\big) \\
p_{\text{cut}} &= \min\big(q - u_{\text{raw}},\ P_{\text{ready}}\big) \quad (\text{按 } \text{shipmentId} \text{ 字典序贪心扣减}) \\
\Delta U &= u_{\text{raw}} + p_{\text{cut}} \\
\Delta T &= \min\big(q - \Delta U,\ \max(0, S - p_{\text{cut}} - R - T_0)\big) \\
\Delta D_{\text{implicit}} &= q - \Delta U - \Delta T \quad (\text{仅计入 } \text{paidQty},\ \text{不计入 } U \text{ 或 } T)
\end{aligned}$$

#### （2）`returnAllowanceByStock` 当前代码公式（`RefundFulfillmentAllocation.java:26-35`）
$$\Delta \text{refundRestockQuota}[\text{stockId}] = \sum_{L:\ \text{stock}(L)=\text{stockId}} q_L \qquad (\text{无视 } \text{after.type} \text{、}\Delta T \text{ 与 } \Delta D_{\text{implicit}}\text{!})$$

#### （3）参数化反例推导表（暴露 3 类致命错配，详见 `F-01`、`F-02`、`F-05`）

| 场景参数 $(Q, S, P_{\text{ready}}, R, U_0, T_0)$ | 真实业务事实与买家申请 | `forRefundOnly` 算出的 $(\Delta U, p_{\text{cut}}, \Delta T, \Delta D)$ | `restockQuota` 增量 | 错误后果 |
| :--- | :--- | :--- | :--- | :--- |
| **反例 A（分批发货：首批已收破损协商仅退款）**<br/>$(4, 2, 0, 2, 0, 0)$ | 首批收货 2 件破损，买卖双方协商 `REFUND_ONLY` $q=2$（无需寄回残品），剩余 2 件仍待发 | $\Delta U = \min(2, 4-2)=2$<br/>$\Delta T = 0,\ \Delta D = 0$ | $+2$ | **已交付商品被当作未交付（反模式 #3/#8）**：剩余 2 件待发好货被静默吞噬（再发报 `OVERSHIP` / `ORDER_NOT_FULFILLABLE`），`TradeOrder` 立即变 `COMPLETED`，`FulfillmentDispatch` 变 `SHIPPED`，供应商对账按 `netReceived=2` 全额结算破损批次！ |
| **反例 B（两包发货：首包已收破损仅退款，次包在途）**<br/>$(4, 4, 0, 2, 0, 0)$ | 首包收 2 件破损申请 `REFUND_ONLY` $q=2$，次包 2 件完好正在途中 | $\Delta U = 0$<br/>$\Delta T = \min(2, 4-2)=2$<br/>$\Delta D = 0$ | $+2$ | **已交付商品被当作在途丢损（反模式 #3/#8）**：`TradeOrder` 在次包仍在途时直接跳变 `COMPLETED`；次包送达后买家确认收货被 `ORDER_NOT_ACTIVE` / `OVER_RECEIPT` 永久拦截，次包 `Shipment` 永卡 `SHIPPED`！ |
| **反例 C（自提两批：首提 2 件瑕疵仅退款，次批 2 件待提）**<br/>$(4, 4, 2, 2, 0, 0)$ | 首提 2 件破损申请 `REFUND_ONLY` $q=2$，次批 `sh2(READY=2)` 待提 | $p_{\text{cut}} = 2,\ \Delta U = 2$<br/>`sh2` 被 `CANCELLED` | $+2$ | **已提货商品退款误作废未提包裹（反模式 #3）**：买家次批完好待提包裹 `sh2` 提货码被静默作废，`TradeOrder` 直接变 `COMPLETED`！ |
| **反例 D（申请后收货竞态：在途仅退款确认前买家点收货）**<br/>申请时 $(4, 4, 0, 0, 0, 0)$；<br/>确认前买家 `receive(4)` 变为 $(4, 4, 0, 4, 0, 0)$ | 在途少货申请 `REFUND_ONLY` $q=2$；退款未确认前买家对包裹点收货 `cumulative=4` | $\Delta U = 0,\ \Delta T = \min(2, 4-4)=0$<br/>$\Delta D = 2$ | $+2$ | **未交付在途退款滑入已交付池（反模式 #1/#3/#8）**：收货时 `Order` 在售后/退款未决下提前变 `COMPLETED`；退款确认时静默转为签收后不退货退款，买家账面签收 4 件且拿走 2 件退款！ |
| **反例 E（清仓 `TAKE_ALL` 签收后破损 `REFUND_ONLY`）**<br/>$(1, 1, 0, 1, 0, 0)$ | 买家签收整批清仓货后协商 `REFUND_ONLY` $q=1$（实物留买家处未退仓） | $\Delta U = 0,\ \Delta T = 0,\ \Delta D = 1$ | **$+1$** | **未真实退货却授予清仓补货配额（反模式 #5）**：商家调 `inventory.adjust(+1)` 即可将清仓 `sold` 归零、`onHand` 恢复为 1 并二次修订/重售同一批已交付给前买家的物理清仓资产！ |

---

### 2.3 `AfterSalesCases.open` 中 `RETURN_REFUND` 可退上限公式核查（`L66-73`）

```java
int paidPostReceipt = Math.max(0, paidTotal - paidUnshipped - paidInTransit);
int preReceiptPool = Math.max(0, ordered - received - paidUnshipped - paidInTransit);
int postReceiptHeld = openReturnHeld + Math.max(0, openRefundOnlyHeld - preReceiptPool);
int receivedAvailable = Math.max(0, received - paidPostReceipt - postReceiptHeld);
require(qty <= receivedAvailable, "RETURN_QUANTITY_EXCEEDS_RECEIPT");
```

- **正向完备性**：当先存在在途 `REFUND_ONLY` 冻结 `openRefundOnlyHeld`、后申请 `RETURN_REFUND` 时，超出 `preReceiptPool` 的 `REFUND_ONLY` 占用会被计入 `postReceiptHeld`，能正确阻止 `RETURN_REFUND` 超退。
- **反向缺陷**：当先存在已签收破损的 `REFUND_ONLY`（`openRefundOnlyHeld`），而 `preReceiptPool > 0`（仍有未发或在途批次）时，该公式同样假定 `openRefundOnlyHeld` 优先落入 `preReceiptPool`；一旦 `REFUND_ONLY` 确认落账，`forRefundOnly` 真的将其扣在 `paidUnshipped` / `paidInTransit` 上，导致 `paidPostReceipt == 0`，**买家同一批已签收商品既拿到了 `REFUND_ONLY`（吞掉了未发批次），甚至若后续补收或存在多批次时账实彻底错位**！

---

---

## 四、全站核心业务规则 9 列追踪矩阵（Business Rule Traceability Matrix）

| 规则编号 | 业务规则 | 适用场景 | 源码位置 | 状态约束 | 事务边界 | 已有测试 | 测试缺口 | 审查结论 |
|---|---|---|---|---|---|---|---|---|
| **R-M01** | 商家入驻需本人 `QUALIFICATION` 证据与合法类目；默认 `APPLIED` + `MERCHANT`；单账号每商家独立入驻认领 | 商家准入 | `MerchantOnboardingCases.java:29-62`<br>`Merchant.java:18-30` | `UserAccount.enabled=true`；Mode-A 仅 `SELF_OPERATED` 时非 `ADMIN` 禁入驻 | 单事务：`lockActiveUser` + `claim("merchantOwner")` + `Merchant` + `CommandReceipt` + `Audit` + `Outbox` | `T006`, `T007`, `T009`, `T116`, `T165` | 缺 `allowedSellerTypes={FACTORY}`（不含 `MERCHANT`）时普通申请人被拒或审核路径测试 | **合规（当前已实现）** |
| **R-M02** | 商家准入审核、身份类型切换、冻结、解封严格禁止利益关联成员自审，且写不可变 `ReviewRecord` | 平台治理 | `MerchantOnboardingCases.java:64-207` | `APPLIED->ACTIVE/REJECTED`，`ACTIVE<->SUSPENDED`；核准时必填 `payeeRef` 且自动建默认 `Storefront` | 单事务更新 `Merchant` + `JdbcCatalogProjection.updateMerchantState` + `ReviewRecord` | `T008`, `T096`, `T104`, `T105`, `T116`, `M011` | `changeSellerType` 在存在待红冲/待开自营发票时的业务联动未限定（Mode-A 下不触发） | **合规（当前已实现）** |
| **R-M03** | 商家被冻结（`SUSPENDED`）后禁止新商品发布、新成交，但允许履约既有已付订单 | 商家治理/交易 | `Merchant.java:56-59, 91-96`<br>`CheckoutCases.java:67, 238`<br>`FulfillmentCases.java:47-54` | 冻结态禁 `clearance.create` / `wholesale.create` / `checkout`；允许 `ship` / `aftersales` | 跨聚合在 `JdbcCatalogProjection` 同事务同步 `merchant_state='SUSPENDED'` | `T068`, `T104`, `M011` | **缺口**：冻结期仍可执行 `wholesale.reprice`、`listing.resubmit`、`inventory.adjust`、`appointment.reply(accept=true)` 及对冻结前未付单 `payment.create` | **存在缺陷（`A-07`, `A-08`, `A-12`）** |
| **R-S01** | 代发供应商归属单一 `merchantId`，门户仅见自身脱敏派单（隐藏买家售价与内部底价 `supplierCostCents`） | 代发门户/API | `Supplier.java:14-85`<br>`SupplierCases.java:21-129`<br>`FulfillmentDispatch.java:124-129`<br>`ResourceQueryService.java:67-73, 115-148` | `Supplier.state in {ACTIVE, DISABLED}`；轮换 API Key 明文仅单次返回不落库 | 单事务保存 `Supplier` + `AuditEntry(prefix)` + `Outbox` | `T121`, `T123`, `T124`, `T128` | 非 `SELF_OPERATED` 商家在非 Mode-A 下也可创建 `Supplier`（属未确认假设） | **合规（跨店与脱敏隔离严密）** |
| **R-CAT01** | 受控类目字典统一管理编码、父级、适用板块（`CLEARANCE`/`WHOLESALE`）与启用状态 | 类目治理 | `Category.java:12-70`<br>`MerchantOnboardingCases.java:313-347`<br>`CommandValidation.java:22-35` | 编码大写正则 `[A-Z][A-Z0-9_]{1,39}`，内置类目可被持久化记录覆盖 | 单事务保存 `Category` | `T009`, `T103` | **缺口**：(1) `order.place`、上架审核、目录/详情、进货车、议价/预约均漏检类目停用；(2) 父子类目可成环且父类目停用后子类目无法停用 | **存在缺陷（`A-05`, `A-13`）** |
| **R-MA01** | Mode-A 门禁（`ENABLED_SCENES`、`ALLOWED_SELLER_TYPES`）服务端全链路强校验 | 试点范围控制 | `Settings.java:89-137`<br>`CommandValidation.java:37-44` | 禁用板块或卖家类型后阻断对应读写与公开展示，允许进货车取消勾选与移除 | 进程级配置 + 各用例事务内前置门禁 | `T165` | `InventoryCases.stock` 未校验 `SellerType`（影响极小） | **合规（门禁覆盖完整）** |
| **R-C01/03** | 清仓发布须含成色、真实缺陷、公开地区、交付/售后条款、权属声明及本人上传的 `PRODUCT` 实拍图，禁引私密证照/水单 | 清仓发布/展示 | `Disclosure.java:6-30`<br>`CommandValidation.java:46-58`<br>`EvidenceCases.java:184-231` | 图片 1～8 张（领域上限 12，用例校验上限 8），仅在 `PUBLISHED`+`ACTIVE`+未过期时开放公开媒体路由；订单快照图独立授权保留 | 单事务创建；媒体上传含孤儿文件回滚清理 | `T085`, `T090`, `T091`, `T106`, `T129` | 无 | **合规（当前已实现）** |
| **R-C04/05** | `PIECE` 仅含单项同质资产按件计价；`TAKE_ALL` 可含多项资产但销售单位固定为 `1` 批，按整批总价成交、不可拆包出售 | 清仓批次/交易 | `ClearanceLot.java:32-38, 84-91`<br>`CheckoutCases.java:77, 91, 257` | `TAKE_ALL` 下 `sellableUnits()=1` 且 `units==1` | 下单事务内 `lockForReservation` 独占唯一库存单位 | `T011`, `T012`, `T013`, `T014`, `T108` | **缺口**：`inventory.adjust(-1)` 可将未售 `TAKE_ALL` 库存核减为 `0` 导致永久不可逆死锁 | **存在缺陷（`A-07`）** |
| **R-C06** | 原始物理资产引用在同商家内唯一，禁止一物多卖 | 清仓发布 | `ListingLifecycleCases.java:62-68`<br>`ClearanceLot.java:35` | `tx.claim("physicalAsset", hash(merchantId + ":" + upper(strip(assetRef))), lotId)` | 与 `ClearanceLot` 同事务写入 `unique_claim` | `T010` | **缺口**：(1) 同批次内大小写/空白差异（`"A-1"` 与 `"a-1"`）因 `owner=lot.id()` 相同绕过唯一索赔；(2) 初审驳回 `REJECTED` 未售批次无释锁重发机制；(3) 签收后 `REFUND_ONLY` 配合调库可致一物二卖 | **存在缺陷（`A-01`, `A-06`, `A-07`）** |
| **R-C07** | 清仓修订须先下架，禁止修改资产组成、销售模式与类目；存在预占（`reserved>0`）或已售整批（`TAKE_ALL && sold>0`）不可修订；修订后重审 | 清仓修订 | `ListingLifecycleCases.java:320-394` | `Listing.state != PUBLISHED`、`stock.reserved == 0`、`!TAKE_ALL \|\| stock.sold == 0` | 单事务 `FOR UPDATE` 锁库存，保存 `ClearanceLot(v+1)` 与 `Listing(PENDING_REVIEW)` | `T088`, `T089`, `T106` | **缺口**：(1) 切换 `COMPANY_WAREHOUSE` 或清空底价时残留旧 `supplierCostCents`/`supplierSkuCode`；(2) 退货调库减 `sold` 可绕过 `LOT_ALREADY_SOLD` | **存在缺陷（`A-01`, `A-02`）** |
| **R-C08/09** | 清仓议价四步分离（申请/报价/接受/消费），接受不锁货，下单校验本人+批次版本+模式+数量+有效期并单次消费，运费独立按交付方式核算 | 清仓议价转单 | `Quotation.java:9-45`<br>`QuotationCases.java:20-132`<br>`CheckoutCases.java:93-101, 264-272` | `REQUESTED -> ISSUED -> ACCEPTED -> CONSUMED`（或 `WITHDRAWN`）；最长 7 天有效期 | `place` 内 `FOR UPDATE` 锁 `Quotation` + `claim("quotationUse")` + 状态置 `CONSUMED` | `T017`～`T021`, `T106`, `T108` | **缺口**：(1) `acceptQuote` 未校验下架/批次过期/版本变更/类目与供应商启用；(2) 管理/商家 Web 按单价乘数量折算总价且状态映射错误，小程序漏 `ACCEPTED` 撤回入口 | **存在缺陷（`A-08`, `A-11`）** |
| **R-C10** | 清仓预约看货仅记录时间与答复，不占用库存 | 清仓预约看货 | `AppointmentCases.java:22-111`<br>`Records.java:41-54` | `now < requestedAt < lot.expiresAt` | 单事务保存 `Appointment` | `T022`, `AppointmentReplyContractTest` | **缺口**：已售罄 `TAKE_ALL` 批次及代发批次仍可预约；`appointmentReply(accept=true)` 未校验商家活跃及时间未过 | **存在缺陷（`A-08`）** |
| **R-W01** | 批发 SKU 由 `WholesaleOffer` 管理，`merchantSku` 同商家唯一，改价/修订不可篡改 `skuCode`/`merchantId`/`unit` | 批发商品管理 | `WholesaleOffer.java:10-68, 129-152`<br>`ListingLifecycleCases.java:119-196` | `tx.claim("merchantSku", hash(merchantId + ":" + skuCode), offerId)` | 与 `WholesaleOffer`、`InventoryItem`、`Listing` 同事务 | `T107`, `T121` | **缺口**：`merchantSku` 未做 `strip()` 与大小写归一化；切换 `COMPANY_WAREHOUSE` 残留脏 `supplierCostCents`/`supplierSkuCode` | **存在缺陷（`A-02`, `A-06`）** |
| **R-W02/03** | 阶梯表首档必为 `1`、阈值严格递增、单价非递增；单 SKU 按自身数量命中最高阈值；未豁免时 `q>=min && (q-min)%step==0` | 批发计价 | `WholesaleOffer.java:33-39, 108-128` | 最多 30 档阶梯，数量 `1..1,000,000`，单价 `>0` 分 | 纯领域计算，预览与下单重验 | `T026`, `T027`, `T108` | 无 | **合规（领域模型严密）** |
| **R-W04/05** | 同店同组混批：数量门槛要求 `unit` 一致，金额门槛按折后货款合计且不含运费；仅当 `waiveSkuMinimum=true` 且同组选中 **$\ge 2$ 款 SKU** 时豁免单款起批（仍须 `q % step == 0`） | 批发混批/进货车/结算 | `MixedBatchPolicy.java:8-37`<br>`CheckoutCases.java:140-162`<br>`CatalogQueryService.java:345-445`<br>`CartCases.java:186-196` | `MixedBatchPolicy.enabled=true` | `preview` 绑定 `mixed:{id}` 版本，`place` 复核 | `T028`, `T029`, `T030`, `T108`, `T110`, `T165`, `CheckoutPricingRulesTest` | **缺口**：`CartCases` 无条件按豁免校验导致 `min % step != 0` 时无法按起批量加车；`cartView` 与双端前端在单款达标/跨混批组时口径漂移 | **存在缺陷（`A-04`）** |
| **R-W06** | 进货车按买家唯一持久化，支持单改与原子批改（`cart.batchChange`），结算仅选单一商家，下单（`fromCart=true`）同事务扣减已购数量 | 进货车 | `Cart.java:8-78`<br>`CartCases.java:25-184`<br>`CheckoutCases.java:284-298` | 上限 100 项，CAS 版本控制，支持下架/变价商品取消勾选与移除 | `findForUpdate(Cart)` 排他锁与订单同事务提交 | `T025`, `T080`, `T110`, `T147`, `T148`, `T165` | 代发供应商停用与类目停用在 `cartView` 中未标失效（仍标 `OK`） | **存在缺陷（`A-05`, `A-09`）** |
| **R-W07** | 结算预览生成持久化 `CheckoutQuote` 固化价格/运费/披露/版本映射；`order.place` 单次认领并复核全部绑定版本与实时库存 | 结算与原子下单 | `CheckoutQuote.java:10-32`<br>`CheckoutCases.java:42-325` | `quote` 5 分钟有效；`claim("checkoutQuote")` 防重用；按 `stockId` 升序加锁防死锁 | 单事务：重验版本 $\to$ 逐行 `FOR UPDATE` 预占库存 $\to$ 消费报价 $\to$ 建单 $\to$ 扣车 $\to$ 回执/Outbox | `T023`, `T024`, `T033`～`T037`, `T079`, `M006`, `M012`, `M013`, `M019` | **缺口**：(1) 未绑定/复核 `Category` 启用态；(2) 无 `PickupPoint` 时买家传入 `address` 可覆盖 `Storefront.pickupAddress`；(3) 初建 `supplierCostCents=null` 时付款派单回退读实时商品底价 | **存在缺陷（`A-03`, `A-05`, `A-10`）** |
| **R-W08 & R-T14** | 批发允许盘点增减但 `onHand >= reserved`；清仓禁止普通补货；退款不自动恢复可售库存，退货须独立核验后再处理 | 库存与售后返仓 | `InventoryItem.java:38-64`<br>`InventoryCases.java:18-39`<br>`AfterSalesCases.java:366-381` | `reserved <= onHand`，清仓 `delta > 0` 要求 `delta <= refundRestockQuota` | 退款确认按全局锁序更新 `refundRestockQuota`；调库 `FOR UPDATE` 锁 `InventoryItem` | `T038`, `T064`, `T084` | **缺口**：已签收/在途 `REFUND_ONLY` 未退货仍发放 `refundRestockQuota`，且清仓调回直接恢复 `PUBLISHED` 在售无需重审 | **存在缺陷（`A-01`, `A-07`）** |
| **R-CAT-PROJ** | `catalog_projection` 与 `aggregate_snapshot` 同数据库连接原子同步，只读目录查询使用 `REPEATABLE_READ` 快照防读写阻塞与撕裂 | 公共目录与多规格读模型 | `JdbcRepository.java:50`<br>`JdbcCatalogProjection.java:18-65`<br>`CatalogProjectionDao.java:16-89`<br>`JdbcUnitOfWork.java:99-124` | `Listing` upsert 不覆盖并发 `available_qty` 与 `merchant_state` | 写事务同一 `Connection` 同步；读事务独立只读 `REPEATABLE_READ` | `T109`, `M010`, `M011`, `M014` | `Category` 与 `Supplier` 状态未纳入投影或 `publicView` 二次过滤 | **投影同步机制稳健，上层过滤存在 `A-05`/`A-09` 缺口** |
| **R-ID01** | 受保护读写实时查库校验 `Session` 未撤销/未过期且 `UserAccount.enabled==true`；封禁/注销即时吊销全量会话 | 全站鉴权 | `IdentityCases.java:108-123, 166, 186` | `Session=ACTIVE`, `UserAccount=ENABLED` | 读/写事务内校验 | `T001`～`T005`, `M001` | 无 | **合规（当前已实现）** |
| **R-ID02** | 严禁移除或停用最后一名活跃平台 `ADMIN`（四条入口统一以 `RoleDefinition(ADMIN)` 行锁串行保护） | 平台权限治理 | `IdentityCases.java:148, 163, 179`<br>`AuthorizationCases.java:106-109, 358-385` | 至少保留 1 名 `ENABLED` 活跃 `ADMIN` | 单事务 `FOR UPDATE` 锁 `RoleDefinition(ADMIN)` | `T112`, `M016` | 无 | **合规（当前已实现）** |
| **R-ID03** | 非店主员工管理成员或自定义角色禁止改自身且仅可操作自身权限子集；回执重放须执行同等现时校验 | 动态 RBAC / 幂等重放 | `AuthorizationCases.java:31, 72, 101`<br>`CaseSupport.java:137-139, 192-202` | `RoleBinding=ACTIVE`, `Merchant=ACTIVE` | `CaseSupport.write` 事务内回执查重与落库 | `T111`, `T160`, `M016` | 撤权或关联商家变更后重放旧 `Idempotency-Key` 未重验 `work` 内冲突规则 | **存在缺陷（`BIZ-009`）** |
| **R-ID04** | 账号自助注销须拦截全部在途订单、售后、退款、发票及清仓议价/预约；冻结商家或停用供应商成员须允许解绑后注销 | 账号注销与成员解绑 | `IdentityCases.java:172-297`<br>`MerchantOnboardingCases.java:365`<br>`SupplierCases.java:72` | 无在途业务单据；无活跃商家/供应商成员绑定 | 单事务 `FOR UPDATE` 锁用户并吊销会话/匿名化 PII | `T143`～`T146`, `AccountDeletionConcurrencyIT` | ①冻结商家/停用供应商成员无法移除导致永久无法注销；②`CLEARANCE` 关闭时漏拦存量议价单；③并发 `merchant.apply` 未锁用户行 | **存在缺陷（`BIZ-010`, `BIZ-016`）** |
| **R-ID05** | `PC_STOREFRONT_ENABLED`、`ENABLED_SCENES`、`ALLOWED_SELLER_TYPES` 试点范围须在服务端 fail-closed 闭合 | 试点门禁控制 | `Settings.java:68, 89-137`<br>`ApiRouter.java:354`<br>`MerchantOnboardingCases.java:33` | 按运行态环境配置实时判定 | 请求入口及用例前置校验 | `T165` | `PC_STOREFRONT_ENABLED=false` 未拦 `/api/auth/register`；多元素 `ALLOWED_SELLER_TYPES` 漏拦 `apply`/`shop` | **存在缺陷（`BIZ-016`）** |
| **R-B01** | 下单 100% 使用服务端权威价格与整数数量，未知请求字段与浮点数一律拒绝，历史订单快照隔离后续主数据变更 | 进货车/预览/下单 | `RecordJsonCodec.java:229-268`<br>`CheckoutCases.java:42-325`<br>`TradeOrder.java:18-45` | `Listing=PUBLISHED`, `CheckoutQuote` 5m 内未消费 | `place` 单事务校验 `boundVersions` + `claim("checkoutQuote")` | `T004`, `T023`, `T033`～`T037`, `M006` | ①下单时 `supplierCostCents==null` 付款回退读实时底价；②订单未快照 `sellerType`；③非对称 `listingId!=targetId` 错取 ID | **存在缺陷（`BIZ-014`, `BIZ-018`）** |
| **R-B02** | 单笔订单限同一商家、同一板块、`<=50` 行；代发商品禁选 `PICKUP`；门店自提地址受服务端网点/店铺约束 | 结算校验与拆组 | `WholesaleOffer.java:62`<br>`ClearanceLot.java:51`<br>`CheckoutCases.java:62-135, 238-275` | `selections <= 50`；`deliveryMethods` 含所选交付方式 | `preview` 生成快照，`place` 复核 | `T031`, `T032`, `T121`, `T165` | ①`cartView` 勾选 51～100 行仍返 `canCheckout=true`；②`place` 未复核新增自提点及 `Supplier` 版本；③代发商停用返误导性 `403` | **存在缺陷（`BIZ-010`, `BIZ-014`）** |
| **R-INV01** | 库存守恒：`0 <= reserved <= onHand`，`available = onHand - reserved`；并发下单按 `stockId` 升序加行锁绝不超卖 | 全站库存读写 | `InventoryItem.java:15-64`<br>`CheckoutCases.java:250-263`<br>`PaymentCases.java:280-298` | `StockReservation: RESERVED -> CONFIRMED \| RELEASED` | `SELECT ... FOR UPDATE` 行锁 + 版本 CAS | `T038`～`T040`, `M002`～`M004`, `M012` | ①迟到款进 `PAYMENT_EXCEPTION` 未即时释放存活 `RESERVED` 预占；②清仓/代发未发货退款配额在后台缺回补入口 | **存在缺陷（`BIZ-002`, `BIZ-011`）** |
| **R-PAY01** | 一笔订单归属唯一卖方与合法收款路径；水单图片不等于到账；对公专户在无商家独立公户模型前仅限自营订单使用 | 微信支付 / 对公转账 | `PaymentCases.java:36-231`<br>`Settings.java:138-160`<br>`WechatV3Gateway.java:39-78` | `TradeOrder: PENDING_PAYMENT \| CLOSING -> ACTIVE \| PAYMENT_EXCEPTION` | 单事务锁 `TradeOrder -> PaymentOrder` + `unique_claim("paymentProvider")` | `T041`～`T050`, `T168`, `W001`～`W018`, `M005` | ①`BANK` 未限制 `SELF_OPERATED` 造成第三方订单披露平台公户；②`Merchant.payeeRef` 与直连 `mchId` 未跨商家唯一认领；③孤儿水单残留 | **存在缺陷（`BIZ-004`, `BIZ-011`）** |
| **R-PAY02** | 支付回调与查单严核商户号、`appId`、非空 `payerOpenId`、币种与分币金额；`UNKNOWN` 绝不径直当失败放库；截止时间精确判定 | 微信回调 / 主动查单 / 关单 | `WechatV3Gateway.java:230-299`<br>`WechatPaymentCases.java:140-267`<br>`ReliabilityJobs.java:81-132` | `paidAt <= expiresAt` 且预占有效才转 `ACTIVE`，否则转 `PAYMENT_EXCEPTION` | 外部 HTTP 在事务外执行；落账事务内 `FOR UPDATE` 幂等收敛 | `W001`～`W025`, `W037`～`W039`, `M020` | ①双空 `openId` 等值绕过、注销用户未比对快照 `payerOpenId`、`PARTNER` 漏校 `sp_appid`；②`t == expiresAt` 关单与到账开闭区间差 1 瞬时点 | **存在缺陷（`BIZ-009`, `BIZ-019`）** |
| **R-REF01** | 退款总额与行数量严格受 `RefundBudget(reserved/confirmed <= total)` 约束；全路径执行双人独立复核；`UNKNOWN` 原单查单防重退 | 售后退款 / 异常冲正 | `RefundBudget.java:24-153`<br>`AfterSalesCases.java:218-385`<br>`WechatPaymentCases.java:268-335` | `RefundOrder: REQUESTED -> EXECUTING/UNKNOWN/ABNORMAL -> SUCCEEDED` | 单事务锁 `TradeOrder -> RefundOrder -> PaymentOrder` + `unique_claim("refundProvider")` | `T059`～`T065`, `T078`, `W026`～`W040`, `M015` | ①微信异常退款线下打款错绑 `WECHAT` 命名空间致银行回单一单双销与双边对账失配；②`resolveAbnormalRefund`/`executeRefund`/`testConfirm` 复核边界漏口；③分 2 次未发全退锁死运费 | **存在缺陷（`BIZ-005`, `BIZ-009`, `BIZ-012`）** |
| **R-FUL01** | 已付款活跃订单无在途冻结退款（`held==0`）方可发货、取电子面单、核销自提或确认收货；物流轨迹签收不自动完结订单 | 仓发 / 代发 / 自提 / 面单 | `FulfillmentCases.java:45-490`<br>`TradeOrder.java:78-138`<br>`LogisticsQueryCases.java:47-155` | `TradeOrder=ACTIVE`, `refundBudget.held()==0` | 发货/收货/核销事务内 `FOR UPDATE` 锁 `TradeOrder` 与 `Shipment`/`Dispatch` | `T051`～`T058`, `T121`～`T128`, `T141`, `R401`～`R403` | ①`receive` 漏检 `held==0`；②已收货 `REFUND_ONLY` 贪心错扣未发/在途池；③代发单不显部分已退量且电子面单漏检状态与幂等；④自提过期无延期出口 | **存在缺陷（`BIZ-001`, `BIZ-003`, `BIZ-011`）** |
| **R-WXS01** | 微信小程序支付订单须经 Outbox 入队同步发货信息，全部应发商品交齐后精确上报 `is_all_delivered=true` 解冻结算资金 | 微信发货信息管理 | `WechatShippingSyncCases.java:58-265`<br>`WechatShippingSync.java:22-119`<br>`WechatShippingAdapter.java:70-128` | `PENDING -> SYNCED \| FAILED`（超限 `DEAD`） | 入队与发货同事务；`sweep` 外部调用后独立短事务写回状态 | `T137`～`T140`, `T153`, `T158`, `W041`, `W042` | ①首包 `SYNCED` 后余量仅退款永不补报 `is_all_delivered=true` 致资金冻结；②`sweep` 盲写覆盖并发改单号；③双包裹同批首包抢报全发完；④自提模式参数错配 | **存在缺陷（`BIZ-007`）** |
| **R-INV-TAX01** | 仅自营已付正常单可按净额开具 PDF 税票；发生任何成功退款必须触发全额红冲留痕，保留全部历史蓝票与红票凭证供审计下载 | 自营税务发票 | `InvoiceCases.java:62-202`<br>`InvoiceRequest.java:47-195`<br>`AfterSalesCases.java:413-425`<br>`EvidenceCases.java:20-38, 145-183` | `REQUESTED -> ISSUED -> RED_FLUSH_REQUIRED -> RED_FLUSHED` | 开票/红冲与退款落账同事务强一致更新 `InvoiceRequest` | `T130`～`T136`, `T166`, `M018`, `B005` | ①重开/再红冲覆盖单槽抹除历史蓝红票致 PDF 404；②同单可重用废票号且蓝红命名空间分离；③未强验全额红冲；④`INVOICE` 许传 PNG 且未独占绑定 `evidenceId` 致跨单越权下载 | **存在缺陷（`BIZ-006`）** |
| **R-FIN01** | T+1 渠道对账按 `(merchantId, effectiveChannel, payeeRef)` 与渠道真实发生时间 `[start, end)` 精确核对；供应商对账与经营看板严守商业机密脱敏 | 渠道对账 / 代发对账 / 经营看板 | `ReconciliationCases.java:72-251`<br>`StatementMatching.java:33-228`<br>`SupplierReconciliationQueryService.java:105-229`<br>`DashboardQueryService.java:43-170` | 对账单幂等生成，不直接触发外部打款 | 只读查询或独立对账单快照事务 | `T075`, `T150`～`T152`, `T163`, `W038`, `M017` | ①关单接口泄露 `supplierCostCents` 与买家电话；②混装单代发对账泄露整单零售退款额；③看板未按财务权限隔离且把 `PAYMENT_EXCEPTION` 计入有效 GMV；④跨日冲正影响历史对账复算 | **存在缺陷（`BIZ-015`, `BIZ-019`）** |
