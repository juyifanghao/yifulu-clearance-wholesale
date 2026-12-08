> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# Phase 4.0 多角色业务生命周期清单（Lifecycle Matrix: A–I）

> **验收固定基准 SHA（`PINNED_SHA`）**：`1c885b4128f9344e8e65358d52f170b0e5be21e3`（`origin/main`）  
> **覆盖范围**：全部 9 条核心多角色业务生命周期（**A 商家准入与经营**、**B 批发采购**、**C 企业清仓**、**D 公司仓与门店自提**、**E 供应商代发**、**F 支付与对账**、**G 售后与退款**、**H 发票与财务**、**I 系统治理与可靠性**）。  
> **口径与证据声明**：  
> 1. 所有命令名、路由路径、枚举常量、表结构与 HTTP 错误码均已按 `PINNED_SHA` 实际源码核实并统一（如 `AfterSalesType = REFUND_ONLY | RETURN_REFUND`、`ReconciliationStatus = MATCHED | MISMATCH_DETECTED`、`SUPPLIER_DISABLED = 403`、`ACCOUNT_HAS_ACTIVE_OBLIGATIONS = 409`、`LAST_ADMIN_CANNOT_BE_REMOVED = 409`、`REFUND_CANCEL_STATE_CONFLICT = 409`）。  
> 2. 各节“预期响应 / 失败分支”属于 **`L1 源码推导`**；“当前测试证据”严格标注覆盖等级（`L2`/`L3(File)`/`L4-DB`/`L4(全栈)`/`L5(Web)`/`L6`），实际执行记录见 [baseline-results.md](baseline-results.md)。

---

## 0. 全局共享技术契约与数据库基线（A–I 共用）

- **统一写命令协议**（`ApiRouter.java`、`CaseSupport.java:293-418`、`HttpStatusMapper.java`）：
  - 入口 `POST /api/commands/{command}`（80 条）及专用幂等写路由（`/api/wechat/refund-abnormal-resolve`、`/api/waybills/issue`）须带 `Authorization: Bearer <token>`（40–100 字符）与 `Idempotency-Key`（1–100 字符）。
  - 事务内顺序：`authenticate(user.enabled)` → 查 `CommandReceipt(sha256(actorId + "\n" + internalCommand + "\n" + key))` → 若存在历史回执走 `authorizedReplay`（**先重验现时权限/归属，再核对规范化 payload SHA-256 指纹**，同键异体 `409 IDEMPOTENCY_CONFLICT`）→ 执行 `guard` → 执行 `action` → 同事务写入目标聚合 + `CommandReceipt` + `AuditEntry` + `OutboxEvent`（+ 投影表）→ 单事务原子提交。
  - 响应信封：成功 `200 {"requestId","txOutcome":"COMMITTED","replayed":bool,"data":{...}}`；失败 `{4xx/5xx} {"requestId","code","message","txOutcome":"REJECTED"|"UNKNOWN"}`。
- **统一持久化与同步投影**（`db/migration/V1..V5, V7..V8` + Java `V6`）：
  - `aggregate_snapshot`（38 个聚合根快照，PK `(aggregate_type, aggregate_id)`，CAS 乐观锁 `WHERE version = ?` 与行锁 `SELECT ... FOR UPDATE`；其中 **21 类敏感聚合**的 `payload` 以 `AES-256-GCM` 信封加密落盘，绑定 AAD `aggregateType:aggregateId`）；
  - `unique_claim`（全局唯一占位表：`login`、`wechatOpenId`、`merchantOwner`、`merchantPayee`、`roleCode`、`merchantSku`、`physicalAsset`、`checkoutQuote`、`quotationUse`、`wxPayment`、`wxRefund`、`paymentProvider`、`refundProvider`、`orderSupplierDispatch`、`supplierApiShipment`、`taxInvoiceNo`/`taxInvoiceFile`/`taxInvoiceContent`、`schedulerLease` 等）；
  - 同步物化读投影：`catalog_projection`（随 `Merchant`/`InventoryItem`/`ClearanceLot`/`WholesaleOffer`/`Listing` 同事务更新）与 `dashboard_{order,payment,refund}_fact`（随 `TradeOrder`/`PaymentOrder`/`RefundOrder` 同事务带 V8 `aggregate_version` 水位线守卫更新）；
  - 私有二进制文件：`LocalBlobStore`（`DATA_DIR/private-evidence/file_<uuid>.bin`，先写盘后入库，回滚清理孤儿文件）。
- **核心业务不变量汇总校验（覆盖 A–I）**：

| 业务不变量 | 源码核实结论 | 关键源码证据 | 已知缺口 / 风险 |
|---|---|---|---|
| **资金守恒** | **满足（内核强约束）** | 整数分 `Money`、`TradeOrder` 构造器硬断言 `sum(lines)==goodsCents` / `held+refunded<=totalCents`、`unique_claim(paymentProvider/refundProvider)`、非整除议价尾差由最后一件吸收（`R410`） | 缺 `L6` 真实微信/银行资金联调；Web 端 `CheckoutModal` 重入提交缺陷（`F-FE-04`） |
| **库存守恒** | **基本满足，存 1 处潜伏风险** | `InventoryItem` 强制 `0<=reserved<=onHand, sold>=0, refundRestockQuota+frozenLegacyRestockQuota<=sold`；`order.place` 按 `stockId` 升序锁行；退款绝不自动加 `onHand` | **潜伏 P1 `F-LC-07`**：`CheckoutCases.java:522` 使用 `put` 非累加，若未来多挂牌共享同一 `stockId` 同单购买将漏记预占 |
| **单一收款主体** | **满足** | 一单严格一商家一场景（`ONE_MERCHANT_PER_ORDER`、`ONE_SCENE_PER_ORDER`）；`unique_claim(merchantPayee)` 独占收款户；`BANK` 限 `SELF_OPERATED`；`WechatV3Gateway` 禁重映射 | 历史库如有重复 `payeeRef` 上线前须经 `inspectDuplicatePayeeGroups` 人工清零 |
| **服务端权威计价** | **满足（存 1 处混批逻辑悖论）** | `RecordJsonCodec` 拒绝未知字段（如客户端注入 `price`）；`order.place` 仅接受服务端 `checkoutQuoteId` 并强验全部 `boundVersions` | **P1 `F-LC-01`**：`minOrderQty % purchaseStep != 0` 且同组 `waiveSkuMinimum=true` 时，单 SKU 合法数量凑混批反被拒 `422 INVALID_PURCHASE_STEP` |
| **模拟支付 vs 真实支付 vs UNKNOWN 区分** | **满足（物理隔离 fail-closed）** | `LIVE_MODE=true` 启动期物理禁 `TEST` 及一切模拟器；`/api/health` 区分 `wechatPayments` 与 `wechatPaySimulator`；预支付/水单不置已付；外部结果 `UNKNOWN` 锁定 `CLOSING`/`UNKNOWN` 不放货不释库；迟到款转 `PAYMENT_EXCEPTION` 全额原路冲正 | 真实微信 V3 实付/回调/退款与真实银行运营均为 `L6 = 0`；PC 端无微信 Native 扫码付 |

---

## 一、生命周期 A：商家准入与经营

### A.1 源码真实边界（含未实现/后置说明）
- **已实现**：注册登录 → 上传资质 `evidence.upload(QUALIFICATION)` → `merchant.apply` → 独立审核 `merchant.review`（通过直接转 `ACTIVE` 并建 `Storefront`，驳回可 `merchant.resubmit`）→ `merchant.sellerType` / `merchant.storefront` / `merchant.pickupPoint{Create,Update}` / `category.save` → 动态员工权限 `role.{create,update,binding}`（及后端兼容 `merchant.member`）→ 发布商品 `wholesale.create`/`clearance.create`/`wholesale.mixed` → 独立商品审核 `listing.review` → 上下架/修订/调价/调库 `listing.{suspend,resubmit}`、`{wholesale,clearance}.revise`、`wholesale.reprice`、`inventory.adjust` → 暂停/撤权/恢复 `merchant.{suspend,restore}`、`role.binding(false)`、`platform.userStatus(false)`。
- **未实现 / 限制**：① 资质到期自动提醒与商家主动关店注销**未实现**（SDD-001 §6 后置）；② `wholesale.mixed` 仅支持新建，**未实现**修改/停用；③ `merchant.resubmit` 不可修改 `legalName`（`F-LC-03`）；④ `Storefront.logoRef` 无公开读路由（`F-LC-04`）；⑤ 新审过商家未物化预设商家 `RoleDefinition`（`F-LC-02`）；⑥ 冻结商家待审商品无法被驳回（`F-LC-05`）。

### A.2 前置条件、参与角色与页面入口
- **前置条件**：已通过 `BOOTSTRAP_ADMIN_*` 引导至少 1 名 `ADMIN`；已存在可用类目；Mode-A（`ALLOWED_SELLER_TYPES=SELF_OPERATED`）启用时 `merchant.apply`/`resubmit` 仅限 `ADMIN` 提交且审核仅限 `SELF_OPERATED`。
- **参与角色**：申请人/店主（`OWNER` 自动含全部 16 项 `merchant.*`）、商家员工（`CATALOG`/`FULFILLMENT`/`AFTERSALES`/自定义角色）、平台审核员（`REVIEWER`）、平台管理员（`ADMIN`）。
- **页面入口**：Web：`LiveOnboarding`（`Buyer.tsx`）、`#platform/merchants`（`MerchantsPage.tsx`）、`#platform/{clearance,wholesale,products}`（`Products.tsx`）、`#{platform,merchant}/permissions`（`PermissionsPage.tsx`）、`#merchant/{products,clearance,inventory,settings}`；小程序：仅公开只读消费 `pages/shop/index` 与 `pages/detail/index`（无入驻/管理页）。

### A.3 API 调用顺序、请求/响应（L1 推导）、状态与 DB 变化

| 步序 | 命令 / 路由 | 关键请求字段 | 预期响应关键字段（L1 推导） | 聚合状态变化 | 预期数据库变化 |
|---|---|---|---|---|---|
| 1 | `POST /api/auth/register` 或 `login` | `{login, password}` | `200 {token, userId}` | 建 `UserAccount(ACTIVE)`、`Session(+8h)` | `aggregate_snapshot(UserAccount,Session)`、`unique_claim(login)` |
| 2 | `evidence.upload` → `merchant.apply` | `purpose:"QUALIFICATION"`；`{legalName, qualificationRef, categories}` | `200 Merchant(state:"APPLIED", sellerType:"MERCHANT", payeeRef:"")` | 建 `Evidence`、`Merchant(APPLIED)` | `aggregate_snapshot(Evidence,Merchant,Receipt,Audit,Outbox)`、`unique_claim(merchantOwner)` |
| 3 | *(可选)* `merchant.review(false)` → `merchant.resubmit` | `{merchantId, approve:false, reason}` → `{merchantId, qualificationRef, categories}` | `200 REJECTED` → `200 APPLIED` | `Merchant: APPLIED -> REJECTED -> APPLIED` | 更新 `Merchant`，写 `ReviewRecord`/`OutboxEvent` |
| 4 | `merchant.review(true)` | `{merchantId, approve:true, reason, payeeRef, sellerType?}` | `200 Merchant(state:"ACTIVE", payeeRef, sellerType)` | `Merchant -> ACTIVE`；建 `Storefront` | `unique_claim(merchantPayee)` 占位；`catalog_projection.merchant_state='ACTIVE'` |
| 5 | `merchant.sellerType` / `merchant.storefront` / `merchant.pickupPoint{Create,Update}` | `{merchantId,...}` | `200` 最新聚合快照 | 更新 `Merchant`/`Storefront`/`PickupPoint(ACTIVE\|DISABLED)` | 更新 `aggregate_snapshot`、`ReviewRecord`、`OutboxEvent` |
| 6 | `role.create` → `role.binding` | `{scopeType:"MERCHANT", scopeId:merId, code, name, permissions}` → `{userId, roleId, ..., enabled:true}` | `200 RoleDefinition` / `RoleBinding` | 建角色/绑定，`PermissionRevision +1` | `unique_claim(roleCode)`；更新 `PermissionRevision` |
| 7 | `evidence.upload(PRODUCT)` → `wholesale.create` / `clearance.create` | 商品规格/价格/库存/成色披露/发货模式 | `200 WholesaleOffer` / `ClearanceLot` | 原子建内容聚合 + `InventoryItem` + `Listing(PENDING_REVIEW)` | `unique_claim(merchantSku\|physicalAsset)`；插 `catalog_projection(PENDING_REVIEW)` |
| 8 | `listing.review` | `{listingId, expectedContentVersion, approve, reason}` | `200 Listing(PUBLISHED\|REJECTED)` | `PENDING_REVIEW -> PUBLISHED \| REJECTED` | 更新 `catalog_projection.listing_state='PUBLISHED'` |
| 9 | `listing.suspend` → `revise`/`reprice` → `listing.resubmit` / `inventory.adjust` | `{listingId, reason}` / `{expectedVersion,...}` / `{stockId, delta}` | `200` 更新后聚合 | `PUBLISHED -> SUSPENDED -> PENDING_REVIEW`；`reprice` 直接回 `PENDING_REVIEW` | 同步更新 `catalog_projection` 价格/库存/状态 |
| 10 | `merchant.suspend` / `role.binding(false)` / `platform.userStatus(false)` / `merchant.restore` | `{merchantId, reason}` / `{enabled:false}` | `200` 最新状态 | `Merchant: ACTIVE <-> SUSPENDED`；`PermissionRevision +1` | 批量更新 `catalog_projection.merchant_state` |

### A.4 权限约束、失败分支、测试证据与待补充项
- **权限与归属**：禁自审（`403 SELF_APPROVAL_FORBIDDEN`）；非店主子集防提权（`403 PRIVILEGE_ESCALATION_FORBIDDEN`/`SELF_ROLE_BINDING_FORBIDDEN`）；跨商家写/列表 `403`、单资源 `404`；撤权/停用立即生效（含历史幂等回执重放）。
- **核心失败分支**：重复申请/收款户冲突/重 SKU（`409 UNIQUE_CLAIM_CONFLICT`）、审核版本旧（`409 CONTENT_VERSION_CONFLICT`）、未下架修订（`422 SUSPEND_BEFORE_REVISION`）、Mode-A 阻断（`422 SELLER_TYPE_NOT_ENABLED`）、未激活建品（`422 MERCHANT_NOT_ACTIVE`）、减库压穿预占（`422 CANNOT_REMOVE_RESERVED_STOCK`）、改预设角色（`422 PRESET_ROLE_IMMUTABLE`）。
- **当前测试证据**：**最高 `L4-DB / L3(File)`**（`Phase2Pr01ConcurrencyIT`、`Phase2Pr02SnapshotIsolationIT`、`MerchantPayeeBackfillMySqlIT`、`CatalogProjectionRebuildIT`、`http_acceptance.py` 覆盖 `apply/review/sellerType/pickupPoint/create/review/suspend`；`resubmit/suspend/restore/role.*/userStatus/revise` 仅 `L2`）。
- **待补充验证项**：**P0** Spring Boot + MySQL 8 全链（入驻→驳回重提→通过→动态授权→发布审核→下架修订重审→暂停保留履约→撤权复放 403→恢复）与 Mode-A 全接口 fail-closed；**P1** `F-ROLE-01`/`F-LC-02`/`F-LC-05` 回归；**P2** `F-LC-03`/`F-LC-04` 与 Web 管理审核 L5 E2E。

---

## 二、生命周期 B：批发采购

### B.1 源码真实边界
- **已实现**：公开浏览（`/api/catalog`、`siblingSkus` 多规格矩阵）→ 起批/步进/阶梯价/同店混批组（`MixedBatchPolicy` 数量或金额门槛不含运费）→ 进货车单品/多规格原子批加购（`cart.change`/`cart.batchChange`）→ 结算预览（`checkout.preview` 5 分钟快照 + 版本绑定，不锁库）→ 下单锁库并事务内扣车（`order.place`，`fromCart=true` 保留并发新增差额；断网走 `/api/command-receipts` 恢复）→ 支付（`BANK`/`WECHAT`/非生产 `TEST`）→ 快递/自提/代发履约 → 累计签收/自提核销完单。
- **未实现 / 边界**：① 批发线上询价转单**明确不支持**（`422 WHOLESALE_QUOTATION_NOT_SUPPORTED`，待老板 D8）；② 跨商家自动拆单**未实现**（`422 ONE_MERCHANT_PER_ORDER`）；③ 小数计量**未实现**（全整数 `int`）；④ PC 端无微信 Native 扫码支付；⑤ 存在 P1 缺陷 `F-LC-01`（奇数起批+偶步长混批豁免悖论）、潜伏 P1 `F-LC-07`（多挂牌同 `stockId` 覆盖）与小程序 P1 `F-MP-01`（切配送方式预览竞态）。

### B.2 前置条件、参与角色与页面入口
- **前置条件**：`ENABLED_SCENES` 含 `WHOLESALE`；商家 `ACTIVE` 且符合 `ALLOWED_SELLER_TYPES`；商品 `PUBLISHED`、`available > 0`；对公银行需 `BANK_TRANSFER_ENABLED=true` 且 `SELF_OPERATED`。
- **参与角色**：游客（只读浏览）、注册买家（加车/结算/下单/付款/签收）、商家履约员（`merchant.order.ship`/`merchant.pickup.verify`）、代发供应商（若代发）、独立平台财务（`platform.payment.verify`）。
- **页面入口**：PC Web `/`（`StorefrontApp`、`ProductDetailModal`、`CartDrawer`、`CheckoutModal`、`BuyerCenterView`）；小程序 `home`/`wholesale`/`shop`/`detail`/`cart`/`checkout`/`orders`/`order`；后台 `#merchant/orders`、`#supplier`、`#platform/finance`。

### B.3 API 调用顺序、请求/响应（L1 推导）、状态与 DB 变化

| 步序 | 命令 / 路由 | 关键请求字段 | 预期响应关键字段（L1 推导） | 聚合状态变化 | 预期数据库变化 |
|---|---|---|---|---|---|
| 1 | `GET /api/catalog?scene=WHOLESALE` → `GET /api/catalog/{listingId}` | `category,spuId,q,cursor` | `tiers,minOrderQty,purchaseStep,mixedPolicy,siblingSkus,pickupPoints,available` | 只读 | 查 `catalog_projection` + 聚合详情 |
| 2 | `cart.batchChange`（或 `cart.change`）→ `GET /api/cart` | `{items:[{listingId,delta\|quantity,selected}], expectedVersion?}` | `Cart{version,items}`；`/api/cart` 含 `merchantGroups[].{mixedProgress,canCheckout}` | `Cart(v+1)`，**不锁库存** | `aggregate_snapshot(Cart,Receipt,Audit,Outbox)` |
| 3 | `checkout.preview` | `{selections:[{listingId,quantity,quotationId:""}], delivery, pickupPointId?, fromCart}` | `CheckoutQuote{id,lines,pricingBreakdown,goodsCents,freightCents,totalCents,boundVersions,payeeRef,expiresAt}` | 建 `CheckoutQuote(TTL 5m)`，**不锁库存** | `aggregate_snapshot(CheckoutQuote,...)` |
| 4 | `order.place` | `{checkoutQuoteId}` | `TradeOrder{id,state:"PENDING_PAYMENT",paymentState:"UNPAID",totalCents,payeeRef,expiresAt}` | 升序锁 `InventoryItem(reserved+=q)`；建 `StockReservation(RESERVED,+30m)`、`TradeOrder`；`fromCart` 原子扣 `Cart` | `unique_claim(checkoutQuote)`；更新 `catalog_projection.available_qty` 与 `dashboard_order_fact` |
| 5 | `payment.create` → 实收确认（详见 F） | `{orderId, channel:"BANK"\|"WECHAT"\|"TEST"}` | `PaymentOrder(PENDING -> SUCCEEDED)`、`TradeOrder(ACTIVE/PAID)` | 实收：`StockReservation -> CONFIRMED`，`InventoryItem(onHand-=q,reserved-=q,sold+=q)` | `unique_claim(wxPayment/paymentProvider)`；同步 `dashboard_{order,payment}_fact` |
| 6 | 履约与签收（详见 D/E） | `shipment.create`/`dispatch.ship` → `shipment.receive`/`shipment.pickup` | `Shipment(SHIPPED\|READY -> RECEIVED)`、`TradeOrder(COMPLETED)` | 全行 `received+unshippedRefunded+inTransitRefunded>=qty` → `COMPLETED` | 更新 `Shipment`/`TradeOrder`/`dashboard_order_fact` |

### B.4 权限约束、失败分支、测试证据与待补充项
- **权限与归属**：进货车、快照、订单、支付、签收均严格 `ownerId == actor.userId`（越权 `404`）；单次结算上限 50 行。
- **核心失败分支**：起批/步进/混批不足（`422 BELOW_MINIMUM`/`INVALID_PURCHASE_STEP`/`MIXED_UNIT_MISMATCH`/`MIXED_THRESHOLD_NOT_MET`）、变价/车变（`409 CHECKOUT_CHANGED_REPREVIEW`/`CART_CHANGED_REPREVIEW`）、快照过期（`422 CHECKOUT_QUOTE_EXPIRED`）、并发缺货（`409 OUT_OF_STOCK`，多行第 2 行失败全回滚）、重复用快照（`409 UNIQUE_CLAIM_CONFLICT`）、支付 `UNKNOWN` 锁定 `CLOSING` 不释库、迟到付款转 `PAYMENT_EXCEPTION`。
- **当前测试证据**：**最高 `L4(全栈) + L5(Web)`**（`SpringMySqlBrowserE2EIT` B001/B002/B003/B004/B009/B010/B011、`MySqlVerification` M006/M007/M013/M015_tx00/M019/M020、`http_acceptance.py`）；**小程序仅 L2**（无模拟器 E2E/真机）。
- **待补充验证项**：**P0** 修复并回归 `F-LC-01`、Spring+MySQL 同店混批全链下单→支付→部分退款守恒、支付 `UNKNOWN`/`CLOSING`/迟到款全链；**P1** 跨店/清仓入车/批发带 `quotationId` 负向 HTTP+MySQL 矩阵与小程序全链 L5（Phase 4.2）。

---

## 三、生命周期 C：企业清仓

### C.1 源码真实边界
- **已实现**：`clearance.create`（`TAKE_ALL` 整批一口价销售单位恒为 1、`PIECE` 按件单品同质资产；强制 `Disclosure` 成色/瑕疵/权属与 1–12 张 `PRODUCT` 图；同店 `physicalAsset` 唯一）→ `listing.review` → 修订 `listing.suspend` + `clearance.revise` → 线下看货预约 `appointment.{request,reply,cancel}`（零锁库）→ 议价转单 `quotation.{request,issue,accept,withdraw}`（接受不锁库，下单 `unique_claim(quotationUse)` 单次消费）→ 直购 `checkout.preview`（禁进进货车、一单限 1 批次）→ `order.place` → 支付/履约 → 售后退款与**受控非自动返仓**（退款仅累 `refundRestockQuota`，`RETURN_REFUND` 自动下架清仓 `Listing`，商家需人工 `inventory.adjust(delta<=refundRestockQuota)` 返仓并重新送审上架；存量冻结件走 `inventory.{verifyLegacyRestockUnit,recordLegacyStocktake,verifyLegacyFulfillment}`）。
- **未实现 / 限制**：① 竞拍/保证金/定金锁货**未实现**；② 清仓禁止入进货车（`422 CLEARANCE_DIRECT_BUY_ONLY`）；③ 一单限 1 清仓批次（`422 ONE_CLEARANCE_LOT_PER_ORDER`）；④ P2 `F-LC-06`（`quotation.request` 未校验库存 >0 或数量 ≤ 批次件数）；⑤ 注释偏差 `F-LC-08`（`AfterSalesRefundFlow.java:207` 注释误称原位还原 `onHand`，实为仅加 `refundRestockQuota`）。

### C.2 前置条件、参与角色与页面入口
- **前置条件**：`ENABLED_SCENES` 含 `CLEARANCE`（Mode-A 配 `WHOLESALE` 时所有清仓命令返 `422 SCENE_NOT_ENABLED`）；批次 `expiresAt > now`；商家 `ACTIVE`。
- **参与角色**：商家（`merchant.clearance.{create,edit}`、`merchant.quote.{read,reply}`、`merchant.inventory.adjust`、履约/售后权）、独立平台审核员（`platform.clearance.review`）、独立平台仲裁员（`platform.aftersales.decide`）、独立财务（`platform.payment.verify`）、买家。
- **页面入口**：PC Web `/#market`、详情/买家询价与预约/订单/售后；小程序 `clearance`/`detail`/`quotes`/`checkout`/`order`/`aftersales`；后台 `#merchant/{clearance,quotes,orders,aftersales,inventory}`、`#platform/{clearance,aftersales,finance}`。

### C.3 API 调用顺序、请求/响应（L1 推导）、状态与 DB 变化

| 步序 | 命令 / 路由 | 关键请求字段 | 预期响应关键字段（L1 推导） | 聚合状态变化 | 预期数据库变化 |
|---|---|---|---|---|---|
| 1 | `evidence.upload(PRODUCT)` → `clearance.create` → `listing.review` | `{saleMode:"TAKE_ALL"\|"PIECE", assets, priceCents, negotiable, disclosure, expiresAt}` | `ClearanceLot` → `Listing(PUBLISHED)` | 建 `ClearanceLot`+`InventoryItem(replenishable=false)`+`Listing(PENDING_REVIEW->PUBLISHED)` | `unique_claim(physicalAsset)`；同步 `catalog_projection` |
| 2 | *(可选)* `appointment.{request,reply,cancel}` | `{lotId, requestedAt, message}` / `{appointmentId, reply, accept}` | `Appointment(REQUESTED -> ACCEPTED\|DECLINED\|CANCELLED)` | 仅状态推进，**零库存变更** | `aggregate_snapshot(Appointment,...)` |
| 3 | *(可选)* `quotation.{request,issue,accept,withdraw}` | `{lotId,quantity}` → `{quotationId,goodsCents,expiresAt(<=7d)}` → `{quotationId}` | `Quotation(REQUESTED -> ISSUED -> ACCEPTED)` | 接受不锁库存 | `aggregate_snapshot(Quotation,...)` |
| 4 | `checkout.preview` → `order.place` | `{selections:[{listingId:lotId,quantity,quotationId?}], fromCart:false}` | `CheckoutQuote` → `TradeOrder(PENDING_PAYMENT)`（冻结 `disclosureSnapshot`） | 预占库存；若含 `quotationId` 则 `Quotation -> CONSUMED` | `unique_claim(checkoutQuote, quotationUse)`；更新 `catalog_projection` 与 `dashboard_order_fact` |
| 5 | 支付与履约（见 B/D/F） | 同 B | `TradeOrder(ACTIVE -> COMPLETED)` | 付款扣 `onHand/reserved` 加 `sold` | 同 B |
| 6 | 售后退款（见 G）→ 返仓再审 | `aftersales.open` → ... → `refund.confirm` → `inventory.adjust(+d)` → `listing.resubmit` → `listing.review` | `InventoryItem(refundRestockQuota+=q)` → 人工返仓 `onHand+=d, sold-=d` → `PUBLISHED` | `RETURN_REFUND` 自动将清仓 `Listing -> SUSPENDED`；留货仅退款不加返仓额度 | 更新 `InventoryItem`/`Listing`/`catalog_projection` |

### C.4 权限约束、失败分支、测试证据与待补充项
- **权限与归属**：`quotation.issue` 禁止商家成员对自己发起的询价报价（`403 SELF_APPROVAL_FORBIDDEN`）；清仓审核/仲裁/存量核实均强制独立于买卖双方。
- **核心失败分支**：`TAKE_ALL` 买 `qty!=1`（`422 TAKE_ALL_REQUIRES_ONE_LOT`）、资产号冲突（`409 UNIQUE_CLAIM_CONFLICT`）、超 7 天/低于 1 分报价（`422 INVALID_QUOTE_EXPIRY`/`QUOTE_BELOW_MIN_UNIT_PRICE`）、修订后旧报价失效（`422 QUOTE_SCOPE_MISMATCH`）、同报价二次消费（`409 UNIQUE_CLAIM_CONFLICT`）、超配额补货或 `TAKE_ALL` 减库（`422 CLEARANCE_CANNOT_REPLENISH`/`TAKE_ALL_CANNOT_REDUCE_STOCK`）、存量未盘点阻断履约（`422 LEGACY_FULFILLMENT_REVIEW_REQUIRED`）。
- **当前测试证据**：**最高 `L4-DB`（存量返仓专项）/`L3(File)`（仅 `TAKE_ALL` 直购）/`L2`（议价与预约）**；`QuotationCases` 与 `AppointmentCases` **无独立 MySQL 业务 IT**，不在 `http_acceptance.py` 与 `B001–B011`（**P0 覆盖空白**）。
- **待补充验证项**：**P0** Spring+MySQL 清仓整批议价并发抢单全链、按件退货退款自动下架 + `inventory.adjust` 返仓再审全链、留货仅退款 `refundRestockQuota=0` 守恒；**P1** `clearance.revise` 失效旧报价与 `appointment.*` HTTP+MySQL 用例；**P2** 浏览器/小程序 L5。

---

## 四、生命周期 D：公司仓与门店自提

### D.1 源码真实边界
- **已实现**：多直营门店 `PickupPoint` 管理（下单冻结网点快照）→ 下单预占 `InventoryItem.reserved` → 付款转实售（`onHand-=q, reserved-=q, sold+=q`）→ ① 公司仓快递：`shipment.create(SHIP)`（可选沙箱/HTTP_JSON 电子面单 `/api/waybills/issue`、物流轨迹 `/api/shipments/{id}/tracking`、签收前限 1 次 `shipment.correctTracking`）→ 买家累计 `shipment.receive`；② 门店自提：`shipment.create(PICKUP)` 生成 `READY` 备货单 → 可选 `shipment.extendPickup` → 买家查 8 位动态 HMAC 码 `GET /api/pickup-code/{shipmentId}` → 门店单步反查 `POST /api/pickup-code/lookup`（429 防爆破）→ `shipment.pickup` 一次性或分批核销并同步更新 `TradeOrder.received` → 异步微信发货信息同步 `WechatShippingSync`（含拆包与 `wechatShipping.retry`）→ `inventory.adjust` 与历史清仓盘点复核。
- **未实现 / 风险**：① **无自动超期取消 `READY` 自提单任务**（`ReliabilityJobs.expire()` 不处理 `Shipment`，超期自提单滞留加剧扫描退化 `FIND-DEF-04`）；② 无外部 WMS 库存同步；③ 真实物流/面单/微信发货上报均为 `L6 = 0`；④ **P1 `FIND-DEF-01`**：`/api/waybills/issue` 失败留 `WaybillPending` 无查询/取消恢复路由，省 key 永久卡死；⑤ P2 `FIND-DEF-02`（`E_WAYBILL` 死枚举）与 `FIND-DEF-07`（内存限流桶）。

### D.2 前置条件、参与角色与页面入口
- **前置条件**：商品 `fulfillmentMode == COMPANY_WAREHOUSE`；`PICKUP_SECRET >= 32`；自提时若商家有活跃 `PickupPoint` 必选其一（运费为 0）；外部电子面单/物流轨迹未配时 fail-closed 返 `503`。
- **参与角色**：买家（查码/查轨迹/累计签收）、商家（`merchant.order.ship`/`merchant.pickup.verify`/`merchant.inventory.adjust`/`merchant.shop.edit`）、平台财务（`wechatShipping.retry`）、平台仲裁（历史库存核定）、`ADMIN`（`run-jobs`）。
- **页面入口**：Web `#merchant/settings`、`#merchant/orders`（`ShippingPage.tsx` 单步输码核查台）、`#merchant/inventory`、`BuyerCenterView.tsx`、`#platform/finance`（微信发货 Tab）；小程序 `pages/checkout/index`、`pages/order/index`。

### D.3 API 调用顺序、请求/响应（L1 推导）、状态与 DB 变化
1. **预占与付款**：`checkout.preview` → `order.place`（`reserved+=q`，`StockReservation=RESERVED`）→ 付款实收（`StockReservation=CONFIRMED`，`onHand-=q, reserved-=q, sold+=q`）。
2. **快递分支**：（可选 `POST /api/waybills/issue`）→ `shipment.create(SHIP)`（`Shipment=SHIPPED`）→（可选 `shipment.correctTracking` 限 1 次、`GET /api/shipments/{id}/tracking`）→ `shipment.receive({shipmentId, cumulative:{lineId:cumQty}})`（`SHIPPED -> PARTIALLY_RECEIVED -> RECEIVED`，全行收齐转 `TradeOrder=COMPLETED`）。
3. **自提分支**：`shipment.create(PICKUP, pickupExpiresAt>now)`（`Shipment=READY`，响应不含明文码与 `pickupHash`）→（可选 `shipment.extendPickup`）→ 买家 `GET /api/pickup-code/{shipmentId}`（分批冻结时切 `scopedPickupCode`）→ 门店 `POST /api/pickup-code/lookup({merchantId, code})` → `shipment.pickup({shipmentId, code})`（`READY -> RECEIVED` 或部分交接保持 `READY`，同步推进 `TradeOrder.received`）。
4. **DB 变化**：`aggregate_snapshot(InventoryItem,StockReservation,TradeOrder,Shipment,WechatShippingSync,PickupPoint)`；`catalog_projection.available_qty` 与 `dashboard_order_fact.pending_shipment` 同事务更新。

### D.4 权限约束、失败分支、测试证据与待补充项
- **权限与归属**：`GET /api/pickup-code/{id}` 与 `shipment.receive` 限买家本人（`404`）；`shipment.create/extendPickup/waybills` 限本店 `merchant.order.ship`；`lookup/pickup` 限本店 `merchant.pickup.verify`；停用商家保留已付履约。
- **失败分支**：并发缺货（`409 OUT_OF_STOCK`）、超发/未付发货/售后冻结（`422 OVERSHIP`/`ORDER_NOT_FULFILLABLE`/`AFTERSALES_BLOCKS_NEW_SHIPMENT`）、自提错码（`422 INVALID_PICKUP_CODE`）、连错 8 次/同 IP 20 次（`429 RATE_LIMITED`）、已核销/过期（`422 PICKUP_ALREADY_USED_OR_UNAVAILABLE`/`PICKUP_CODE_EXPIRED`）、回退/超收（`422 INVALID_RECEIPT_QUANTITY`/`OVER_RECEIPT`）、面单超时（`422 WAYBILL_OUTCOME_UNKNOWN`）。
- **当前测试证据**：**最高 `L4(全栈) + L5(Web)`**（`SpringMySqlBrowserE2EIT` B004/B009、`PickupCountIT`、`WaybillIdempotencyIT`、`WechatSplitDeliveryIT`、`Legacy*IT`、`http_acceptance.py`）；`extendPickup` 仅 L2，真实外部承运商/微信上报 `L6 = 0`。
- **待补充验证项**：**P0** 真实 MySQL 双门店员并发核销同码竞争、双员工并发 `shipment.create` 防超发竞争、完整公司仓+自提 DB 守恒回归；**P1** `extendPickup` HTTP+MySQL 与 `FIND-DEF-01` 处置方案。

---

## 五、生命周期 E：供应商代发

### E.1 源码真实边界（与任务描述的两处差异）
- **已实现**：商家建档供应商 `supplier.{create,update,setState,setMembers,revokeApiKey}` + `POST /api/suppliers/{id}/api-key` → 发布 `SUPPLIER_DROPSHIP` 商品（禁止 `PICKUP`）→ 买家下单付款后**同事务自动**按 `(orderId, supplierId)` 经 `unique_claim(orderSupplierDispatch)` 拆出 `FulfillmentDispatch(PENDING)` → 供应商通过门户 `dispatch.ship` 或外部 ERP 回调 `POST /api/supplier-api/shipments`（或商家兜底 `shipment.create`）发货 → 可选改单号 1 次 → 买家 `shipment.receive` → 商家/平台查询导出 `/api/reports/supplier-reconciliation`（JSON/UTF-8 BOM CSV 防公式注入）。
- **未实现 / 差异**：① **无“手动订单分配/改派”**（商品建档绑定，付款自动拆派）；② **无“供应商接单/拒单”状态与命令**（`FulfillmentDispatchState = PENDING | PARTIALLY_SHIPPED | SHIPPED | CANCELLED`，直发）；③ **无供应商自动清分打款**（对账仅为参考结算成本导出）；④ **供应商本人严禁访问 `/api/reports/supplier-reconciliation`（403）**，且门户视图刻意剥离 `supplierCostCents` 与买家成交价；⑤ 存在 P1 扩展性风险 `FIND-DEF-04`（全库扫 `Shipment` + 对账 N+1 查 `TradeOrder`）与 P2 `F-ROLE-03`（先判停用后判成员）。

### E.2 前置条件、参与角色与页面入口
- **前置条件**：商家 `ACTIVE`、`Supplier(state=ACTIVE)`；代发商品 `deliveryMethods` 不含 `PICKUP`（否则 `422 DROPSHIP_PICKUP_NOT_SUPPORTED`）；门户发货需成员在 `Supplier.memberUserIds` 中；ERP 回调需有效 API Key。
- **参与角色**：商家（`merchant.staff.manage` 管供应商、`merchant.order.{read,ship}` 查派单/代发/对账）、供应商门户操作员（`scope=supplier`）、外部 ERP 回调（`X-Supplier-Id` + `X-Supplier-Key`）、买家、平台（`platform.reconciliation.read` 看含成本对账、`platform.order.read` 看脱敏派单）。
- **页面入口**：Web `#merchant/suppliers`（`SuppliersPage.tsx`）、`#supplier`（`SupplierPortalPage.tsx`）、买家中心；外部 ERP 仅 API。

### E.3 API 调用顺序、状态与 DB 变化
1. `supplier.create` → `supplier.setMembers` →（可选 `POST /api/suppliers/{id}/api-key` 仅回显一次 `supk_*`）。
2. 下单并付款确认 → 自动生成 `FulfillmentDispatch(PENDING, owner_id=supplierId)` 与 `unique_claim(orderSupplierDispatch)`。
3. 供应商 `GET /api/query?view=dispatches&scope=supplier`（`forSupplierView` 脱敏，`supplierCostCents=null`，无成交价）→ 发货二选一：`POST /api/commands/dispatch.ship`（门户，`trackingSource="SUPPLIER_PORTAL"`）或 `POST /api/supplier-api/shipments`（ERP，`trackingSource="SUPPLIER_API"`，按 `(supplierId, externalShipmentNo)` 幂等）。
4. 买家 `shipment.receive` → `TradeOrder` 推进至 `COMPLETED`；商家/平台 `GET /api/reports/supplier-reconciliation[?format=csv]` 导出含参考成本对账单（自动扣减未发/在途退款净量）。

### E.4 权限约束、失败分支、测试证据与待补充项
- **严格隔离**：供应商查原单 `orders` 列表 `403`、单资源 `404`；查资金/发票/他商派单 `404`；调 `/api/reports/supplier-reconciliation` `403`；移出成员即时 `403 FORBIDDEN`；停用即时 `403 SUPPLIER_DISABLED`；轮换/吊销 ERP Key 即时 `401 UNAUTHORIZED`；错密钥 15 次/5min 触发 `429 RATE_LIMITED`；同包裹禁混装不同履约主体（`422 MIXED_FULFILLMENT_OWNER_IN_SHIPMENT`）；同 `externalShipmentNo` 异参 `409 IDEMPOTENCY_CONFLICT`。
- **当前测试证据**：**最高 `L3(File)` + `L5(B007 局部错误态与 CSV 转义)` + `L4-DB(部分并发)`**；**缺真实 Spring Boot + MySQL 完整代发 HTTP 闭环（P0 空白）**。
- **待补充验证项**：**P0** 真实 Spring+MySQL 混装订单（公司仓 + 供应商 A + B）自动拆派、门户 vs ERP 并发防超发、全套越权/脱敏/撤权/吊销密钥矩阵与对账守恒；**P1** 代发发货与未发退款并发、ERP 429 限流、修复 `F-ROLE-03`；**P2** 门户完整 UI E2E 与 `FIND-DEF-04` 大单量基准。

---

## 六、生命周期 F：支付与对账

### F.1 三类通道事实边界与源码现状
- **`TEST` 通道**：仅 `LIVE_MODE=false && TEST_PAYMENTS_ENABLED=true`，财务 `payment.testConfirm` 入账；`LIVE_MODE=true` 启动直接拒启。
- **`WECHAT` 通道**：区分 **`SIMULATOR`（非生产演示沙箱）** 与 **`WECHAT_V3`（真实 APIv3 适配器，默认关闭）**。沙箱 `prepay` 返 `signType="SIMULATED"`、审计标 `simulated-provider-fact-demo-only-not-real-funds`、物理拒绝 `/api/wechat/notify/*`（`422 WECHAT_SIMULATOR_NOTIFICATION_REJECTED`）；真实模式要求 `FUNDS_APPROVAL_REF` + 无重映射商户配置 + HTTPS 回调验签（RSA + 5 分钟窗 + AES-256-GCM），**当前 L6 = 0**；PC 端无微信 Native 扫码付；财务前台缺 `WECHAT` 查单/关单按钮（`FIND-DEF-05`）。
- **`BANK` 通道（仅 `SELF_OPERATED`）**：`payment.create(BANK)` 延展 24h 水单窗 → 上传水单 `evidence.upload(PAYMENT)` + `payment.voucher` 延展 72h 核验窗（**绝不置已付**）→ 独立财务 `payment.verifyBank` 核验放行/驳回，或无水单直接 `payment.claimBank`（注意关开关不对称 `FIND-DEF-06`）。
- **对账 `finance.reconcile`**：手工提交 ≤5,000 行、≤35 天窗口、≤2 MiB 账单，产出 `Reconciliation(MATCHED | MISMATCH_DETECTED)`；**未实现**自动拉取银行流水/微信官方账单；存在 P1 全扫风险 `FIND-DEF-04`。

### F.2 API 调用顺序、状态机、DB 与安全守恒
1. **微信子链**：`payment.create(WECHAT)`（写 `unique_claim(wxPayment)`）→ `/api/wechat/prepay`（仅记 `prepayRequestedAt`/`payerOpenId`，不置已付）→ 沙箱 `/api/wechat/simulator/pay` 或真实 `/api/wechat/notify/{accountKey}` / `/api/wechat/query` / `WechatCompensationJob.sweep` → `PaymentCases.applyFact` 同事务确认 `PaymentOrder(SUCCEEDED)`、`StockReservation(CONFIRMED)`、`InventoryItem` 扣减、`TradeOrder(ACTIVE/PAID)` 与 `unique_claim(paymentProvider)`。
2. **银行子链**：`payment.create(BANK)` → `evidence.upload(PAYMENT)` → `payment.voucher(SUBMITTED)` → `payment.verifyBank(approve=true|false)` 或 `payment.claimBank`。
3. **未付取消与 UNKNOWN 保护**：存在 `PENDING` 支付单时 `order.cancel` 或 `ReliabilityJobs.expire()` 仅将订单置 **`CLOSING` 而不释库**；银行须财务 `payment.closeUnpaid`、微信须 `/api/wechat/close`（经渠道 `query`/`close`/二次 `query` 确认 `CLOSED`，或超 120s 保护窗双 404）方可释放 `StockReservation(RELEASED)` 并置 `CANCELLED`；任何 5xx/超时/`USERPAYING` 返回 `422 PAYMENT_RESULT_UNKNOWN` 并死守 `CLOSING`。
4. **迟到款异常**：超时或已取消后到账 → `PaymentOrder=SUCCEEDED`，订单转 `PAYMENT_EXCEPTION / CAPTURED_EXCEPTION`（绝不抢库）→ 财务 1 `payment.reverseLate` → 财务 2 `refund.confirm`/`/api/wechat/refund` → `CANCELLED / REFUNDED_EXCEPTION`。
5. **对账**：`finance.reconcile`（前置鉴权+限流 30/min/user，`REPEATABLE_READ` 快照读）产出 `MATCHED` 或 `MISMATCH_DETECTED`。

### F.3 权限约束、失败分支、测试证据与待补充项
- **权限**：财务核验/认领/关单/冲正/测试入账强制 `platform.payment.verify` + `MAKER_CHECKER_REQUIRED`（非买家、非商家成员）；对账需 `platform.reconciliation.read`。
- **失败分支**：非自营 BANK（`422 BANK_SELF_OPERATED_ONLY`）、金额/收款方/openId 错配（`422 PAYMENT_FACT_MISMATCH`/`PAYMENT_PAYER_MISMATCH`）、流水跨单复用（`409 UNIQUE_CLAIM_CONFLICT`）、同单异号二次付（`422 SECOND_PAYMENT_NEEDS_RECONCILIATION`）、微信验签/解密失败（`422 WECHAT_SIGNATURE_INVALID`/`WECHAT_DECRYPTION_FAILED`）、微信走 `closeUnpaid`（`422 CHANNEL_CLOSE_ADAPTER_REQUIRED`）、对账超窗/超行/超体积（`422`/`413`）。
- **当前测试证据**：**最高 `L4(全栈 B009 对公核验) / L4-DB(并发/迟到款/5k 对账 M017-M018) / L2(42 项 APIv3 密码学)`**；`claimBank`/`reverseLate`/`finance.reconcile` 缺 L3/L4 全栈 HTTP；**真实资金 L6 = 0**。
- **待补充验证项**：**P0** Spring+MySQL 对公完整闭环（驳回重传+核验+`claimBank`+迟到款冲正）、双订单同流水竞争与 `verifyBank` vs `cancel` 并发、HTTP `finance.reconcile`；**P1** 模拟微信 `CLOSING` 安全关单全链、`FIND-DEF-05` 决策与 `FIND-DEF-04` 压测；**P2（L6）** 真实微信 0.01 元实单与真实对公配置。

---

## 七、生命周期 G：售后与退款

### G.1 源码真实边界与状态机
- **已实现**：可退来源池查询 `/api/orders/{id}/aftersales-pools` → 买家 `aftersales.open`（`AfterSalesType = REFUND_ONLY | RETURN_REFUND`，原子冻结 `RefundBudget`）→ 商家初审 `aftersales.review(APPLIED)` → 驳回可 7 天内 `aftersales.dispute` → 独立平台 `aftersales.review(DISPUTED)` 仲裁（支持 `ACCEPT_RETURN` / `REQUIRE_RESHIP`）→ 退货退款走 7×24h 寄回 `aftersales.return` → 商家 `aftersales.inspect` → 打款前特定态可 `aftersales.withdraw` → `refund.request` → 独立第二名财务 `refund.confirm`（银行/测试）或 `/api/wechat/refund`（微信）→ 微信异常 `ABNORMAL` 双人线下银行收口 `/api/wechat/refund-abnormal-resolve` 或 `REQUESTED`/`CLOSED` 走 `refund.cancel` → 迟到款 `payment.reverseLate` → 退款联动更新 `InvoiceRequest(RED_FLUSH_REQUIRED)`、`FulfillmentDispatch`、自提包裹扣减与 `InventoryItem.refundRestockQuota`（清仓退货自动下架 `Listing`）。
- **精确状态机**：
  - `AfterSalesState`（9 态）：`APPLIED`、`REJECTED`、`DISPUTED`、`RETURN_REQUIRED`、`RETURN_IN_TRANSIT`、`APPROVED`、`REFUNDING`、`REFUNDED`、`CLOSED`（`RETURN_IN_TRANSIT` 与 `REFUNDING` 禁撤回）；
  - `RefundOrderState`（6 态）：`REQUESTED`、`EXECUTING`、`UNKNOWN`、`ABNORMAL`、`SUCCEEDED`、`CANCELLED`。
- **未实现 / 缺陷**：① 换货/补发/自定义折让金额**未实现**；② 银行自动原路退款与退货物流自动签收**未实现**；③ 退款不自动加 `onHand`（强不变量）；④ **P1 缺陷 `Finding-G1`**（`IdentityCases.java:327-331`）：存在 `CANCELLED` 终态退款单永久阻断买家 `identity.deleteAccount`（`409 ACCOUNT_HAS_ACTIVE_OBLIGATIONS`）。

### G.2 权限约束、失败分支、测试证据与待补充项
- **权限**：买家仅操本单（他单 `404`）；商家初审/验货/发起退款禁自审己单（`403 SELF_APPROVAL_FORBIDDEN`）；平台仲裁禁涉买卖双方（`403 SELF_ARBITRATION_FORBIDDEN`）；财务确认/执行/异常收口强制双人复核（不得为买家、商家成员或 `requestedBy` 本人，`403 MAKER_CHECKER_REQUIRED`）。
- **核心失败分支**：超量/非整除行并发（`422 REFUND_QUANTITY_EXCEEDED`/`NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS`）、多池/多包裹歧义（`422 AFTERSALES_POOL_REQUIRED`/`REFUND_SHIPMENT_REQUIRED`）、运费退还条件不符（`422 FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER`）、超窗（`422 DISPUTE_WINDOW_EXPIRED`/`RETURN_SHIPMENT_WINDOW_EXPIRED`）、微信单走 `refund.confirm`（`422 REFUND_CHANNEL_ADAPTER_REQUIRED`）、`ABNORMAL` 取消（`409 REFUND_CANCEL_STATE_CONFLICT`）、退款流水重用（`409 UNIQUE_CLAIM_CONFLICT`）。
- **当前测试证据**：**仅退款达 `L4(全栈 B005) / L3(File)`；退货退款→验货→争议仲裁→返仓整条链仅 `L4-DB(局部) / L2`**，不在 `http_acceptance.py` 与 `B001–B011`（**P0 覆盖空白**）；真实微信退款 `L6 = 0`。
- **待补充验证项**：**P0** Spring+MySQL 完整 `RETURN_REFUND`→验货拒收→申诉→双仲裁模式→退款→清仓下架与返仓全链、`payment.reverseLate` 全链、`refund.cancel` + `Finding-G1` 回归、多池并发与非整除尾差；**P1** 微信 `UNKNOWN`/`ABNORMAL` 双人收口、双超窗调度与 Web/小程序 L5。

---

## 八、生命周期 H：发票与财务

### H.1 源码真实边界与状态机
- **已实现**：买家抬头管理 `invoice.{profileSave,profileDelete}`（`ACTIVE -> DELETED`）→ 仅**自营已付且无冻结退款**订单申请 `invoice.request`（按服务端净已付额 `totalCents - refunded`）→ 独立财务传 `%PDF-` 魔数发票 `evidence.upload(INVOICE)` → `invoice.issue`（`REQUESTED -> ISSUED`）或 `invoice.reject`（`-> REJECTED`）→ 买家/本店订单读/财务下载 PDF（`GET /api/evidence/{id}`，`INVOICE` 非 `ownerReadable`）→ 订单发生退款同事务置 `RED_FLUSH_REQUIRED`（或退回 `REQUESTED -> REJECTED`）→ 财务 `invoice.markRedFlushed`（传 `actualRedAmountCents == amountCents` 直转 `RED_FLUSHED`；省略则进 `RED_FLUSH_PENDING_VERIFICATION` 待二次核验）→ 全额核验红冲且净已付 >0 后买家可开启新一轮 `invoice.request`（`history` 完整保留历轮蓝/红 PDF）→ 渠道对账 `finance.reconcile`、代发对账 `/api/reports/supplier-reconciliation`、看板 `/api/dashboard`（V7/V8 事实表）。
- **未实现 / 边界**：① 第三方商家开票明确拒绝（`422 INVOICE_SELF_OPERATED_ONLY`）；② 数电发票税控 API 自动开具/红冲后置阶段 2；③ 不支持部分红冲（须全额红冲重开）；④ P2 `Finding-H1`（`RED_FLUSH_PENDING_VERIFICATION` 期间二次部分退款不追加 `redFlushReason`，净额守恒无损）。

### H.2 权限约束、失败分支、测试证据与待补充项
- **权限**：抬头/申请限买家本人；开具/驳回/红冲限独立财务（`platform.payment.verify` + `MAKER_CHECKER_REQUIRED`）；发票 PDF 下载撤权即返 `404`。
- **失败分支**：个人专票（`422 SPECIAL_INVOICE_REQUIRES_ENTERPRISE`）、有在途退款（`422 REFUND_IN_PROGRESS_BLOCKS_INVOICE`）、开具前净额漂移（`422 INVOICE_AMOUNT_STALE`）、票号/文件/内容跨单复用（`409 UNIQUE_CLAIM_CONFLICT`）、红蓝同号（`422 RED_FLUSH_INVOICE_NO_DUPLICATE`）、非 PDF（`422 UNSUPPORTED_FILE_TYPE`）、待核验补改文档（`422 RED_FLUSH_DOCUMENT_MISMATCH`）。
- **当前测试证据**：**最高 `L4(全栈) + L5(Web B005 单轮专票→退款→红冲→重开)` + `L4-DB(InvoiceClaimConcurrencyIT, EvidencePublicationIT, DashboardProjectionMySqlIT)`**；`invoice.reject`/`profileDelete`/`finance.reconcile` 缺 L3/L4 全栈 HTTP；真实税控 `L6 = 0`。
- **待补充验证项**：**P0** 多轮部分退款+蓝红冲重开+财务撤权禁下历史 PDF 的 Spring+MySQL HTTP 全链、`invoice.issue` vs `aftersales.open`/`refund.confirm` 并发锁序；**P1** `finance.reconcile` HTTP 全链、两步红冲与 `Finding-H1`、代发对账+V8 看板联动。

---

## 九、生命周期 I：系统治理与可靠性

### I.1 源码真实边界与状态机
- **已实现**：动态 RBAC（`role.{create,update,binding}`、`platform.roles`、`merchant.member`、`PermissionRevision` 递增即时生效）→ 账号启停 `platform.userStatus` 与自注销 `identity.deleteAccount` → 全写命令幂等 `CommandReceipt` 与只读恢复 `/api/command-receipts` → 定时任务（`ReliabilityJobs.expire/dispatch`、`WechatCompensationJob.sweep`、`WechatShippingSyncCases.sweepScheduled`，均由 DB `SchedulerLease` 协调；Outbox 8 次指数退避转 `DEAD` 且保留低频本地恢复）→ 外部回调（微信 APIv3 / 供应商 ERP）→ 运维探活 `/api/health`（三态任一 `DOWN` 返 `503`）、21 类 PII 信封加密、在线 CAS 轮换 `/api/admin/{pii-encryption-status,reencrypt-pii}`、Flyway `V1–V8` 与加密备份恢复（`backup_market.py`/`restore_verify.py`）。
- **未实现 / 已知缺陷**：① 不引入外部 MQ 与分布式 Redis 限流（限流单进程内存有界 LRU）；② `view=outbox`/`inbox` 无前端 UI（`Finding-I4`）；③ **P1 `Finding-G1`**（`CANCELLED` 退款单阻断注销）；④ **P2 `F-ROLE-02`/`Finding-I1`**（`platform.role.manage` 前后端写权限分歧，待业务方决策）；⑤ **P2 `Finding-I2`**（`platform.userStatus(false)` 不吊销旧 Session）；⑥ **P2 `Finding-I3`**（`POST /api/admin/run-jobs` 调 `wechatShipping.sweep()` 绕过 `sweepScheduled()` DB 租约）。

### I.2 权限约束、失败分支、测试证据与待补充项
- **权限与失败分支**：伪造身份头/登出/超 8h（`401 UNAUTHORIZED`）、停用账号（`403 ACCOUNT_DISABLED`）、撤权重放旧幂等键或查回执（`403 FORBIDDEN`）、末位管理员保护（`409 LAST_ADMIN_CANNOT_BE_REMOVED`）、商家/供应商自注销阻断（`409 MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE`）、注销义务未结（`409 ACCOUNT_HAS_ACTIVE_OBLIGATIONS`）、死锁 1213 自动重试 ≤3 次、ACK 丢失返 `500 txOutcome="UNKNOWN"`、`PII_ALLOW_PLAINTEXT_READ=false` 遇明文拒启（`PII_PLAINTEXT_FORBIDDEN`）。
- **当前测试证据**：**最高 `L4-DB/Ops` + `L5(B007/B009/B010/B011)`**（`FlywayMySqlIT`、`PiiEncryptionAndBackupIT`、`MultiInstanceJobCoordinationMySqlIT`、`JdbcContentionIT`、`AccountDeletionConcurrencyIT`、`SpringMySqlSmokeIT`、`docker_smoke.py` CI 12/12）；**缺真实 Spring Boot + MySQL 进程冷重启业务恢复验收（P0 空白）**，且动态 `role.*`/`platform.userStatus`/`deleteAccount`/`reencrypt-pii` 不在 `http_acceptance.py`。
- **待补充验证项**：**P0** 真实 Spring Boot + MySQL 冷重启恢复（会话/回执/Outbox/租约）、动态 RBAC 与并发末位管理员、账号启停注销（含 `Finding-G1`/`I2`）、并发同幂等键收敛与 `/api/command-receipts`；**P1** 双进程 `run-jobs` 租约与 `Finding-I3`、PII 轮换 HTTP 封口门禁与加密备份恢复闭环；**P2** 反代 `TRUSTED_PROXY_CIDRS` 与生产级灾备签收（L6）。
