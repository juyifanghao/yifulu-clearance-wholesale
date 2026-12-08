> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# 关键聚合业务状态机、数据库事务锁序与故障恢复全景

> 返回索引：[README.md](README.md) · 基线 Commit：`5c53df979bc944b17da439529c58614779a67870`

## 四、关键聚合与业务状态机全量清单

| # | 聚合根（子域） | 状态字段 | 全部状态集合 | 合法状态迁移路径与触发条件 | 终态集合 |
| --- | --- | --- | --- | --- | --- |
| 1 | `UserAccount` (`identity`) | `enabled` / `state()` | `ENABLED`, `DISABLED`（含匿名注销态 `deleted_<hash>`） | `ENABLED -> DISABLED`（管理员 `platform.userStatus` 封禁，或本人 `identity.deleteAccount` 注销匿名化）；`DISABLED -> ENABLED`（管理员解封；已注销匿名账号不可原名恢复） | 注销匿名态逻辑终态 |
| 2 | `Session` (`identity`) | `revoked` / `state()` | `ACTIVE`, `REVOKED`（超时 `expiresAt <= now` 等效失效） | 新建 `ACTIVE` → `logout` / 账号封禁 / 账号注销置 `REVOKED` | `REVOKED` |
| 3 | `RoleDefinition` & `RoleBinding` (`identity`) | `enabled` / `state()` | 角色：`ENABLED`/`DISABLED`；绑定：`ACTIVE`/`DISABLED` | 自定义角色与绑定支持双向启停（预设角色定义不可改停；禁移除最后一名活跃 `ADMIN`） | 无硬终态（可重启用） |
| 4 | `Merchant` (`merchant`) | `state` | `APPLIED`, `ACTIVE`, `REJECTED`, `SUSPENDED` | `APPLIED -> ACTIVE \| REJECTED`（`merchant.review`）；`REJECTED -> APPLIED`（`merchant.resubmit`）；`ACTIVE -> SUSPENDED`（`merchant.suspend`）；`SUSPENDED -> ACTIVE`（`merchant.restore`） | 无绝对死终态 |
| 5 | `Supplier` & `PickupPoint` (`merchant`) | `state` | `ACTIVE`, `DISABLED` | 新建 `ACTIVE` ↔ `DISABLED`（`supplier.setState` / `merchant.pickupPointUpdate`） | 无硬终态 |
| 6 | `Listing` (`catalog`) | `state` | `PENDING_REVIEW`, `PUBLISHED`, `REJECTED`, `SUSPENDED` | 新建 `PENDING_REVIEW` → `PUBLISHED \| REJECTED`（`listing.review`）；`PUBLISHED -> SUSPENDED`（`listing.suspend`）；`REJECTED \| SUSPENDED -> PENDING_REVIEW`（`listing.resubmit` 或内容修订后重提） | 无硬终态 |
| 7 | `StockReservation` (`inventory`) | `state` | `RESERVED`, `CONFIRMED`, `RELEASED` | 下单新建 `RESERVED` → 支付确认准时到账转 `CONFIRMED`（`reserved -> sold`）；或未付取消/关单转 `RELEASED`（`reserved -> available`） | `CONFIRMED`, `RELEASED` |
| 8 | `Quotation` (`quotation`) | `state` | `REQUESTED`, `ISSUED`, `ACCEPTED`, `REJECTED`, `WITHDRAWN`, `EXPIRED` | `REQUESTED -> ISSUED`（卖家报价）\| `WITHDRAWN` \| `REJECTED` \| `EXPIRED`；`ISSUED -> ACCEPTED`（买家接受）\| `WITHDRAWN` \| `REJECTED` \| `EXPIRED`；`ACCEPTED -> WITHDRAWN \| REJECTED`（仅当未关联有效订单时可撤回） | `REJECTED`, `WITHDRAWN`, `EXPIRED` |
| 9 | `Appointment` (`operations`) | `state` | `REQUESTED`, `ACCEPTED`, `DECLINED`, `CANCELLED` | `REQUESTED -> ACCEPTED \| DECLINED`（`appointment.reply`）；`REQUESTED \| ACCEPTED -> CANCELLED`（`appointment.cancel` 或账号注销清理） | `DECLINED`, `CANCELLED` |
| 10a | `TradeOrder` — 主生命周期 (`trade`) | `state` | `PENDING_PAYMENT`, `CLOSING`, `ACTIVE`, `COMPLETED`, `CANCELLED`, `PAYMENT_EXCEPTION` | ①下单 `PENDING_PAYMENT`；②无挂起支付单直接取消/超时 → `CANCELLED`；③有挂起支付单取消/超时 → `CLOSING` → 确认未付关单转 `CANCELLED`；④`PENDING_PAYMENT`/`CLOSING` 在有效期内收款且库存预占仍在 → `ACTIVE`；⑤`CANCELLED` 或超时失锁后晚到款 → `PAYMENT_EXCEPTION`；⑥`ACTIVE` 全行签收/自提完毕且无在途冻结退款（或全额退完）→ `COMPLETED` | `COMPLETED`, `CANCELLED`（`PAYMENT_EXCEPTION` 经 `reverseLate` 全额退完可收口） |
| 10b | `TradeOrder` — 支付子状态 (`trade`) | `paymentState` | `UNPAID`, `PAID`, `PARTIALLY_REFUNDED`, `REFUNDED` | `UNPAID -> PAID`（`applyFact` 确认收款，即使主状态进 `PAYMENT_EXCEPTION` 亦标记资金已实收 `PAID`）→ `PARTIALLY_REFUNDED`（部分退款成功）→ `REFUNDED`（累计实退 `== totalCents`） | `REFUNDED` |
| 10c | `TradeOrder` — 派生履约视图状态 (`trigger`) | `fulfillmentState`（响应投影计算） | `UNFULFILLED`, `PARTIALLY_SHIPPED`, `SHIPPED`, `PARTIALLY_RECEIVED`, `RECEIVED` | 由 `TradeResponseMapper` 根据 `lines`、`shipped` 映射与 `received` 映射实时纯函数派生，不冗余落库防状态撕裂 | `RECEIVED` |
| 11 | `PaymentOrder` (`payment`) | `state` | `PENDING`, `SUCCEEDED`, `CLOSED` | `PENDING -> SUCCEEDED`（实收到账）\| `CLOSED`（确认未付关单）；`CLOSED -> PENDING`（买家切换支付渠道重开，或 `claimBank` 切换为银行渠道后立即 `CLOSED -> SUCCEEDED`） | `SUCCEEDED` |
| 12 | `PaymentVoucher` (`payment`) | `state` | `SUBMITTED`, `VERIFIED`, `REJECTED` | `SUBMITTED -> VERIFIED`（财务核验通过）\| `REJECTED`（财务核验驳回，买家可重新上传新凭证） | `VERIFIED`, `REJECTED` |
| 13 | `RefundOrder` (`payment`) | `state` | `REQUESTED`, `EXECUTING`, `UNKNOWN`, `ABNORMAL`, `SUCCEEDED` | ①银行/测试渠道：`REQUESTED -> SUCCEEDED`（`refund.confirm`）；②微信渠道：`REQUESTED -> EXECUTING`（财务复核发微信退款）→ `SUCCEEDED` \| 网络未明 `UNKNOWN`（补偿任务重试/查单转 `SUCCEEDED` 或 `ABNORMAL`）\| 微信退卡异常 `ABNORMAL` → 双人复核线下打款 `refund-abnormal-resolve` 转 `SUCCEEDED` | `SUCCEEDED` |
| 14 | `Shipment` (`fulfillment`) | `state` | `IN_TRANSIT`, `READY_FOR_PICKUP`, `RECEIVED`, `PICKED_UP` | 快递单：`IN_TRANSIT -> RECEIVED`（`shipment.receive`）；自提单：`READY_FOR_PICKUP -> PICKED_UP`（`shipment.pickup` 8位码核销） | `RECEIVED`, `PICKED_UP` |
| 15 | `FulfillmentDispatch` (`fulfillment`) | `state` | `WAITING_SHIPMENT`, `PARTIALLY_SHIPPED`, `SHIPPED`, `RECEIVED` | 订单支付生成 `WAITING_SHIPMENT` → 部分行发货 `PARTIALLY_SHIPPED` → 全行发齐 `SHIPPED` → 关联代发包裹全部签收 `RECEIVED` | `RECEIVED` |
| 16 | `WechatShippingSync` (`fulfillment`) | `state` | `PENDING`, `SYNCED`, `FAILED` | 全单发齐入队 `PENDING` → 上传成功 `SYNCED` \| 上传失败 `FAILED`；修改快递单号或手工 `wechatShipping.retry` 可将 `SYNCED`/`FAILED` 重置重传至 `SYNCED` | 无死终态（改单号可重传） |
| 17 | `AfterSalesCase` (`aftersales`) | `state` | `APPLIED`, `APPROVED`, `RETURN_REQUIRED`, `RETURN_IN_TRANSIT`, `REJECTED`, `DISPUTED`, `REFUNDING`, `REFUNDED`, `CLOSED` | `APPLIED -> APPROVED`（仅退款初审通过）\| `RETURN_REQUIRED`（退货初审通过）\| `REJECTED`（初审驳回）\| `CLOSED`（买家撤回）；`RETURN_REQUIRED -> RETURN_IN_TRANSIT`（买家寄回）→ `APPROVED \| REJECTED`（商家验货）；`REJECTED -> DISPUTED`（买家申诉）\| `CLOSED`（撤回）；`DISPUTED -> APPROVED \| RETURN_REQUIRED \| CLOSED`（平台终裁）；`APPROVED -> REFUNDING`（`refund.request`）→ `REFUNDED`（退款到账） | `REFUNDED`, `CLOSED` |
| 18 | `InvoiceProfile` (`invoice`) | `state` | `ACTIVE`, `DELETED` | `ACTIVE -> DELETED`（软删除或账号注销清理，不可逆） | `DELETED` |
| 19 | `InvoiceRequest` (`invoice`) | `state` | `REQUESTED`, `ISSUED`, `REJECTED`, `RED_FLUSH_REQUIRED`, `RED_FLUSHED` | `REQUESTED -> ISSUED`（`invoice.issue`）\| `REJECTED`（`invoice.reject`）；`REJECTED -> REQUESTED`（买家修改重提 `invoice.request`）；`ISSUED -> RED_FLUSH_REQUIRED`（订单发生任意退款成功自动触发！）→ `RED_FLUSHED`（`invoice.markRedFlushed`） | `RED_FLUSHED` |
| 20 | `OutboxEvent` (`operations`) | `state` | `NEW`, `SENT`, `DEAD` | `NEW -> SENT`（投递成功）\| 连续 8 次投递异常 `NEW -> DEAD` | `SENT`, `DEAD` |


---

---

## 四（附）、商品与清仓核心状态迁移与五大交易模式真值表

### 1.1 核心聚合业务状态机（基于源码真实行为）

#### （1）经营主体 `Merchant` 与代发供应商 `Supplier`
```mermaid
stateDiagram-v2
    [*] --> APPLIED: merchant.apply\n(默认 SellerType=MERCHANT, 认领 merchantOwner)
    APPLIED --> ACTIVE: merchant.review(approve=true)\n核定 SellerType & payeeRef, 初始化 Storefront
    APPLIED --> REJECTED: merchant.review(approve=false)
    REJECTED --> APPLIED: merchant.resubmit\n(更新资质与经营类目, 重置为 MERCHANT)
    ACTIVE --> ACTIVE: merchant.sellerType\n(平台审核员切换 SELF_OPERATED/FACTORY/MERCHANT)
    ACTIVE --> SUSPENDED: merchant.suspend\n(同步更新 catalog_projection.merchant_state)
    SUSPENDED --> ACTIVE: merchant.restore\n(校验 SellerType 允许后恢复)
```
- **自审回避**：`reviewMerchant`、`changeSellerType`、`suspendMerchant`、`restoreMerchant` 均强制校验 `!isMerchantMember(tx, actor, merchant.id())`（含店主及动态 `RoleBinding` 成员），违者抛 `SELF_APPROVAL_FORBIDDEN`。
- **代发供应商 `Supplier`**（归属特定 `merchantId`，非买家可见卖家）：
  - `[*] --> ACTIVE`（`supplier.create`）
  - `ACTIVE <--> DISABLED`（`supplier.setState`）
  - 独立维护门户成员集 `memberUserIds`（上限 50，校验账号启用）与回调密钥哈希 `apiKeyHash`（仅 `ACTIVE` 可轮换 `POST /api/suppliers/{id}/api-key`；任意态可吊销 `supplier.revokeApiKey`）。

#### （2）商品上架单 `Listing` 与内容聚合（`ClearanceLot` / `WholesaleOffer`）
```mermaid
stateDiagram-v2
    [*] --> PENDING_REVIEW: clearance.create / wholesale.create\n(contentVersion=0, 同步写入 InventoryItem & catalog_projection)
    PENDING_REVIEW --> PUBLISHED: listing.review(approve=true, expectedContentVersion)\n(独立审核员, 版本精确匹配)
    PENDING_REVIEW --> REJECTED: listing.review(approve=false, expectedContentVersion)
    PUBLISHED --> SUSPENDED: listing.suspend\n(本商家 edit 权限 或 平台非关联 catalog.manage)
    PUBLISHED --> PENDING_REVIEW: wholesale.reprice\n(WholesaleOffer.version+1, 直接撤回待审)
    PENDING_REVIEW --> PENDING_REVIEW: wholesale.reprice / clearance.revise / wholesale.revise\n(内容聚合 version+1, 刷新绑定 contentVersion)
    SUSPENDED --> PENDING_REVIEW: listing.resubmit (内容版本不变)\n或 clearance.revise / wholesale.revise / wholesale.reprice (内容 version+1)
    REJECTED --> PENDING_REVIEW: listing.resubmit (内容版本不变)\n或 clearance.revise / wholesale.revise / wholesale.reprice (内容 version+1)
```
- **关键状态机差异**：
  - `wholesale.reprice` **允许对 `PUBLISHED` 状态直接调用**，原子完成 `WholesaleOffer` 升版并将 `Listing` 打回 `PENDING_REVIEW`（`ListingLifecycleCases.java:294-315`）。
  - `clearance.revise` 与 `wholesale.revise` **禁止在 `PUBLISHED` 状态直接调用**（抛 `SUSPEND_BEFORE_REVISION`），但允许在 `SUSPENDED`、`REJECTED`、`PENDING_REVIEW` 状态调用（前端在 `PUBLISHED` 保存修改时自动串行调用 `listing.suspend` + `revise`）。
  - **缺口提示**：商品售罄、批次过期、类目停用、供应商停用均**不会**改变 `Listing.state`（仍保持 `PUBLISHED`）；且系统无 `ARCHIVED/VOIDED` 终态及唯一索赔（`physicalAsset`/`merchantSku`）释放出口（详见 `A-05`、`A-07`、`A-08`、`A-09`）。

#### （3）清仓议价 `Quotation` 与看货预约 `Appointment`
```mermaid
stateDiagram-v2
    [*] --> REQUESTED: quotation.request\n(绑定 buyer + lotId + lotVersion + saleMode + quantity)
    REQUESTED --> ISSUED: quotation.issue(goodsCents, expiresAt<=now+7d)\n(校验 Listing=PUBLISHED, lot 未过期, lotVersion 未变)
    ISSUED --> ISSUED: quotation.issue\n(后端允许重报覆盖价格与有效期)
    ISSUED --> ACCEPTED: quotation.accept\n(仅本人, now < expiresAt; 不锁库存!)
    REQUESTED --> WITHDRAWN: quotation.withdraw (买家本人 或 商家 quote.reply)
    ISSUED --> WITHDRAWN: quotation.withdraw (买家本人 或 商家 quote.reply)
    ACCEPTED --> WITHDRAWN: quotation.withdraw (买家本人 或 商家 quote.reply)
    ACCEPTED --> CONSUMED: order.place\n(独占认领 quotationUse, 写入 orderId; 后续取消订单不退回报价状态)
```
- **看货预约 `Appointment`**：`REQUESTED` $\to$ `ACCEPTED` / `DECLINED`（`appointment.reply`）；`REQUESTED` / `ACCEPTED` $\to$ `CANCELLED`（`appointment.cancel`，或买家注销账号清理过期预约）。不锁库存、不生成价格承诺。

#### （4）库存聚合 `InventoryItem` 与预占单 `StockReservation`
- **不变量**：`onHand >= 0`、`reserved >= 0`、`reserved <= onHand`、`sold >= 0`、`refundRestockQuota >= 0`、`refundRestockQuota <= sold`；可售数 `available = onHand - reserved`（`InventoryItem.java:9-19`）。
- **流转**：
  1. `order.place`：`reserved += qty`（`onHand` 不变，`available -= qty`），生成 `StockReservation(RESERVED)`。
  2. 支付确认 `applyFact`（及时）：`onHand -= qty`、`reserved -= qty`、`sold += qty`，`StockReservation` $\to$ `CONFIRMED`。
  3. 取消/超时释放 `cancelAndRelease`（或异常迟付退款释放）：`reserved -= qty`，`StockReservation` $\to$ `RELEASED`。
  4. 售后退款确认 `applyRefundFact`：**不自动加 `onHand`**，仅执行 `refundRestockQuota += qty`（上限 `<= sold`）。
  5. 人工盘点 `inventory.adjust(delta)`：
     - 批发（`replenishable=true`）：允许任意正负调整（受 `updated >= reserved` 与 `<= 1_000_000` 约束）；正向补货时优先抵扣 `min(delta, refundRestockQuota)` 并同步扣减 `sold`。
     - 清仓（`replenishable=false`）：正向 `delta > 0` 强制要求 `delta <= refundRestockQuota`（否则抛 `CLEARANCE_CANNOT_REPLENISH`），调回后 `onHand += delta, sold -= delta, refundRestockQuota -= delta`；**负向 `delta < 0` 当前仅校验 `onHand + delta >= reserved`，未阻断清仓核减（存在 `A-07` 缺陷）**。

---

### 1.2 五大交易模式真实行为真值对照表

| 维度 | 日常批发（`WHOLESALE`） | 清仓整批（`CLEARANCE` · `TAKE_ALL`） | 清仓按件（`CLEARANCE` · `PIECE`） | 清仓议价转单（`CLEARANCE` + `Quotation`） | 合作供应商代发（`SUPPLIER_DROPSHIP`） |
|---|---|---|---|---|---|
| **单笔订单范围** | 单商家、同为 `WHOLESALE`、1～50 个不重复 SKU | 单商家、`CLEARANCE`、**仅限 1 个批次**（`ONE_CLEARANCE_LOT_PER_ORDER`） | 单商家、`CLEARANCE`、**仅限 1 个批次** | 单商家、`CLEARANCE`、**仅限 1 个批次** | 可用于批发或清仓；批发单可混含自营仓行与多个代发商行 |
| **资产组成约束** | 单 `WholesaleOffer` 对应 1 个 SKU（`spuId` 仅作同店聚合分组） | `assets` 1～100 行异构/同构资产清单，销售单位恒为 **1 批** | `assets` **严格仅 1 行**同质资产（`PIECE_REQUIRES_HOMOGENEOUS_ASSET`） | 继承所绑定批次的 `TAKE_ALL` 或 `PIECE` | 继承批发 Offer 或清仓 Lot |
| **初始库存 `onHand`** | 发布时传入 `0 <= stock <= 1,000,000`，`replenishable=true` | 固定为 **`1`**（`sellableUnits()=1`），`replenishable=false` | 等于 `assets.get(0).quantity()`，`replenishable=false` | 同底层清仓批次 | 仍由平台本地 `InventoryItem` 预占与扣减（无外部 ERP 实时锁库） |
| **购买数量约束** | 未豁免：`q >= minOrderQty && (q - minOrderQty) % purchaseStep == 0`；混批豁免（同组 $\ge 2$ 款达标）：`q % purchaseStep == 0` | **强制 `q == 1`**（`TAKE_ALL_REQUIRES_ONE_LOT`） | 任意正整数 `1 <= q <= available` | **强制 `q == quotation.quantity()`**（`QUOTE_SCOPE_MISMATCH`） | 继承所属板块数量规则 |
| **进货车准入** | 允许（`cart.change` / `cart.batchChange`，上限 100 行） | **禁止进车**（`CLEARANCE_DIRECT_BUY_ONLY`，仅支持直接结算） | **禁止进车**（`CLEARANCE_DIRECT_BUY_ONLY`） | **禁止进车**（仅支持携带 `quotationId` 直接结算） | 批发代发允许进车；清仓代发禁止进车 |
| **商品总价权威** | `offer.matchedTier(q).unitPriceCents * q`（各 SKU 独立计阶梯，不跨 SKU 合并阶梯数量） | `lot.unitOrLotPriceCents * 1`（整包一口价，**绝不乘资产件数**） | `lot.unitOrLotPriceCents * q` | `quotation.goodsTotalCents()`（直接锁定议定商品总价，覆盖挂牌价） | 买家成交价仍按平台挂牌/阶梯/议价算；内部采购底价 `supplierCostCents` 独立存储并对买家及供应商门户双向脱敏 |
| **混批门槛适用** | 若绑定 `mixedGroupId`，按同店同组已选 SKU 校验 `QUANTITY`（同 `unit`）或 `AMOUNT`（阶梯折后货款，**不含运费**） | 不适用 | 不适用 | 不适用（批发暂不支持线上报价转单：`WHOLESALE_QUOTATION_NOT_SUPPORTED`） | 批发代发 SKU 可正常参与同店混批组 |
| **交付与运费规则** | `PICKUP` 运费为 `0`；`SHIP` 按同 `spuId` 取最高 `deliveryFeeCents` 后跨 SPU 求和 | `PICKUP` 运费为 `0`；`SHIP` 取 `lot.deliveryFeeCents` | `PICKUP` 运费为 `0`；`SHIP` 取 `lot.deliveryFeeCents` | **议价仅替换商品价**，运费仍按 `PICKUP=0` / `SHIP=lot.deliveryFeeCents` 计算 | **强制仅允许 `SHIP`**，严禁勾选或结算 `PICKUP`（`DROPSHIP_PICKUP_NOT_SUPPORTED`） |
| **结算预览有效期** | `now + quoteTtl`（默认 5 分钟） | `min(now + quoteTtl, lot.expiresAt)` | `min(now + quoteTtl, lot.expiresAt)` | `min(now + quoteTtl, quotation.expiresAt, lot.expiresAt)` | 同对应板块；`preview` 与 `place` 均校验 `Supplier.active()` |
| **下单绑定版本** | `merchant`, `listing`, `wholesale`, `[mixed]`, `[pickupPoint/storefront]` | `merchant`, `listing`, `clearance`, `[pickupPoint/storefront]` | 同左 | 额外绑定 `quotation:{id}`，且 `place` 内 `FOR UPDATE` 消费为 `CONSUMED` | 额外在 `OrderLine` 快照固化 `fulfillmentMode`, `supplierId`, `supplierSkuCode`, `supplierCostCents` |
| **付款后履约派单** | 自营仓由商家/运营 `shipment.create` 发货或备自提码 | 同左（整批仅 1 销售单位，不可拆包部分发） | 同左（可分多个快递包裹或分批自提） | 同底层清仓批次 | **付款确认同事务**按 `(orderId, supplierId)` 自动拆出脱敏 `FulfillmentDispatch`；严禁跨履约主体混装同一包裹（`MIXED_FULFILLMENT_OWNER_IN_SHIPMENT`） |
| **五态边界归属** | **当前已实现**（小数计量、跨店自动拆单、区域计重运费属 **vNext 候选**） | **当前已实现**（异构源资产预拆子批次属 **vNext 候选**） | **当前已实现** | **当前已实现**（批发询价转单属 **已确认未实现/待老板拍板 D8**） | **当前已实现**（非自营商家建代发商属 **未确认假设**；自动清分结算属 **已确认未实现**） |

---

---

## 五、数据库事务边界、锁顺序、`unique_claim`、CAS 与幂等键全景清单

### 1.1 `UnitOfWork` 事务边界、隔离级别、行锁与 CAS 精确机制

| 维度 | `JdbcUnitOfWork.transact(...)`（写事务） | `JdbcUnitOfWork.readCatalog(...)` / `readOnly(...)`（只读事务） | `JdbcKeyRotation`（在线密钥轮换 / 状态统计） | `FileUnitOfWork` / `MemoryUnitOfWork`（本地/单测） |
| :--- | :--- | :--- | :--- | :--- |
| **源码位置** | `JdbcUnitOfWork.java:50-79` | `JdbcUnitOfWork.java:99-124`、`CatalogUnitOfWork.java:10-13` | `JdbcKeyRotation.java:41-167` | `MemoryUnitOfWork.java:33-44`、`FileUnitOfWork.java:87-122` |
| **事务隔离级别** | **`TRANSACTION_READ_COMMITTED`**（`autoCommit=false, readOnly=false`） | **`TRANSACTION_REPEATABLE_READ`**（`autoCommit=false, readOnly=true`，结束执行 `rollback()`） | `piiEncryptionStatus`: `readOnly=true`（继承连接默认 `REPEATABLE_READ`）；`reencryptSensitiveAggregates`: **`autoCommit=true, readOnly=false`**（逐行独立提交） | `synchronized(this)` 进程内串行快照隔离；`FileUnitOfWork` 额外持 `.lock` 文件锁 + `.tmp` `force(true)` + `ATOMIC_MOVE` |
| **普通读取 (`find`/`get`/`findAll`/`query`/`claimOwner`)** | 纯 MVCC 快照读（`SELECT ...` **不带 `FOR UPDATE` / `FOR SHARE`**）；在 `READ COMMITTED` 下**每条 SQL 语句独立生成最新已提交快照**，不持任何 InnoDB 行锁 | 同一事务内共享首个一致性读视图（跨分页游标无幻读漂移，且不阻塞并发写锁） | 普通无锁 `SELECT`（轮换按 `(aggregate_type, aggregate_id)` 主键游标分页） | 读进程内存 `HashMap` 副本 |
| **悲观锁读取 (`findForUpdate` / `getForUpdate`)** | 执行 `SELECT payload FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id=? FOR UPDATE`（`JdbcQueries.java:24-25`），获取主键记录排他锁（X Lock）；若行不存在，在 `READ COMMITTED` 下对主键精确等值查询不加间隙锁或仅短持 | 禁止调用，直接抛 `UnsupportedOperationException("READ_ONLY_TRANSACTION")` | 不加 `FOR UPDATE`，纯靠 `WHERE version=?` CAS + 冲突重读（最多 3 次，超限抛 `PII_REENCRYPT_CONFLICT`） | 退化为 `synchronized` 串行内存读 |
| **写入与 CAS 机制 (`tx.save`)** | `expected == -1`：`INSERT INTO aggregate_snapshot(...)`（要求 `aggregate.version() == 0`，主键冲突转 `SQLState 23*` -> `DATABASE_CONSTRAINT_CONFLICT` `409`）；`expected >= 0`：`UPDATE aggregate_snapshot SET ..., version=?, updated_at_ms=? WHERE aggregate_type=? AND aggregate_id=? AND version=?`（要求 `aggregate.version() > expected`，由领域方法显式升版；受影响行数 `!= 1` 抛 `VERSION_CONFLICT` `409`）。**注意**：若聚合为 `Merchant` / `InventoryItem` / `ClearanceLot` / `WholesaleOffer` / `Listing`，`save` 同语句后紧跟 `JdbcCatalogProjection.sync` 同步写 `catalog_projection` 表并持对应行 X 锁！ | 禁止调用，抛 `READ_ONLY_TRANSACTION` | `UPDATE aggregate_snapshot SET payload=? WHERE aggregate_type=? AND aggregate_id=? AND version=?`（**不递增 `version`、不改 `updated_at_ms`、不触发 `catalog_projection`**） | 内存校验 `old.version() == expected` 并整体原子替换落盘 |
| **死锁与锁等待处理** | **仅针对 MySQL `errorCode == 1213`（死锁牺牲者）** 在 `JdbcUnitOfWork.transact` 内自动回滚并退避重试（`MAX_DEADLOCK_RETRIES = 3`，退避 `15ms * attempt`）；耗尽重试或遇到 **`errorCode == 1205`（锁等待超时，不重试）** 统一映射为 `BusinessException("DATABASE_RETRYABLE_CONFLICT")`（HTTP `409`） | 无写锁竞争 | 无 1213 循环包裹；`1213`/`1205` 直接转 `DATABASE_RETRYABLE_CONFLICT` | 单进程 `synchronized` 无死锁 |

---

### 1.2 全站写命令、独立写端点、回调与后台任务【锁顺序 + 写行顺序 + 幂等机制】全景清单

> **符号约定**：
> - `L(Type:id)` = `SELECT ... FOR UPDATE` 悲观排他锁；
> - `W_ins(Type:id)` / `W_cas(Type:id)` = `INSERT` / `UPDATE ... WHERE version=?`（在 InnoDB 中同样获取主键记录 X 锁及二级索引锁）；
> - `P_upd(...)` / `P_ups(...)` = `JdbcCatalogProjection.sync` 在 `catalog_projection` 表上获取的 X 锁；
> - `C_ins(ns:key)` / `C_del(ns:key)` = `unique_claim` 表 `INSERT` / `DELETE` 行锁；
> - `Tail_std` = `CaseSupport.executeAndRecord` 末尾标准追加写入：`W_ins(CommandReceipt:sha256(userId+"\n"+cmd+"\n"+idemKey))` -> `W_ins(AuditEntry:audit_uuid)`；
> - `R(...)` = `READ COMMITTED` 下**无锁**普通 `SELECT`。

#### A. `/api/commands/*` 标准命令集（共 73 个命令，统一经 `CaseSupport.write` 编排）

| # | HTTP 命令名 (`internalCmd`) | 入口方法 | 幂等键范围 & `receiptGuard` | 事务内无锁前置读 `R(...)` | 事务内行锁与写操作严格顺序（`FOR UPDATE` / `save` / `claim` / `projection`） |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `merchant.apply` (`ApplyMerchant`) | `MerchantOnboardingCases.apply` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `CommandReceipt`, `RoleBinding/RoleDefinition`, `Category`, `Evidence(qualRef)` | `L(UserAccount:actor)` -> `C_ins(merchantOwner:actor)` -> `W_ins(Merchant:mer_uuid)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 2 | `merchant.review` (`ReviewMerchant`) | `MerchantOnboardingCases.reviewMerchant` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Role*`, `Merchant`, `Storefront` | `W_cas(Merchant:merId)` -> `P_upd(catalog_projection WHERE merchant_id=merId)` -> `[条件] W_ins(Storefront:merId)` -> `W_ins(ReviewRecord)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 3 | `merchant.sellerType` (`ChangeMerchantSellerType`) | `MerchantOnboardingCases.changeSellerType` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Role*`, `Merchant` | `W_cas(Merchant:merId)` -> `P_upd(catalog_projection WHERE merchant_id=merId)` -> `W_ins(ReviewRecord)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 4 | `merchant.resubmit` (`ResubmitMerchant`) | `MerchantOnboardingCases.resubmitMerchant` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Merchant`, `Role*`, `Evidence`, `Category` | `L(UserAccount:actor)` -> `L(Merchant:merId)` -> `W_cas(Merchant:merId)` -> `P_upd(catalog_projection WHERE merchant_id=merId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 5 | `merchant.suspend` (`SuspendMerchant`) | `MerchantOnboardingCases.suspendMerchant` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Role*`, `Merchant` | `W_cas(Merchant:merId)` -> `P_upd(catalog_projection WHERE merchant_id=merId)` -> `W_ins(ReviewRecord)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 6 | `merchant.restore` (`RestoreMerchant`) | `MerchantOnboardingCases.restoreMerchant` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Role*`, `Merchant` | `W_cas(Merchant:merId)` -> `P_upd(catalog_projection WHERE merchant_id=merId)` -> `W_ins(ReviewRecord)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 7 | `merchant.storefront` (`SaveStorefront`) | `MerchantOnboardingCases.saveStorefront` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Merchant`, `Role*`, `Storefront`, `Evidence` | `W_ins/W_cas(Storefront:merId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 8 | `merchant.pickupPointCreate` (`CreatePickupPoint`) | `MerchantOnboardingCases.createPickupPoint` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Merchant`, `Role*` | `W_ins(PickupPoint:pp_uuid)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 9 | `merchant.pickupPointUpdate` (`UpdatePickupPoint`) | `MerchantOnboardingCases.updatePickupPoint` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `PickupPoint`, `Merchant`, `Role*` | `W_cas(PickupPoint:ppId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 10 | `merchant.member` (`ChangeMerchantMember`) | `MerchantOnboardingCases.member` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Merchant`, `Role*` | `L(UserAccount:targetUserId)` -> `[遍历] W_cas(RoleBinding)` -> `[按 presetRoleId ASC] W_ins/W_cas(RoleDefinition)` + `W_ins(RoleBinding)` -> `[若有变更] L(PermissionRevision:MERCHANT:merId)` + `W_ins/W_cas(PermissionRevision)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 11 | `category.save` (`SaveCategory`) | `MerchantOnboardingCases.saveCategory` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Role*`, `Category(parent, self)` | `W_ins/W_cas(Category:code)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 12 | `clearance.create` (`CreateClearanceLot`) | `ListingLifecycleCases.clearance` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Merchant`, `Role*`, `Category`, `Evidence*`, `Supplier` | `[遍历] C_ins(physicalAsset:hash)` -> `W_ins(ClearanceLot:lotId)` + `P_upd(lotId)` -> `W_ins(InventoryItem:lotId)` + `P_upd(lotId)` -> `W_ins(Listing:lotId)` + `P_ups(lotId)`（内部无锁读 `Merchant/InventoryItem/ClearanceLot`）-> `W_ins(OutboxEvent)` -> `Tail_std` |
| 13 | `clearance.revise` (`ReviseClearance`) | `ListingLifecycleCases.reviseClearance` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `ClearanceLot`, `Merchant`, `Role*`, `Listing`, `Evidence*`, `Supplier` | `L(InventoryItem:lotId)` -> `W_cas(ClearanceLot:lotId)` + **`P_upd(catalog_projection:lotId)`** -> `W_cas(Listing:lotId)` + **`P_ups(catalog_projection:lotId)`** -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 14 | `wholesale.create` (`CreateWholesaleOffer`) | `ListingLifecycleCases.wholesale` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Merchant`, `Role*`, `Category`, `MixedBatchPolicy`, `Evidence*`, `Supplier` | `C_ins(merchantSku:hash)` -> `W_ins(WholesaleOffer:offId)` + `P_upd(offId)` -> `W_ins(InventoryItem:offId)` + `P_upd(offId)` -> `W_ins(Listing:offId)` + `P_ups(offId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 15 | `wholesale.revise` (`ReviseWholesale`) | `ListingLifecycleCases.reviseWholesale` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `WholesaleOffer`, `Merchant`, `Role*`, `Listing`, `Evidence*`, `Supplier` | `W_cas(WholesaleOffer:offId)` + **`P_upd(catalog_projection:offId)`** -> `W_cas(Listing:offId)` + **`P_ups(catalog_projection:offId)`** -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 16 | `wholesale.mixed` (`CreateMixedBatchPolicy`) | `ListingLifecycleCases.mixed` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Merchant`, `Role*` | `W_ins(MixedBatchPolicy:mix_uuid)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 17 | `wholesale.reprice` (`RepriceWholesaleOffer`) | `ListingLifecycleCases.reprice` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `WholesaleOffer`, `Merchant`, `Role*`, `Listing` | `L(InventoryItem:offId)` -> `W_cas(WholesaleOffer:offId)` + **`P_upd(catalog_projection:offId)`** -> `W_cas(Listing:offId)` + **`P_ups(catalog_projection:offId)`** -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 18 | `listing.review` (`ReviewListing`) | `ListingLifecycleCases.reviewListing` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Role*`, `Listing`, `Merchant`, `ClearanceLot/WholesaleOffer` | **`W_cas(Listing:listingId)`** -> **`P_ups(catalog_projection:listingId)`** -> `W_ins(ReviewRecord)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 19 | `listing.suspend` (`SuspendListing`) | `ListingLifecycleCases.suspendListing` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Listing`, `Merchant`, `Role*` | **`W_cas(Listing:listingId)`** -> **`P_ups(catalog_projection:listingId)`** -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 20 | `listing.resubmit` (`ResubmitListing`) | `ListingLifecycleCases.resubmitListing` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Listing`, `Merchant`, `Role*`, `ClearanceLot/WholesaleOffer` | **`W_cas(Listing:listingId)`** -> **`P_ups(catalog_projection:listingId)`** -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 21 | `inventory.adjust` (`AdjustStock`) | `InventoryCases.stock` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `InventoryItem`, `Merchant`, `Role*` | `L(InventoryItem:stockId)` -> `W_cas(InventoryItem:stockId)` + `P_upd(catalog_projection:stockId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 22 | `cart.change` (`ChangeCart`) | `CartCases.cart` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Listing`, `WholesaleOffer`, `Merchant`, `MixedBatchPolicy` | `L(UserAccount:buyer)` -> `L(Cart:buyer)` -> `W_ins/W_cas(Cart:buyer)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 23 | `cart.batchChange` (`BatchChangeCart`) | `CartCases.batchCart` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Listing*`, `WholesaleOffer*`, `Merchant*`, `MixedBatchPolicy*` | `L(UserAccount:buyer)` -> `L(Cart:buyer)` -> `W_ins/W_cas(Cart:buyer)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 24 | `quotation.request` (`RequestClearanceQuote`) | `QuotationCases.requestQuote` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `ClearanceLot`, `Listing`, `Merchant` | `L(UserAccount:buyer)` -> `W_ins(Quotation:quote_uuid)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 25 | `quotation.issue` (`IssueClearanceQuote`) | `QuotationCases.issueQuote` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Quotation`, `Merchant`, `Role*`, `ClearanceLot`, `Listing` | `L(UserAccount:quote.ownerId)` -> `L(Quotation:quoteId)` -> `W_cas(Quotation:quoteId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 26 | `quotation.accept` (`AcceptClearanceQuote`) | `QuotationCases.acceptQuote` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Quotation`, `Merchant` | `L(UserAccount:buyer)` -> `L(Quotation:quoteId)` -> `W_cas(Quotation:quoteId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 27 | `quotation.withdraw` (`WithdrawClearanceQuote`) | `QuotationCases.withdrawQuote` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Quotation`, `Merchant`, `Role*` | `[若买家本人] L(UserAccount:buyer)` -> `L(Quotation:quoteId)` -> `W_cas(Quotation:quoteId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 28 | `appointment.request` (`RequestViewingAppointment`) | `AppointmentCases.appointment` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `ClearanceLot`, `Listing`, `Merchant` | `L(UserAccount:buyer)` -> `W_ins(Appointment:apt_uuid)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 29 | `appointment.reply` (`ReplyViewingAppointment`) | `AppointmentCases.appointmentReply` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Appointment`, `Merchant`, `Role*` | `W_cas(Appointment:aptId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 30 | `appointment.cancel` (`CancelViewingAppointment`) | `AppointmentCases.cancelAppointment` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Appointment`, `Merchant`, `Role*` | `[若买家本人] L(UserAccount:buyer)` -> `L(Appointment:aptId)` -> `W_cas(Appointment:aptId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 31 | `checkout.preview` (`PreviewCheckout`) | `CheckoutCases.preview` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Listing*`, `Merchant`, `Category*`, `ClearanceLot/WholesaleOffer*`, `Supplier*`, `Quotation`, `MixedBatchPolicy*`, `InventoryItem*`, `PickupPoint*`, `Storefront` | `L(UserAccount:buyer)` -> `W_ins(CheckoutQuote:checkout_uuid)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 32 | `order.place` (`PlaceTradeOrder`) | `CheckoutCases.place` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `CheckoutQuote`, `PickupPoint`, `Merchant`, `Storefront`, `Listing*`, `ClearanceLot/WholesaleOffer*`, `MixedBatchPolicy*`, `Supplier*` | `L(UserAccount:buyer)` -> `C_ins(checkoutQuote:quoteId)` -> `[按 stockId ASC 循环]: L(InventoryItem:stockId) -> W_cas(InventoryItem:stockId) + P_upd(stockId) -> [若有议价单] L(Quotation:qId) -> C_ins(quotationUse:qId) -> W_cas(Quotation:qId)` -> `W_ins(StockReservation:ordId)` -> `W_ins(TradeOrder:ordId)` -> `[若 fromCart] L(Cart:buyer) -> W_cas(Cart:buyer)` -> `W_ins(OutboxEvent)*` -> `Tail_std` |
| 33 | `order.cancel` (`CancelTradeOrder`) | `PaymentCases.cancel` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `TradeOrder` | `L(UserAccount:buyer)` -> `L(TradeOrder:ordId)` -> `L(PaymentOrder:pay_ordId)` -> `[若有 PENDING 支付单]: W_cas(TradeOrder:CLOSING)` / `[若无或已 CLOSED]: L(StockReservation:ordId) -> [按 stockId ASC] L(InventoryItem) + W_cas(InventoryItem) + P_upd -> W_cas(StockReservation) -> W_cas(TradeOrder:CANCELLED)` -> `W_ins(OutboxEvent)*` -> `Tail_std` |
| 34 | `payment.create` (`CreatePaymentOrder`) | `PaymentCases.create` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `TradeOrder` | `L(UserAccount:buyer)` -> `L(TradeOrder:ordId)` -> `L(PaymentOrder:pay_ordId)` -> `W_ins(PaymentOrder:pay_ordId)` -> `[若 BANK 延期]: W_cas(TradeOrder) -> L(StockReservation:ordId) -> W_cas(StockReservation)` -> `[若 WECHAT]: C_ins(wxPayment:outTradeNo)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 35 | `payment.voucher` (`SubmitPaymentVoucher`) | `PaymentCases.voucher` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `PaymentOrder`, `Evidence*`, `PaymentVoucher*(query)` | `L(UserAccount:buyer)` -> `L(TradeOrder:ordId)` -> `L(PaymentOrder:payId)` -> `[首次水单]: W_cas(PaymentOrder) -> W_cas(TradeOrder) -> L(StockReservation:ordId) -> W_cas(StockReservation)` -> `W_ins(PaymentVoucher:voucher_uuid)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 36 | `payment.verifyBank` (`VerifyBankReceipt`) | `PaymentCases.verifyBank` | `(actor, cmd, key)` / `null` | `UserAccount(reviewer)`, `Role*`, `PaymentVoucher`, `PaymentOrder`, `Merchant` | `L(UserAccount:buyer)` -> `L(TradeOrder:ordId)` -> `L(PaymentOrder:payId)` -> `L(PaymentVoucher:vId)` -> `[若 approve]: C_ins(paymentProvider:hash) -> W_cas(PaymentOrder) -> L(StockReservation:ordId) -> [按 stockId ASC] L(InventoryItem)+W_cas+P_upd -> W_cas(StockReservation) -> W_cas(TradeOrder) -> [按 supplierId ASC] C_ins(orderSupplierDispatch)+W_ins(FulfillmentDispatch)` -> `W_cas(PaymentVoucher)` -> `[若有备注] W_ins(ReviewRecord)` -> `W_ins(OutboxEvent)*` -> `Tail_std` |
| 37 | `payment.claimBank` (`ClaimBankPayment`) | `PaymentCases.claimBank` | `(actor, cmd, key)` / `null` | `UserAccount(operator)`, `Role*`, `TradeOrder`, `Merchant`, `PaymentVoucher*(query)` | `L(UserAccount:buyer)` -> `L(TradeOrder:ordId)` -> `L(PaymentOrder:pay_ordId) / W_ins(PaymentOrder)` -> `C_ins(paymentProvider:hash)` -> `W_cas(PaymentOrder)` -> `L(StockReservation:ordId)` -> `[若仍有效] InventoryItem(ASC)+StockReservation+TradeOrder(PAID)+FulfillmentDispatch(ASC)` / `[若已超时/已取消] W_cas(TradeOrder:PAYMENT_EXCEPTION)` -> `W_ins(ReviewRecord)` -> `W_ins(OutboxEvent)*` -> `Tail_std` |
| 38 | `payment.testConfirm` (`ConfirmTestPayment`) | `PaymentCases.testConfirm` | `(actor, cmd, key)` / `null` | `UserAccount(operator)`, `Role*`, `PaymentOrder` | `L(UserAccount:buyer)` -> `L(TradeOrder:ordId)` -> `L(PaymentOrder:payId)` -> 同 `applyFact` 锁序 -> `Tail_std` |
| 39 | `payment.closeUnpaid` (`ConfirmUnpaidAndClose`) | `PaymentCases.confirmUnpaid` | `(actor, cmd, key)` / `null` | `UserAccount(operator)`, `Role*`, `Merchant` | `L(TradeOrder:ordId)` -> `L(PaymentOrder:payId)` -> `W_cas(PaymentOrder:CLOSED)` -> `L(StockReservation:ordId)` -> `[按 stockId ASC] L(InventoryItem)+W_cas+P_upd` -> `W_cas(StockReservation)` -> `W_cas(TradeOrder:CANCELLED)` -> `W_ins(OutboxEvent)*` -> `Tail_std` |
| 40 | `payment.reverseLate` (`ReverseLatePayment`) | `AfterSalesCases.resolveLatePayment` | `(actor, cmd, key)` / `null` | `UserAccount(operator)`, `Role*`, `Merchant`, `PaymentOrder` | `L(TradeOrder:ordId)` -> `L(RefundOrder:late_ordId)` -> `W_cas(TradeOrder)` -> `W_ins(RefundOrder:late_ordId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 41 | `shipment.create` (`CreateShipment`) | `FulfillmentCases.ship` | `(actor, cmd, key)` / `null` | `UserAccount(operator)`, `TradeOrder`, `Merchant`, `Role*`, `claimOwner(orderSupplierDispatch)` | `L(TradeOrder:ordId)` -> `[若代发且有派单] L(FulfillmentDispatch:dispId) -> W_cas(FulfillmentDispatch)` -> `W_ins(Shipment:ship_uuid)` -> `W_cas(TradeOrder:ordId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 42 | `dispatch.ship` (`SupplierPortalShip`) | `FulfillmentCases.dispatchShip` | `(actor, cmd, key)` / `null` | `UserAccount(operator)`, `FulfillmentDispatch`, `Supplier`, `TradeOrder` | 同 `shipment.create`（`L(TradeOrder:ordId)` -> `L(FulfillmentDispatch:dispId)` -> `W_cas(FulfillmentDispatch)` -> `W_ins(Shipment)` -> `W_cas(TradeOrder)`） -> `Tail_std` |
| 43 | `shipment.receive` (`ConfirmGoodsReceipt`) | `FulfillmentCases.receive` | `(actor, cmd, key)` / `null` | `UserAccount(buyer)`, `Shipment` | `L(UserAccount:buyer)` -> `L(TradeOrder:ordId)` -> `L(Shipment:shipId)` -> `W_cas(TradeOrder:ordId)` -> `W_cas(Shipment:shipId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 44 | `shipment.pickup` (`VerifyPickupCode`) | `FulfillmentCases.pickup` | `(actor, cmd, key)`（载荷哈希脱敏） / `null` | `UserAccount(operator)`, `Shipment`, `Merchant`, `Role*` | `L(TradeOrder:ordId)` -> `L(Shipment:shipId)` -> `W_cas(Shipment:shipId)` -> `W_cas(TradeOrder:ordId)` -> `W_ins(OutboxEvent)*` -> `Tail_std` |
| 45 | `shipment.correctTracking` (`CorrectShipmentTracking`) | `FulfillmentCases.correctTracking` | `(actor, cmd, key)` / `null` | `UserAccount(operator)`, `Shipment`, `Merchant/Role*`, `Supplier` | `L(Shipment:shipId)` -> `W_cas(Shipment:shipId)` -> `L(WechatShippingSync:wxship_shipId)` -> `[若存在] W_cas(WechatShippingSync)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 46 | `wechatShipping.retry` (`RetryWechatShippingSync`) | `WechatShippingSyncCases.retry` | `(actor, cmd, key)` / `null` | `UserAccount(operator)`, `Role*` | `L(WechatShippingSync:syncId)` -> `W_cas(WechatShippingSync)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 47 | `aftersales.open` (`OpenAfterSalesCase`) | `AfterSalesCases.open` | `(actor, cmd, key)` / `null` | `UserAccount(buyer)`, `TradeOrder`, `Evidence*`, `AfterSalesCase*(query)` | `L(UserAccount:buyer)` -> `L(TradeOrder:ordId)` -> `W_cas(TradeOrder:ordId)` -> `W_ins(AfterSalesCase:as_uuid)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 48 | `aftersales.review` (`ReviewAfterSales`) | `AfterSalesCases.review` | `(actor, cmd, key)` / **有 `receiptGuard`** | `UserAccount(reviewer)`, `AfterSalesCase`, `Merchant/Role*` | `[若 !approve] L(TradeOrder:ordId)` -> `L(AfterSalesCase:asId)` -> `[若 CLOSED] W_cas(TradeOrder:ordId)` -> `W_cas(AfterSalesCase:asId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 49 | `aftersales.dispute` (`DisputeAfterSales`) | `AfterSalesCases.dispute` | `(actor, cmd, key)` / `null` | `UserAccount(buyer)`, `AfterSalesCase` | `L(UserAccount:buyer)` -> `L(AfterSalesCase:asId)` -> `W_cas(AfterSalesCase:asId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 50 | `aftersales.withdraw` (`WithdrawAfterSales`) | `AfterSalesCases.withdraw` | `(actor, cmd, key)` / `null` | `UserAccount(buyer)`, `AfterSalesCase` | `L(UserAccount:buyer)` -> `L(TradeOrder:ordId)` -> `L(AfterSalesCase:asId)` -> `W_cas(TradeOrder:ordId)` -> `W_cas(AfterSalesCase:asId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 51 | `aftersales.return` (`SubmitReturnShipment`) | `AfterSalesCases.returnGoods` | `(actor, cmd, key)` / `null` | `UserAccount(buyer)`, `AfterSalesCase` | `L(UserAccount:buyer)` -> `L(AfterSalesCase:asId)` -> `W_cas(AfterSalesCase:asId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 52 | `aftersales.inspect` (`InspectReturnedGoods`) | `AfterSalesCases.inspect` | `(actor, cmd, key)` / `null` | `UserAccount(inspector)`, `AfterSalesCase`, `Merchant`, `Role*` | `L(AfterSalesCase:asId)` -> `W_cas(AfterSalesCase:asId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 53 | `refund.request` (`RequestRefund`) | `AfterSalesCases.requestRefund` | `(actor, cmd, key)` / `null` | `UserAccount(requester)`, `AfterSalesCase`, `Merchant/Role*`, `RefundOrder`, `TradeOrder`, `PaymentOrder` | `L(AfterSalesCase:asId)` -> `W_ins(RefundOrder:refund_asId)` -> `W_cas(AfterSalesCase:asId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 54 | `refund.confirm` (`ConfirmRefundFact`) | `AfterSalesCases.confirmRefund` | `(actor, cmd, key)` / `null` | `UserAccount(approver)`, `Role*`, `RefundOrder`, `Merchant`, `AfterSalesCase`, `Shipment*(READY)` | **`L(TradeOrder:ordId)` -> `L(PaymentOrder:payId)` -> `L(RefundOrder:refId)` -> `C_ins(refundProvider:hash)` -> `W_cas(PaymentOrder)` -> `[售后退款]: L(AfterSalesCase:asId) -> [按 stockId ASC] L(InventoryItem)+W_cas+P_upd -> W_cas(TradeOrder) -> W_cas(AfterSalesCase)` / `[异常冲正]: W_cas(TradeOrder) -> L(StockReservation) -> [按 stockId ASC] L(InventoryItem)+W_cas+P_upd -> W_cas(StockReservation)` -> `[按 supplierId ASC] L(FulfillmentDispatch)+W_cas` -> `[按 shipmentId ASC] L(Shipment)+W_cas` -> `W_cas(RefundOrder)` -> `L(InvoiceRequest:inv_ordId)` + `[若存在] W_cas(InvoiceRequest)`** -> `W_ins(OutboxEvent)*` -> `Tail_std` |
| 55 | `invoice.profileSave` (`SaveInvoiceProfile`) | `InvoiceCases.saveProfile` | `(actor, cmd, key)` / `null` | `UserAccount(owner)` | `L(UserAccount:owner)` -> `[新建] W_ins(InvoiceProfile)` / `[更新] L(InvoiceProfile:pId) -> W_cas(InvoiceProfile)` -> `Tail_std` |
| 56 | `invoice.profileDelete` (`DeleteInvoiceProfile`) | `InvoiceCases.deleteProfile` | `(actor, cmd, key)` / `null` | `UserAccount(owner)` | `L(UserAccount:owner)` -> `L(InvoiceProfile:pId)` -> `W_cas(InvoiceProfile)` -> `Tail_std` |
| 57 | `invoice.request` (`RequestInvoice`) | `InvoiceCases.request` | `(actor, cmd, key)` / `null` | `UserAccount(buyer)`, `Merchant`, `InvoiceProfile` | `L(UserAccount:buyer)` -> `L(TradeOrder:ordId)` -> `L(InvoiceRequest:inv_ordId)` -> `W_ins/W_cas(InvoiceRequest:inv_ordId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 58 | `invoice.issue` (`IssueInvoice`) | `InvoiceCases.issue` | `(actor, cmd, key)` / `null` | `UserAccount(issuer)`, `Role*`, `InvoiceRequest`, `Merchant`, `Evidence` | `L(TradeOrder:ordId)` -> `L(InvoiceRequest:inv_ordId)` -> `C_ins(invoiceNo:no)` -> `W_cas(InvoiceRequest)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 59 | `invoice.reject` (`RejectInvoice`) | `InvoiceCases.reject` | `(actor, cmd, key)` / `null` | `UserAccount(reviewer)`, `Role*`, `Merchant` | `L(InvoiceRequest:invId)` -> `W_cas(InvoiceRequest)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 60 | `invoice.markRedFlushed` (`MarkInvoiceRedFlushed`) | `InvoiceCases.markRedFlushed` | `(actor, cmd, key)` / `null` | `UserAccount(operator)`, `Role*`, `Merchant`, `Evidence` | `L(InvoiceRequest:invId)` -> `C_ins(redFlushInvoiceNo:redNo)` -> `W_cas(InvoiceRequest)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 61 | `supplier.create` (`CreateSupplier`) | `SupplierCases.create` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Merchant`, `Role*` | `W_ins(Supplier:sup_uuid)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 62 | `supplier.update` (`UpdateSupplier`) | `SupplierCases.update` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Supplier`, `Merchant`, `Role*` | `W_cas(Supplier:supId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 63 | `supplier.setState` (`ChangeSupplierState`) | `SupplierCases.setState` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Supplier`, `Merchant`, `Role*` | `W_cas(Supplier:supId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 64 | `supplier.setMembers` (`SetSupplierMembers`) | `SupplierCases.setMembers` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Supplier`, `Merchant`, `Role*` | `[按 uid ASC] L(UserAccount:uid)` -> `W_cas(Supplier:supId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 65 | `supplier.revokeApiKey` (`RevokeSupplierApiKey`) | `SupplierCases.revokeApiKey` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Supplier`, `Merchant`, `Role*` | `W_cas(Supplier:supId)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 66 | `evidence.upload` (`UploadEvidence`) | `EvidenceCases.upload` | `(actor, cmd, key)`（含文件哈希指纹） | **两段式事务**：Tx1 查重，磁盘写 `.part->.bin`，Tx2 落库（失败后 Tx3 锁 `UserAccount` 判回滚删文件） | Tx1: `L(UserAccount:uploader)` -> `[若 INVOICE] L(RoleDefinition:ASC)`；Tx2: `L(UserAccount:uploader)` -> `[若 INVOICE] L(RoleDefinition:ASC)` -> `W_ins(Evidence:file_uuid)` -> `Tail_std` |
| 67 | `finance.reconcile` (`ReconcilePaymentStatement`) | `ReconciliationCases.reconcile` | `(actor, cmd, key)` / `null` | 先开独立 `REPEATABLE_READ` `readOnly` 事务扫描 `PaymentOrder*` / `RefundOrder*` / `TradeOrder*` | 写事务：`W_ins(Reconciliation:recon_uuid)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 68 | `platform.roles` (`GrantRoles`) | `IdentityCases.grant` | `(actor, cmd, key)` / `null` | `UserAccount(admin)`, `Role*` | `L(UserAccount:targetUid)` -> `[遍历] W_cas(RoleBinding)` -> `[按 presetRoleId ASC] W_ins/W_cas(RoleDefinition)+W_ins(RoleBinding)` -> `[若有变] L(PermissionRevision:PLATFORM)+W_ins/W_cas` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 69 | `platform.userStatus` (`ChangeUserStatus`) | `IdentityCases.changeStatus` | `(actor, cmd, key)` / `null` | `UserAccount(admin)`, `Role*` | `L(UserAccount:targetUid)` -> `W_cas(UserAccount:targetUid)` -> `L(PermissionRevision:PLATFORM)` + `W_ins/W_cas(PermissionRevision)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 70 | `identity.deleteAccount` (`DeleteAccount`) | `IdentityCases.deleteAccount` | `(actor, cmd, key)` / `null` | `Merchant*`, `RoleBinding*`, `Supplier*`, `TradeOrder*`, `AfterSalesCase*`, `RefundOrder*`, `InvoiceRequest*`, `Quotation*`, `Appointment*` | `L(UserAccount:self)` -> `[若为 ADMIN] L(RoleDefinition:ADMIN)` -> `W_cas(RoleBinding)*` -> `L(PermissionRevision:ASC)+W_ins/W_cas*` -> `W_cas(Session)*` -> `W_cas(InvoiceProfile)*` -> `L(Quotation)+W_cas*` -> `L(Appointment)+W_cas*` -> `L(Cart:self)+W_cas` -> `C_del(login)` -> `[若有] C_del(wechatOpenId)` -> `W_cas(UserAccount:self)` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 71 | `role.create` (`CreateRole`) | `AuthorizationCases.create` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Role*`, `Merchant`, `RoleDefinition*(query)`, `claimOwner(roleCode)` | `C_ins(roleCode:hash)` -> `W_ins(RoleDefinition:role_uuid)` -> `L(PermissionRevision)+W_ins/W_cas` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 72 | `role.update` (`UpdateRole`) | `AuthorizationCases.update` | `(actor, cmd, key)` / `null` | `UserAccount(actor)`, `Role*`, `RoleDefinition`, `Merchant` | `W_cas(RoleDefinition:roleId)` -> `L(PermissionRevision)+W_ins/W_cas` -> `W_ins(OutboxEvent)` -> `Tail_std` |
| 73 | `role.binding` (`ChangeRoleBinding`) | `AuthorizationCases.bind` | `(actor, cmd, key)` / **有 `receiptGuard`** | `UserAccount(actor)`, `Role*`, `RoleDefinition`, `Merchant`, `RoleBinding*(query)` | `L(UserAccount:targetUid)` -> `[若解绑 ADMIN] L(RoleDefinition:ADMIN)` -> `W_ins/W_cas(RoleBinding:detId)` -> `L(PermissionRevision)+W_ins/W_cas` -> `W_ins(OutboxEvent)` -> `Tail_std` |

> *(注：上表编号 1~73 完整覆盖 9 个 `*CommandRegistry` 注册的全部 **73 个 `/api/commands/*` 命令**：1~11 商家入驻与店铺（11 个），12~21 商品与库存（10 个），22~32 购物车/议价/预约/下单（11 个），33~40 支付（8 个），41~46 履约（6 个），47~54 售后与退款（8 个），55~60 开票（6 个），61~65 供应商（5 个），66~73 证据/对账/身份权限治理（8 个），无一遗漏。)*

#### B. 独立 HTTP 写端点、外部回调与后台调度任务（共 15 条非 `CaseSupport.write` 写路径）

| 路径 / 任务名 | 入口方法 | 幂等键 / 去重键 | 事务拆分与外部 I/O 边界 | 写事务内行锁与写操作顺序 |
| :--- | :--- | :--- | :--- | :--- |
| `POST /api/auth/register` | `IdentityCases.register` | **无 `Idempotency-Key`**；靠 `unique_claim("login")` 防重 | **双写事务**：Tx1 创号 -> Tx2 创 `Session` | Tx1: `C_ins(login:norm)` -> `W_ins(UserAccount)`；Tx2: `L(UserAccount)` -> `W_ins(Session)` |
| `POST /api/auth/login` | `IdentityCases.login` | 无（每次颁发独立 `Session`） | `readOnly` 验密 -> Tx1 创 `Session` | Tx1: `L(UserAccount)` -> `W_ins(Session)` |
| `POST /api/auth/wechat` | `IdentityCases.wechat` | 无 `Idempotency-Key`；靠 `unique_claim("wechatOpenId")` | **事务外** `wechat.exchangeCode(code)` -> Tx1 查/创号 -> Tx2 创 `Session` | Tx1: `R(claimOwner)` -> `[首次] C_ins(wechatOpenId) -> W_ins(UserAccount)`；Tx2: `L(UserAccount)` -> `W_ins(Session)` |
| `POST /api/auth/logout` | `IdentityCases.logout` | 按 `sha256(token)` 幂等置 `revoked=true` | `readOnly` 鉴权 -> Tx1 吊销 | Tx1: `W_cas(Session:tokenHash)` |
| `POST /api/supplier-api/shipments` | `FulfillmentCases.supplierApiShip` | `CommandReceipt` ID = `sha256("SUPPLIER_API\n" + supId + "\n" + extShipmentNo)`（含异常恢复回查） | 单写事务 | `L(TradeOrder:ordId)` -> `L(FulfillmentDispatch:dispId)` -> `W_cas(FulfillmentDispatch)` -> `W_ins(Shipment)` -> `W_cas(TradeOrder)` -> `W_ins(OutboxEvent)` -> `W_ins(CommandReceipt)` -> `W_ins(AuditEntry)` |
| `POST /api/suppliers/{id}/api-key` | `SupplierCases.rotateApiKey` | **无 `Idempotency-Key`**（一次性返回明文密钥） | 单写事务 | `W_cas(Supplier:supId)` -> `W_ins(AuditEntry)` -> `W_ins(OutboxEvent)` |
| `POST /api/waybills/issue` | `LogisticsQueryCases.issueWaybill` | **完全无幂等键、无落库！（缺陷 `H-04`）** | `readOnly` 拼参 -> **事务外** `waybill.create(req)` -> **零写事务** | **无任何数据库锁或写入** |
| `POST /api/wechat/prepay` | `WechatPaymentCases.prepare` | 渠道侧固定 `outTradeNo = sha256(payId)[0..32]` | `readOnly` -> Tx1 记 `prepayRequestedAt/openId` -> **事务外** `port.prepay` | Tx1: `L(UserAccount:buyer)` -> `L(TradeOrder:ordId)` -> `L(PaymentOrder:payId)` -> `[首记/变更] W_cas(PaymentOrder)` |
| `POST /api/wechat/query` & `POST /api/wechat/notify/{key}` (支付) | `WechatPaymentCases.applyPayment` | `unique_claim("wxPayment")` 定位 + `unique_claim("paymentProvider")` + `PaymentOrder.state == SUCCEEDED` 幂等 | **事务外** `port.query` / 验签解密 -> Tx1 落账 | Tx1: `L(UserAccount:buyer)` -> `L(TradeOrder:ordId)` -> `L(PaymentOrder:payId)` -> `[补 openId] W_cas(PaymentOrder)` -> `C_ins(paymentProvider)` -> `W_cas(PaymentOrder)` -> `L(StockReservation)` -> `[按 stockId ASC] L(InventoryItem)+W_cas+P_upd` -> `W_cas(StockReservation)` -> `W_cas(TradeOrder)` -> `FulfillmentDispatch(ASC)` -> `W_ins(AuditEntry)` |
| `POST /api/wechat/close` | `WechatPaymentCases.close` | 状态幂等（已 `CANCELLED` 直接返回） | **事务外** `port.query` -> `port.close` -> `port.query` -> Tx1 关单释库 | Tx1: `L(TradeOrder:ordId)` -> `L(PaymentOrder:payId)` -> `W_cas(PaymentOrder:CLOSED)` -> `L(StockReservation:ordId)` -> `[按 stockId ASC] L(InventoryItem)+W_cas+P_upd` -> `W_cas(StockReservation)` -> `W_cas(TradeOrder:CANCELLED)` -> `W_ins(AuditEntry)` |
| `POST /api/wechat/refund` & `notify/{key}` (退款) | `WechatPaymentCases.executeRefund` / `applyRefund` | 固定 `outRefundNo = sha256(refId)[0..32]` + `unique_claim("wxRefund")` + `"refundProvider"` | Tx1 审批 `EXECUTING` -> Tx2 复核 -> **事务外** `port.refund` -> Tx3 `applyRefund`（异常时 TxErr 标 `UNKNOWN`） | Tx1/Tx2/TxErr: `L(RefundOrder:refId)` + `W_cas` + `C_ins(wxRefund)`；Tx3: `L(TradeOrder)` -> `L(PaymentOrder)` -> `L(RefundOrder)` -> 同 `AfterSalesCases.applyRefundFact` 全局锁序 |
| `POST /api/wechat/refund-abnormal-resolve` | `WechatPaymentCases.resolveAbnormalRefund` | `(actor, "WechatAbnormalRefundResolvedOffline", key)` | 单写事务（`CaseSupport.write`） | `L(UserAccount:financeOperator)` -> `L(TradeOrder)` -> `L(PaymentOrder)` -> `L(RefundOrder)` -> 同 `applyRefundFact` 全局锁序 -> `Tail_std` |
| `ReliabilityJobs.dispatch()` | `@Scheduled` / `POST /api/admin/run-jobs` | `synchronized` + `OutboxEvent` `FOR UPDATE` + `InboxEntry` 确定性哈希 ID | `readOnly` 查 100 条 `NEW` -> 逐条独立 `transact`（失败独立 `transact` 标 `failed()`） | 单条 Tx: `L(OutboxEvent:evtId)` -> `W_ins(InboxEntry)*` -> `[发货/改单事件] W_ins/W_cas(WechatShippingSync)` -> `W_cas(OutboxEvent:SENT)` |
| `ReliabilityJobs.expire()` | `@Scheduled` / `POST /api/admin/run-jobs` | `synchronized` + `TradeOrder`/`AfterSalesCase` 状态幂等 | `readOnly` 分页扫描 -> 逐单独立 `transact` | 订单超时 Tx: `L(TradeOrder)` -> `L(PaymentOrder)` -> `[关闭+释库]: W_cas(PaymentOrder) -> L(StockReservation) -> InventoryItem(ASC) -> W_cas(TradeOrder)`；售后申诉超时 Tx: `L(TradeOrder)` -> `L(AfterSalesCase)` -> `W_cas(TradeOrder)` -> `W_cas(AfterSalesCase)` |
| `WechatCompensationJob.sweep()` & `WechatShippingSyncCases.sweep()` & `POST /api/admin/reencrypt-pii` | `@Scheduled` / `/api/admin/run-jobs` / `/api/admin/reencrypt-pii` | `sweep` 有 `synchronized`，**`reencrypt-pii` 无互斥锁、无幂等键** | `sweep`: 事务外调微信 -> 短事务落库；`reencrypt`: `autoCommit=true` 逐行 CAS 重加密 -> 末尾单事务写 `AuditEntry` | `WechatShippingSyncCases.sweep`: `L(WechatShippingSync:syncId)` -> `W_cas(WechatShippingSync)` -> `W_ins(OutboxEvent)`；`JdbcKeyRotation`: 逐行 `W_cas(AnySensitiveType:id)` |

---

### 1.3 跨业务路径并发锁顺序交叉比对矩阵（死锁与竞争审计）

| 并发路径对 | 路径 A 实际加锁序列 | 路径 B 实际加锁序列 | 死锁 / 竞争结论 |
| :--- | :--- | :--- | :--- |
| **`wholesale.reprice` / `wholesale.revise` / `clearance.revise` vs `listing.suspend` / `listing.review` / `listing.resubmit`** | `[L(InventoryItem:id)]` -> `W_cas(Offer/Lot:id)` -> **`P_upd(catalog_projection:id)`** -> **`W_cas(Listing:id)`** | **`W_cas(Listing:id)`** -> **`P_ups(catalog_projection:id)`** | **🚨 确定性死锁（缺陷 `H-02` 环路 A）**：A 先持 `catalog_projection(id)` X 锁再请求 `aggregate_snapshot('Listing', id)` X 锁；B 在 `JdbcRepository.save` 内先持 `aggregate_snapshot('Listing', id)` X 锁再请求 `catalog_projection(id)` X 锁！ |
| **多 SKU `order.place` / `payment.applyFact` / `order.cancel` vs `merchant.suspend` / `merchant.restore` / `merchant.review`** | 按 `stockId (listing_id) ASC` 顺序依次锁 `InventoryItem` 与 `catalog_projection` 主键 `(id_1 -> id_2)` | `W_cas(Merchant)` -> `UPDATE catalog_projection SET merchant_state=? WHERE merchant_id=?`（走二级索引 `ix_catalog_merchant (merchant_id, listing_state, scene, listing_id)`） | **🚨 二级索引序与主键序反转死锁（缺陷 `H-02` 环路 B）**：当同一商家两个 SKU 的 `(listing_state, scene)` 顺序与 `listing_id ASC` 相反时，`catalog_projection` 行锁获取顺序反转触发 `1213` 死锁（靠最多 3 次重试兜底，高并发下耗尽重试抛 `409`）。 |
| **`order.place` vs `inventory.adjust`** | `L(UserAccount:buyer)` -> `L(InventoryItem:id)` -> `P_upd(catalog_projection:id)` | `L(InventoryItem:id)` -> `P_upd(catalog_projection:id)` | **无死锁**：共享锁子序列一致（`InventoryItem` -> `catalog_projection`），后获锁方因 `expectedVersion` 校验抛 `409 VERSION_CONFLICT`。 |
| **`order.cancel` / `ReliabilityJobs.expire` vs `WechatPaymentCases.notify` (`applyPayment`)** | `[L(UserAccount:buyer)]` -> `L(TradeOrder)` -> `L(PaymentOrder)` -> `L(StockReservation)` -> `L(InventoryItem:ASC)` | `L(UserAccount:buyer)` -> `L(TradeOrder)` -> `L(PaymentOrder)` -> `L(StockReservation)` -> `L(InventoryItem:ASC)` | **无死锁**：严格遵守全局锁序 `UserAccount(buyer) -> TradeOrder -> PaymentOrder -> StockReservation -> InventoryItem(ASC)`。若 `cancel` 先置 `CLOSING`，`notify` 仍可在 `expiresAt` 前核销转 `PAID`；若已关单释库后迟到回调，安全转 `PAYMENT_EXCEPTION`。 |
| **`FulfillmentCases.ship` / `pickup` / `receive` vs `AfterSalesCases.open` / `withdraw` / `applyRefundFact`** | `[L(UserAccount:buyer)]` -> `L(TradeOrder)` -> `[L(FulfillmentDispatch)]` -> `L(Shipment)` | `[L(UserAccount:buyer)]` -> `L(TradeOrder)` -> `[L(PaymentOrder) -> L(RefundOrder)]` -> `L(AfterSalesCase)` -> `L(InventoryItem:ASC)` -> `L(FulfillmentDispatch:ASC)` -> `L(Shipment:ASC)` | **无死锁**：所有订单级履约与售后写路径均以 `L(TradeOrder:ordId)` 作为订单级总互斥锁排在 `FulfillmentDispatch`、`Shipment`、`AfterSalesCase` 之前。 |
| **`AfterSalesCases.applyRefundFact` vs `InvoiceCases.request` / `issue` / `reject` / `markRedFlushed`** | `L(TradeOrder)` -> ... -> `L(InvoiceRequest:inv_ordId)` | `request/issue`: `[L(UserAccount:buyer)]` -> `L(TradeOrder)` -> `L(InvoiceRequest:inv_ordId)`；`reject/markRedFlushed`: 单行 `L(InvoiceRequest)` | **无死锁**：双锁路径均先锁 `TradeOrder` 再锁 `InvoiceRequest`；单锁路径无环路。 |
| **`AccountDeletion` (`identity.deleteAccount`) vs `order.place` / `aftersales.open` / `invoice.request` / `quotation.issue` / `payment.verifyBank`** | `L(UserAccount:targetUser)` 作为首把锁 -> 后续锁 `RoleDefinition(ADMIN)` / `Quotation` / `Appointment` / `Cart` | 全部以 `L(UserAccount:targetUser)` 作为首把锁 -> 后续锁 `TradeOrder` / `InventoryItem` / `Quotation` / `Cart` | **无死锁**：严格遵守 `UserAccount(targetUser)` 作为单用户生命周期根互斥锁（见 `AccountDeletionConcurrencyIT` 实测验证）。 |
| **`JdbcKeyRotation.reencryptSensitiveAggregates` vs 在线业务写入** | `autoCommit=true` 单语句无锁读后按 `(type, id, version)` 单行 `UPDATE` CAS，不触碰 `catalog_projection` | 多行事务锁 + `version + 1` CAS | **无死锁**：轮换每次仅单行自动提交且不增版本号；在线写入升版后，若新节点已用活跃密钥写入则轮换重读直接跳过，仅在滚动发布旧密钥节点对同一行连续并发抢写 3 次时抛 `PII_REENCRYPT_CONFLICT`（但会漏审计，见 `H-13`）。 |

---

### 1.4 全站 `unique_claim` 命名空间与唯一性约束全景审查

`JdbcRepository.claim(ns, key, owner)`（`JdbcRepository.java:56-79`）先执行**无锁** `claimOwner(ns, key)`，若已存在且 `old.equals(owner)` 则幂等放行，否则抛 `UNIQUE_CLAIM_CONFLICT`；若不存在则 `INSERT INTO unique_claim`，捕获 `SQLState 23*` 后重查 `claimOwner` 判断同 `owner` 放行或冲突报错。

| # | `claim_namespace` | `claim_key` 公式 | `owner_id` | 写入位置 | `releaseClaim` 释放位置 | 生命周期与并发漏洞审计结论 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `login` | `normalize(login)` | `userId` | `IdentityCases.bootstrap:61`, `register:75` | `IdentityCases.deleteAccount:194` | 正常闭环；注销后登录名可被新用户重新注册。 |
| 2 | `wechatOpenId` | `sha256(openId)` | `userId` | `IdentityCases.wechat:103` | `IdentityCases.deleteAccount:196` | **⚠️ 存在并发缺陷（`H-09`）**：首次小程序双击并发登录因各自生成不同 `usr_uuid` 导致后到者抛 `409 UNIQUE_CLAIM_CONFLICT` 而非幂等登录；且与注销并发存在两段事务无锁脏读导致误报 `403 ACCOUNT_DISABLED` 并作废一次性 `js_code`。 |
| 3 | `roleCode` | `sha256(scopeType + "\|" + scopeId + "\|" + code)` | `roleId` | `AuthorizationCases.create:48` | 无（不支持删角色） | 正常，防并发重名自定义角色。 |
| 4 | `merchantOwner` | `actor.userId()` | `merchantId` | `MerchantOnboardingCases.apply:45` | 无 | 正常：驳回后通过 `merchant.resubmit` 复用原 `merchantId`；因 `MERCHANT` 非 `REJECTED` 禁止注销，若 `REJECTED` 后注销账号，旧 `userId` 已匿名停用不再复用。 |
| 5 | `physicalAsset` | `sha256(merchantId + ":" + assetRef.strip().toUpperCase())` | `lotId` | `ListingLifecycleCases.clearance:63` | **无释放！（缺陷 `H-09`）** | **🚨 永久锁死陷阱**：若审核驳回（`REJECTED`）或批次未售出过期，且建品时选错了 `saleMode` 或填错 `assets`（`reviseClearance` 锁死 `saleMode` 和 `assets` 不可改！），该实物资产编号永久无法重建！ |
| 6 | `merchantSku` | `sha256(merchantId + ":" + skuCode)` | `offerId` | `ListingLifecycleCases.wholesale:165` | **无释放！（缺陷 `H-09`）** | **🚨 永久锁死陷阱**：`reviseWholesale` 锁死 `spuId`/`category`/`unit`/`mixedGroupId` 不可改，若建品填错单位或类目，该 `skuCode` 在该商家下永久无法修正或重建！ |
| 7 | `checkoutQuote` | `quote.id()` | `orderId` | `CheckoutCases.place:241` | 无 | 正常：预结算报价单一次性消费幂等防重。 |
| 8 | `quotationUse` | `quotation.id()` | `orderId` | `CheckoutCases.place:269` | 无（订单超时/取消不退回议价单） | 订单取消后议价单保持 `CONSUMED`，买家若需再次购买须重新发起询价（保守安全，无超卖风险）。 |
| 9 | `wxPayment` | `sha256(paymentOrder.id())[0..32]` | `paymentOrder.id()` | `PaymentCases.create:66` | 无 | 正常：`out_trade_no -> paymentId` 一对一反查索引。 |
| 10 | `paymentProvider` | `sha256(channel + ":" + payee + ":" + external)` | `paymentOrder.id()` | `PaymentCases.applyFact:277` | 无 | 正常：防同一银行水单流水号/微信交易号被重复用于两笔不同订单核销。 |
| 11 | `wxRefund` | `sha256(refundOrder.id())[0..32]` | `refundOrder.id()` | `WechatPaymentCases.executeRefund:287`, `sendRefund:347` | 无 | 正常：`out_refund_no -> refundId` 一对一反查索引。 |
| 12 | `refundProvider` | `sha256(channel + ":" + payeeRef + ":" + external)` | `refund.id()` | `AfterSalesCases.applyRefundFact:351` | 无 | 正常：防同一外部退款回单号被挪用于多笔退款单。 |
| 13 | `orderSupplierDispatch` | `order.id() + ":" + supplierId` | `dispatchId` | `SupplierDispatchSettlement.onPayment:35` | 无 | 正常：按 `(订单, 供应商)` 幂等生成唯一派单。 |
| 14 | `invoiceNo` | `invoiceNo` | `"inv_" + orderId` | `InvoiceCases.issue:154` | 无 | **🚨 同单红冲重开撞号漏洞（`H-09`）**：因同一订单重开发票仍复用主键 `"inv_" + orderId`（相同 `owner`），部分退款红冲后 `resubmit` 重开新蓝票时若误填原已作废蓝票号，`claim` 因 `old == owner` 静默放行！且与 `redFlushInvoiceNo` 跨命名空间不互斥！ |
| 15 | `redFlushInvoiceNo` | `redNo` | `"inv_" + orderId` | `InvoiceCases.markRedFlushed:195` | 无 | 同上：与 `invoiceNo` 分属不同 namespace，跨单蓝字发票号可被误填为他单红字发票号；二次部分退款再次红冲同一 `inv_ordId` 时也可重复填入第一次红冲票号！ |

**缺少唯一性保护的业务扫描点排查**：
- **`PaymentCases.voucher`（银行水单提交，`PaymentCases.java:72-113`）**：未限制同一 `PaymentOrder` 下并发或连续提交多张 `SUBMITTED` 水单，导致首张核销后其余水单永久卡死为 `SUBMITTED` 孤儿单（见缺陷 `H-10`）。
- **`LogisticsQueryCases.issueWaybill`（电子面单取号）**：完全无持久化与唯一认领，超时重试无限重复取号（见缺陷 `H-04`）。
- *注：`AuthorizationCases.bind` 使用确定性哈希主键 `detBindingId`；`PaymentOrder` (`pay_ordId`)、`RefundOrder` (`refund_asId` / `late_ordId`)、`InvoiceRequest` (`inv_ordId`)、`WechatShippingSync` (`wxship_shipId`)、`StockReservation` (`ordId`)、`Cart` (`userId`)、`Storefront` (`merId`) 均采用确定性业务主键在 `aggregate_snapshot` 主键层防并发双插，设计合理。*

---

## 六、MySQL `READ COMMITTED` 写偏序（Write Skew）与幻读专项排查表

在 MySQL `READ COMMITTED` 下，若事务 $T_1$ 用无锁 `tx.get/find/query` 读取聚合 $A$ 校验跨聚合前置条件并修改聚合 $B$，而并发事务 $T_2$ 修改聚合 $A$（不写 $B$），双方均无锁等待且无 CAS 冲突而同时提交，直接击穿跨聚合业务不变量。全站跨聚合校验逐项排查结果如下：

| # | 业务校验场景与不变量 | 代码位置 | 被读聚合 $A$ 的读取方式 | 被写聚合 $B$ | 并发修改 $A$ 的事务 $T_2$ | `READ COMMITTED` 写偏序判定 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | **操作者账号启用态、平台/商家动态角色权限校验**（撤权后禁止继续完成敏感资金/履约写操作） | `CaseSupport.write:136,143`、`AccessPolicy.java:29,70-133,246-287` | **无锁** `R(UserAccount:actor)`、`R(RoleBinding)`、`R(RoleDefinition)`、`R(Merchant)` | `PaymentOrder` / `RefundOrder` / `TradeOrder` / `Shipment` / `InvoiceRequest` 等 | `platform.userStatus(false)`、`platform.roles`、`role.update`、`role.binding(false)`、`merchant.member` | **🚨 存在严重写偏序漏洞（`H-03`）**：除 `EvidenceCases.upload(INVOICE)` 锁了 `UserAccount + RoleDefinition` 外，全站其余 30+ 敏感命令对操作者权限链持 0 把锁；管理员撤权/封号已提交生效后，在途事务仍可完成银行到账核销、微信真实退款、开发票、发货！ |
| 2 | **财务/仲裁双人复核与商企隔离（Maker-Checker：`!isMerchantMember`）** | `PaymentCases:171,215,328`、`WechatPaymentCases:273`、`AfterSalesCases:97,226,261,318`、`InvoiceCases:142` | **无锁** `R(Merchant)` + `R(RoleBinding query)` | `PaymentVoucher` / `PaymentOrder` / `RefundOrder` / `AfterSalesCase` / `InvoiceRequest` | `merchant.member` 或 `role.binding` 将当前审批人绑定为该商家员工 | **🚨 存在写偏序漏洞（`H-03`）**：审批事务未锁审批人 `UserAccount`（`merchant.member`/`role.binding` 锁 `UserAccount(target)`），双方锁集无交集而同时提交，突破职责分离红线。 |
| 3 | **代发供应商门户/API 发货鉴权（`supplier.active()` & `apiKeyHash`）** | `FulfillmentCases:61,88-95,135` | **无锁** `R(Supplier)` | `TradeOrder`、`FulfillmentDispatch`、`Shipment` | `supplier.setState("DISABLED")`、`supplier.revokeApiKey`、`rotateApiKey`、`supplier.setMembers` | **🚨 存在写偏序漏洞（`H-03`）**：供应商停用或吊销密钥仅 `W_cas(Supplier)`，在途 `dispatchShip` / `supplierApiShip` 仅锁 `TradeOrder + FulfillmentDispatch`，在密钥吊销提交后仍可成功写入发货。 |
| 4 | **下单锁库时校验代发供应商启用态与自提点启用态** | `CheckoutCases.place:229-251, 274` | **无锁** `R(Supplier)`（且未入 `boundVersions`）、**无锁** `R(PickupPoint)` | `InventoryItem`、`StockReservation`、`TradeOrder` | `supplier.setState("DISABLED")`、`merchant.pickupPointUpdate(enabled=false)` | **🚨 存在严重写偏序漏洞（`H-05`）**：`Supplier` 与 `PickupPoint` 修改不触碰 `InventoryItem` 与 `catalog_projection`，并发下单成功锁库建单，付款后为已停用供应商生成无法履约的死派单！ |
| 5 | **下单锁库时校验商家 `ACTIVE` 与商品 `PUBLISHED` 及价规版本** | `CheckoutCases.place:236-261, 274` | 无锁 `R(Merchant, Listing, Offer/Lot)`，**但中间执行了 `inventory.reserve` 写 `catalog_projection(listingId)`** | `InventoryItem` + `catalog_projection(listingId)` | `merchant.suspend`、`listing.suspend`、`wholesale.reprice`（均写同一行 `catalog_projection(listingId)`！） | **✅ 间接靠 `catalog_projection` 行锁串行化（除 `MixedBatchPolicy` 仅支持新建不可编辑外无写偏序）**：因 `place` 在锁完 `catalog_projection` 后于 L274 二次调用 `validateBoundVersions`（新语句快照），若商家/商品先下架提交则 L274 捕获 `CHECKOUT_CHANGED_REPREVIEW`；若 `place` 先持 `catalog_projection` 锁则下架阻塞在 `place` 提交之后。 |
| 6 | **新建商品同步写 `catalog_projection` 读取 `Merchant.state`** | `JdbcCatalogProjection.listingRow:36`、`ListingLifecycleCases:85,192` | **无锁** `R(Merchant)` | `Listing` + `INSERT catalog_projection` | `merchant.suspend`（`UPDATE catalog_projection WHERE merchant_id=?` 未命中尚未插入的新行） | **🚨 存在写偏序投影漂移（`H-08`）**：新插入投影行的 `merchant_state` 被写成旧值 `'ACTIVE'`，且后续 `Listing` 更新的 `ON DUPLICATE KEY UPDATE` 不更新 `merchant_state` 列，导致脏状态常驻。 |
| 7 | **微信发货异步巡检（`sweep`）外呼前后单号一致性校验** | `WechatShippingSyncCases.sweep:122,130-138,254-265` | 外呼前 `readOnly` 读 `v0(OLD_NO)`，外呼后重锁 `L(WechatShippingSync)` 读最新 `v1(NEW_NO)` **未比对版本** | `WechatShippingSync` (`SYNCED` / `FAILED`) | `shipment.correctTracking` 或 `wechatShipping.retry` | **🚨 存在跨事务丢失更新/写偏序（`H-01`）**：将尚未上报微信的新单号 `v1` 错误覆盖为 `SYNCED` 且锁死人工重试！ |
| 8 | **账号注销（`deleteAccount`）与全站买家义务/PII 创建互斥** | `IdentityCases.deleteAccount:176-200` vs 各买家命令 | 注销首锁 `L(UserAccount:self)` 后扫描 `TradeOrder / AfterSalesCase / RefundOrder / InvoiceRequest / Quotation / Appointment` | `UserAccount` + 清理集合 | `order.place`、`aftersales.open`、`invoice.request`、`quotation.request/issue`、`payment.verifyBank/claimBank` | **✅ 安全串行化**：所有新建买家义务或迟到入账路径均先获取 `L(UserAccount:buyer)`，在 InnoDB 行锁上严格互斥（已由 `AccountDeletionConcurrencyIT` 验证）。 |
| 9 | **售后 `RETURN_REFUND` 可退数量池与并发多次售后申请/收货互斥** | `AfterSalesCases.open:34,50` vs `withdraw` / `expire` / `receive` / `pickup` | 首锁 `L(TradeOrder:ordId)` 后无锁扫描 `listOpenCasesForOrder` | `TradeOrder(refundBudget)` + `AfterSalesCase` | 并发 `aftersales.open`、`withdraw`、`expire`、`shipment.receive`、`pickup` | **✅ 数量预算安全串行化**：所有增减在途售后单或变更 `received` 数量的写事务均先锁 `L(TradeOrder:ordId)`。 |
| 10 | **退款确认（`applyRefundFact`）扣减待自提包裹（`READY`）与核销提货互斥** | `AfterSalesCases:347,373` vs `FulfillmentCases.pickup:415` | 首锁 `L(TradeOrder:ordId)` 后扫描 `readyPickupQuantities` | `TradeOrder` + `Shipment` | `shipment.create`、`shipment.pickup` | **✅ 并发锁安全**（均先锁 `L(TradeOrder:ordId)`），但存在多包裹部分已提场景错销待提单的领域逻辑缺陷（见 `H-07`）。 |
| 11 | **最后一个平台 `ADMIN` 防误删互斥** | `AuthorizationCases.bind:107` & `IdentityCases.deleteAccount:179` | 锁 `L(RoleDefinition:ADMIN)` 后扫描 `RoleBinding` + `UserAccount` | `RoleBinding` / `UserAccount` | 另一管理员并发解绑或自删账号 | **✅ 安全串行化**：所有移除 `ADMIN` 角色的路径均统一获取 `L(RoleDefinition:ADMIN)` 排他锁（且 `platform.userStatus` 禁止停用 `ADMIN`）。 |

---

## 七、10 大故障窗口逐项推演（Window 1 ～ Window 10）

### 窗口 1：数据库写入前进程退出
- **推演过程**：
  - 普通纯 DB 命令：尚未获取连接或仅完成无副作用 `SELECT`，进程退出零残留，客户端超时后携原 `Idempotency-Key` 重试安全幂等。
  - **私有证据上传（`EvidenceCases.upload:48-50`）**：先在 `LocalBlobStore.store` 中写 `file_<uuid>.part` -> `force(true)` -> 硬链接 `file_<uuid>.bin` -> 删 `.part`，随后才开启写事务落库 `Evidence`。
    - 若在写 `.part` 期间崩溃：残留 `file_<uuid>.part` 半成品文件；
    - 若在硬链接 `.bin` 后、进 DB 事务前崩溃：残留无 DB 引用的孤儿 `file_<uuid>.bin` 文件。
- **审计结论**：读取链路安全（未落库 `Evidence` 外部无法获取文件 ID，`RestoreIntegrityVerifier` 能分类识别 `interruptedEvidenceFiles` 与 `unreferencedEvidenceFiles`）；**但缺少任何后台/定期孤儿文件回收机制（缺陷 `H-13`）**，重试会生成新 `file_<uuid2>.bin`，长期崩溃累积将占满磁盘导致 `/api/health` 的 `diskStatus` 跌落为 `503 DOWN`。

### 窗口 2：数据库写入后、提交前退出
- **推演过程**：
  - **`JdbcUnitOfWork.transact`**：`autoCommit=false`，进程退出导致 TCP 断开，MySQL InnoDB 自动通过 Undo Log 原子回滚 `aggregate_snapshot`、`unique_claim` 与 `catalog_projection` 的全部未提交更改。
  - **`JdbcKeyRotation.reencryptSensitiveAggregates`**：采用 `autoCommit=true` 按主键游标逐行 CAS 更新密文；中途退出时已更新行保留新密钥密文（明文语义与 `version` 不变），未更新行保留旧密钥密文（多密钥环双读兼容），下次重跑自动断点续传。
  - **`FileUnitOfWork`**：先写 `.tmp` 并 `force(true)` 后再 `ATOMIC_MOVE` 覆盖主文件，移动前退出主库文件完好无损。
  - **`EvidenceCases.upload`**：DB 回滚而 `.bin` 已落盘，退化为窗口 1 的无引用孤儿 `.bin` 文件。
- **审计结论**：数据库与快照层 **100% 原子无脏数据残留**；仅 `private-evidence` 孤儿文件与 `FileUnitOfWork` 磁盘满异常未删 `.tmp` 属资源清理缺口。

### 窗口 3：数据库提交成功但应用未收到成功结果（Lost Commit ACK / 死锁重试 / 客户端同幂等键重试）
- **推演过程**：
  1. **JDBC 死锁重试安全性**：`JdbcUnitOfWork.transact` **仅**在 `SQLException.getErrorCode() == 1213` 时重试（此时 MySQL 服务端已明确回滚该牺牲者事务，绝不可能已提交）；当 `connection.commit()` 发生网络断连（`SQLState 08*`）时 `errorCode != 1213`，**不会触发内部盲目重放**，而是直接抛 `IllegalStateException`（HTTP `500`）。同时所有外部 HTTP 调用均在 `uow.transact` 之外，死锁重试不会重放任何外部网络副作用。
  2. **`EvidenceCases.upload` 丢 ACK 保护**：当 `commit()` 抛异常时，`publicationOutcome` 开启新事务先锁 `L(UserAccount:uploader)` 等待原事务锁释放，再查 `Evidence` 是否已提交；即便此时整个 MySQL 断网不可达，`publicationOutcome` 捕获异常返回 `UNKNOWN` 并**保守保留磁盘 `.bin` 文件**，绝不误删已提交证据（已由 `EvidencePublicationIT` 验证）。
  3. **客户端重试盲区**：
     - 走 `/api/commands/*` 的 73 个命令：客户端带相同 `Idempotency-Key` 重试可命中 `CommandReceipt` 返回首次结果（但 `identity.deleteAccount` 因会话已吊销返回 `401`，以及若提交后商家被冻结则 `role.*` 重放抛 `MERCHANT_NOT_ACTIVE`）。
     - **非 `/api/commands/*` 端点**：`POST /api/auth/register` 丢 ACK 后重试报 `422 LOGIN_ALREADY_EXISTS`（用户可通过登录恢复）；`POST /api/suppliers/{id}/api-key` 重试会二次轮换并返回新密钥（符合明文不落库设计）；**唯独 `POST /api/waybills/issue` 完全无落库与幂等，重试必重复取号（缺陷 `H-04`）**。

### 窗口 4：数据库提交失败（内存状态或文件副作用是否残留）
- **推演过程**：
  - `EvidenceCases.upload`：若明确判定回滚（`PublicationOutcome.ROLLED_BACK`），立即调用 `blobs.deleteIfExists(storageKey)` 删除 `.bin`；但若对账连接也失败（`UNKNOWN`）或硬链接后 `.part` 清理曾失败，则残留磁盘孤儿文件（`H-13`）。
  - 内存限流器：`FulfillmentCases.pickup` 与 `ApiRouter` 的自提码/登录/供应商鉴权失败滑动窗口限流器均在 `finally` 中检查仅当业务码为明确口令错误（`INVALID_PICKUP_CODE` / `INVALID_CREDENTIALS` / `UNAUTHORIZED`）时才扣留失败配额，**DB 提交失败会正常释放配额，不会误封禁正常用户**。
  - 后台游标：`ReliabilityJobs.dispatchCursor`、`WechatCompensationJob` 游标在读取分页时即在内存推进，单条 DB 提交失败不会回退游标，需等游标翻页触底归 `null` 后下一轮重扫（或依赖 `OutboxEvent` 保持 `NEW`）。

### 窗口 5：外部请求已成功但本地收到超时
- **逐渠道推演**：
  1. **微信预支付（`prepare`）**：预支付前已落库 `prepayRequestedAt` 与 `payerOpenId`，且 `outTradeNo` 确定性绑定 `paymentId`；超时后买家重试原单号幂等获取 `prepay_id`，且 120 秒 `INFLIGHT_PREPAY_GUARD_SECONDS` 阻止关单任务在在途预支付窗口误判 `404` 关单。**安全**。
  2. **微信关单（`close`）**：超时抛 `WECHAT_RESULT_UNKNOWN`，本地保持 `CLOSING` 且不释放库存预占；后续 `WechatCompensationJob.sweep()` 查单确认 `CLOSED` 后安全释放库存。**安全**。
  3. **微信退款（`executeRefund` / `sendRefund`）**：外呼前已固化 `EXECUTING` 与 `wxRefund` 唯一映射；超时捕获 `BusinessException` 将 `RefundOrder` 置为 `UNKNOWN`，**严禁换单号重退**，交由微信回调或 `WechatCompensationJob` 用原 `out_refund_no` 查单闭环。**安全**。
  4. **微信发货信息录入（`WechatShippingSyncCases.sweep`）**：**🚨 存在缺陷（`H-06`）**！微信侧录入成功但本地 HTTP 10s 超时后，本地记为 `FAILED`；后续重试再次调用 `upload_shipping_info` 时，微信因订单已发货返回非 `0` 错误码（如 `10060002`），适配器既无 `get_order` 查单核实也未将该错误码识别为幂等已同步，8 次失败后永久打入 `DEAD`。
  5. **电子面单取号（`issueWaybill`）**：**🚨 存在严重缺陷（`H-04`）**！快递网点已生成计费面单号但本地超时，因本地零记录、零幂等单号、零撤单补偿，面单号直接丢失且重试产生重复计费幽灵面单。
  6. **微信登录（`wechat`）**：`jscode2session` 超时消耗一次性 `code`，本地未建账无脏状态，前端重新 `wx.login()` 换新 `code` 即可恢复。**安全**。

### 窗口 6：外部请求成功后本地事务失败（CAS 冲突、连接断开、死锁耗尽重试次数）
- **逐渠道推演**：
  1. **微信支付到账（回调 `notify` / 主动 `query`）**：`applyPayment` 事务失败使回调返回 HTTP `409`/`500`，触发微信 24h 阶梯重推，同时本地 `WechatCompensationJob.sweep()` 每 30s 轮询 `PENDING` 微信支付单补偿落账；即使期间订单被异常关闭，`applyFact` 也会将订单转入 `PAYMENT_EXCEPTION`（`CAPTURED_EXCEPTION`）锁定资金异常待冲正，**绝不丢账**。
  2. **微信退款成功（`sendRefund -> applyRefund`）**：若 `port.refund` 已成功退钱而紧随的 `applyRefund` 遭遇连接池耗尽（`IllegalStateException`）或死锁耗尽（`DATABASE_RETRYABLE_CONFLICT`），`RefundOrder` 保持 `EXECUTING` 或转为 `UNKNOWN`，后续由 `WechatCompensationJob.sweep()` 调用 `queryRefund` 恢复落账。
  3. **微信发货同步成功（`WechatShippingSyncCases.sweep`）**：**🚨 存在两类缺陷（`H-01`、`H-06`）**：① 若 `markSynced` 事务因瞬态 DB 错误抛异常进入 `catch`，`recordFailure` 反将其标为 `FAILED`，触发窗口 5 的重复上传进 `DEAD` 死循环；② 若外呼期间并发发生了 `correctTracking`，`markSynced` 未校验版本直接把新单号覆盖为 `SYNCED`，导致新单号永久漏报！
  4. **电子面单取号成功（`issueWaybill`）**：本地根本无落库事务，进程崩溃或网络断开即永久丢失外部已分配面单（`H-04`）。

### 窗口 7：Outbox 事件已写入/已投递但消费确认（Inbox）失败或重复消费
- **推演过程**：
  - 本地投递原子性：`ReliabilityJobs.dispatch()` 在同一个 `uow.transact` 事务内锁 `L(OutboxEvent)`、幂等判重插入 `InboxEntry(sha256(evtId + ":" + userId))`、幂等入队 `WechatShippingSync("wxship_" + shipId)` 并更新 `OutboxEvent.sent()`，不存在“Inbox 已写但 Outbox 未标 SENT”的半提交状态。
  - **🚨 幸存缺陷**：
    1. **`OutboxEvent` 进入 `"DEAD"` 后无死信恢复通道（`H-11`）**：连续 8 次投递异常（例如 `enqueueFromOutbox` 未锁 `WechatShippingSync` 与后台 `sweep` 连续 CAS 冲突，或 DB 抖动）后事件变为 `"DEAD"`，系统既无告警指标也无管理端重投接口，`GoodsShipped` 对应的微信发货同步单将永远无法生成！
    2. **随机 UUID 游标乱序延迟（`H-11`）**：`OutboxEvent` 主键为随机 UUID，当积压 `>= 100` 条退避重试中的 `NEW` 事件时，`dispatchCursor` 会跳过字典序小于当前游标的新生即时事件。

### 窗口 8：后台任务完成一部分后进程退出，或管理端 `POST /api/admin/run-jobs` 与 `@Scheduled` / 多实例并发执行
- **推演过程**：
  1. **完成一部分后进程退出**：`expire`、`dispatch`、`WechatCompensationJob.sweep`、`WechatShippingSyncCases.sweep`、`JdbcKeyRotation` 均采用“单条/单行短事务提交”，已处理记录持久化生效，未处理记录留在原状态等待重启后下一周期继续扫描，无半截大事务回滚放大问题。
  2. **单机 `@Scheduled` vs `POST /api/admin/run-jobs` 并发**：`ReliabilityJobs`、`WechatCompensationJob`、`WechatShippingSyncCases` 的入口方法均声明了 `synchronized`，单 JVM 内线程互斥。**但产生严重副作用（缺陷 `H-12`）**：`sweep()` 在 `synchronized` 锁内串行执行最多 60~100 次外部微信 HTTP 调用（超时上限高达 1000~1200 秒），一旦微信接口响应变慢超过 `maxStaleMs`（默认 150s），`JobRunner` 心跳停滞导致 `/api/health` 返回 **`503 DOWN`**，且阻塞所有手动 `run-jobs` 请求！
  3. **多实例（滚动发布双节点）并发与 `/api/admin/reencrypt-pii` 并发**：
     - JVM `synchronized` 不跨进程：双实例会同时拉取同一批 `PENDING` `WechatShippingSync` 并发调微信 `upload_shipping_info`（`H-12`）。
     - `POST /api/admin/reencrypt-pii` **既无 `synchronized` 也无幂等键**；若中途在 `JdbcKeyRotation` 抛异常退出，前序已 `autoCommit` 重加密的数据行**完全缺失 `AuditEntry` 审计留痕**（`H-13`）。

### 窗口 9：两个执行者同时处理同一业务对象（同幂等键并发 vs 异幂等键并发）
- **同操作者 + 同幂等键并发**：
  - 若载荷相同：无论是撞上业务行锁/CAS 抛 `BusinessException`，还是新建随机 UUID 聚合最终撞上 `CommandReceipt` 主键唯一约束抛 `DATABASE_CONSTRAINT_CONFLICT`，`CaseSupport.write` 的 `catch (BusinessException)`（此时 `mayRecover[0] == true`）都会在回滚后开启 `readOnly` 读取胜出方已提交的 `CommandReceipt`，经 `authorizedReplay` 校验后返回一致的 `200 OK` 结果，无重复建单、无重复扣库、无重复审计（唯一例外是 `identity.deleteAccount` 败方因账号已停用返回 `403 ACCOUNT_DISABLED`）。
  - 若载荷不同：`authorizedReplay` 比对 `fingerprint` 不一致，精准抛 `409 IDEMPOTENCY_CONFLICT`。
- **异执行者 / 异幂等键并发修改同一业务对象**：
  - 同一聚合根写冲突均受 `UPDATE ... WHERE version=?` CAS 或 `FOR UPDATE` 保护，绝无静默覆盖（Lost Update）。
  - 父子聚合派生：下单（`checkoutQuote` claim）、支付单（`pay_ordId`）、售后转退款单（`L(AfterSalesCase)` + `refund_asId`）、逾期冲正（`L(TradeOrder)` + `late_ordId`）、开票申请（`L(TradeOrder)` + `inv_ordId`）均已严密互斥；**唯独银行水单 `payment.voucher`（缺陷 `H-10`）与电子面单 `issueWaybill`（缺陷 `H-04`）未做在途唯一互斥，以及微信首次登录双击并发报 `409`（缺陷 `H-09`）**。

### 窗口 10：撤权（账号停用、角色解绑、角色权限移除、商家冻结、供应商停用/换 Key）、业务状态变化与旧幂等回执重放并发
- **已提交回执事后重放（含正常命中与异常路径 `mayRecover` 回查）**：
  - `CaseSupport.write` 在正常分支（L136-139）和异常恢复分支（L150-153）均强制先执行 `user(tx, actor)`（拦截账号停用 -> `403 ACCOUNT_DISABLED`）与 `authorizedReplay`（先验权后验 `fingerprint`，防未授权载荷探测）；`AfterSalesCases.review` 与 `AuthorizationCases.bind` 通过专属 `receiptGuard` 解决了业务状态跃迁后重放鉴权角色判定问题（已由 `ReceiptRecoveryAuthorizationTest` 覆盖）。
  - `FulfillmentCases.supplierApiShip` 在正常与恢复分支均重新执行 `authenticatedSupplier`（校验当前 `apiKeyHash` 与 `supplier.active()`），换 Key 或停用供应商后重放旧回执严格拒绝（`401`/`403`）。
- **🚨 幸存漏洞**：
  1. **撤权与在途首执并发写偏序（`H-03`）**：如第二部分所证，除 `EvidenceCases.upload(INVOICE)` 外，其余命令在首次执行提交前未对操作者 `UserAccount` / `RoleDefinition` / `Supplier` 加锁，导致撤权提交后在途请求仍能越权落库并生成合法 `CommandReceipt`（而客户端随后若因网络丢包重放该回执，反而会收到 `403 FORBIDDEN`，出现“实际已越权执行成功、重试却报无权限”的状态撕裂！）。
  2. **商家冻结后的授权角色绑定重放不一致**：`AuthorizationCases.bind` 的 `receiptGuard` 调用 `authorizeScope` 要求商家非 `SUSPENDED`，若绑定提交后商家被平台冻结，重放原成功回执不再幂等返回原结果，而是抛 `422 MERCHANT_NOT_ACTIVE`。

---
