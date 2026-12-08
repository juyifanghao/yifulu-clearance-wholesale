> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# 专项 A～G 反证推导全记录与子发现交叉索引

> 返回索引：[README.md](README.md) · 基线 Commit：`5c53df979bc944b17da439529c58614779a67870`

## 一、专项 A：商品、批发与企业清仓 10 大反例逐项推导


### 反例 1：修改商品价格/运费/代发成本后，历史订单或已生成快照被改变，或目录投影 `catalog_projection` 与真实聚合不一致

- **核查结论**：**买卖双方成交价、运费、披露图文及 `catalog_projection` 核心字段已阻断污染；但“初始未填代发底价（`supplierCostCents == null`）的在途订单”存在跨版本代发成本穿透漏洞（`A-03`）。**
- **源码证据与逐行推导**：
  1. **买家成交金额与披露快照隔离（已保护）**：
     - `CheckoutCases.preview`（`CheckoutCases.java:104-112, 155-162, 210-217`）在服务端计算并创建不可变 `OrderLine` 与 `CheckoutQuote`，将当时商品标题、数量、`goodsCents`、脱敏披露 JSON（`lot.publicDisclosureMap()` / `offer.publicDisclosureMap()`）、`fulfillmentMode`、`supplierId`、`supplierSkuCode`、`supplierCostCents` 及 `freightCents` 写入快照；`CheckoutCases.place`（`276-283`）原样拷贝进 `TradeOrder`。
     - 后续调用 `wholesale.reprice`（`ListingLifecycleCases.java:299-300`）、`wholesale.revise`（`425-436`）或 `clearance.revise`（`359-377`）均创建新版本 `WholesaleOffer`/`ClearanceLot` 快照，绝不原地修改旧 `TradeOrder`；历史成交图片由 `EvidenceCases.orderProductEvidence`（`EvidenceCases.java:209-246`）解析 `OrderLine.disclosureSnapshot` 独立授权读取，下架换图后仍可访问（`T090`, `T129`）。
  2. **`catalog_projection` 与真实聚合一致性（已保护）**：
     - `JdbcRepository.save`（`JdbcRepository.java:49-50`）在同一 JDBC 事务连接上紧跟 `snapshotWrite.executeUpdate()` 调用 `JdbcCatalogProjection.sync(connection, this, aggregate)`，事务回滚时投影写入一同回滚（`M011`）。
     - `CatalogProjectionDao.upsert`（`CatalogProjectionDao.java:63-69`）在 `Listing` 更新时特意省略 `available_qty` 与 `merchant_state` 的 `ON DUPLICATE KEY UPDATE`，避免覆盖并发库存扣减或商家冻结（`M014`）；`CatalogQueryService.catalog` 与 `detail` 在 `JdbcUnitOfWork.readCatalog`（`JdbcUnitOfWork.java:99-107`）的单一 `REPEATABLE_READ` 只读事务内先查 `catalog_projection` 再回表读 `Listing`/`WholesaleOffer`/`ClearanceLot`/`InventoryItem`/`Merchant` 组装 `publicView`。
     - *结构性隐含前提备忘*：`CatalogProjectionDao.updateAvailableQuantity(stock.id(), ...)`（`JdbcCatalogProjection.java:23`）假设 `stock.id() == listing.id()`，且 `listingRow`（`37`）按 `listing.targetId()` 而非 `listing.stockId()` 读取库存；当前创建逻辑保证 `listing.id == targetId == stockId`，故数值一致，未来若解耦独立 `stockId` 需同步调整。
  3. **被突破的反例路径（`A-03`）**：
     - 当代发商品创建时未填写可选字段 `supplierCostCents`（即 `OrderLine.supplierCostCents == null`），买家下单后订单处于 `PENDING_PAYMENT`。
     - 付款前商家下架并通过 `wholesale.revise` 填入新 `supplierCostCents = 999900L`（甚至切换至新供应商 B）。
     - 买家完成付款触发 `PaymentCases.applyFact` $\to$ `SupplierDispatchSettlement.onPayment`（`SupplierDispatchSettlement.java:38-45`）：因 `line.supplierCostCents() != null` 为假，代码回退执行 `tx.find(WholesaleOffer.class, line.stockId()).map(WholesaleOffer::supplierCostCents)`，**跨版本读取了修订后的最新商品底价**写入历史订单的 `FulfillmentDispatch`！随后 `SupplierReconciliationQueryService.report`（`117-124`）同样因 `OrderLine.supplierCostCents == null` 采用 `FulfillmentDispatch` 上的新底价，导致历史订单对账成本被后续商品修改篡改。

---

### 反例 2：买家通过修改请求参数控制成交金额、绕过议价数量/出售模式或使用他人报价

- **核查结论**：**成交金额篡改、跨买家盗用报价、篡改议价数量/出售模式在服务端均被严格阻断；但存在“无独立 `PickupPoint` 时买家请求体 `delivery.address` 覆盖商家 `Storefront.pickupAddress` 自提地址”的交付快照越权瑕疵（`A-10`）。**
- **源码证据与逐行推导**：
  1. **成交金额与收款主体防篡改（已阻断）**：
     - 严格反序列化器拒绝未知字段（`T116`, `T144`）；`CommandRequests.PreviewRequestDTO`（`CommandRequests.java:48-63`）中 `Selection` 仅含 `(listingId, quantity, quotationId)`，无任何单价、总价、运费或收款方入参。
     - `PlaceOrder`（`ScalarRequests.java:78`）仅含 `checkoutQuoteId`，且 `CheckoutCases.place` 第 224 行通过 `caseSupport.owner(buyer, tx.get(CheckoutQuote.class, ...))` 强制校验预览单归属本人，第 241 行 `tx.claim("checkoutQuote", quote.id(), orderId)` 保证单次使用（`T036`）。
  2. **议价归属、数量、模式、板块与有效期防绕过（已阻断）**：
     - 批发板块传 `quotationId` 在 `CheckoutCases.preview` 第 119-120 行直接抛 `WHOLESALE_QUOTATION_NOT_SUPPORTED`。
     - 清仓板块在 `preview`（`CheckoutCases.java:94-96`）与 `place`（`265-268`，带 `getForUpdate` 行锁）双重调用 `Quotation.validate`（`Quotation.java:29-34`）：
       - 他人报价：`!ownerId.equals(buyer)` $\to$ 抛 `QUOTE_NOT_OWNED`（`T017`）。
       - 篡改数量/批次/版本/销售模式：`!(lotId.equals(lot) && lotVersion == contentVersion && saleMode.equals(mode) && quantity == units)` $\to$ 抛 `QUOTE_SCOPE_MISMATCH`（`T019`）。
       - 未接受/已撤回/已消费/已过期：`!(state.equals("ACCEPTED") && now.isBefore(expiresAt))` $\to$ 抛 `QUOTE_EXPIRED_OR_UNAVAILABLE`（`T018`, `T021`）。
     - 伪造 `PICKUP` 免除仅支持快递商品的运费：`CheckoutCases.preview` 第 84、126 行校验 `deliveryMethods().contains(command.delivery().method())`，否则抛 `DELIVERY_NOT_SUPPORTED`。
  3. **被突破的边缘路径（`A-10`）**：
     - 在 `CheckoutCases.preview` 第 186-205 行：当商品支持 `PICKUP` 且商家未创建 `PickupPoint` 记录（`!hasAnyPoints`），但已在 `Storefront` 配置了总仓自提地址 `storefrontPickup` 时，第 199-203 行写为：
       `resolvedAddress = command.delivery().address(); if (resolvedAddress.isBlank() && !storefrontPickup.isEmpty()) { resolvedAddress = storefrontPickup; versions.put("storefront:" + merchantId, ...); }`
     - 只要买家在请求体 `delivery.address` 中填入任意非空字符串（例如自家收货地址或伪造地点），服务端就会直接采用买家传入的字符串作为订单自提地址，并跳过 `storefront` 版本绑定。

---

### 反例 3：阶梯价边界、起批量、步长和混批规则在 `CatalogQueryService`、`CartCases`、`CheckoutPricing`、`WholesaleOffer`、`MixedBatchPolicy` 之间相互矛盾或口径漂移

- **核查结论**：**发现多处前后端与跨用例真实口径矛盾（`A-04`）！尤其当 `minOrderQty % purchaseStep != 0` 且开启混批豁免时，`CartCases` 与 `CheckoutCases`/`CatalogQueryService` 直接冲突导致合法起批量无法加车、已加车数量无法结算。**
- **源码证据与逐行推导**：
  1. **`WholesaleOffer`、`MixedBatchPolicy` 与 `CheckoutPricing` 内部一致**：
     - `WholesaleOffer.matchedTier(q)`（`WholesaleOffer.java:118-125`）：取 `quantity >= tier.threshold()` 的最高档；`unitPrice(q, waiveMinimum)`（`108-117`）：未豁免校验 `q >= minOrderQty && (q - minOrderQty) % purchaseStep == 0`，豁免校验 `q % purchaseStep == 0`。
     - `MixedBatchPolicy.waivesSkuMinimumFor(selectedOfferCount)`（`MixedBatchPolicy.java:17-19`）：`return waiveSkuMinimum && selectedOfferCount >= 2;`（单款 SKU 绝不触发起批豁免）。`CheckoutCases.preview`（`142-161`）与 `CheckoutPricing.wholesaleBreakdown`（`34-58`）均严格传入同一 `skuMinimumWaived` 布尔值。
  2. **矛盾点一：`CartCases.validateOfferQuantity`（`CartCases.java:186-196`）与 `WholesaleOffer` / `CheckoutCases` / `CatalogQueryService` 冲突**：
     - `CartCases.validateOfferQuantity` 只要发现 SKU 所属 `MixedBatchPolicy` 开启且 `waiveSkuMinimum == true`，便**不看进货车内同组选了几款，直接硬编码传入 `waiveMinimum = true`**，调用 `offer.unitPrice(quantity, true)`（强制要求 `quantity % purchaseStep == 0`）。
     - **反例推演**：设合法批发品 `minOrderQty = 5, purchaseStep = 2`（合法未豁免序列：`5, 7, 9, 11...`），绑定混批组 `minimum = 10, waiveSkuMinimum = true`：
       - 买家在详情页按默认起批量 `5`（或 `11`）点击“加入进货车” $\to$ `CartCases` 执行 `5 % 2 != 0` $\to$ **直接抛 `INVALID_PURCHASE_STEP` 拒绝加车**！而买家点击“立即购买”走 `CheckoutCases.preview`（`11` 件）因 `waivesSkuMinimumFor(1) == false` 执行 `(11 - 5) % 2 == 0` **却完全合法**！
       - 反之，买家单款加购 `10` 件进车 $\to$ `CartCases` 因 `10 % 2 == 0` **放行入车**；随后打开进货车 `CatalogQueryService.cartView`（`416-445`）与去结算 `CheckoutCases.preview` 因仅选中 1 款（`waivesSkuMinimumFor(1) == false`），执行 `(10 - 5) % 2 != 0` **报错 `INVALID_PURCHASE_STEP` 阻断结算**！
  3. **矛盾点二：`CatalogQueryService.cartView` 的 `mixedProgress` 与行级校验及双端前端漂移**：
     - `CatalogQueryService.java:347`：若 `MixedBatchPolicy.enabled() == false`，循环 `continue` 跳过，第 438 行却将该组商品标为 `MIXED_THRESHOLD_NOT_MET`（诱导买家凑单），而 `CheckoutCases.preview` 抛 `MIXED_POLICY_DISABLED`。
     - `CatalogQueryService.java:367-381`：当仅勾选同组 **1 款** SKU（如 `min=20, step=10, qty=10`）且满足混批组 `minimum=10`、`waiveSkuMinimum=true` 时，`mixedProgress` 输出 `satisfied: true, waiveSkuMinimum: true`（未输出实际是否满足 `>=2` 款的 `skuMinimumWaived` 字段），而第 439 行将该 SKU 标为 `BELOW_MINIMUM`！
     - 小程序 `pages/cart/index.js:64-73` 不仅未校验 `>=2` 款，甚至用 `(group.mixedProgress || []).some(p => p.satisfied && p.waiveSkuMinimum)` **跨混批组污染同店所有商品**（只要店内混批组 A 达标，店内无混批组或混批组 B 的商品也被前端改用 `purchaseStep` 替代 `minOrderQty` 步进！）。
     - PC 商城 `ProductDetailModal.tsx:301-309` 既未校验 `entries.length >= 2`，也未按每个 `siblingSku` 自身的 `mixedGroupId` 和 `unit` 过滤汇总，单款选够混批门槛即在前端误判免起批放行“立即订购”，提交预览被后端 `422 BELOW_MINIMUM` 打回。

---

### 反例 4：同一物理资产通过不同清仓记录（或下架/拒绝后重发、大小写/空白差异等）重复出售或永久锁死

- **核查结论**：**跨批次的大小写/首尾空白重复发布已被拦截；但发现 3 个真实问题：(1) 同一 `TAKE_ALL` 批次内部可通过大小写/空白差异塞入重复资产行（`A-06`）；(2) 初审驳回或盘亏调零后物理资产唯一锁永久无法释放（`A-07`）；(3) 签收后“仅退款”叠加人工调库可导致同一清仓资产重复出售（`A-01`）。**
- **源码证据与逐行推导**：
  1. **跨清仓批次重复发布（已阻断大小写与首尾空白）**：
     - `ListingLifecycleCases.clearance`（`ListingLifecycleCases.java:62-68`）对 `command.merchantId() + ":" + asset.assetRef().strip().toUpperCase(Locale.ROOT)` 计算哈希并写入 `unique_claim`（`claim_namespace = "physicalAsset"`，`owner_id = lot.id()`）。同一商家新建第二个清仓批次使用 `" a-01 "` 与原 `"A-01"` 碰撞，因 `owner_id` 不同抛 `UNIQUE_CLAIM_CONFLICT`（`T010`）。
  2. **漏洞一：同一 `TAKE_ALL` 批次内大小写/空白差异绕过去重（`A-06`）**：
     - `ClearanceLot.AssetLine`（`ClearanceLot.java:20-25`）调用 `Checks.text(assetRef, ...)` 时**丢弃了其 `.strip()` 返回值**；`ClearanceLot` 第 35 行 `assets.stream().map(AssetLine::assetRef).distinct().count() == assets.size()` 按未 strip、区分大小写的原串去重，故 `["A-01", "a-01"]` 或 `["A-01", " A-01 "]` 通过领域构造校验！
     - 随后 `ListingLifecycleCases.clearance` 第 62-68 行在同一批次循环调用 `tx.claim("physicalAsset", sameHash, lot.id())`。查看 `JdbcRepository.claim`（`JdbcRepository.java:59-63`）与 `MemoryUnitOfWork.Tx.claim`（`188-189`）：当 `claim_key` 已存在且 **`existingOwner.equals(owner)`（同为当前 `lot.id()`）时，被视为幂等成功直接 `return` 放行**！导致单个 `TAKE_ALL` 批次成功写入重复物理资产明细。
     - 同类对比：`ListingLifecycleCases.wholesale` 第 167 行 `tx.claim("merchantSku", hash(merchantId + ":" + command.skuCode()), offer.id())` **既未 `.strip()` 也未 `.toUpperCase()`**，允许同店创建 `"SKU-1"`、`"sku-1"`、`" SKU-1 "` 多个近似重复 SKU。
  3. **漏洞二：物理资产与商家货号永久锁死（`A-07`）**：
     - 全仓搜索 `releaseClaim` 仅用于账号注销释放 `login` 与 `wechatOpenId`（`IdentityCases.java:194-196`），**不存在任何释放 `physicalAsset` 或 `merchantSku` 的机制**。
     - 一旦商家创建清仓批次时误选了 `saleMode`（如把 `TAKE_ALL` 选成 `PIECE`）、误填了 `assets` 数量/单位或误选了 `category`，即使被平台审核驳回（`REJECTED`、`sold == 0`），由于 `clearance.revise` 严禁修改 `category`、`saleMode`、`assets`（`ListingLifecycleCases.java:364-366`），且新建批次被 `physicalAsset` 唯一锁拦截，该批真实物理资产在系统内被永久锁死（或迫使商家编造假资产编号绕过监管）。

---

### 反例 5：已审核商品修改关键属性（价格、披露、履约模式、供应商、运费、混批组、阶梯价等）后绕过下架或重新审核

- **核查结论**：**所有内容修改命令均强制进入 `PENDING_REVIEW` 重新审核，不存在修改后仍停留在 `PUBLISHED` 绕过重审的路径；但 `wholesale.reprice` 漏检商家冻结状态（`A-08`），且 `reviewListing` / `resubmitListing` 在重审闭环中漏检类目停用、供应商停用与清仓过期（`A-05`, `A-08`）。**
- **源码证据与逐行推导**：
  1. **重审门禁核查**：
     - `wholesale.reprice`（`ListingLifecycleCases.java:299-315`）：修改 `minOrderQty`、`purchaseStep`、`tiers` 后，`WholesaleOffer` 升版 `v+1`，同事务将 `Listing` 更新为 `state = "PENDING_REVIEW", contentVersion = next.version(), publishedAt = null`。
     - `clearance.revise`（`340, 378-390`）：强制要求 `Listing.state != "PUBLISHED"`（须先下架），修改标题、价格、`negotiable`、`disclosure`、交付方式、运费、到期时间及代发配置后，`ClearanceLot` 升版 `v+1` 并将 `Listing` 置为 `PENDING_REVIEW`。
     - `wholesale.revise`（`416, 437-449`）：强制要求 `Listing.state != "PUBLISHED"`，修改标题、描述、图片、交付方式、运费、规格及代发配置后，`WholesaleOffer` 升版 `v+1` 并将 `Listing` 置为 `PENDING_REVIEW`。
     - `listing.resubmit`（`Listing.java:37-40`）：仅允许 `REJECTED` 或 `SUSPENDED` 转 `PENDING_REVIEW`，无法直跳 `PUBLISHED`。
     - `listing.review`（`ListingLifecycleCases.java:208, 220-222`）：强制校验审核员非该商家成员（`SELF_APPROVAL_FORBIDDEN`）且 `current == expectedContentVersion`（防 TOCTOU 放行篡改内容，`T015`）。
     - `mixedGroupId`、`unit`、`category`、`spuId`、`skuCode`、`saleMode`、`assets` 在创建后无任何修改入口，不可被事后篡改。
  2. **发现的审核/治理缺口（`A-05`, `A-08`）**：
     - `ListingLifecycleCases.reprice`（`298`）未校验 `merchant.state().equals("ACTIVE")`，被平台冻结（`SUSPENDED`）的商家仍可改价并将商品推入平台待审队列。
     - `ListingLifecycleCases.reviewListing`（`210-223`）在 `approve=true` 时未复核 `ClearanceLot.expiresAt`（可把已过期清仓批审核为 `PUBLISHED`）、未复核代发 `Supplier.active()`（可把已停用代发商商品审核为 `PUBLISHED`）、未复核 `Category` 启用态与 `merchant.sell(category)`。

---

### 反例 6：商品下架、清仓批次过期、类目停用、商家冻结或供应商停用后，仍可使用旧议价 `Quotation` 或旧结算预览 `CheckoutQuote` 下单

- **核查结论**：**商品下架、清仓批次过期、商家冻结、供应商停用在 `order.place` 阶段均已阻断；但“受控类目停用后使用旧 `CheckoutQuote` 调用 `order.place`”被完全突破（`A-05`）！且 `QuotationCases.acceptQuote` 未阻断已下架/已过期/版本已变/类目停用/供应商停用的旧议价单确认（`A-08`）。**
- **逐场景真值验证与行号证据**：

| 异常变更事件 | 持旧 `Quotation(ISSUED)` 调 `quotation.accept` | 持旧 `Quotation(ACCEPTED)` 调 `checkout.preview` | 持旧 `CheckoutQuote` 调 `order.place` |
|---|---|---|---|
| **商品下架 (`Listing=SUSPENDED`)** | **未被阻断（`A-08`）**：`QuotationCases.java:84-104` 未读 `Listing` | **已阻断**：`CheckoutCases.java:59` `listing.purchasable()` 抛 `LISTING_NOT_PUBLISHED` | **已阻断**：`CheckoutCases.java:236` 版本校验抛 `CHECKOUT_CHANGED_REPREVIEW` + `246` `listing.purchasable()`（`T023`） |
| **清仓批次过期 (`now >= lot.expiresAt`)** | **未被阻断（`A-08`）**：`acceptQuote` 仅查 `quote.expiresAt`，未查 `lot.expiresAt` | **已阻断**：`CheckoutCases.java:83` 抛 `LISTING_EXPIRED`（`T016`） | **已阻断**：`CheckoutCases.java:102` 预览有效期已截断至 `lot.expiresAt` + `228`/`256` 双重校验抛 `CHECKOUT_QUOTE_EXPIRED` / `LISTING_EXPIRED` |
| **类目停用 (`Category.enabled=false` 或移除场景)** | **未被阻断（`A-05`）**：`QuotationCases` 全文未调 `requireCategory` | **已阻断**：`CheckoutCases.java:82, 124` 调 `requireCategory` 抛 `CATEGORY_NOT_ALLOWED` | **漏洞突破（`A-05`）！** `boundVersions`（`70-163`）未绑定 `Category`，`place`（`222-305`）未调 `requireCategory`，**成功生成正式订单并锁库！** |
| **商家冻结 (`Merchant=SUSPENDED`)** | **已阻断**：`QuotationCases.java:97` 抛 `MERCHANT_NOT_ACTIVE` | **已阻断**：`CheckoutCases.java:67` 抛 `MERCHANT_NOT_ACTIVE` | **已阻断**：`CheckoutCases.java:236` `merchant` 版本冲突 + `238` `MERCHANT_NOT_ACTIVE` |
| **供应商停用 (`Supplier=DISABLED`)** | **未被阻断（`A-08`）**：`QuotationCases` 全文未查 `Supplier` | **已阻断**：`CheckoutCases.java:86-90, 127-131` 抛 `SUPPLIER_DISABLED` | **已阻断**：`CheckoutCases.java:247-252` 实时复查 `supplier.active()` 抛 `SUPPLIER_DISABLED` |
| **Mode-A 关闭板块或卖家类型** | **已阻断**：`QuotationCases.java:94, 98` 抛 `SCENE_NOT_ENABLED` / `SELLER_TYPE_NOT_ENABLED` | **已阻断**：`CheckoutCases.java:65, 68` | **已阻断**：`CheckoutCases.java:227, 239` |

---

### 反例 7：SKU、商品、合作供应商（`supplierId`）、销售方（`merchantId`）之间发生跨租户或非自营错误关联（含停用供应商、切换 `COMPANY_WAREHOUSE` ↔ `SUPPLIER_DROPSHIP` 脏残留）

- **核查结论**：**跨商家租户绑定 `supplierId` 与绑定停用供应商在新建/修订时已阻断；但切换 `COMPANY_WAREHOUSE` ↔ `SUPPLIER_DROPSHIP` 时确实残留脏 `supplierCostCents` 与 `supplierSkuCode`（`A-02`），且审核/重提/公开目录存在停用供应商漏检（`A-08`, `A-09`）。**
- **源码证据与逐行推导**：
  1. **跨租户 `supplierId` 绑定防线（已阻断）**：
     - `ListingLifecycleCases.validateSupplier`（`ListingLifecycleCases.java:455-465`）：当模式为 `SUPPLIER_DROPSHIP` 时，强制校验 `supplier.merchantId().equals(merchantId)`（否则抛 `SUPPLIER_MERCHANT_MISMATCH`）及 `supplier.active()`（否则抛 `SUPPLIER_NOT_ACTIVE`）。`CheckoutCases.preview`（`89, 130`）与 `place`（`250`）再次复核 `supplier.merchantId().equals(merchantId)`。商家 B 绝不可能绑定商家 A 的合作供应商。
  2. **非自营商家（`MERCHANT` / `FACTORY`）配置自有代发供应商（归类为“未确认假设”）**：
     - `Supplier.java:10` 注释定义为“商家（含公司自营）下属的代发/供货供应商档案”，`T121` 亦在 `SellerType.MERCHANT` 主体上验证 `SupplierCases.create`；在首期推荐的 Mode-A（`ALLOWED_SELLER_TYPES=SELF_OPERATED`）下，非自营商家已被全局门禁拦截；若未来开启 C 模式（第三方商家入驻自收），是否允许第三方商家再挂载二级代发供应商在 `docs/product/02-第一阶段试点方案草案.md` 中尚未经老板与法务确认，属**未确认假设**（非当前代码缺陷）。
  3. **切换 `COMPANY_WAREHOUSE` ↔ `SUPPLIER_DROPSHIP` 残留脏数据漏洞（`A-02`，实锤命中！）**：
     - **领域层漏拦**：`ClearanceLot.java:52-56` 与 `WholesaleOffer.java:63-67` 在 `fulfillmentMode == COMPANY_WAREHOUSE` 时仅校验 `require(supplierId.isEmpty(), "WAREHOUSE_SUPPLIER_NOT_ALLOWED")`，**未禁止也未清空 `supplierSkuCode` 和 `supplierCostCents`**（对比 `OrderLine.java:24-27` 已将 `supplierCostCents` 强制置 `null`）。
     - **用例与前端联动污染**：
       - 商家端 `ClearanceLotsPage.tsx:1699-1702` 与 `OffersPage.tsx:4240-4243` 在切回 `COMPANY_WAREHOUSE`（或清空底价输入框）时，计算 `resolvedCostCents = null` 并发送给后端。
       - 后端 `ListingLifecycleCases.reviseClearance`（`352-357`）与 `WholesaleOffer.revise`（`147-148`）均使用三元表达式：`nextSupplierCostCents == null ? supplierCostCents : nextSupplierCostCents`（以及 API 传 `supplierSkuCode: null` 时保留旧 `supplierSkuCode`）！
       - **后果**：商品切为自有仓模式后，聚合快照中依然残留原供应商 A 的 `supplierCostCents`（及 API 调用下的 `supplierSkuCode`）；若日后再次切为 `SUPPLIER_DROPSHIP` 并绑定新供应商 B（不填底价），**供应商 A 的旧采购底价会幽灵般自动挂到供应商 B 名下**，直接污染供应商 B 的代发派单与财务线下对账 CSV！

---

### 反例 8：库存已被预占（`reserved > 0`）或存在在途订单/报价时，商品修改（revise/reprice/履约模式切换）导致预占事实或后续履约派单失效

- **核查结论**：**清仓批次在 `reserved > 0` 时已禁止修订；批发商品在 `reserved > 0` 时允许 `reprice` / `reviseWholesale`，库存预占单 `StockReservation` 本身不失效，但存在“未填底价的在途代发单被后续 `reviseWholesale` 污染派单成本（`A-03`）”及“在途 `ISSUED` 议价单在商品修订后仍可被 `acceptQuote` 误接受（`A-08`）”两项问题。**
- **源码证据与逐行推导**：
  1. **库存预占事实与履约主体快照保护**：
     - **清仓**：`ListingLifecycleCases.reviseClearance`（`341-342`）加排他锁 `tx.getForUpdate(InventoryItem.class, old.id())` 并强制 `require(stock.reserved() == 0, "RESERVED_LOT_CANNOT_CHANGE")`（`T089`），存在未付预占订单时无法修改清仓批次。
     - **批发**：`reprice`（`295`）对 `InventoryItem` 加 `FOR UPDATE` 锁但不修改 `InventoryItem`；`reviseWholesale`（`396-453`）不修改 `InventoryItem`。已下单未付款订单的 `StockReservation` 按 `offer.id()` 锁定数量，付款时 `TransactionalPaymentReservationRepository.confirm`（`22-25`）与取消时 `release`（`27-30`）均按 `offer.id()` 正常核销或释放，不会丢失预占。
     - **履约派单路由**：`OrderLine` 在 `order.place` 时已固化当时的 `fulfillmentMode` 与 `supplierId`；即便付款前商家通过 `wholesale.revise` 将商品从 `SUPPLIER_DROPSHIP(sup_A)` 切为 `COMPANY_WAREHOUSE` 或 `SUPPLIER_DROPSHIP(sup_B)`，买家付款时 `SupplierDispatchSettlement.onPayment`（`18-26`）只读 `order.lines()` 快照中的 `line.fulfillmentMode()` 与 `line.supplierId()`，仍准确为 `sup_A` 生成派单。
  2. **被突破的两个问题**：
     - **派单成本穿透（`A-03`）**：如反例 1 推导，若下单时 `OrderLine.supplierCostCents == null`，付款前商家通过 `wholesale.revise` 切换至 `sup_B` 并设置 `supplierCostCents = 999900L`，付款生成 `sup_A` 的派单时会错误读取修订后 `WholesaleOffer` 上的 `999900L` 成本。
     - **在途议价单未校验版本（`A-08`）**：当清仓批次无预占（`reserved == 0`）但存在已发出的 `Quotation(ISSUED, lotVersion=0)` 时，商家下架并 `reviseClearance` 升至 `lotVersion=1` 后，买家调用 `QuotationCases.acceptQuote`（`84-104`）仍能成功将报价变为 `ACCEPTED`，随后去结算立即因 `QUOTE_SCOPE_MISMATCH` 报错，且小程序端在 `ACCEPTED` 状态无撤回按钮（`A-11`），造成死胡同体验。

---

### 反例 9：整批清仓资产被部分出售/拆分，或按件清仓批次被违规通过 `inventory.adjust` 增减实物库存

- **核查结论**：**交易、发货、收货、售后全链路已严密禁止 `TAKE_ALL` 整批拆分；但 `InventoryItem.adjust` 允许对清仓批次（含 `TAKE_ALL` 与 `PIECE`）执行负向库存扣减（`delta < 0`），导致 `TAKE_ALL` 被一键清零永久锁死、`PIECE` 实物数与披露资产清单不一致（`A-07`）！**
- **源码证据与逐行推导**：
  1. **`TAKE_ALL` 交易与履约防拆分（已保护）**：
     - 创建时：`ClearanceLot.sellableUnits()`（`ClearanceLot.java:84-86`）对 `TAKE_ALL` 返回固定值 `1`，`InventoryItem.onHand` 初始化为 `1`。
     - 预览与下单：`lot.total(units)`（`87-91`）强制 `require(!saleMode.equals("TAKE_ALL") || units == 1, "TAKE_ALL_REQUIRES_ONE_LOT")`（`T012`）。
     - 发货、收货、售后：由于 `OrderLine.quantity == 1` 且 `Checks.qty` 要求正整数 `>= 1`，`TradeOrder.ship`、`Shipment.receive`、`AfterSalesCases.open` 的合法非零数量只能是 `1`，物理上杜绝了部分购买、部分发货或部分退货。
  2. **违规调库漏洞（`A-07`）**：
     - 查看 `InventoryItem.adjust(int delta)`（`InventoryItem.java:44-57`）：
       ```java
       if (!replenishable) {
           if (delta > 0) {
               require(delta <= refundRestockQuota, "CLEARANCE_CANNOT_REPLENISH");
               ...
           }
           int updated = Math.addExact(onHand, delta);
           require(updated >= reserved, "CANNOT_REMOVE_RESERVED_STOCK");
           return new InventoryItem(id, version + 1, merchantId, updated, reserved, sold, false, refundRestockQuota);
       }
       ```
     - 正向增加（`delta > 0`）：无退货配额时被 `CLEARANCE_CANNOT_REPLENISH` 拦截（`T084`）。
     - **负向扣减（`delta < 0`）完全放开**（且管理端 `InventoryPage.tsx:101-151` 直接向清仓商品开放了“核减库存”弹窗！）：
       - **对 `TAKE_ALL` 批次**：调用 `inventory.adjust(lotId, v, -1, "盘点")` 直接将 `onHand` 从 `1` 减为 `0`（`sold=0, refundRestockQuota=0`）。此后既无法调 `+1` 恢复，也无法重新发布同批 `physicalAsset`，整批清仓资产永久报废锁死！
       - **对 `PIECE` 批次**：初始披露 `assets = [10 台冷柜]`，调用 `inventory.adjust(lotId, v, -6, "线下转售")` 后，可售数变为 `4`，但 `ClearanceLot.assets[0].quantity` 仍公开展示为 `10 台` 且不触发下架重审，同时若误操作核减过多则永远无法调回！

---

### 反例 10：退款/退货后错误恢复已经损坏或不应再次销售的清仓/批发资产

- **核查结论**：**退款确认本身不自动加 `onHand`，但发现高危业务不变量冲突（`A-01`）：已发货/已签收的“仅退款（`REFUND_ONLY`，实物已破损报废或留在买家处未退回）”仍无条件发放 `refundRestockQuota`；且清仓批次在退货/退款后通过 `inventory.adjust(+qty)` 调回库存时，无需重新质检审核即直接恢复 `PUBLISHED` 公开在售，并抹除 `sold` 计数绕过 `LOT_ALREADY_SOLD`！**
- **源码证据与逐行推导**：
  1. **代码注释与实际实现的背离**：
     - `AfterSalesCases.java:426` 注释写着：“*已出库并签收的退货/破损退款不自动恢复库存，返仓再售须经独立质检上架流程；未出库或未核销自提退款已原位还原在库可售数*”。
     - 但同文件第 368-381 行实际执行的是：
       ```java
       var confirmedQuantities = after.allocation().quantities();
       var quotaByStockId = RefundFulfillmentAllocation.returnAllowanceByStock(order, confirmedQuantities);
       ...
       for (var quotaEntry : quotaByStockId.entrySet()) {
           var stock = tx.getForUpdate(InventoryItem.class, quotaEntry.getKey());
           tx.save(stock.recordRefundAllowance(quotaEntry.getValue()), stock.version());
       }
       ```
  2. **三条真实失真链路**：
     - **链路 A（实物未退回却允许“无中生有”再卖一次）**：买家购买 `TAKE_ALL` 清仓冷柜（或按件清仓/批发品），商家发货且买家已确认签收（`received = 1`）。因冷柜压缩机报废或双方协商免退货全额赔偿，买家发起 **`REFUND_ONLY`（仅退款）** 获批并完成财务退款确认。此时冷柜实物仍在买家手中（或已报废），但 `returnAllowanceByStock` 未检查 `after.type()` 与实际未发货量 `fulfillment.unshippedByLine()`，仍给 `InventoryItem` 增加了 `refundRestockQuota = 1`！仓库人员在 `InventoryPage.tsx` 点击“增加库存 +1”，`InventoryItem.adjust(+1)` 校验通过，`onHand` 变回 `1`，**仍在买家 A 手里的唯一清仓冷柜在商城重新变为“现货可售”并卖给买家 B**！
     - **链路 B（退回清仓品绕过下架、披露更新与平台复审直接上架）**：即便走 `RETURN_REFUND` 退回残次清仓整批货，因订单成交与退货全过程从未下架 `Listing`（`Listing.state` 仍为 `PUBLISHED`），具备 `merchant.inventory.adjust` 权限的库管员一旦执行 `inventory.adjust(+1)`，`catalog_projection.available_qty` 立即变为 `1` 对外开售——完全绕过了 PRD `R-T14` 与 `R-C07` 要求的“更新成色瑕疵披露 + 平台审核员独立重审”！同时 `InventoryItem.adjust(+1)` 执行 `sold - delta`（`InventoryItem.java:51`）将 `sold` 从 `1` 清零为 `0`，连带击穿了 `reviseClearance` 中 `require(!old.saleMode().equals("TAKE_ALL") || stock.sold() == 0, "LOT_ALREADY_SOLD")` 的已售整批禁改约束。
     - **链路 C（批发常规补货静默冲减 `sold` 与退货配额）**：批发商品（`replenishable=true`）发生破损退款产生 `refundRestockQuota = 2`（实物报废未入库）；后续工厂新到货 100 件执行 `inventory.adjust(+100)` 时，`InventoryItem.java:61-63` 自动将其中 2 件算作消耗 `refundRestockQuota` 并把历史累计 `sold` 倒扣 2 件，混淆了“新批次补货”与“退货良品返仓”。

---

---

## 二、专项 B：采购车、报价、订单与计价四阶段矩阵及 10 项核心验证

### 2.1 四阶段与双端一致性追踪矩阵

下表横向对比同一业务不变量在 **加购（`CartCases`）→ 进货车查询（`cartView`）→ 结算预览（`preview`）→ 正式下单（`place`）→ 双端前端（PC / 小程序）** 的实施状态：

| 规则维度 | 加购 (`CartCases`) | 进货车读模型 (`cartView`) | 结算预览 (`CheckoutCases.preview`) | 正式下单 (`CheckoutCases.place`) | PC 商城 (`admin-web`) | 微信小程序 (`mini-program`) | 五态分类与审计结论 |
|---|---|---|---|---|---|---|---|
| **清仓禁入车 / 仅单批次直购** | 拦截 `CLEARANCE_DIRECT_BUY_ONLY`（含 `qty=0` 与取消勾选分支） | 仅按 `WholesaleOffer` 渲染 | `ONE_CLEARANCE_LOT_PER_ORDER`；`TAKE_ALL` 强制 `qty=1` | 校验 `ClearanceLot.total(qty)` | 清仓页无加车按钮，直购入 `CheckoutModal` | 清仓详情无加车按钮，直购入 `checkout` | **已实现**（闭环一致） |
| **单商家 × 单板块隔离** | 允许跨商家存放批发采购意图 | 按 `merchantId` 聚合为独立 `merchantGroups` | 强制 `ONE_MERCHANT_PER_ORDER` + `ONE_SCENE_PER_ORDER` | 继承 `CheckoutQuote` 单商家单板块 | 按店铺卡片独立点击“去结算” | 按店铺卡片独立点击“去结算” | **已实现**（闭环一致） |
| **起批量 `minOrderQty`、步进 `purchaseStep` 与同店混批 `MixedBatchPolicy`** | `waiveSkuMinimum=true` 时无条件按 `q % step == 0` 校验（**拒绝 `min % step != 0` 下的合法独立起批数**） | `waive` 判断 `selectedCount>=2`，但 **`mixedProgress.satisfied` 单款达量即标绿** | `MixedBatchPolicy.validate` 严格要求 `offers.size()>=2` 才豁免起批 | 绑定 `wholesale` 与 `mixed` 版本号复核 | 多规格矩阵**漏判 `entries.length>=2`**；单品详情禁低于 MOQ 加车；二次加购发 `delta=min` | 详情页禁低于 MOQ 加车；二次加购发 `delta=min`；**进货车将 `waiveSkuMinimum` 扩散至整店非混批行** | **部分实现**（见缺陷 `B-02`、`B-07`、`B-12`） |
| **进货车容量上限（100 项）与单笔订单行数上限（50 行）** | `Cart` 构造器与 `batchCart` 限制 `<=100` 项 | **未校验单店已勾选行数 `<=50`**，`51..100` 款仍返回 `canCheckout=true` | 强制 `selections.size() <= 50` (`INVALID_SELECTIONS`) | `TradeOrder` 强制 `lines.size() <= 50` | 未限制单店勾选超过 50 款 | 未限制单店勾选超过 50 款，报错文案误导为“请先选择商品” | **部分实现**（见缺陷 `B-04`） |
| **`SUPPLIER_DROPSHIP` 与 `PICKUP` 组合冲突核查** | 不涉及交付方式 | 不涉及交付方式 | 逐行校验 `deliveryMethods().contains(method)`，含任一代发行选 `PICKUP` 必拒 `DELIVERY_NOT_SUPPORTED` | 固化 `Delivery` 与行级 `FulfillmentMode`；发货层 `FulfillmentCases:69,246` 二次拦截 | `canPickup = details.every(supportsPickup)` 自动隐藏自提 Tab | 全部商品均支持 `PICKUP` 才展示门店自提选项 | **已实现**（领域构造器 `ClearanceLot:51`/`WholesaleOffer:62` + 预览交集 + 履约双检 + 双端隐藏，**四层严密闭环无冲突**） |
| **门店自提点 `PickupPoint` 归属、启用态与回退逻辑** | 不涉及 | 不涉及 | 指定 `pointId` 时校验归属与 `enabled` 并绑版本；**未指定且无网点时客户端非空 `address` 可覆盖 `Storefront.pickupAddress`** | 仅当 `pickupPointId` 非空时复核网点；**`pickupPointId` 为空时未复核期间是否新启用了 `PickupPoint`** | 有自提点强制单选，无自提点传 `shop.pickupAddress \|\| "到店自提"` | 有自提点单选，无自提点传 `shopPickupAddress \|\| address \|\| "到店自提"` | **部分实现**（见缺陷 `B-03`） |
| **代发供应商 `Supplier` 启用态** | **未校验**（停用供应商商品仍可加购） | **未校验**（仍返回 `statusCode="OK"`, `canCheckout=true`） | 校验 `supplier.active()`，但抛 `SUPPLIER_DISABLED` 被映射为 **HTTP 403** | 校验 `supplier.active()`（无锁读取） | 结算报错通用兜底文案 | 403 触发 `authState="FORBIDDEN"`，整页误报“当前账号暂无此权限” | **部分实现**（见缺陷 `B-04`） |
| **受控类目字典 `Category` 启用态与板块授权** | **仅验 `merchant.sell`，未调 `requireCategory`** | **未调 `categoryAllowed`** | 调用 `requireCategory(tx, category, scene)`，但**未写入 `boundVersions`** | **未调 `requireCategory` 且无版本绑定** | 目录过滤已下线类目 | 目录过滤已下线类目 | **部分实现**（见缺陷 `B-03`） |
| **买家账号状态 / 自买自卖 / 自审回避** | `lockActiveUser` 强校验 `enabled` | `user(tx, actor)` 强校验 `enabled` | `lockActiveUser`；允许员工/店主买本店商品（对齐 `T157`） | `lockActiveUser`；售后/水单/开票已拦自审，但 **`QuotationCases.issueQuote` 漏拦自报自买** | 正常 | 正常 | **部分实现**（见缺陷 `B-01`） |
| **变价二次确认与 `CheckoutQuote` 5 分钟有效期** | 保存 `seenVersion`，改价后 `cartView` 标 `versionChanged` | 实时按最新阶梯价计算 | 生成新 `CheckoutQuote`（5 分钟 TTL）与 `boundVersions` | 过期返 `CHECKOUT_QUOTE_EXPIRED`；改价/下架返 `CHECKOUT_CHANGED_REPREVIEW`（409） | `CheckoutModal` 自动重算并对比 `prevShown`，变价展示 `priceDiffNotice` 需再次点击“确认新价并提交” | `checkout/index.js` 捕获过期/改价自动重算并弹 `priceDiffNotice` 二次确认；**但 `p.explain` 拼写错误丢失计价说明** | **部分实现**（服务端与二次确认机制已闭环，小程序展示见缺陷 `B-10`） |
| **进货车原子扣减 (`fromCart=true`)** | 独立乐观锁 CAS | 实时读取扣减后余量 | 记录 `quote.fromCart` 布尔快照 | 同一事务 `findForUpdate(Cart)` 按 `listingId` 扣减成交量，并发调增保留正差额，直购不触碰车 | 下单成功后调用 `refreshCart()` 同步 | 下单成功后刷新 `/api/cart` 同步角标 | **已实现**（`T148` 验证闭环；仅当非标准 `Listing.id != Offer.id` 时见 `B-12`） |

---

### 2.2 十项核心验证逐条源码推导

### 验证 1：下单必须 100% 使用服务端权威价格，客户端任何字段能否影响单价、运费或总额？
- **源码推导**：
  1. **严格编解码边界**：`RecordJsonCodec.convertType`（`RecordJsonCodec.java:263-268`）在非快照模式（`snapshotMode=false`）下遍历 JSON 键，任何不在目标 Record 组件中的字段（如客户端伪造 `"price"`、`"unitPriceCents"`、`"freightCents"`、`"totalCents"`）立即抛出 `BusinessException("UNKNOWN_FIELD_" + key)`（HTTP 422，`T004` 覆盖）；第 `56-58` 与 `229-240` 行拒绝浮点数与小数截断（`JSON_INTEGER_REQUIRED`）。
  2. **请求载荷零价格字段**：
     - `CartChange(listingId, quantity, expectedVersion, selected)` 与 `CartBatchChange(items, expectedVersion)` 仅含商品 ID、整数数量/增量与勾选布尔值；
     - `PreviewRequestDTO(selections, delivery, pickupPointId, fromCart)` 中 `Selection(listingId, quantity, quotationId)` 仅传标识与数量；
     - `PlaceOrder(checkoutQuoteId)` 仅传服务端已持久化的 `checkoutQuoteId`。
  3. **权威计价源**：
     - 清仓无议价取 `ClearanceLot.total(quantity)`（`CheckoutCases.java:91`）；有议价取经 `Quotation.validate` 校验归属、批次版本、销售模式、数量及 `ACCEPTED` 状态的 `quotation.goodsTotalCents()`（`CheckoutCases.java:94-97`）；
     - 批发取 `WholesaleOffer.unitPrice(quantity, skuMinimumWaived)` 阶梯单价乘数量（`CheckoutCases.java:153-154`）；
     - 运费取商品聚合上的 `deliveryFeeCents` 经 `CheckoutFreight.totalCents(resolvedDelivery.method())` 计算（`CheckoutCases.java:112, 161, 211`），当选 `PICKUP` 时必先通过 `lot/offer.deliveryMethods().contains(PICKUP)` 校验后方免运费。
- **反例构造与边界发现**：
  - 外部普通买家**绝对无法**通过篡改任何请求字段影响单价、运费或总额。
  - **内部越权边界（见 `B-01`）**：若攻击者本身是拥有某店铺 `merchant.quote.reply` 权限的内部店员/运营，`QuotationCases.issueQuote`（`QuotationCases.java:53-82`）未校验 `!merchantOperator.userId().equals(quote.ownerId())`，可对本人发起的清仓询价单签发 `goodsCents=1`（¥0.01）报价并自行成交。
  - **交付地址权威性瑕疵（见 `B-03`）**：当商家无 `PickupPoint` 时，`CheckoutCases.java:199-203` 优先读取客户端传入的非空 `command.delivery().address()` 而非商家配置的 `Storefront.pickupAddress`（不影响金额，但可篡改自提地址快照）。
- **判定结论**：**外部客户端价格防篡改 100% 成立**；内部议价自审缺口与自提回退地址优先级列为 `B-01`、`B-03`。

---

### 验证 2：商品金额、运费（同 SPU 多 SKU 取最大固定运费、跨 SPU 累加、自提免运费）、议价金额和订单实付金额是否严格守恒？
- **源码推导**：
  1. **行金额计算**：
     - 清仓 `TAKE_ALL`：`ClearanceLot.total`（`ClearanceLot.java:87-91`）强制 `units == 1`，返回 `unitOrLotPriceCents * 1`，绝不按 `assets` 明细件数倍乘（`T012`）。
     - 清仓 `PIECE`：`new Money(unitOrLotPriceCents).multiply(units).cents()` = `Math.multiplyExact(unitOrLotPriceCents, units)`。
     - 清仓 `Quotation`：`goodsTotalCents = quotation.goodsTotalCents()`（不含运费的商品总价，运费仍按 `lot.deliveryFeeCents()` 叠加或自提归零，`CheckoutCases.java:97, 112`）。
     - 批发 SKU：`unitPriceCents = offer.unitPrice(quantity, skuMinimumWaived)`，`goodsCents = new Money(unitPriceCents).multiply(quantity).cents()`（`CheckoutCases.java:153-154`）。
  2. **运费聚合规则**：
     - `CheckoutFreight`（`CheckoutFreight.java:8-20`）以 `spuId`（清仓为 `lot.id()`）为键执行 `feeCentsByProductId.merge(productId, deliveryFeeCents, Math::max)`：同 `spuId` 多规格无论顺序如何均只取最高一档固定运费；不同 `spuId` 通过 `reduce(0, Math::addExact)` 精确累加；`method == DeliveryMethod.PICKUP` 时恒返回 `0`（`CheckoutPricingRulesTest:11-19`）。
  3. **订单与支付总额守恒**：
     - `CheckoutCases.java:210-214`：`goodsTotalCents = sum(OrderLine::goodsCents)`，`totalCents = Math.addExact(goodsTotalCents, freightCents)`。
     - `TradeOrder` 紧凑构造器（`TradeOrder.java:22-24`）二次强断言 `sum(lines.goodsCents) == goodsCents` 且 `goodsCents + freightCents == totalCents`。
     - `PaymentCases.create`（`PaymentCases.java:60`）以 `order.totalCents()` 创建 `PaymentOrder`，`PaymentCases.applyFact` 与 `WechatPaymentCases.validate` 严格校验实收金额 `== payment.amountCents() == order.totalCents()`。
- **判定结论**：**100% 严格守恒**（仅小程序结算页展示层因字段名拼写错误及原挂牌价展示导致视觉误导，不影响真实金额，见 `B-10`）。

---

### 验证 3：是否可能出现 0 元/负金额、`int`/`long` 乘法或累加溢出、错误精度或初始化 `RefundBudget` 金额不一致？
- **源码推导**：
  1. **正数与非负门禁**：
     - `Checks.qty`（`Checks.java:11-13`）强制 `1 <= value <= 1_000_000`；`Checks.amount`（`Checks.java:15-17`）强制 `0 <= value <= 9_000_000_000_000L`（900 亿元）。
     - `WholesaleOffer.Tier`（`WholesaleOffer.java:20`）、`ClearanceLot`（`ClearanceLot.java:38`）、`Quotation.issue`（`Quotation.java:19`）、`OrderLine`（`OrderLine.java:15`）全部强制 `> 0`（`PRICE_MUST_BE_POSITIVE`）；`TradeOrder` 至少 1 行且运费 `>= 0`，因此 **绝不可能产生 0 元或负金额订单**。
  2. **精度与 `RefundBudget` 初始化/分摊**：
     - 全链路纯整数分运算，无 `double`/`float`/`BigDecimal` 浮点舍入误差。
     - 下单初始化 `RefundBudget.empty()`（`CheckoutCases.java:278`，`RefundBudget.java:54-56`），`held() == 0`、`refunded() == 0`，满足 `TradeOrder.java:37` `held() + refunded() <= totalCents`。
     - 非整除清仓议价行（如 3 件共 100 分）在 `RefundBudget.reserve`（`RefundBudget.java:73-85`）中强制串行售后（`currentHeldQty == 0`），并在最后一笔退清剩余数量时以 `moneyRemaining` 结清尾差（`33 + 67 = 100`，`T078`）。
  3. **乘法与累加溢出反例验证（发现 `B-09`）**：
     - 单行 `Money.multiply`：`9_000_000_000_000L * 1_000_000 = 9e18 < Long.MAX_VALUE (9.223e18)`，随后触发 `Checks.amount` 返回受控 `422 INVALID_AMOUNT`。
     - **反例 A（`CheckoutQuote` 漏调 `Checks.amount`）**：2 行各 `5_000_000_000_000L`（单行合法），`CheckoutCases.preview:212-216` 生成 `totalCents = 10_000_000_000_000L` 的 `CheckoutQuote` 返回 `200 OK`；但 `order.place` 构造 `TradeOrder`（`TradeOrder.java:25`）时触发 `Checks.amount(totalCents)` 抛 `INVALID_AMOUNT`，前后契约不一致。
     - **反例 B（`ArithmeticException` 未转 422 导致 HTTP 500）**：在 `MixedBatchPolicy.validate`（`MixedBatchPolicy.java:34`）与 `CatalogQueryService.cartView`（`CatalogQueryService.java:362, 464`）中，两行 `5e12 * 1e6 = 5e18` 相加触发 `Math.addExact(5e18, 5e18)` 抛出 `ArithmeticException`，未被转换为 `BusinessException("INVALID_AMOUNT")`，直接被 `ApiRouter.java:697` 捕获返回 `500 INTERNAL_ERROR`。
- **判定结论**：0 元/负金额与精度/退款预算完全安全；极端大额边界存在预览/下单校验不对称及溢出返 `500` 缺陷（见 `B-09`）。

---

### 验证 4：多行商品（或批量加购多行）中任意一行失败时，数据库事务、库存预占、`unique_claim`、进货车是否 100% 原子回滚无半成功？
- **源码推导**：
  1. `JdbcUnitOfWork.transact`（`JdbcUnitOfWork.java:50-79`）在同一 JDBC `Connection` 上设置 `autoCommit = false`，所有 `aggregate_snapshot` 读写、`unique_claim` 插入、`catalog_projection` 同步、`CommandReceipt`、`AuditEntry`、`OutboxEvent` 均共享同一物理事务；捕获任何 `RuntimeException | Error` 时立即执行 `connection.rollback()`。
  2. `CartCases.batchCart`（`CartCases.java:115-183`）先在内存 `working` Map 中完成全部项校验与合并，最后才调用一次 `tx.save(next, oldVersion)`；任一项抛异常则无任何写入并回滚（`T147`）。
  3. `CheckoutCases.place`（`CheckoutCases.java:241-303`）即便第 1 个 SKU 已执行 `tx.claim("checkoutQuote")` 与 `inventory.reserve`（`UPDATE aggregate_snapshot` + `catalog_projection`），只要第 2 个 SKU 抛出 `OUT_OF_STOCK` / `LISTING_NOT_PUBLISHED` / `CHECKOUT_CHANGED_REPREVIEW` / `QUOTE_EXPIRED_OR_UNAVAILABLE`，整个 JDBC 事务原子回滚，第 1 个 SKU 的 `reserved`、`checkoutQuote` 唯一认领、进货车、`CommandReceipt` 与 `OutboxEvent` 全部恢复原状（已由真实 MySQL 用例 `M019` 与内存用例 `T037` 验证）。
- **判定结论**：**100% 原子回滚，绝无半成功状态**。

---

### 验证 5：同一 `CheckoutQuote` 或同一 `Quotation` 能否通过并发请求生成多笔订单？`unique_claim` 的命名空间与键是什么？订单取消后原 `Quotation` 是作废还是可重用，是否符合契约？
- **源码推导**：
  1. **`unique_claim` 命名空间与键**（表主键 `PRIMARY KEY (claim_namespace, claim_key)`）：
     - 结算预览单单次消费锁：`claim_namespace = "checkoutQuote"`，`claim_key = quote.id()`，`owner_id = orderId`（每次执行新生成的 `ord_<uuid>`，`CheckoutCases.java:240-241`）。
     - 清仓议价单单次消费锁：`claim_namespace = "quotationUse"`，`claim_key = quotation.id()`，`owner_id = orderId`（`CheckoutCases.java:269`）。
  2. **并发防重推导**：
     - 同一 `CheckoutQuote` 仅归属单一 `ownerId`（买家本人），并发不同幂等键请求首先在 `CheckoutCases.place:225` 的 `lockActiveUser`（`UserAccount FOR UPDATE`）处串行化；其次在第 `241` 行通过 `unique_claim("checkoutQuote", quote.id())` 主键唯一约束拦截，落败方获 `409 UNIQUE_CLAIM_CONFLICT`（`T036`、`M015`）。
     - 同一 `Quotation` 即使先通过多次 `checkout.preview` 生成了多个不同的 `CheckoutQuote`（`quote_1`, `quote_2`），并发 `order.place` 时既受 `UserAccount FOR UPDATE` 串行化，又受 `tx.getForUpdate(Quotation.class, ...)` + `state == "ACCEPTED"` 校验 + `unique_claim("quotationUse", quotation.id())` + `Quotation` 版本 CAS 四重保护，绝不可能生成两笔订单（`T021`）。
  3. **取消/超时关单后的 `Quotation` 状态**：
     - `PaymentCases.cancelAndRelease`（`PaymentCases.java:337-347`）仅释放 `StockReservation` 与 `InventoryItem` 并将订单置为 `CANCELLED`，**不释放** `quotationUse` claim，也**不回退** `Quotation` 的 `CONSUMED` 状态。
     - 该行为严格符合 `SDD-003` 第 4 节“一次报价只消费一次”契约。
- **判定结论**：**并发防重 100% 严密，取消后原议价单作废符合契约**。

---

### 验证 6：同一幂等键重复提交（含并发同键提交、事务异常后回查重放）是否绝不重复锁库存、创建订单或重复扣减进货车？
- **源码推导**：
  1. **回执标识**：`CaseSupport.receiptIdentity`（`CaseSupport.java:163-167`）计算 `receipt.id = SHA-256(actor.userId + "\n" + command + "\n" + key)`，以 `CommandReceipt` 聚合类型存入 `aggregate_snapshot`（主键 `('CommandReceipt', receipt.id)`）。
  2. **顺序重放**：`CaseSupport.write`（`CaseSupport.java:137-139`）在事务开头先查 `tx.find(CommandReceipt.class, receipt.id())`，命中则经 `authorizedReplay` 复核当前用户启用态与权限 `guard` 后直接反序列化返回原聚合结果，不执行 `action`。
  3. **并发同键提交（含 `order.place` 与无 `expectedVersion` 的 `cart.batchChange(delta)`）**：
     - 两并发线程 T1、T2 同时在事务初读到 `CommandReceipt` 为空后进入 `action`，在首把锁 `lockActiveUser(tx, buyer)` 处串行化；
     - T1 完成业务写入并插入 `CommandReceipt(receipt.id)` 提交；
     - T2 唤醒后：对 `order.place` 在 `tx.claim("checkoutQuote")` 处触发 `UNIQUE_CLAIM_CONFLICT` 回滚；对 `cart.batchChange(expectedVersion=null)` / `checkout.preview` / `quotation.request`，即便业务体计算了新状态，在 `executeAndRecord`（`CaseSupport.java:185`）插入同主键 `CommandReceipt` 时必触发 MySQL 主键冲突（SQLState `23000` → `DATABASE_CONSTRAINT_CONFLICT`），**T2 整个事务（含第二次库存预占或第二次 `delta` 累加）100% 回滚**；
     - 随后 `CaseSupport.write` catch 块（`CaseSupport.java:147-158`）见 `mayRecover[0] == true`，开启只读回查读取 T1 已提交的 `CommandReceipt`，经 `authorizedReplay` 校验后平顺返回 T1 的原结果（HTTP 200，已由真实 MySQL 8 线程并发用例 `M013` 验证）。
  4. **事务失败后同键重试**：若首次执行因 `OUT_OF_STOCK` 等异常回滚，未写入 `CommandReceipt`，补货后客户端使用同一 `Idempotency-Key` 重试可正常成单一次（`M019` 第 `157-170` 行实证）。
- **判定结论**：**100% 幂等安全，无重复锁库、重复建单或 `delta` 翻倍扣/加车风险**。

---

### 验证 7：同一幂等键携带不同请求体（哪怕细微差异）是否严格返回 409？
- **源码推导**：
  1. `CaseSupport.receiptIdentity`（`CaseSupport.java:165`）通过 `security.hash(codec.encode(payload))` 计算请求体指纹：
     - `RecordJsonCodec.write`（`RecordJsonCodec.java:61-109`）对所有 Record 组件与 Map 键按 `TreeMap` 字典序规范化输出，保留 List 顺序、精确整数值、布尔值与字符串内容。
     - 哪怕修改 `checkoutQuoteId` 1 个字符、调整 `selections` 顺序、改变 `quantity`/`selected`/`expectedVersion`/`fromCart` 任一字段，规范化 JSON 串与 SHA-256 指纹必然不同。
  2. `CaseSupport.replayReceipt`（`CaseSupport.java:205`）执行 `require(prior.fingerprint().equals(fingerprint), "IDEMPOTENCY_CONFLICT")`，`ApiRouter.status`（`ApiRouter.java:927`）将 `IDEMPOTENCY_CONFLICT` 严格映射为 **HTTP `409`**（`T035`、`M013` 覆盖）。
  3. **细微前置归一化说明（符合设计契约）**：
     - 对 `checkout.preview`，`CommandRequestMapper.from` 在进入 `CaseSupport.write` 前先构造领域值对象 `Delivery`（`Delivery.java:19-30`），对收货人/电话/地址做首尾空白 `.strip()` 并将空白可选自提字段归一化为 `""`；若第二请求本身违反 DTO/值对象基本格式（如未知 JSON 字段或 `SHIP` 携带 `pickupPointId`），会在反序列化层先返回 `400`/`422`；若第二请求指向无权访问的他人的资源，在 `guard.accept(tx)` 先返回 `404 NOT_FOUND`（遵循 `SDD-006`“404 隐去无权资源、权限撤销优先于回执复用”）。除上述合法前置语法/鉴权拦截与首尾空格归一化外，任何有效业务参数差异 **100% 严格返回 409 `IDEMPOTENCY_CONFLICT`**。
- **判定结论**：**满足契约要求，同键异体严格返回 409**。

---

### 验证 8：不同幂等键同时操作同一报价、同一进货车或同一订单时，数据库锁顺序与唯一约束能否保证业务唯一性且不死锁？
- **源码推导（全路径行锁拓扑验证）**：
  1. **同买家路径全局首锁不变量**（`T167` 验证）：
     - `cart.change` / `cart.batchChange`: `UserAccount(buyer)` → `Cart(buyer)`
     - `checkout.preview`: `UserAccount(buyer)`
     - `order.place`: `UserAccount(buyer)` → `unique_claim(checkoutQuote)` → `InventoryItem(stockId ASC)` → `[Quotation]` → `[Cart(buyer)]`
     - `order.cancel`: `UserAccount(buyer)` → `TradeOrder(orderId)` → `PaymentOrder(pay_orderId)` → `[StockReservation(orderId)]` → `[InventoryItem(stockId ASC)]`
     - 因为同一买家的所有写操作 **第 1 把 `FOR UPDATE` 行锁恒为 `UserAccount:<buyerId>`**，同买家的并发改车与 `fromCart=true` 下单、并发双键取消同一订单、并发双键消费同一报价全部在首锁串行化，绝不会形成 `Cart <-> InventoryItem` 循环等待。
  2. **跨买家并发抢同一批多规格库存**：
     - `CheckoutCases.place`（`CheckoutCases.java:244`）与库存释放/确认 `TransactionalPaymentReservationRepository.moveItems`（`TransactionalPaymentReservationRepository.java:35`，基于 `StockReservation` 的 `TreeMap`）**全部严格按 `stockId` 字典序升序获取 `InventoryItem` 行锁**，消除跨订单多行锁 `AB-BA` 死锁。
  3. **买家取消 vs 系统定时过期 vs 渠道核销/关单**：
     - `PaymentCases.cancel`、`ReliabilityJobs.expire`、`PaymentCases.confirmUnpaid`、`WechatPaymentCases.closeVerified`、`PaymentCases.applyFact` 对订单域均遵循 **`TradeOrder(orderId) -> PaymentOrder(pay_orderId) -> StockReservation(orderId) -> InventoryItem(stockId ASC)`** 严格单向锁序，且重复取消/过期通过状态机守卫幂等退出，绝不二次释放库存。
  4. **数据库级兜底重试**：`JdbcUnitOfWork.transact`（`JdbcUnitOfWork.java:66-75`）对 MySQL `1213` 死锁提供最多 3 次退避重试。
- **判定结论**：**锁序拓扑严格有向无环（DAG）且配合 `unique_claim` 唯一约束，保证业务唯一性与零死锁**。

---

### 验证 9：价格修改、`MixedBatchPolicy` 修改/新增/删除、库存修改、商品下架、自提点停用、代发商停用与 `order.place` 并发时，是否有漏锁或读取旧快照导致违规成单？
逐项核查 `preview -> place` 间隔期变更及 `place` 事务执行期并发变更：

| 并发变更场景 | `preview` 后、`place` 前已提交变更 | 与 `place` 事务执行期并发提交（MySQL `READ_COMMITTED`） | 审计结论 |
|---|---|---|---|
| **1. 批发改价 `wholesale.reprice` / 修订 `wholesale.revise` / 清仓修订 `clearance.revise`** | `Offer`/`Lot` 与 `Listing` 版本递增，触发 `CHECKOUT_CHANGED_REPREVIEW` (409) | `reprice`（`ListingLifecycleCases:295`）与 `reviseClearance`（`:341`）均先锁 `InventoryItem FOR UPDATE`，与 `place` 严格互斥；`reviseWholesale` 要求先下架 | `reprice`/`reviseClearance` 严密；但下架本身见第 4 项 `B-05` |
| **2. `MixedBatchPolicy` 修改 / 新增 / 删除** | ① 现有代码**无修改/删除/停用 `MixedBatchPolicy` 的命令**（见 `B-12`）；② 混批并非全店隐式生效，而是由 `WholesaleOffer.mixedGroupId` 显式绑定：若 `preview` 时未绑定混批组，商家后续新建 `MixedBatchPolicy` 不会自动关联到已发布旧 `WholesaleOffer`（且改绑需改 `Offer` 版本，会被 `boundVersions` 拦截）；若已绑定则 `"mixed:" + id` 在 `boundVersions` 中双检 | 同左（不可变且绑定版本） | **无“新增混批漏检”漏洞**；但策略缺少停用/编辑闭环列为 `B-12` |
| **3. 库存盘点扣减 `inventory.adjust` 或其他买家抢空库存** | `place` 锁 `InventoryItem` 后调 `reserve` 抛 `OUT_OF_STOCK` (409) | `InventoryCases.stock`（`InventoryCases:32`）与 `place`（`CheckoutCases:245`）均对同一 `InventoryItem` 加 `FOR UPDATE` 行锁，100% 串行化 | **严密无漏洞**（`M006`、`M019`） |
| **4. 商品下架 `listing.suspend`** | `Listing.version` 递增且 `state="SUSPENDED"`，`place` 拦截 (409) | **`suspendListing`（`ListingLifecycleCases:250`）未锁 `InventoryItem FOR UPDATE`！** 若 T1 (`place`) 已完成第 `274` 行无锁读、尚未 `COMMIT` 时，T2 (`suspendListing`) 更新 `Listing` 并先 `COMMIT`，T1 仍会成功锁库成单 | **存在并发 TOCTOU 漏锁缺陷（见 `B-05`）** |
| **5. 自提点 `PickupPoint` 修改 / 停用 / 新增** | ① 若 `preview` 选了具体 `pointId`：修改或停用会递增 `PickupPoint.version`，被 `place:231-236` 拦截；② **若 `preview` 时无可用自提点（`pickupPointId=""`），随后商家新建/启用了 `PickupPoint`**：`place:229` 因 `pickupPointId.isBlank()` **完全跳过自提点复核**，漏检 `PICKUP_POINT_REQUIRED`！ | 针对热点行设计（`M012`/`T167` 禁止买家锁商家级聚合），`PickupPoint` 为无锁快照读，第 `274` 行至 `commit` 间有极窄微秒级无锁窗口；但新增自提点漏检属确定性逻辑缺口 | **存在 `pickupPointId=""` 分支新增网点漏检缺陷（见 `B-03`）** |
| **6. 代发供应商 `Supplier` 停用** | `place:247-252` 重新查询 `Supplier` 校验 `supplier.active()`，停用则拦截（但误返 HTTP 403，见 `B-04`） | `Supplier` 为无锁快照读（同商家热点权衡） | `preview -> place` 间停用可拦截；错误码映射见 `B-04` |
| **7. 受控类目 `Category` 停用或移除板块 (`category.save`)** | **`Category` 既未写入 `boundVersions`，`CheckoutCases.place` 也未调用 `requireCategory`！** 平台停用类目后，5 分钟内旧 `CheckoutQuote` 仍可直接下单成功！ | 同左，完全未复核 | **存在确定性漏验缺陷（见 `B-03`）** |

---

### 验证 10：历史成交事实是否完全独立于后续商品/店铺/自提点/供应商主数据修改？
- **源码推导**：
  1. **已完全独立固化的快照项**：
     - 商品标题、数量、成交行金额、计价依据 `priceBasis`、脱敏披露快照 `disclosureSnapshot`（含清仓成色/瑕疵/清单/图片 ID 或批发规格/阶梯/单位/图片 ID）均在 `preview` 时编码固化在不可变的 `OrderLine` 中（`CheckoutCases.java:104-107, 155-158`）；后续商品下架、改价、换图均不影响历史订单与 `/api/order-media/{orderId}/{evidenceId}` 快照看图（`T090`、`T129`）。
     - 自提点名称、地址、电话、营业时间固化在 `TradeOrder.delivery` 值对象中（`CheckoutCases.java:182-184`），后续门店改名或停用不影响已成单交付与提货单默认地点（`T120`）。
     - 收款主体引用 `payeeRef` 固化在 `TradeOrder.payeeRef` 中。
  2. **发现的 2 处历史独立性污染缺口（见 `B-06`）**：
     - **供应商结算成本回退污染**：`WholesaleOffer` 与 `ClearanceLot` 允许代发商品不填成本（`supplierCostCents = null`）。当此类订单在付款时触发 `SupplierDispatchSettlement.onPayment`（`SupplierDispatchSettlement.java:38-45`），代码因判断 `line.supplierCostCents() != null` 为假，**回退查询当前最新的 `WholesaleOffer`/`ClearanceLot` 的 `supplierCostCents`**！若待付款期间商家修订了该商品的代发成本，新成本会被错误注入历史订单的 `FulfillmentDispatch` 与供应商对账单中。
     - **卖家自营属性未快照化导致历史开票受后续主数据变更影响**：`TradeOrder` 未快照保存成单时的 `sellerType`（`SELF_OPERATED` vs `FACTORY`/`MERCHANT`）。`InvoiceCases.request`（`InvoiceCases.java:68-69`）读取实时 `Merchant.selfOperated()` 决定历史已付订单能否开票；小程序 `pages/order/index.js:437-449` 更实时请求公开接口 `/api/shops/{merchantId}`（商家暂停时返 404），导致非自营商家暂停后小程序历史订单误露出“申请开票 ›”按钮。
- **判定结论**：商品价格/披露/图片与自提网点已完全独立；代发空成本回退与卖家身份开票判定存在主数据耦合（见 `B-06`）。


---

---

## 三、专项 C：库存与清仓资产 9 大极限场景数值推演


| 攻击场景 | 反证结论 | 核心根因与源码证据摘要 | 关联问题单 |
|---|---|---|---|
| **1. 字段非法负数或内部不变量突破** | **内部字段不会出现负数，但守恒语义可被击穿** | `InventoryItem` 构造器强制 `0 <= reserved <= onHand <= 1_000_000` 及 `0 <= refundRestockQuota <= sold`，配合 `Checks.qty` 与 `Math.addExact` 杜绝了算术溢出与负数；**但清仓在途灭失/签收后不退货仅退款仍发 `refundRestockQuota`，返架后会使 `available + 买家实持/灭失量 > 初始实物量`，击穿物理资产守恒**。 | `C-01`、`C-03` |
| **2. `StockReservation` 重复预占 / 重复确认 / 重复释放 / 先放后确** | **严格防住（不可突破）** | 1) 下单先抢 `unique_claim("checkoutQuote", quoteId, orderId)` PK 锁，同幂等键走 `CaseSupport.write` 回执重放，异幂等键抛 `UNIQUE_CLAIM_CONFLICT`；<br>2) `confirm`/`release` 均在 `TradeOrder FOR UPDATE` + `StockReservation FOR UPDATE` 下校验 `isReserved()`（单向终态）；<br>3) 先释放（`RELEASED`）后到账（`claimBank`/迟到回调）时 `hold.isReserved() == false`，`applyFact` 走 `PAYMENT_EXCEPTION` 分支，绝不重锁或扣减库存，冲正时 `if (hold.isReserved())` 亦防二次释放。 | 无漏洞（已闭环） |
| **3. 多连接并发抢购最后 1 件库存** | **严格防超卖（不可突破）** | `CheckoutCases.place` 按 `stockId ASC` 执行 `SELECT ... FOR UPDATE` 悲观排他锁（InnoDB 行锁串行化），读最新已提交快照校验 `available() >= qty`，再叠加 `UPDATE ... WHERE version=?` CAS 与同连接事务回滚，双重防线绝对防超卖（见 `M006`、`M019`）。 | 无漏洞（已闭环） |
| **4. 人工调库（`inventory.adjust`）与并发下单/释放/回补交叉** | **预占义务受保护；但清仓负向核减不可逆、批发混淆补货与退货配额** | 1) `updated >= reserved` + `FOR UPDATE` + `expectedVersion` 严格保护已预占库存不被抹掉；<br>2) **漏洞 A**：清仓 `TAKE_ALL` 未禁止 `delta = -1`，核减后变 `(onHand=0, sold=0, quota=0)` 永久不可逆且锁死资产；<br>3) **漏洞 B**：批发 `replenishable=true` 对任意 `delta > 0` 自动吞噬 `refundRestockQuota` 并扣减 `sold`，且不绑定售后单，允许未验货回补与重复回补。 | `C-03`、`C-05` |
| **5. 支付成功与超时释放 / 主动取消并发交叉** | **不会出现“已付却无货”或“取消却卡死 `sold`”；但银行假水单驳回后存在 72h 占库死锁** | 1) `PaymentCases.applyFact` 与 `cancelAndRelease` 均以 `TradeOrder FOR UPDATE` 为第一互斥锁，严格串行化；<br>2) **漏洞**：`BANK` 渠道下单延 24h、传图再延 72h（且无视 `ClearanceLot.expiresAt`），财务 `verifyBank(approve=false)` 驳回假水单后订单仍为 `PENDING_PAYMENT`，导致财务调 `confirmUnpaid` 被 `ORDER_NOT_CLOSING` 拒绝，恶意买家可零成本锁死清仓孤品长达 ~96 小时直至批次过期。 | `C-04` |
| **6. 部分发货 + 多次部分退款（未发货 / 在途 / 签收仅退 / 退货退款）** | **发现 P0 钱货两空 + 清仓一物二卖 + 全栈死库存三大核心漏洞** | 见下方 **3.1 节完整精确数值推演**！ | `C-01`、`C-02`、`C-03`、`C-05` |
| **7. 供应商代发（`SUPPLIER_DROPSHIP`）与清仓/批发库存交叉** | **存在 `READ COMMITTED` 停用漏检窗口与代发库存 UI 锁死** | 1) `CheckoutQuote.boundVersions` 漏绑 `Supplier` 版本，`place` 锁库存后未复核 `Supplier.active()`，可为并发刚停用的供应商锁库建单；<br>2) `InventoryPage.tsx` 硬禁用所有 `DROPSHIP` 商品调库按钮，而供应商端无库存调整接口，导致清仓代发批次发生未发货退款后无法返架。 | `C-02`、`C-06` |
| **8. `catalog_projection.available_qty` 全路径同步性** | **现行 1:1 ID 下 100% 同事务同步；存在 `stockId` 半解耦隐患且该列无生产读取方** | 所有 `InventoryItem` 改动必经 `JdbcRepository.save -> JdbcCatalogProjection.sync`，同连接事务内更新 `available_qty`；但 `JdbcCatalogProjection` 误用 `listing.targetId()` 与 `WHERE listing_id = stock.id()` 而非 `listing.stockId()`，且 `searchCatalogIds` 从未读取 `available_qty`。 | `C-07` |
| **9. 外部未知状态（微信支付 / 关单 / 退款 `UNKNOWN`）库存保护** | **严格防住（绝不提前释放或重复扣退）** | 1) 微信网络超时抛 `WECHAT_RESULT_UNKNOWN`，`closeVerified` 仅在 `query` 确认为 `CLOSED`（或距 `prepayRequestedAt >= 120s` 且连续 `query-close-query` 均 404）才释放 `StockReservation`，`USERPAYING`/超时一律保持 `CLOSING` + `RESERVED`；<br>2) 微信退款超时标 `RefundOrder = UNKNOWN` 并固定原 `out_refund_no` 重查，未获 `SUCCESS` 前绝不执行 `applyRefundFact` 写 `refundRestockQuota`。 | 无漏洞（已闭环） |

---

### 3.1 场景 6 专项深度数值推演：部分发货 + 多次部分退款全路径拆解

以具体数值逐步追踪源码真实执行轨迹：

#### 推演一：普通批发 SKU（初始 `onHand = 10, reserved = 0, sold = 0, replenishable = true, refundRestockQuota = 0`）
买家下单购买 **10 件**（单价 ¥100，总价 ¥1,000，`Order O1`）：
- **Step 1（下单预占 `CheckoutCases.place`）**：`onHand = 10, reserved = 10, available = 0, sold = 0, quota = 0`；`StockReservation = RESERVED`。
- **Step 2（按时付款 `PaymentCases.applyFact`）**：`onHand = 0, reserved = 0, available = 0, sold = 10, quota = 0`；`StockReservation = CONFIRMED`；`O1: state=ACTIVE, shipped=0, received=0`。
- **Step 3（第一批部分发货 6 件 `FulfillmentCases.ship`）**：`InventoryItem` 不变；`O1: shipped=6, received=0`（此时：**4 件未出库仍在商家仓**，6 件快递在途）。
- **Step 4（第 1 次售后：买家对 3 件未发货商品发起 `REFUND_ONLY(3)` 并完成退款确认 `applyRefundFact`）**：
  - `forRefundOnly`: `genuinelyUnshipped = 10 - 6 - 0 = 4` $\implies$ `fromUnshipped = min(3, 4) = 3` $\implies$ `O1.unshippedRefundedQty = 3`，剩余可发数变为 `10 - 6 - 3 = 1` 件。
  - **`InventoryItem` 真实变化（`AfterSalesCases.java:378-381`）**：调用 `stock.recordRefundAllowance(3)`！
    - 结果：**`onHand = 0, available = 0, sold = 10, refundRestockQuota = 3`**！
    - **真相揭示**：尽管这 3 件货**根本没有出库**，退款确认后它们**不会自动回到可售库存 `available`**（`available` 仍为 `0`！），而是进入了 `refundRestockQuota = 3`（与 `AfterSalesCases.java:426` 注释所称“未出库退款已原位还原在库可售数”完全相反！）。由于触发 `applyRefundFact` 的是平台财务或微信异步回调而非商家仓管，若商家未手工执行 `inventory.adjust(+3)`，这 3 件仓内现货即在账面上“隐形蒸发”；若其间工厂新到货 20 件，仓管执行 `adjust(+20, "新到货")`，代码 `consumedQuota = min(20, 3) = 3` 会把 `quota` 清零（`onHand=20, sold=7, quota=0`），仓库实盘 23 件而账面永缺 3 件（见 `C-05`）。
- **Step 5（买家签收首批中的 4 件 `FulfillmentCases.receive`）**：`O1: shipped=6, received=4`（此时：未发剩 1 件、在途剩 2 件、已签收 4 件）。
- **Step 6（第 2 次售后：快递途中丢损 2 件，发起 `REFUND_ONLY(2)` 并确认退款）**：
  - `forRefundOnly`: `genuinelyUnshipped = 10 - 6 - 3 = 1`！**注意分配优先级陷阱**：`forRefundOnly`（`RefundFulfillmentAllocation.java:48-50`）**总是无条件优先扣减 `genuinelyUnshipped`**！
  - 因此 `REFUND_ONLY(2)` 会被拆成 **`fromUnshipped = 1` + `fromTransit = 1`**（`O1.unshippedRefundedQty = 4, inTransitRefundedQty = 1`）！
  - 后果：原本在途丢了 2 件，买家本应还能收到未发的最后 1 件；但因 `forRefundOnly` 优先吞掉了未发的 1 件配额，商家后续想补发最后 1 件时 `TradeOrder.ship`（L90: `6 + 1 <= 10 - 4 = 6` 失败）抛 `OVERSHIP`，而买家却能对那批只剩 0 件好货的在途包裹再点 `receive(cumulative=5)`（`maxReceivable = 6 - 1 = 5`）！同时 `InventoryItem.refundRestockQuota` 增至 `3 + 2 = 5`（其中含已灭失的在途件！）。
- **Step 7（第 3 次售后：买家对已签收的 4 件中退货 2 件 `RETURN_REFUND(2)`）**：
  - 必须经商家审核同意（`RETURN_REQUIRED`）-> 买家填退货单号（`RETURN_IN_TRANSIT`）-> 商家验货通过（`inspect(approved=true)` -> `APPROVED`）-> 退款确认，此时 `O1.paidQty = 3 + 2 + 2 = 7`，`InventoryItem.refundRestockQuota` 增至 `5 + 2 = 7`（`onHand` 仍为 `0`）。
  - 但因批发 `replenishable = true`，在 `RETURN_REQUIRED` 未验货阶段商家即可提前调 `inventory.adjust(+2)` 增加可售库存，甚至可多次调 `+2` 重复增加可售库存（见 `C-05`）。

#### 推演二：清仓 `TAKE_ALL`（初始 `onHand = 1, reserved = 0, sold = 0, replenishable = false, refundRestockQuota = 0`）
1. 买家下单 1 批并付款：`onHand = 0, reserved = 0, available = 0, sold = 1, quota = 0`。
2. **未发货仅退款确认后**：`onHand = 0, available = 0, sold = 1, quota = 1`（`catalog_projection.available_qty = 0`）。
   - 后端领域层允许商家调 `inventory.adjust(+1)` 将状态还原为 `(onHand=1, sold=0, quota=0)`（二次调 `+1` 会因 `1 <= 0` 被 `CLEARANCE_CANNOT_REPLENISH` 拦截，防重有效）。
   - **但管理端 `admin-web` 全链路封死了 `TAKE_ALL` 的调库按钮**（`InventoryPage.tsx:257` 禁用、`ClearanceLotsPage.tsx` 无调库入口且 `sold=1` 禁改、`OffersPage.tsx:3692` 禁 `!replenishable`），导致商家无法通过界面回补这批从未出库的清仓整批货，也无法修订或用原 `assetRef` 重发，形成 **UI 级永久死库存**（见 `C-02`、`C-03`）。
3. **若该 `TAKE_ALL` 已发货并签收（或快递途中全损），买家走 `REFUND_ONLY(1)` 确认退款**：
   - 实物并未退回商家仓，后端却依然赋予 `refundRestockQuota = 1`！只要调用 `/api/commands/inventory.adjust`（`delta = +1`），即可把已归属买家的唯一清仓实物资产重新变成 `onHand = 1` 二次售卖（见 `C-01`）。

#### 推演三：清仓 `PIECE`（初始 `assets[0].quantity = 5`，`onHand = 5, sold = 0, replenishable = false, quota = 0`）
1. 买家买 3 件付款：`onHand = 2, available = 2, sold = 3, quota = 0`。
2. 未发货仅退 2 件确认后：`onHand = 2, available = 2, sold = 3, quota = 2`（2 件未出库现货被冻结在 `quota` 中不可售）。
   - 若为自营仓（`COMPANY_WAREHOUSE`）：可在 `InventoryPage.tsx` 调 `+2` 还原为 `(onHand=4, sold=1, quota=0)`，若调 `+3` 则被 `CLEARANCE_CANNOT_REPLENISH` 精准拦截。
   - 若为代发（`SUPPLIER_DROPSHIP`）：`InventoryPage.tsx:255` 因 `isDropship` 禁用调库按钮，2 件未发库存同样沦为 UI 死库存（见 `C-02`）。
3. 若 3 件已全部发货签收，买家退回 2 件但其中 1 件报废（商家只想返架 1 件，另 1 件彻底核销）：
   - 商家调 `adjust(+1)` 后：`onHand = 3, sold = 2, quota = 1`。剩余 `quota = 1` 永远挂账（使 `sold` 永久虚高 1 件），且 `ClearanceLot.assets[0].quantity` 披露永远停留在 `5 件`，若批次到期想把剩余 3 件重组为新批次，原 `assetRef` 被 `unique_claim("physicalAsset")` 永久锁死（见 `C-03`）。

---

### 3.2 库存与资产模块能力对照表（五态分类）

五态定义沿用仓库基线规范：**已实现**｜**部分实现**｜**只有设计没有代码**｜**只有 Mock 没有真实闭环**｜**完全缺失**。

| 子模块 / 业务能力 | 五态分类 | 代码与测试证据 / 真实差距说明 |
|---|---|---|
| 下单原子预占、多 SKU 升序行锁、CAS 防超卖与幂等回放 | **已实现** | `CheckoutCases.place`、`TransactionalCheckoutStockRepository`、`StockReservation`、`JdbcRepository`；离线 `T014/T037/T040` 与 MySQL `M006/M013/M019` 覆盖完整。 |
| 支付确认原子转实销（`reserved -> sold`）与超时/迟到款隔离 | **已实现** | `PaymentCases.applyFact`、`TransactionalPaymentReservationRepository`、`PaymentReservationVerification`、`T044~T050`、`M018/M020` 完整闭环。 |
| 微信支付/关单/退款外部 `UNKNOWN` 状态锁保护 | **已实现** | `WechatPaymentCases.closeVerified`（含 120s 预付防抖双查确认）、`sendRefund`、`WechatCompensationJob`、`W001~W019` 严守未知不放货。 |
| 售后退款实物守恒与退货返架配额（`refundRestockQuota`） | **部分实现**（含 P0/P1 漏洞） | 虽在 `InventoryItem` 引入了 `refundRestockQuota`（`R404`），但：1) 未拦截在途 `REFUND_ONLY` 期间买家抢先 `receive` 导致钱货两空（`C-01`）；2) 对未退货的在途/签收后 `REFUND_ONLY` 错误发放返架配额（`C-01`）；3) 未出库退款不回可售且管理端 UI 封死 `TAKE_ALL`/代发回补按钮导致死库存（`C-02`）；4) 批发 `adjust` 混用进货与退货配额（`C-05`）。 |
| 清仓物理资产防重认领与全生命周期流转（`physicalAsset`） | **部分实现** | `clearance.create` 已通过 `unique_claim("physicalAsset")` 防同批重发，但**完全缺少**驳回作废、到期结案、退货重组时的资产解绑或父资产池重分配机制（`C-03`；`SDD-015` 源资产池属 **只有设计没有代码**）。 |
| 银行转账水单延长预占与驳回释放闭环 | **部分实现** | 创建/传水单顺延与 `CLOSING` 财务关单已实现，但水单被驳回后未转 `CLOSING` 且顺延跨越清仓 `expiresAt`，存在 ~96h 恶意占库盲区（`C-04`）。 |
| `catalog_projection.available_qty` 同步读投影 | **部分实现** | 写侧同事务同步已实现（`JdbcCatalogProjection` + `M014`），但未按 `Listing.stockId` 解耦关联，且读侧 `searchCatalogIds` 尚未使用该列过滤或排序（`C-07`）。 |
| WMS / 外部供应商实时库存端口与 `UNKNOWN` 恢复 | **只有设计没有代码** | 仅在 `docs/baseline/05-b2b-p0-implementation-migration-plan.md`（PR-03）与 `AGENTS.md` 规定边界，当前代码代发商品仍共用本地 `InventoryItem` 静态计数，无外部库存端口。 |

---

---

## 四、专项 D：支付、资金与退款 15 项必审重点核查证据


### 第 1 项：上传水单绝不等于真实到账
- **判定**：**PASS（完全成立）**
- **核查证据**：
  1. `PaymentVoucher.java:6-16` 与 `PaymentCases.java:72-113`：`payment.voucher` 仅创建 `state="SUBMITTED"` 的水单，并调用 `PaymentOrder.markVoucherSubmitted` 记录核验截止时间；`PaymentOrder.state` 保持 `"PENDING"`，`TradeOrder` 保持 `"PENDING_PAYMENT" / "UNPAID"`。
  2. 履约硬门禁：`TradeOrder.java:81-82`（`ship` 强制 `ACTIVE && PAID`）、`FulfillmentCases.java:483`（自提核销强制 `ACTIVE`）、`PaymentCases.java:291`（仅 `applyFact` 准时实收确认后才调用 `SupplierDispatchSettlement.onPayment` 生成供应商派单）。
  3. 商家隔离：`ReadAccessPolicy.java:53, 220` 禁止商家读取 `vouchers` 列表、单条资源及 `PAYMENT` 证据图片（`CoreVerification` `T111` 已验），杜绝商家看到未核验截图私自发货。
  4. 看板、对账、开票与双端 UI：`DashboardQueryService.java:50`、`ReconciliationCases.java:134, 202` 仅统计 `PaymentOrder=SUCCEEDED`；`InvoiceCases.java:70` 强制 `PAID`；小程序与管理端均明确展示“待确认到账 / 水单审核中”。

### 第 2 项：支付回调与查单全字段严格核对与空值绕过排查
- **判定**：**PARTIAL / FAIL（发现 `openId` 空值/注销绕过及 `PARTNER` 模式漏校 `sp_appid`，见 `D-04`）**
- **核查证据**：
  1. **已核对项**：
     - 验签与解密：`WechatV3Gateway.java:177, 231-239` + `WechatV3Crypto.java:60-95` 按 `accountKey` 隔离查找受信公钥与 32 字节 APIv3 密钥，强制先 RSA-SHA256 验签（含 `±300s` 时间戳、拒绝 `WECHATPAY/SIGNTEST/` 探针），再 AES-256-GCM 解密。
     - 订单/金额/币种/渠道/`payeeRef`：`WechatPaymentCases.java:130` 通过 `unique_claim("wxPayment", outTradeNo)` 反查唯一 `PaymentOrder`；`WechatPaymentFactPolicy.java:11-24` 严格核对 `channel=="WECHAT"`、`merchantId`、`payeeRef`、`outTradeNo`、`tradeState`，且在 `SUCCESS` 时强制 `amountCents == totalCents && "CNY".equals(currency)`；`WechatV3Gateway.java:254-260` 核对 `DIRECT` 的 `appid`/`mchId` 及 `PARTNER` 的 `sp_mchid`/`sub_mchid`/`sub_appid`。
  2. **发现漏洞（`D-04`）**：
     - **空 `openId` 等值绕过**：`WechatPaymentCases.java:165` 使用 `Objects.equals(payerOpenId(payer), fact.payerOpenId())` 且未校验非空！账号密码注册买家的 `UserAccount.openId` 为 `""`（历史快照可为 `null`），且 `PaymentCases.create("WECHAT")` 允许其创建支付单；而 `WechatV3Gateway.java:270-276` 在报文不含对应 `openid`/`sub_openid`（或值为 `""`）时返回 `null`/`""` 且未在 `SUCCESS` 时报 `WECHAT_RESPONSE_INVALID`。一旦两边同为 `""` 或同为 `null`，`Objects.equals` 返回 **`true`**，直接绕过付款人校验！
     - **已注销买家漏比对 `PaymentOrder.payerOpenId`**：`WechatPaymentCases.java:162-163` 在买家已注销（`deleted_` 且 `payer.openId` 清空）时，仅检查 `fact.payerOpenId` 非空，忽略了 `prepare()` 阶段已快照在 `PaymentOrder.payerOpenId`（`PaymentOrder.java:12`）上的真实 `openId`，任何非空 `openId` 均可冒充通过。
     - **`PARTNER` 模式漏校 `sp_appid` 及非字符串强转 500**：`WechatV3Gateway.java:258-260` 未校验 `channelPayload.get("sp_appid")` 与 `accountConfig.spAppId()` 一致；第 275-276 行 `(String)` 强转在字段类型异常时抛 `ClassCastException`（500）而非 `WECHAT_RESPONSE_INVALID`（422）。

### 第 3 项：渠道交易号与退款单号唯一认领、命名空间与大小写/空格规范化
- **判定**：**FAIL（存在跨渠道命名空间复用漏洞 `D-02` 与大小写/跨 `payeeRef` 未规范化漏洞 `D-03`）**
- **核查证据**：
  1. 前后空白：PR #61 已在 `PaymentCases.java:273`、`AfterSalesCases.java:346`、`PaymentOrder.java:73`、`RefundOrder.java:62, 79` 通过 `Checks.text` 做了 `.strip()` 去首尾空白。
  2. **漏洞 1（`D-02`，P0）**：`WechatPaymentCases.resolveAbnormalRefund` 登记的线下银行转账流水号经 `AfterSalesCases.java:351-353` 写入 `unique_claim("refundProvider", hash("WECHAT:" + payeeRef + ":" + external))`，与正常 `BANK` 退款的 `hash("BANK:" + payeeRef + ":" + external)` 处于不同哈希前缀！同一笔企业网银退款回单号可同时核销一笔微信异常退款和一笔对公转账退款而不冲突。
  3. **漏洞 2（`D-03`，P1）**：`Checks.text` 不做大小写归一化，而数据库 `unique_claim.claim_key`（`utf8mb4_bin`）及 SHA-256 输入严格区分大小写。人工录入 `"cmb2026112901"` 与 `"CMB2026112901"` 可被两个订单（`verifyBank` / `claimBank`）或两笔退款单（`confirmRefund` / `resolveAbnormalRefund`）重复认领；且共享同一线下收款公户的不同商家因 `payeeRef` 不同，也可重复认领同一银行回单号。

### 第 4 项：回调重复、乱序、延迟及主动查询/`sweep()` 并发的锁序与幂等性
- **判定**：**PASS（并发幂等、防重派单与锁序均严密成立）**
- **核查证据**：
  1. **重复回调与并发查单**：`WechatPaymentCases.applyPayment:137-150` 先按固定锁序锁定 `UserAccount -> TradeOrder -> PaymentOrder`，再进入 `PaymentCases.applyFact:279-282`；若已 `SUCCEEDED` 且 `transaction_id` 一致则直接返回原对象，不会二次扣减库存、不会二次写 `WechatPaymentVerified` 审计或 `OrderPaid` 事件。
  2. **先关单/失败后收到成功（乱序）**：`PAYERROR`/`NOTPAY` 不改写 `PENDING`；若已执行 `closeVerified`（`PaymentOrder=CLOSED`, `TradeOrder=CANCELLED`, `StockReservation=RELEASED`）后收到迟到 `SUCCESS` 回调，`PaymentOrder.confirm` 允许 `CLOSED -> SUCCEEDED`，`applyFact` 因 `!hold.isReserved()` 将订单转为 `PAYMENT_EXCEPTION`（绝不重锁已释放库存，见 `T049`）。
  3. **退款通知早于支付通知**：未经本地 `requestRefund` + `executeRefund` 授权并写入 `wxRefund` claim 的退款单，`applyRefund:373` 直接返回 `NOT_FOUND`（404 触发微信重试），不可能在支付未入账时提前确认退款。
  4. **防重复生成供应商派单**：`SupplierDispatchSettlement.onPayment:31-35` 在支付同一事务内使用 `unique_claim("orderSupplierDispatch", orderId + ":" + supplierId)` 幂等保护，绝不重复创建 `FulfillmentDispatch`。

### 第 5 项：微信 HTTP 超时/5xx/网络异常严禁判未付或释放库存
- **判定**：**PASS（完全成立）**
- **核查证据**：
  - `WechatV3Gateway.java:113-118, 175-179`：网络 `IOException`/中断统一抛 `WECHAT_RESULT_UNKNOWN`，`status >= 500` 抛 `WECHAT_HTTP_5xx`，2xx/4xx 响应必过 `WechatV3Crypto.verify` 验签（防伪造未签名 404 诱导放库，见 `WechatVerification.W037`）。
  - `WechatPaymentCases.java:185-236` & `ReliabilityJobs.java:115-120`：微信订单超时仅转 `CLOSING` 保库存；`closeVerified` 遇到任何超时/5xx/`USERPAYING` 或在途 120s 窗口内的 404 均抛异常回滚，保留 `CLOSING` 与 `RESERVED` 锁库。

### 第 6 项：本地关单、微信渠道关单与买家正在支付/传水单之间的竞态
- **判定**：**PARTIAL（微信在途支付护栏成立，但对公关单与多水单存在孤儿 `SUBMITTED` 水单残留，见 `D-07`）**
- **核查证据**：
  1. **微信 `prepay` 与并发 `cancel`/`close`**：`WechatPaymentCases.prepare:61-82` 先在事务内持久化 `prepayRequestedAt` 再发起外部 `port.prepay`；若并发 `cancel` + `close` 查单遇 404，在 `120s`（`INFLIGHT_PREPAY_GUARD_SECONDS`）护栏期内拒绝按未创建关单（`W037` 已验）；若上游已建单，必须 `close` 后二次 `query` 验签确认 `CLOSED` 才放库，若二次查单发现买家刚完成支付（`SUCCESS`），第 231-234 行自动转为已付款确认库存而非误取消（`W037` 第 3 段已验）。
  2. **切换支付方式竞态**：`PaymentCases.create:48-52` 按 `"pay_" + orderId` 加行锁排他，禁止未关单切换渠道（`PAYMENT_CHANNEL_ALREADY_SELECTED`）；微信已关单后改由公户电汇，仅允许财务通过 `claimBank`（`PaymentCases.java:224-227`）将 `CLOSED` 的 `WECHAT` 支付单转为 `BANK` 迟到异常单退回。
  3. **对公水单上传与超时关单竞态**：`PaymentCases.voucher:77-78` 与 `ReliabilityJobs.expire:94-114` 均按 `TradeOrder -> PaymentOrder` 顺序加 `FOR UPDATE` 锁互斥；一旦有水单记录，`expire()` 仅转 `CLOSING` 不放库存。但**当财务调用 `payment.closeUnpaid` 确认未到账关单、或核验通过多张水单中的一张后，其余 `SUBMITTED` 水单未被连带终结（见 `D-07`）**。

### 第 7 项：支付截止时间 `< dueAt`、`== dueAt`、`> dueAt` 在全链路的一致性
- **判定**：**PARTIAL / FAIL（`t == expiresAt` 边界在 `TradeOrder.acceptsPaymentAt` 与 `ReliabilityJobs.expire` 之间存在精确互斥冲突，见 `D-08`）**
- **逐方法精确对比表**：

| 链路/方法 | 代码位置 | 判定表达式 | `< dueAt` | `== dueAt` | `> dueAt` |
| :--- | :--- | :--- | :---: | :---: | :---: |
| 发起支付 `PaymentCases.create` | `PaymentCases.java:35` | `now.isBefore(order.expiresAt())` | 允许 | **拒绝** | 拒绝 |
| 上传水单 `PaymentCases.voucher` | `PaymentCases.java:81, 88` | `now.isBefore(expiresAt / voucherDeadlineAt)` | 允许 | **拒绝** | 拒绝 |
| 微信预支付 `WechatPaymentCases.prepare` | `WechatPaymentCases.java:67-68` | `now.isBefore(expiresAt)` 且真网关 `> now+60s` | 允许(>60s) | **拒绝** | 拒绝 |
| 模拟支付 `WechatPaySimulator.simulatePayment` | `WechatPaySimulator.java:159` | `now.isBefore(expiresAt)` | 允许 | **拒绝** | 拒绝 |
| **入账履约判定 `TradeOrder.acceptsPaymentAt`** | **`TradeOrder.java:52`** | **`!paidAt.isAfter(expiresAt)`** | **准时(`PAID`)** | **准时(`PAID`)** | **超期(`EXCEPTION`)** |
| **超时扫描 `ReliabilityJobs.expire`** | **`ReliabilityJobs.java:89, 95`** | **`!now.isBefore(order.expiresAt())`** | **未到期** | **已超时(关单/放库!)** | **已超时** |

- **不一致后果（`D-08`）**：在 `t == expiresAt` 同一纳秒/秒级时刻，`TradeOrder.acceptsPaymentAt(expiresAt)` 定义为**准时付款（`<=`）**，而 `ReliabilityJobs.expire()` 定义为**已超时（`>=`）**并立即对无水单 `BANK`、`TEST`、无支付单订单执行 `cancelAndRelease` 释放库存，导致 `paidAt == expiresAt` 时的订单命运取决于定时任务与入账确认的竞态先后。此外 `PaymentCases.verifyBank` 与 `claimBank` 将实际银行到账时间 `receivedAt` 传入 `acceptsPaymentAt(receivedAt)`，而 `testConfirm` 传入本地当前时间 `caseSupport.now()`。

### 第 8 项：迟到款（`CAPTURED_EXCEPTION`）全链路闭环深度核查（8a / 8b / 8c）
- **判定**：**PARTIAL（后端微信迟到款原路退款链路已打通且防混用，但存在死单滞留库存 `D-07`、预付汇款早于下单 5 分钟被拒 `D-08`、以及小程序买家端对迟到款退款完全失明 `D-09`）**
- **逐子项代码级穿透核查**：
  - **8(a) 会不会钱已到账但回调/核验报错丢弃？**
    - **微信回调**：`WechatPaymentCases.applyPayment:135` 仅限制 `paidAt <= now + 300s`，无下界限制，故延迟数小时/数天的迟到回调不会因超时被拒；买家关单并注销账号后的迟到回调亦有 `deleted_` 分支兜底（`T167` 已验）。唯一风险是单订单二次重复打款（1:1 `"pay_" + orderId` 模型下抛 `SECOND_PAYMENT_NEEDS_RECONCILIATION` 交对账人工处理）。
    - **银行对公到账（发现卡点，见 `D-08`）**：`PaymentCases.verifyBank:177` 与 `claimBank:217` 硬性要求 `!receivedAt.isBefore(order.createdAt().minusSeconds(300))`。若 B2B 买家根据线下合同/报价单提前 >5 分钟公户打款后再线上下单，或银行回单记账时间仅到当日 `00:00:00`，财务录入真实回单时间将被 `INVALID_BANK_RECEIVED_TIME` 拒绝，无法正常入账或入异常账。
  - **8(b) 迟到款会不会被 `payment.reverseLate` 人工确认与微信原路退款混合/错用？**
    - **不会混用（通道隔离严密）**：`payment.reverseLate`（`AfterSalesCases.resolveLatePayment:254-280`）**只负责立项**：为 `PAYMENT_EXCEPTION` 订单全额预占 `RefundBudget` 并创建 `id = "late_" + orderId`、`afterSalesId = null`、`state = "REQUESTED"` 的 `RefundOrder`，本身绝不改写为已退。后续出金阶段：
      - 若原支付单为 `WECHAT`：调用手工确认 `refund.confirm` 在 `AfterSalesCases.java:296` 被 `REFUND_CHANNEL_ADAPTER_REQUIRED` 拦截；未经历微信渠道返回 `ABNORMAL`/`CLOSED` 前调用 `/api/wechat/refund-abnormal-resolve` 在 `WechatPaymentCases.java:321` 被 `REFUND_NOT_ABNORMAL` 拦截。
      - 若原支付单为 `BANK`/`TEST`：调用 `/api/wechat/refund` 在 `WechatPaymentCases.java:279` 被 `NOT_WECHAT_PAYMENT` 拦截。
  - **8(c) 微信迟到款（`CAPTURED_EXCEPTION`）能否通过 `/api/wechat/refund` 原路退回？**
    - **已完整打通（但仅限双人财务后台操作，买家/商家无法通过 `aftersales.open` / `refund.request` 发起）**：
      1. `aftersales.open`（`AfterSalesCases.java:35`）要求 `order.paymentState().equals("PAID")`，故会拒绝 `CAPTURED_EXCEPTION` 订单（返回 `ORDER_NOT_PAID`）；`refund.request` 依赖 `APPROVED` 的 `AfterSalesCase`，同样不适用。
      2. **正确的微信迟到款原路退链路完全畅通**：财务 A 调用 `payment.reverseLate` 生成 `RefundOrder("late_" + orderId, afterSalesId=null, state="REQUESTED")` $\to$ 财务 B（`B != A`）调用 `POST /api/wechat/refund`（`WechatPaymentCases.executeRefund:268-299`）授权为 `EXECUTING` 并调用 `WechatV3Gateway.refund` 发起微信原路退款 $\to$ 同步返回或异步回调/补偿进入 `applyRefund` $\to$ 调用 `AfterSalesCases.applyRefundFact:391-400` 的 `else (refund.afterSalesId() == null)` 分支：执行 `order.exceptionRefunded(budget.confirm(allocation))`，将 `TradeOrder` 收口为 `("CANCELLED", "REFUNDED_EXCEPTION")`，并释放仍处于 `RESERVED` 的库存（`WechatVerification.W036` 与 `CoreVerification.T160` 第 4 段均已实测通过）。
      3. **发现两个伴生缺陷**：① 在双人财务完成上述退款前，超期微信/对公迟到款订单虽已成死单（`PAYMENT_EXCEPTION`），却在 `applyFact:293-297` 未释放 `RESERVED` 库存（`D-07`）；② 小程序订单页 `index.js:412` 只查 `aftersales` 不查 `refunds`，买家完全看不到 `late_<orderId>` 原路退款单（`D-09`）。

### 第 9 项：退款金额能否在任何路径下超过真实已付金额与 `RefundBudget` 可退上限
- **判定**：**PASS（单笔与累计上限均严格受控，但跨单回单复用见 `D-02`/`D-03`）**
- **核查证据**：
  - `PaymentOrder.refund:86-90` 强制 `state.equals("SUCCEEDED")` 且 `amount > 0 && amount <= amountCents - refundedCents`；
  - `TradeOrder.java:37` 构造器每次持久化前强制校验 `refundBudget.held() + refundBudget.refunded() <= totalCents`；
  - `RefundOrder.confirm` / `confirmChannel` 与 `AfterSalesCases.applyRefundFact:350`、`WechatPaymentCases.applyRefund:383-384` 均强制外部退款金额 `amount == refundOrder.amountCents()` 且 `totalCents == paymentOrder.amountCents()`，任何分币偏差直接抛 `REFUND_FACT_MISMATCH` 回滚。

### 第 10 项：多笔部分退款（含运费退款、尾差分配、部分失败后重试）能否突破总额
- **判定**：**PASS（总额绝不突破；存在议价行 `goodsCents < quantity` 时无法部分退的边界异常，见 `D-08`）**
- **核查证据**：
  1. **非整除行尾差与并发保护**（`RefundBudget.java:73-88`）：当 `line.goodsCents() % line.quantity() != 0` 时，第 74 行强制 `currentHeldQty == 0`（`NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS`），串行化该行在途售后。前 $k-1$ 笔按 $\lfloor G \cdot q_i / Q \rfloor$ 向下取整，由于 $\sum \lfloor G q_i / Q \rfloor \le \lfloor G \sum q_i / Q \rfloor < G$，绝不超退；最后一笔清零剩余数量（`currentHeldQty == 0 && qty == remaining`）时直接取 `moneyRemaining`，精确退满 100% 行金额（`T078` 已验）。
  2. **运费仅限整单未发货一次退**：`AfterSalesCases.open:43-47` 强制 `shipped` 全为 0 且本次申请数量总和等于整单总件数（结合每行 `qty <= remaining` 等价于整单无任何历史已退/在途售后），`RefundBudget.reserve:90-91` 计算 `freightTotal - freightHeld - freightPaid > 0`，绝不可能重复退运费。
  3. **边界瑕疵（`D-08`）**：`Quotation.issue` 允许清仓按件议价总金额 `0 < goodsTotalCents < quantity`（单件不足 1 分钱），此时部分退 1 件因 `proportional == 0` 触发 `REFUND_AMOUNT_EXCEEDED` 无法拆单部分退。

### 第 11 项：退款四态区分、`ABNORMAL`/`CLOSED` 退出与 `RefundBudget` 释放/重开
- **判定**：**FAIL（四态在入账前严格区分，但 `ABNORMAL`/`CLOSED` 无释放或重开 `RefundBudget` 机制，见 `D-05`；看板漏计 `EXECUTING`，见 `D-08`）**
- **核查证据**：
  1. `REQUESTED`、`EXECUTING`（对应微信 `PROCESSING`）、`UNKNOWN`、`ABNORMAL` 四态下，绝不扣减 `PaymentOrder.refundedCents`，`RefundBudget` 保持在 `held` 预占态，只有 `SUCCEEDED` 才执行 `budget.confirm` 转为 `paid`（`T062`、`W019`、`W040` 已验）。
  2. 商家驳回且买家申诉期届满（`ReliabilityJobs.expire:134-165`）、平台仲裁驳回（`AfterSalesCases.review:123-126`）或买家在 `APPROVED` 前主动撤回（`AfterSalesCases.withdraw:169-185`）时，均正确调用 `order.refundBudget().release(...)` 释放额度，释放后可重新申请而不丢额度也不超退（`T060` 已验）。
  3. **核心缺失（`D-05`）**：一旦调用 `refund.request` 进入 `AfterSalesCase=REFUNDING` + `RefundOrder=REQUESTED`，或微信返回终态 `CLOSED`（未发生资金划拨）转为 `RefundOrder=ABNORMAL`，**系统不存在任何释放 `RefundBudget.held` 或作废重开 `RefundOrder` 的入口**——既不能在商户补足微信余额后重走微信原路退，也不能在买卖双方协商取消退款后恢复发货/自提/开票。

### 第 12 项：渠道退款 `UNKNOWN` 时保留原 `out_refund_no` 查单、严禁换单号盲发
- **判定**：**PARTIAL / PASS（绝不换单号，杜绝双倍退款；但人工重调 `executeRefund` 未先 `queryRefund`，见 `D-06`）**
- **核查证据**：
  - `out_refund_no` 由 `SHA256(refund.id).substring(0, 32)` 唯一确定（`WechatPaymentCases.java:40-42, 349`），且 `refund.id` 为 `"refund_" + afterSalesId` 或 `"late_" + orderId` 常量，全生命周期绝不生成新退款单号。
  - 后台 `WechatCompensationJob.sweep()` 调 `reconcileRefund`（`WechatPaymentCases.java:413-421`）严格执行**先 `port.queryRefund` 按原单号查单，仅当返回验签 `WECHAT_HTTP_404` 时才按原单号重调 `sendRefund`**（`W040` 已验）。
  - 瑕疵：财务在管理端对 `UNKNOWN` 退款手动点击“执行微信退款”调用 `POST /api/wechat/refund`（`executeRefund:298`）时，跳过了 `queryRefund` 直接调用 `sendRefund`（虽仍使用同一 `out_refund_no` 不会双倍退款，但未遵循“先查单后重发”原则）。

### 第 13 项：全路径退款双人复核（Maker-Checker）、防自审与撤权后幂等重放/二次调用拦截
- **判定**：**PARTIAL / FAIL（正常首次审批强制双人互斥，但存在撤权/转岗幂等重放越权、Maker 二次调 `executeRefund`、以及 `resolveAbnormalRefund` 审批人字段未更新，见 `D-06`）**
- **核查证据**：
  1. **首次执行双人互斥**：`AfterSalesCases.requireIndependentApprover:316-335` 在 `confirmRefund`、`executeRefund`（`REQUESTED` 阶段）、`resolveAbnormalRefund` 中均强制核验：① 审批人 $\neq$ 买家 `ownerId`；② 审批人非所属商家 owner 或活跃角色成员（`!isMerchantMember`）；③ 审批人 $\neq$ `requestedBy`（含无 `requestedBy` 旧快照回溯 `AfterSalesCase.timeline` 中 `REFUND_REQUESTED` 操作人）。`T160`、`W036`、`W040`、`M016` 已覆盖。
  2. **平台角色撤权拦截**：当操作员的 `FINANCE` 角色被管理员撤销（`RoleChange` / `RoleBindingChange`）或账号停用（`UserStatusChange`）后，再次重放相同 `Idempotency-Key` 或二次调用，因 `CaseSupport.write` 先执行 `user(tx, actor)` 与 `guard`（`platform("platform.payment.verify")`），立即返回 `403 FORBIDDEN` / `ACCOUNT_DISABLED`（`W040:1444-1449` 已验）。
  3. **发现漏洞（`D-06`）**：
     - **利益冲突变更后幂等重放未拦截**：`verifyBank`、`claimBank`、`confirmUnpaid`、`resolveLatePayment`、`confirmRefund`、`resolveAbnormalRefund` 的 `guard` 仅检查平台权限，未包含 `!isMerchantMember` 与 `requireIndependentApprover`。若财务人员执行命令后入职成为该入驻商家成员，凭旧 `Idempotency-Key` 重放仍能绕过利益冲突守卫拿到完整敏感回执（如商家不可见的 `PaymentVoucher`）。
     - **Maker 可在 `EXECUTING`/`UNKNOWN` 阶段二次调用 `executeRefund`**：`WechatPaymentCases.java:275` 仅当 `state == "REQUESTED" || authorizedBy == null` 时检查 `requireIndependentApprover`，一旦 Checker 授权后因超时进入 `UNKNOWN`，原发起人 Maker 调用 `/api/wechat/refund` 不再被 `MAKER_CHECKER_REQUIRED` 拦截。
     - **`resolveAbnormalRefund` 审批人记录失真**：线下收口调用 `confirmChannel` 而非 `confirm(..., financeOperator.userId(), ...)`，`RefundOrder.authorizedBy` 保留的是早先微信退款授权人而非线下打款复核人；且当 `requestedBy` 为商家时，单个财务可独自完成微信退款授权与线下异常收口，无第二名财务交叉复核线下水单号。
     - **`testConfirm` 缺失 Maker-Checker**：`PaymentCases.testConfirm:254-268` 未校验操作员与买家/商家的独立性。

### 第 14 项：本地操作时间 vs 实际渠道资金发生时间区分、越界校验与对账口径
- **判定**：**PARTIAL（结构上已分离 `paidAt` 与 `providerRefundedAt`/`confirmedAt`，但微信时间缺上下界校验且看板用错时间字段，见 `D-08`）**
- **核查证据**：
  1. **字段分离**：`PaymentOrder.paidAt` 存储微信 `success_time` 或银行回单 `receivedAt`；`RefundOrder` 分离存储 `authorizedAt`（本地授权时间）、`confirmedAt`（本地回执入账时间）与 `providerRefundedAt`（微信 `success_time` 或银行回单 `refundedAt`）；`WechatV3Gateway.parseWechatTime:313-326` 支持 RFC3339 带时区偏移（如 `+08:00`）解析并在 `SUCCESS` 缺失/空白/非法时间时 fail-closed 抛 `WECHAT_RESPONSE_INVALID`（`W038` 已验）。
  2. **发现缺口（`D-08`）**：
     - `WechatPaymentCases.applyPayment:135` 未校验 `paidAt` 下界（可早于 `order.createdAt` 任意久）；
     - `WechatPaymentCases.applyRefund:388` 对微信退款 `refundedAt` 完全未校验 `>= payment.paidAt` 与 `<= now + 300s`；
     - `PaymentCases.verifyBank:177` / `claimBank:217` 强制 `receivedAt >= order.createdAt - 300s`，误伤 B2B 预付电汇与银行零点批处理时间戳；
     - `DashboardQueryService.java:63-64` 统计窗口退款额使用了本地 `confirmedAt` 而非渠道 `providerRefundedAt`，与对账模块口径分裂；
     - `ReconciliationCases.java:102-104` 允许账期对账行 `occurredAt == null` 跳过窗口时间范围核验。

### 第 15 项：自营（`SELF_OPERATED`）、第三方销售（`FACTORY`/`MERCHANT`）与供应商代发（`SUPPLIER_DROPSHIP`）主体及收款边界
- **判定**：**FAIL（供应商代发边界清晰，但第三方商家与自营在对公转账及 `payeeRef`/`mchId` 隔离上存在严重破口，见 `D-01`）**
- **核查证据**：
  1. **供应商代发（`SUPPLIER_DROPSHIP`）边界正确**：`CheckoutCases.java:86-90, 127-131, 247-252` 严格保持合同卖方与收款主体为 `Merchant`（买家向 `merchant.payeeRef` 付款，绝不向 `Supplier` 付款）；代发供应商仅在实收确认后接收脱敏售价的 `FulfillmentDispatch`（`ResourceQueryService.java:72` `forSupplierView()`），并通过 `SupplierReconciliationQueryService` 按快照 `supplierCostCents` 导出线下参考对账单，不触发自动分账打款。
  2. **第三方商家（`FACTORY`/`MERCHANT`）对公转账与收款主体破口（`D-01`，P0）**：
     - 只要开启 `BANK_TRANSFER_ENABLED=true`，第三方商家订单即可调用 `payment.create("BANK")`、`payment.voucher`、`payment.verifyBank`、`payment.claimBank`，且小程序向买家展示平台自营唯一对公专户（`bankPayeeDisclosure`），造成平台公户代收第三方货款（“二清”）且公户主体与订单 `payeeRef` 不一致；
     - `MerchantOnboardingCases.reviewMerchant` 与 `WechatV3Gateway` 未校验第三方商家不可绑定自营专户 `payeeRef` 或直连 `mchId`。

---

---

## 五、专项 E：履约、物流与自提 12 类必测反例推导


### 反例 1：未支付、`CLOSING`、`PAYMENT_EXCEPTION`、`CANCELLED` 或已全额退款（`CLOSED`）订单尝试发货、取电子面单或核销自提
- **验证结论**：**PARTIAL FAIL（发货与自提核销拦截闭环；电子面单接口失守 — 缺陷 `E-07`）**
- **精确推导**：
  1. **发货（`ship` / `dispatchShip` / `supplierApiShip`）**：统一调用 `TradeOrder.ship`（`TradeOrder.java:82`），强制要求 `state.equals("ACTIVE") && paymentState.equals("PAID")`。上述五种状态（`PENDING_PAYMENT`、`CLOSING`、`PAYMENT_EXCEPTION`、`CANCELLED`、`CLOSED`）`state` 均不为 `"ACTIVE"`，100% 被 `422 ORDER_NOT_FULFILLABLE` 拒绝。
  2. **核销自提（`pickupCode` / `lookupPickupByCode` / `pickup`）**：未支付等异常态无法产生 `Shipment`；全额退款确认时 `AfterSalesCases.applyRefundFact:402-411` 已将 `READY` 自提单置为 `CANCELLED` 并清空 `pickupHash`，同时 `validatePickupOrderState`（`FulfillmentCases.java:483`）与 `receiveDelta` 要求 `order.state == "ACTIVE"`，100% 拒绝。
  3. **取电子面单（`POST /api/waybills/issue` -> `LogisticsQueryCases.issueWaybill:122-155`）—— 【失守】**：
     - 商家分支第 `127` 行**仅校验 `order.paymentState().equals("PAID")`**，未校验 `order.state().equals("ACTIVE")`！由于已全额退款订单 `state` 变为 `"CLOSED"` 时 `paymentState` **依然保持 `"PAID"`**（`TradeOrder.java:134-137`），已完结订单 `state == "COMPLETED"` 时 `paymentState` 也为 `"PAID"`，商家对**已全额退款关闭（`CLOSED`）或已完成（`COMPLETED`）订单**调用 `/api/waybills/issue` 会**成功返回 `200 OK`**，触发外部快递网点真实取号计费并在 `printPayload` 中返回买家明文电话与地址！

### 反例 2：重复支付确认回调或并发查单是否可能产生重复 `FulfillmentDispatch` 派单？
- **验证结论**：**PASS（三重幂等与排他锁闭环）**
- **精确推导**：
  1. `WechatPaymentCases.applyPayment:137-139` 及 `PaymentCases.applyFact:275-282` 先对 `TradeOrder` 和 `PaymentOrder` 加 `FOR UPDATE` 排他行锁；
  2. 若 `paymentOrder.state == "SUCCEEDED"`，校验 `external.equals(providerTradeNo)` 后直接幂等返回原 `paymentOrder`，不会二次进入 `order.paid()` 或 `SupplierDispatchSettlement.onPayment`；
  3. `SupplierDispatchSettlement.onPayment:31-35` 内部再通过 `tx.claimOwner("orderSupplierDispatch", orderId + ":" + supplierId)` 与 `unique_claim` 表主键 `(claim_namespace, claim_key)` 兜底。并发回调绝不可能产生重复派单。

### 反例 3：两个操作者（两个商家员工 / 商家员工 + 代发供应商 / 供应商门户 + ERP 回调）同时发货是否会导致超量履约（`shipped > ordered - refundedUnshipped`）？
- **验证结论**：**PARTIAL PASS（DB 数字账本绝不超发；但存在跨通道物理双发与派单部分退款展示超发风险 — 缺陷 `E-05`、`E-08`）**
- **精确推导**：
  1. **数据库数字守恒（PASS）**：三条发货入口（`ship`、`dispatchShip`、`supplierApiShip`）在 `createOrderShipment`（`FulfillmentCases.java:212, 229`）中均严格按 **`TradeOrder (FOR UPDATE)` -> `FulfillmentDispatch (FOR UPDATE)`** 顺序加排他锁，并在同一事务内校验：
     - `TradeOrder.ship:90`：`total <= line.quantity() - refundBudget.unshippedRefundedQty().getOrDefault(id, 0)`（超量抛 `OVERSHIP`）；
     - `FulfillmentDispatch.recordShipped:100`：`total <= line.quantity() - refunded.getOrDefault(lineId, 0)`（超量抛 `SHIP_EXCEEDS_DISPATCH`）。
     因此在 MySQL 并发事务下，第二个进入锁区的请求必然读到第一个事务已提交的 `shipped` 增量，超量立即回滚拒绝。
  2. **业务通道隔离隐患（FAIL — `E-08`、`E-05`）**：
     - 商家 `shipment.create` 未限制直接发运 `SUPPLIER_DROPSHIP` 行，且 `#merchant` 前端抹除了行级代发标识并默认全量勾选，极易在供应商已线下发运但尚未回传单号的时间窗内发生“商家线上抢发成功、供应商回调报错但实物已双发”；
     - 部分未发退款后 `FulfillmentDispatch` 未记录退款核减件数，供应商门户默认预填原全量件数，提交必报 `OVERSHIP`（`E-05`）。

### 反例 4：供应商 A 能否通过门户、ERP 回调或电子面单接口操作/读取供应商 B 的派单或非自身商品行？被停用（`DISABLED`）或轮换 API Key 后的供应商能否继续回调或重放旧回执？
- **验证结论**：**PASS（租户/供应商作用域、行归属与凭证吊销重放防线严密）**
- **精确推导**：
  1. **跨供应商读隔离**：`ReadAccessPolicy.java:21-22` 将 `"dispatches"` 列入 `NO_OWNER_FAST_PATH_KINDS`，杜绝 `ownerId == supplierId` 误命中；`authorizeResource:201-204` 与 `ResourceQueryService.java:116-148` 强制校验 `isActiveSupplierMember(tx, actor, supplierId)`，供应商 A 访问供应商 B 的派单/包裹或买家原始 `TradeOrder` 均返回 `404 NOT_FOUND` 或 `403 FORBIDDEN`。
  2. **跨供应商写与非自身行拦截**：
     - 门户 `dispatch.ship`（`FulfillmentCases.java:60-67`）：校验 `caseSupport.supplier(tx, actor, dispatch.supplierId())`，且对请求内每个 `lineId` 调用 `dispatch.line(lineId)`——传入同订单下的自营仓行或供应商 B 的行立即抛 `422 DISPATCH_LINE_NOT_FOUND`；
     - ERP 回调 `/api/supplier-api/shipments`（`FulfillmentCases.java:97-101, 140-143`）：`ownedDispatch` 校验 `dispatch.supplierId().equals(supplier.id())`（不匹配抛 `404 NOT_FOUND`），并同样逐行校验 `dispatch.line(lineId)`；
     - 电子面单 `/api/waybills/issue`（`LogisticsQueryCases.java:100-106`）：同时校验 `caseSupport.supplier(tx, actor, supId)` 与 `dispatch.supplierId().equals(supId)`。
  3. **停用（`DISABLED`）或轮换/吊销 API Key 后的回调与旧回执重放拦截**：
     - `FulfillmentCases.supplierApiShip:135-139` 在查询 `CommandReceipt` **之前**先在事务内执行 `authenticatedSupplier(tx, normalizedId, candidateHash)`（常量时间比对当前 `apiKeyHash` + 校验 `supplier.active()`），且异常恢复分支（`L161`）同样重新执行 `authenticatedSupplier`！
     - 因此：**轮换或吊销 API Key 后**，持旧 Key 调用或重放历史成功过的 `externalShipmentNo` 一律先抛 `401 UNAUTHORIZED`；**停用供应商（`DISABLED`）后**，持正确 Key 调用或重放旧回执一律先抛 `403 SUPPLIER_DISABLED`；门户 `dispatch.ship` 重放同样经 `CaseSupport.authorizedReplay` 先跑 `guard` 拦截（`T124` 与 `SpecialRouteContractTest:380-390` 已覆盖）。

### 反例 5：供应商 ERP 回调重放（相同 `externalShipmentNo` 同参 vs 异参）或乱序到达
- **验证结论**：**PASS（含一处轻微空白符规范化建议）**
- **精确推导**：
  1. **同参重放（含高并发同毫秒双发）**：`receiptId = SHA256("SUPPLIER_API\n" + supplierId + "\n" + extNo)`，`fingerprint = SHA256(encode(command))`。顺序同参重放命中 `CommandReceipt` 直接返回原 `Shipment`；高并发同毫秒双发时，后拿到 `TradeOrder` 锁的事务若因库存尚足未抛 `OVERSHIP`，会在 `tx.save(CommandReceipt, -1)` 触发 MySQL 主键唯一约束冲突（`SQLState 23000` -> `DATABASE_CONSTRAINT_CONFLICT`），自动回滚已写的第二条 `Shipment` 与 `shipped` 增量，并由 `catch` 块（`FulfillmentCases.java:157-166`）回读首个已提交 `CommandReceipt` 安全返回同一 `Shipment`（`MySqlVerification:197-222` 已实测）。
  2. **同 `externalShipmentNo` 异参重放**：`replayShipment` -> `CaseSupport.authorizedReplay` 比对 `prior.fingerprint().equals(receipt.fingerprint())` 失败，抛 `409 IDEMPOTENCY_CONFLICT`。
  3. **多包裹乱序到达**：不同包裹具有不同 `externalShipmentNo`，在 `TradeOrder` 与 `FulfillmentDispatch` 上做整数加法累加 `shipped`，满足交换律且受同一上限约束，乱序到达结果完全一致。
  4. *微瑕提示*：`FulfillmentCases.java:125-129` 中 `receiptId` 使用了 `.strip()` 后的 `extNo`，而 `fingerprint` 直接编码原始 `command`；若 ERP 首次传 `" PKG-1 "`、重试传 `"PKG-1"`，会因指纹不等误报 `409 IDEMPOTENCY_CONFLICT`，建议先构造字段归一化后的 `SupplierApiShip` 再算 `fingerprint`。

### 反例 6：部分发货后买家申请全额退款或超过未发货余量的仅退款
- **验证结论**：**PARTIAL FAIL（运费拦截正确，但存在签收抢跑双损 `E-02`、在途退款后无法签收 `E-03` 及派单失步 `E-05`）**
- **精确推导**：
  1. **部分发货后申请含运费全额退（`includeFreight = true`）**：`AfterSalesCases.open:43-47` 严格要求 `order.shipped` 全为 `0` 且申请总件数等于订购总件数，否则抛 `422 FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER`（正确）。
  2. **部分发货后申请超过未发货余量的 `REFUND_ONLY`（`includeFreight = false`）**：
     - 领域设计允许 `REFUND_ONLY` 同时覆盖“未发货余量 + 快递在途丢损余量 + 签收后免退货协商余量”，由商家人工审核把关（`AfterSalesCases.review`），并在退款确认时由 `RefundFulfillmentAllocation.forRefundOnly`（`RefundFulfillmentAllocation.java:37-75`）按优先级 **先扣真正未发货量 `genuinelyUnshipped` -> 再扣未核销自提 `READY` 量 -> 再扣快递在途未收量 `inTransitAvailable` -> 剩余归入签收后免退货退款**。
     - **暴露出的三大联动缺陷**：
       - 若在途 `REFUND_ONLY` 尚未完成渠道退款（`held > 0`），买家抢先点击 `shipment.receive` 全量签收，会绕过 `inTransitAvailable` 扣减造成双损（`E-02`）；
       - 若在途部分 `REFUND_ONLY` 正常确认（`inTransitRefundedQty > 0`），双端前端“确认收货”按钮均未扣减 `inTransitRefundedQty`，买家点击必报 `422 OVER_RECEIPT` 永久无法完结订单（`E-03`）；
       - 若代发单部分未发退款确认，供应商 `FulfillmentDispatch` 未同步显示核减量，导致供应商按原量发货报错或线下超发（`E-05`）。

### 反例 7：发货/电子面单取号与买家申请仅退款同时并发执行
- **验证结论**：**PARTIAL FAIL（`ship` 与 `aftersales.open` 数据库锁闭环；`/api/waybills/issue` 事务外外部调用存在漏检与孤儿面单 — 缺陷 `E-07`）**
- **精确推导**：
  1. **发货（`ship` / `dispatchShip` / `supplierApiShip`）vs 申请仅退款（`aftersales.open`）**：
     - 两者均对同一行 `TradeOrder` 获取 `SELECT ... FOR UPDATE` 排他锁（锁序分别为 `TradeOrder -> FulfillmentDispatch` 与 `UserAccount -> TradeOrder`，无环无死锁）。
     - 若 `aftersales.open` 先获锁提交，则 `refundBudget.held() > 0`，随后获锁的发货事务在 `TradeOrder.ship:83` 立即抛 `422 AFTERSALES_BLOCKS_NEW_SHIPMENT`；
     - 若发货事务先获锁提交，则 `order.shipped > 0`，随后获锁的 `aftersales.open` 若勾选了退运费则立即抛 `FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER`，否则按已发货状态冻结售后额度。**强一致闭环**。
  2. **电子面单取号（`/api/waybills/issue`）vs 申请仅退款/并发发完 —— 【失守 `E-07`】**：
     - `LogisticsQueryCases.issueWaybill:98-155` 先在 `readOnly` 快照中做残缺检查（甚至未检查 `order.state == "ACTIVE"`、`order.refundBudget().held() == 0`、剩余待发量 `> 0`，供应商分支甚至未读 `TradeOrder`），随后在事务外直接调用 `waybill.create(req)`（最长 10s HTTP 调用）。
     - 即使取号前或取号期间订单已被发起仅退款、已全额退款关闭或已被另一员工发完，外部快递商依然成功生成计费电子面单；事后提交 `shipment.create` 被拒时，因系统未持久化面单记录且 `WaybillPort.cancel` 全库零调用，产生无法自动回收的孤儿面单与实名收件信息外泄。

### 反例 8：门店自提核销（`shipment.pickup`）与订单取消、售后申请/退款同时并发执行；自提单创建多个 `Shipment` 或部分退款后核销数量与有效期校验
- **验证结论**：**PARTIAL FAIL（并发锁竞争与防双损闭环；但存在自提码过期永久死锁 `E-04`、多包退款随机扣减 `E-04` 及微信同步误判 `E-06`）**
- **精确推导**：
  1. **并发锁竞争（PASS）**：
     - 订单取消（`order.cancel`）仅限 `PENDING_PAYMENT + UNPAID`，与存在自提单的 `ACTIVE + PAID` 状态严格互斥；
     - `shipment.pickup` 按 `TradeOrder (FOR UPDATE) -> Shipment (FOR UPDATE)` 加锁，与 `aftersales.open`（`UserAccount -> TradeOrder`）及 `applyRefundFact`（`TradeOrder -> ... -> Shipment`）完全同序串行化。只要存在未决售后（`held > 0`），`validatePickupOrderState:482` 立即以 `422 AFTERSALES_BLOCKS_HANDOVER` 阻断查码、取码和核销；一旦退款确认，`reduceOrCancelReadyPickup` 原子扣减 `READY` 包裹件数（扣至 0 则置 `CANCELLED` 并清空 `pickupHash`），后续核销只交付扣减后的剩余件数（`R401` 已验证）。
  2. **有效期死锁与多包裹部分退款缺陷（FAIL — `E-04`、`E-06`）**：
     - 一旦 `now >= pickupExpiresAt`，核销被 `PICKUP_CODE_EXPIRED` 拦截，但全系统无延期或作废重发命令，且 `TradeOrder.shipped` 已被该过期 `READY` 包裹占满导致新调 `shipment.create` 报 `OVERSHIP`，订单永久死锁（`E-04`）；
     - 多个 `READY` 包裹并存且发生部分仅退款时，`RefundFulfillmentAllocation.forRefundOnly:43` 按 `ship_<UUID>` 字符串排序扣减而非按 `pickupExpiresAt` 升序优先核减临期/已过期包裹（`E-04`）；
     - 多包自提下核销首包时，`WechatShippingSyncCases.prepareUpload` 误用 `order.shipped()` 而非 `order.received()` 判断 `allDelivered`（`E-06`）。

### 反例 9：同一自提码（或旧批次提货码）被重复核销，或跨门店/跨商家尝试核销
- **验证结论**：**PARTIAL PASS（防重复核销、旧码隔离、跨商家隔离及暴力猜码限流严密；同商家内跨门店核销未隔离 — 缺陷 `E-10`）**
- **精确推导**：
  1. **防重与旧码隔离（PASS）**：核销成功后 `Shipment.state` 原子跃迁为 `"RECEIVED"`（带乐观锁 `old.version()` CAS）；同幂等键重放返回原结果不重复累加 `received`，异幂等键重放立即被 `FulfillmentCases.pickup:417` 与 `Shipment.handover:79` 以 `422 PICKUP_ALREADY_USED_OR_UNAVAILABLE` 拒绝。每个 `Shipment` 拥有独立 `shipmentId`，`pickupCode = HMAC-SHA256(PICKUP_SECRET, "pickup:" + shipmentId) % 10^8`，旧批次码无法匹配新批次 `pickupHash`。
  2. **跨商家隔离与双层限流（PASS）**：`lookupPickupByCode` 校验当前账号对 `merchantId` 拥有 `merchant.pickup.verify` 权限，且数据库扫描限定 `merchant_id = merchantId`；`ApiRouter.executePickupProtected` + `FulfillmentCases.reservePickupAttempt` 实施 5 分钟滑动窗口原子预占槽位限流（单操作员每店最多 8 次错码、单 IP 每店最多 20 次错码，成功核销仅释放当次槽位绝不清零历史失败计数）。
  3. **同商家跨门店（`PickupPoint`）核销未隔离（FAIL — `E-10`）**：当同一自营主体或连锁商家配置多家直营门店（`PickupPoint`）时，权限仅绑定到 `merchantId` 而非 `pickupPointId`，且 `Shipment` 未存储 `pickupPointId`、核销请求也不校验门店 ID，导致甲门店店员可通过输码核销台误核销乙门店备货的自提单。

### 反例 10：订单被标记为 `COMPLETED` 时，是否绝对保证 `received + confirmedCancelledBeforeReceive == ordered` 且不存在未决售后/在途未收包裹/未发余量？
- **验证结论**：**FAIL（发现两类提前误判 `COMPLETED` 与两类卡死无法 `COMPLETED` 场景 — 缺陷 `E-02`、`E-03`、`E-04`、`E-12a`）**
- **精确推导**：
  1. **正常部分发货 + 剩余未发退款确认**：
     - 先收货后退未发：`applyRefund`（`TradeOrder.java:131-136`）在 `budget.held() == 0 && received + unshippedRefunded + inTransitRefunded >= ordered && refunded < totalCents` 时将 `ACTIVE` 转为 `COMPLETED`（正确）；
     - 先退未发后收货：`receiveDelta`（`TradeOrder.java:107-110`）在收齐剩余包裹时转为 `COMPLETED`（正确）。
  2. **【提前错误变为 `COMPLETED` 漏洞 1 — 存在未决售后】（`E-02`）**：
     - `TradeOrder.receiveDelta:107-110` **未校验 `refundBudget.held() == 0`**！当买家已就部分商品发起售后（`APPLIED` / `APPROVED` / `DISPUTED` / `RETURN_REQUIRED` / `RETURN_IN_TRANSIT` / `REFUNDING`，即 `held() > 0`），此时买家对最后一包快递点击确认收货，订单在存在未决售后的情况下直接提前变为 `COMPLETED`！
  3. **【提前变为 `COMPLETED` 语义混淆 2 — 零实收有运费结案】（`E-12a`）**：
     - 当含运费订单在途全损执行整单货款 `REFUND_ONLY`（因已发货不可退运费，`received = 0, inTransitRefunded = ordered, refunded = goodsCents < totalCents`），`applyRefund` 将零件实收的订单置为 `COMPLETED`（“交易完成”），混淆了有损结案与有效整单签收验收。
  4. **【永久卡死无法 `COMPLETED` 漏洞 1 — 快递在途部分退款后】（`E-03`）**：
     - 快递包裹发生部分在途 `REFUND_ONLY` 确认后（`inTransitRefundedQty > 0`），小程序与 PC 买家中心点击“确认收货”固定传原包裹全量 `shipment.quantities`，被后端 `OVER_RECEIPT` 拦截，买家无任何前端途径完成剩余件数签收，订单永久卡在 `ACTIVE`。
  5. **【永久卡死无法 `COMPLETED` 漏洞 2 — 门店自提码过期后】（`E-04`）**：
     - 自提包裹超过 `pickupExpiresAt` 后既无法核销也无法重发新包裹，若不强退整单则永久卡在 `ACTIVE`。

### 反例 11：微信小程序发货信息同步（`WechatShippingSync`）：（a）超时/失败恢复；（b）改单号重传；（c）分批发货 + 部分未发退款后 `is_all_delivered` 是否卡死
- **验证结论**：**FAIL（11a 基本闭环但有收货后纠错死角 `E-11`；11b 单包改单闭环；11c 确证永久卡死在 `is_all_delivered=false` `E-01`；另有自提多包误报 `E-06`）**
- **精确推导**：
  - **（a）本地发货成功但微信接口超时/失败恢复**：
    - 本地发货事务仅写 `OutboxEvent`，绝不外呼阻塞发货；`ReliabilityJobs.dispatch()` 事务内幂等生成 `WechatShippingSync(PENDING)`；`WechatShippingSyncCases.sweep()` 事务外调 `WechatShippingAdapter`（内置 `40001/42001` access_token 强制刷新重试一次），失败则通过 `markFailed` 按指数退避（最大 3600s）重试最多 8 次，满 8 次转 `DEAD` 并记录 `WechatShippingSyncDead` 事件，支持平台财务在 `#platform` 点击“重新同步”（`wechatShipping.retry`）重置回 `PENDING`。
    - **死角（`E-11`）**：若因商家手填未映射快递名（如“百世快运”）或填错单号导致微信拒收，而买家已先点击了 `shipment.receive`（`Shipment` 锁定不可 `correctTracking`）或单次改单机会已用完，则财务点 `wechatShipping.retry` 只能无限重推原错误参数，无运维修正入口；另若历史记录缺失 `payerOpenId` 且买家已注销，`prepareUpload` 返回 `null` 但不置 `FAILED` 也不推进 `nextAttemptAt`，导致每轮 `sweep()` 永久空转重扫。
  - **（b）运单号修改（`shipment.correctTracking`）后同步更新**：
    - `FulfillmentCases.correctTracking:186-194` 在同一事务内 `findForUpdate(WechatShippingSync)` 调用 `updateCorrectedTracking` 更新 `expressCompany`、`trackingNo` 并将状态重置为 `PENDING`（`attempts=0, nextAttemptAt=now`），同时发射 `ShipmentTrackingCorrected` Outbox 事件兜底（若 `GoodsShipped` 尚未消费则由后续 Outbox 幂等更新），下一轮 `sweep()` 自动向微信重传修正单号（`T153` 已覆盖）。
  - **（c）多包裹分批发货 + 部分未发货退款后 `is_all_delivered` 卡死 —— 【确证 P0 缺陷 `E-01`】**：
    - 当订单先发第 1 包（如 10 件发 6 件），`sweep()` 已向微信上报 `delivery_mode=2, is_all_delivered=false` 并将 `wxship_<ship1.id>` 置为 `SYNCED`；随后剩余 4 件未发商品完成 `REFUND_ONLY` 退款确认（`unshippedRefundedQty = 4`）。此时订单已无任何待发商品（不可再建第 2 包），`applyRefundFact` 完全不触碰 `WechatShippingSync`，且 `wechatShipping.retry` 拒绝 `SYNCED` 状态，导致微信侧**永久卡死在 `is_all_delivered=false` 部分发货态**，小程序交易结算资金被永久冻结！

### 反例 12：物流轨迹查询与实际收货/有效业务验收是否严格区分
- **验证结论**：**PASS（严格读写物理隔离）**
- **精确推导**：
  - `LogisticsQueryCases.shipmentTracking:55-90` 使用 `uow.readOnly` 只读事务读取参数，在事务外查询 `LogisticsTrackingPort` 并直接返回只读 `TrackingResult` DTO；`JdbcRepository.java:30` 在只读连接上硬编码禁止任何 `save` 写操作（抛 `READ_ONLY_TRANSACTION`），且定时任务 `ReliabilityJobs` / `JobRunner` 从不轮询物流轨迹。即使承运商返回 `DELIVERED`（已签收），`Shipment.state` 与 `TradeOrder.state` 绝不自动变更，必须经买家本人调用 `shipment.receive` 或门店核验买家 8 位自提码 `shipment.pickup` 方可记入有效收货。

---

---

## 六、专项 F：售后、退货与跨 8 域退款联动矩阵及 9 大反模式排查


### 3.1 10 类业务路径跨 8 域端到端状态追踪矩阵

| 路径 | 1. 售后核心 (`AfterSalesCase`) | 2. 订单与预算 (`TradeOrder` / `RefundBudget`) | 3. 支付与退款 (`PaymentOrder` / `RefundOrder`) | 4. 库存与清仓 (`InventoryItem`) | 5. 履约/派单/微信发货 (`Shipment` / `Dispatch` / `WechatShipping`) | 6. 供应商结算 (`SupplierReconciliation`) | 7. 自营发票 (`InvoiceRequest`) | 8. 财务对账与看板 (`Reconciliation` / `Dashboard`) | 审计结论与关联缺陷 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1. 未发货仅退款（全额/部分 & 含/不含运费）** | `APPLIED -> APPROVED -> REFUNDING -> REFUNDED` | 全额含运费：`CLOSED`；全额不含运费或分2次退满：**误入 `COMPLETED` 且运费锁死** | `RefundOrder=SUCCEEDED`；`PaymentOrder.refundedCents += amt` | `onHand` 不变，`refundRestockQuota += qty`（清仓商家端缺调回按钮） | `held>0` 阻断 `ship`，但**不阻断 `/api/waybills/issue`**；全退时 `Dispatch=CANCELLED` | `unshippedRefunded` 不计入 `netShipped`；但混装单串入整单 `refundedCents` | `REQUESTED->REJECTED`；`ISSUED->RED_FLUSH_REQUIRED`；**`RED_FLUSHED` 静默漏转** | 商家发货台未扣 `unshippedRefundedQty` | **存在缺陷**：`F-03`, `F-04`, `F-05`, `F-08`, `F-11`, `F-12` |
| **2. 部分发货后的未发货部分仅退款** | `APPLIED -> APPROVED -> REFUNDING -> REFUNDED` | `unshippedRefundedQty += qty`；若已发部分已全收则转 `COMPLETED` | 部分退款落账 | `refundRestockQuota += qty` | **部分未发退款后 `FulfillmentDispatch` 不更新且不暴露已退数**；拆单首包已同步微信后**永不补报 `is_all_delivered=true`** | `netShipped` 正常，整单 `refundedCents` 串账 | 同上 | `fulfillmentState()` 永卡 `PARTIALLY_SHIPPED` | **存在高危缺陷**：`F-04`, `F-09`, `F-11`, `F-12` |
| **3. 已发货（在途 vs 已收货）`RETURN_REFUND` 与 `REFUND_ONLY` 边界** | 在途禁 `RETURN_REFUND`；已收货允许 `RETURN_REFUND` 或 `REFUND_ONLY` | **已收货 `REFUND_ONLY` 被贪心算入 `unshipped` / `inTransit`，误转 `COMPLETED`**；**在途售后未决时买家仍可 `receive` 提前转 `COMPLETED`** | 退款金额按行冻结落账 | **未退货 `REFUND_ONLY` 仍加 `refundRestockQuota`，清仓可违规回补重售** | 次包收货或后续发货被 `ORDER_NOT_ACTIVE` / `OVER_RECEIPT` / `OVERSHIP` 卡死 | 分批已收破损 `REFUND_ONLY` 误算为未发退款，**多付供应商货款** | 同上 | 提前 `COMPLETED` 掩盖在途异常 | **存在致命缺陷**：`F-01`, `F-02`, `F-05` |
| **4. 门店自提（备货前 / `READY` 未核销 / 核销后）** | 备货前/`READY` 仅允许 `REFUND_ONLY`；核销后允许两者 | `held>0` 阻断 `pickup`；确认退款扣减 `shipped` 并累加 `unshippedRefundedQty` | 正常 | 同上 | 全退 `Shipment=CANCELLED` 并清空 `pickupHash`；但**首提瑕疵 `REFUND_ONLY` 会误作废次批 `READY` 自提单**；**`pickupExpiresAt` 过期后部分退余量永久死锁** | 自提不支持代发（无影响） | 同上 | 0 运费自提传 `includeFreight=true` 误报 `FREIGHT_ALREADY_REFUNDED` | **存在缺陷**：`F-01`, `F-07`, `F-08` |
| **5. 同单多次部分售后与分币尾差（`RefundBudget`）** | 非整除行限制同时仅 1 笔在途售后 | $G \ge Q$ 时顺序多笔退满 100% 吸收尾差；**清仓议价 $G < Q$ 时部分退款 `proportional=0` 报错** | 多笔 `refund_as_*` 独立落账 | 累加 `refundRestockQuota` | 正常 | 行级数量累加 | **多次部分退款击穿 `RED_FLUSHED` 与历史票据留存** | 对账支持同支付单多笔退款匹配 | **存在致命缺陷**：`F-03`, `F-08` |
| **6. 撤回（`withdraw`）、超时关闭（`ReliabilityJobs`）与重申** | `APPLIED/REJECTED/DISPUTED/RETURN_REQUIRED -> CLOSED` | `release` 100% 精确归还行数量、行金额、运费冻结，支持无损重申 | 未生成 `RefundOrder` | 无副作用 | 释放后解除发货/自提阻断；**但买家停在 `RETURN_REQUIRED` 不填单号或停在 `APPROVED` 永无超时/取消出口** | `heldRefundCents` 归零 | 解除开票阻断 | 正常 | **存在缺陷**：`F-07` |
| **7. 商家审核拒绝（`review`）与平台争议仲裁（`dispute`）** | 商家拒 `-> REJECTED`；申诉 `-> DISPUTED`；平台支持买家 `-> RETURN_REQUIRED/APPROVED`，支持卖家 `-> CLOSED` | 平台支持卖家立即 `release` 预算；防无限申诉闭环严密 | 仲裁本身不触碰外部资金，须再经 `requestRefund` + 双人复核 | 无副作用 | 仲裁期间保持 `held>0` 阻断发货 | 正常 | 保持阻断 | `disputedAfterSales` 统计正常；终态重按仲裁报 `403` 而非 `422` | **存在缺陷**：`F-10`（含单号填错仲裁跳步） |
| **8. 退款发起、渠道 `ABNORMAL`/`CLOSED` 与失败恢复** | `APPROVED -> REFUNDING -> REFUNDED`（**无逆向回退或关闭分支**） | **`REFUNDING` 下预算永久锁定，除非退款 `SUCCEEDED`** | 微信 `CLOSED` 被并入 `ABNORMAL`，禁止原单或换单线上重退，仅允许线下打款结清 | 仅 `SUCCEEDED` 时更新 | 持续锁定 `held>0` | 持续显示 `heldRefundCents` | 持续阻断 | **微信异常单线下银行退款导致微信与银行双边对账同时失配**；看板 `pendingRefunds` 漏算 `EXECUTING` | **存在高危缺陷**：`F-06`, `F-07`, `F-12` |
| **9. 退货回填（`return`）、商家验货（合格 vs 拒收）与回补** | 后端支持 `inspect(false) -> REJECTED -> dispute/withdraw/expire`；**但商家端 Web UI 无拒收按钮** | 拒收重置 `reviewDeadline` 并保留 `held`；撤回/超时/仲裁败诉均精确释放 | 验货通过后方可 `requestRefund` | 退款确认增配额，商家调 `inventory.adjust` 回补 | **退货物流单号填错不可更正；拒收后若平台仲裁通过因 `returnTracking!=blank` 直接跳至 `APPROVED`** | `postReceiptRefunded` 扣减 `netShipped`/`netReceived` | 同上 | 商家看板 `pendingAfterSales` 漏算 `APPROVED` | **存在缺陷**：`F-10`, `F-12` |
| **10. 退款对自营发票与供应商对账的联动** | `REFUNDED` | 净额 `total - refunded` | `SUCCEEDED` | — | `Dispatch` 仅全退完时改状态 | **混装单泄露并错挂整单零售退款额** | **`RED_FLUSHED` 二次退款不转 `RED_FLUSH_REQUIRED`；缺红冲金额可致双倍开票；重开/再红冲抹除历史蓝红票致 PDF 404** | — | **存在致命缺陷**：`F-03`, `F-04`, `F-11` |

---

### 3.2 9 大致命反模式排查结果对照表

| 反模式编号与命题 | 审计判定 | 命中缺陷编号与核心证据摘要 |
| :--- | :---: | :--- |
| **1. 钱货两空**（拿到退款同时货仍发出，或在途包裹仍可签收且不扣账） | **命中（P0）** | **`F-02`**（在途 `REFUND_ONLY` 未确认前买家可调 `shipment.receive` 全量签收，随后退款确认仍放款且买家保全部收货记录）；**`F-04`**（售后进行中或部分退款后，商家/供应商仍可调 `/api/waybills/issue` 取真实电子面单打单揽收，录单时才报错拦截造成实物已发且退款照付）。 |
| **2. 既完成退款又继续发货（尤其 `FulfillmentDispatch` 代发派单）** | **命中（P0）** | **`F-04`**：部分未发货退款确认后，`FulfillmentDispatch` 既不扣减行应发数也不记录已退数，供应商无权读 `TradeOrder`，`#supplier` 门户与 CSV 仍显示原全量应发数并默认按原全量打电子面单出库；直至回传单号时才触发 `OVERSHIP` 事后报错。 |
| **3. 已交付商品被错误当作未交付（或未交付被当作已交付）** | **命中（P0）** | **`F-01`**（分批履约下已收货/已提货商品申请 `REFUND_ONLY` 被贪心划入 `fromUnshipped` / `fromPickup` / `fromTransit`）；**`F-02`**（申请在途 `REFUND_ONLY` 后买家先点收货，退款确认时被静默划入 `fromDelivered`）；**`F-05`**（未退货的在途/已收 `REFUND_ONLY` 全部被算进 `returnAllowanceByStock`）。 |
| **4. 退款额度重复消耗或永久锁死** | **命中（P1）** | 未发现额度重复消耗（`RefundBudget.move` 与行锁防重严密），但发现 **3 处永久锁死**：**`F-08`**（分 2 次退完未发货整单导致运费永久锁死无法退还）；**`F-07`**（`RETURN_REQUIRED` 买家不填单号、`APPROVED` 协商放弃退款、微信退款 `CLOSED` 后无取消关单释额通道，导致 `held` 额度永久锁死）。（注：清仓 `TAKE_ALL` 因 `OrderLine.quantity==1` 且 `Checks.qty >= 1`，无法传入部分数量；传错 `lineId` 由 `INVALID_ORDER_LINE` 拦截。） |
| **5. 未真实退货就自动恢复可售库存，或真实未出库退款后无法回补** | **部分命中（P1）** | 退款不会自动增加 `onHand`（遵守 `R-T14`），但 **`F-05`** 揭示：（1）已签收不退货或途中丢损的清仓 `REFUND_ONLY` 也被授予 `refundRestockQuota`，使不可补货的清仓品可无实物调增 `onHand` 重售；（2）真实未出库退款的清仓品在 `#merchant` 后台 `ClearanceLotsPage.tsx` 缺少库存调回入口。 |
| **6. 多个并发售后占用相同行数量或产生分币尾差冲突** | **免疫（局部边界见 `F-08`）** | `AfterSalesCases.open` 首步 `tx.getForUpdate(TradeOrder.class)` 串行化同单并发请求，配合 `RefundBudget.reserve` 的 `NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS` 守卫，并发互斥严密。唯清仓议价 $G < Q$ 时存在算术 0 分拦截（`F-08`）。 |
| **7. 平台仲裁修改已确定的外部资金事实，或对已关闭/已退款单重复仲裁** | **免疫（微小异常码偏差见 `F-10`）** | `AfterSalesCase.review` 严格限定 `APPLIED \| DISPUTED`，无法修改 `REFUNDING`/`REFUNDED`/`CLOSED` 或外部 `RefundOrder`/`PaymentOrder` 事实（仅在非 `DISPUTED` 态由平台调用时误报 `403 FORBIDDEN` 而非 `422 INVALID_AFTERSALES_STATE`；另退货填错单号仲裁存在跳步至 `APPROVED` 问题见 `F-10`）。 |
| **8. 订单显示 `COMPLETED` 但仍有未决售后/退款或在途包裹；或售后完结收完货却永卡 `ACTIVE`** | **双向全部命中（P0 / P1）** | **提前 `COMPLETED`**：**`F-02`**（`TradeOrder.receiveDelta` 漏检 `refundBudget.held() == 0`，售后/退款未决时收货直接变 `COMPLETED`）与 **`F-01`**（次包在途时首包 `REFUND_ONLY` 误扣 `inTransit` 使订单直接变 `COMPLETED`，次包永卡 `SHIPPED`）。<br/>**永卡 `ACTIVE`**：**`F-07`**（门店自提 `READY` 过 `pickupExpiresAt` 后部分退款或售后关闭，余量既不可核销也不可重发，订单永卡 `ACTIVE`）。 |
| **9. `lineId` 错位，或部分退款后开票可开金额/二次退款红冲状态计算错误** | **命中（P0）** | `lineId` 归属在 `TradeOrder.line(id)` 有校验（仅 `SupplierReconciliationQueryService` 混装单存在跨行金额污染 `F-11`）；但**发票联动命中致命缺陷 `F-03`**：（1）已红冲 `RED_FLUSHED` 状态下发生第 2 次部分退款不会再转 `RED_FLUSH_REQUIRED`；（2）无红冲金额字段导致部分红冲下重开蓝票产生双倍税票；（3）重开/二次红冲直接覆盖抹除历史蓝票与红字票号及 PDF 授权！ |

---

---

## 七、专项 G：财务、对账、发票与结算 10 项核心验证


### 验证 1：跨收款主体 / 跨商家 / 跨渠道错误匹配 & `CAPTURED_EXCEPTION` / `reverseLate` 归集

1. **测试渠道与模拟器渠道是否混入正式对账？**
   - **生产环境隔离（通过）**：`RuntimeWiring.wechatPaySimulatorEnabled`（`RuntimeWiring.java:235-253`）强制要求 `LIVE_MODE=true` 或配置任意真实微信商户凭据时严禁开启 `WECHAT_PAY_SIMULATOR_ENABLED`（直接抛异常拒绝启动）；`PaymentCases.testConfirm`（`PaymentCases.java:234`）在 `settings.liveMode() == true` 时抛 `TEST_CHANNEL_DISABLED`。
   - **非生产环境渠道隔离**：`ReconciliationCases` 若传入 `channel="WECHAT"`，通过 `matchesScope`（`ReconciliationCases.java:204, 238, 300-303`）严格过滤 `payment.channel().equals("WECHAT")`，`TEST` 或 `BANK` 流水不会混入 `WECHAT` 指定渠道对账；若调用方不传 `channel`（`filterChannel == null`），则汇总该商家名下全部成功流水，此时账单行若带 `row.channel` 仍按 `(channel, payeeRef, externalNo)` 精确匹配（`StatementMatching.java:163-175`）。
2. **跨商家 / 跨渠道 / 跨收款主体匹配反例推导**：
   - **跨渠道（`BANK` vs `WECHAT`）**：
     - 正常收款与原路退款下，若命令指定 `channel="WECHAT"` 而账单行传 `channel="BANK"`，在 `ReconciliationCases.java:98-99` 直接抛 `STATEMENT_CHANNEL_MISMATCH`；若命令未指定 `channel`，`ExternalBucket.match` 按 `ScopePair(channel, payeeRef)` 匹配，`BANK` 行绝不会消费 `WECHAT` 内部单。
     - **反例证伪（缺陷 `G-02`）**：当 `WECHAT` 退款因买家卡注销进入 `ABNORMAL`，财务通过网银向买家线下打款并调用 `POST /api/wechat/refund-abnormal-resolve`（`WechatPaymentCases.java:300-335`）填入网银流水号 `BANK-WIRE-001` 后，`RefundOrder` 变为 `SUCCEEDED`。由于 `RefundOrder` 无独立 `channel`/`payeeRef` 字段，`ReconciliationCases.java:237-240` 与 `StatementMatching.java:58-61` 强制使用 `parentPayment.channel()`（`"WECHAT"`）和 `parentPayment.payeeRef()`：
       - 核对微信账单（`channel="WECHAT"`）时：微信账单中无此成功退款，必误报 `EXTERNAL_REFUND_MISSING:<refundId>`；
       - 核对银行账单（`channel="BANK"`）时：网银账单中有这笔真实出款 `BANK-WIRE-001`，但本地将该 `RefundOrder` 排除在 `BANK` 范围之外，必误报 `UNKNOWN_EXTERNAL_REFUND:BANK-WIRE-001`！
   - **跨商家 / 跨收款户（商家 A vs 商家 B）**：
     - 内部扫描按 `Repository.Query(null, command.merchantId(), "SUCCEEDED", ...)` 严格限定在目标 `merchantId` 名下（`ReconciliationCases.java:201-202, 218-219`），不会把商家 A 的外部流水消掉商家 B 的内部支付单。
     - **反例证伪（缺陷 `G-09`）**：
       1. `MerchantOnboardingCases.reviewMerchant`（`L73, 77`）校验 `Checks.text(command.payeeRef(), ...)` 后丢弃了 `.strip()` 返回值，将原始含尾随空格的 `"wx_mch_01 "` 存入 `Merchant.payeeRef` 并传递至 `PaymentOrder.payeeRef`；而对账时 `normalizePayeeRef`（`ReconciliationCases.java:271-274, 309-314`）做了 `.strip()` 得到 `"wx_mch_01"`，导致 `matchesScope`（`L302`）`"wx_mch_01".equals("wx_mch_01 ") == false`，本地全部收退款被漏筛，外部账单全报 `UNKNOWN_EXTERNAL`！
       2. 系统未对 `Merchant.payeeRef` 做跨商家 `unique_claim` 唯一认领。若审批员误将商家 A 与商家 B 配成同一 `payeeRef`，拿该收款户全量账单对商家 A 对账时，商家 B 的所有真实交易全部误报为 `UNKNOWN_EXTERNAL` / `UNKNOWN_EXTERNAL_REFUND`。
3. **`CAPTURED_EXCEPTION`（迟到款）与 `payment.reverseLate`（迟到款冲正）在各模块中的归集核查**：
   - **`ReconciliationCases` & `StatementMatching`**：
     - 迟到款到账时，`PaymentCases.recordSuccess`（`L283-297`）将 `PaymentOrder` 置为 `SUCCEEDED`（记录真实 `paidAt`），同时将 `TradeOrder` 置为 `state="PAYMENT_EXCEPTION", paymentState="CAPTURED_EXCEPTION"`。因此 `ReconciliationCases.java:201-210` **已将其纳入本地成功收款集合**，与微信/银行账单中的真实入账匹配，**不会漏算真实收款**。
     - 迟到款冲正时，`AfterSalesCases.reverseLatePayment`（`L254-280`）创建 `RefundOrder(id="late_"+orderId, state="REQUESTED")`；经微信原路退回或 `refund.confirm` 确认后，`RefundOrder.state` 变为 `"SUCCEEDED"`，`TradeOrder` 变为 `state="CANCELLED", paymentState="REFUNDED_EXCEPTION"`（`AfterSalesCases.java:391-400`）。因此 `ReconciliationCases.java:218-241` **已将其纳入本地成功退款集合**，与渠道退款账单匹配，**不会漏算真实退款**。
     - **反例证伪（缺陷 `G-08`）**：`StatementMatching.java:49-50` 额外检查 `exceptionalOrderIds.contains(payment.orderId())`，而 `exceptionalOrderIds`（`ReconciliationCases.java:253-260`）读取的是**当前实时** `order.state().equals("PAYMENT_EXCEPTION")`。若 Day 1 `23:55` 发生迟到款，财务在 Day 2 `09:00` 冲正前对 Day 1 对账，尽管银行/微信账单与本地收款完全一致，结果仍为 `MISMATCH_DETECTED`（报 `PAYMENT_EXCEPTION:<orderId>`）；待 `09:30` 完成 `reverseLate` 退款后重跑同一份 Day 1 账单，由于 `TradeOrder.state` 已变为 `"CANCELLED"`，Day 1 对账结果突变为 `MATCHED`（历史期间对账结论随运行时间漂移）。
   - **`DashboardQueryService`**：
     - **反例证伪（缺陷 `G-04`）**：`DashboardQueryService.java:50, 55-61` 扫描所有 `PaymentOrder(state="SUCCEEDED")` 直接计入 `paidOrders` 与 `paidGmvCents`，**完全未排除 `PAYMENT_EXCEPTION`（`CAPTURED_EXCEPTION` / `REFUNDED_EXCEPTION`）**，把已取消未成交的异常迟到款当成了正常“已付订单”和“成交额（GMV）”！

---

### 验证 2：对账时间区间边界（相邻期间毫秒/秒级边界）

- **源码验证**：`ReconciliationCases.java:296-298`：
  ```java
  private static boolean inWindow(Instant time, Instant periodStart, Instant periodEnd) {
      return time != null && !time.isBefore(periodStart) && time.isBefore(periodEnd);
  }
  ```
- **数学推导**：
  - `!time.isBefore(S) && time.isBefore(E)` 严格等价于左闭右开区间 $[S, E)$。
  - 设昨日期间为 $W_1 = [T_0, T_1)$（例如 `[2026-11-28T00:00:00+08:00, 2026-11-29T00:00:00+08:00)`，即 UTC `[2026-11-27T16:00:00Z, 2026-11-28T16:00:00Z)`），今日期间为 $W_2 = [T_1, T_2)$。
  - 若某笔流水恰好发生在边界纳秒/毫秒 $t = T_1$：
    - 在 $W_1$ 中：`t.isBefore(T_1)` 为 `false` $\implies t \notin W_1$；
    - 在 $W_2$ 中：`!t.isBefore(T_1)` 为 `true` 且 `t.isBefore(T_2)` 为 `true` $\implies t \in W_2$。
  - 外部账单行若携带 `row.occurredAt`（`ReconciliationCases.java:102-104`），同样使用同一个 `inWindow` 校验。
- **后端结论**：后端区间划分为严格不重叠且无缝衔接的 $[S, E)$ 半开区间，**相邻期间边界毫秒/秒级流水既不重复统计也不漏统计**。
- **前端边界隐患（缺陷 `G-12`）**：管理后台 `ReconciliationSection.tsx:448-452` 使用 `<input type="datetime-local">` 采集起止时间并通过 `Date.parse(...)` 按**浏览器所在操作系统本地时区**转为 UTC ISO 字符串，而列表展示 `formatShanghaiDateTime`（`domainLabels.ts:198`）固定按 `UTC+8` 渲染。若财务人员浏览器时区非 `Asia/Shanghai`（如海外出差、容器/远程桌面默认 UTC），输入的 `00:00:00` 会整体偏移 8 小时。

---

### 验证 3：迟到回调与跨期归属（渠道发生时间 vs 本地确认时间）

1. **支付流水归属时间**：
   - **微信支付**：`WechatPaymentCases.java:234`（回调）与 `L169`（主动查单）传入 `result.paidAt()`；在 `WechatV3Gateway.java:368` 解析微信官方 `success_time`（RFC3339 含时区偏移如 `+08:00`，`OffsetDateTime.parse(...).toInstant()` 精确转换为 UTC `Instant`）。若极端情况下渠道未返回 `success_time`（`paidAt == null`），`PaymentCases.recordSuccess`（`L271`）兜底使用 `caseSupport.now()`。
   - **银行对公水单核验（`verifyBank`）**：`PaymentCases.java:181` 传入 `null`，由 `L271` 取本地核验确认时刻 `caseSupport.now()`（注：`verifyBank` 请求体未设银行回单实际入账时间字段；而 `bank.claim` 在 `PaymentCases.java:217, 224` 接收并存储网银回单实际入账时间 `command.receivedAt()` 作为 `paidAt`）。
2. **退款流水归属时间**：
   - **微信退款**：`WechatPaymentCases.java:267, 286, 297` 传入渠道 `result.refundedAt()`（解析自微信 `success_time`），存入 `RefundOrder.providerRefundedAt`（`AfterSalesCases.java:359`），本地落库时间存入 `RefundOrder.confirmedAt`。
   - **手工确认退款（`refund.confirm`）与异常退款线下结案（`resolveAbnormalRefund`）**：`providerRefundedAt` 传 `null`，对账时 `ReconciliationCases.java:221-223` 取 `refund.providerRefundedAt() != null ? refund.providerRefundedAt() : refund.confirmedAt()`。
3. **跨期迟到回调表现与口径差异**：
   - **对账模块（正确）**：若微信在 `11-28 23:59:58+08:00` 扣款/退款成功，但回调因网络抖动在 `11-29 00:02:10+08:00` 才到达本地，由于 `paidAt` / `providerRefundedAt` 记录的是渠道真实资金发生时间（`23:59:58`），它会被精确归入 `11-28` 对账期间，与微信官方日账单期间完全对齐。
   - **看板模块跨期不一致（缺陷 `G-13`）**：`DashboardQueryService.java:62-65` 计算 `refundedCents` 时过滤的是 `refund.confirmedAt() >= windowStart`（忽略了 `providerRefundedAt`），导致上述跨零点退款在对账单里归属 `11-28`，在经营看板里却归属 `11-29`。

---

### 验证 4：退款后净实收与看板 / 报表数据一致性

逐项核查 `DashboardQueryService.java` 与前端看板 `Dashboards.tsx`、`MerchantDashboardPage.tsx`、`PlatformFinancePage.tsx`：

1. **有无把未确认退款当已退？**
   - 后端 `DashboardQueryService.java:63` 严格限定 `refund.state().equals("SUCCEEDED")`，`REQUESTED` / `EXECUTING` / `UNKNOWN` / `ABNORMAL` 均不会计入 `refundedCents`（通过）。
2. **有无把 `PAYMENT_EXCEPTION` 当正常成交？（证伪 —— 发现高危缺陷 `G-04`）**
   - **后端问题**：`DashboardQueryService.java:50, 55-61` 统计 `paidOrders` 与 `paidGmvCents` 时仅过滤 `PaymentOrder.state == "SUCCEEDED"`，未关联检查 `TradeOrder` 状态。当订单超时关闭释放库存后收到迟到款（`TradeOrder.state = "PAYMENT_EXCEPTION"`，`paymentState = "CAPTURED_EXCEPTION"`），甚至财务已通过 `reverseLate` 原路退回迟到款（`TradeOrder.state = "CANCELLED"`，`paymentState = "REFUNDED_EXCEPTION"`），该笔异常收款依然永久虚增平台与商家的 `paidOrders`（已付订单数）和 `paidGmvCents`（实收成交额）！
   - **前端商家看板更严重（缺陷 `G-04`）**：`MerchantDashboardPage.tsx:43-48, 125-130` 计算商家首页核心大字指标“**今日成交额**”及“**成交额趋势**”时，直接对拉取到的 `orders` 执行 `orders.reduce((acc, o) => acc + o.amount, 0)`，**根本没有调用 `isPaidOrder(o)` 过滤**！未付款意向单（`PENDING_PAYMENT`）、已取消单（`CANCELLED`）、关单中（`CLOSING`）、支付异常单（`PAYMENT_EXCEPTION`）全被算进商家“今日成交额”！
3. **净实收与待办事项一致性缺口（缺陷 `G-11`、`G-13`）**：
   - `DashboardQueryService` 未返回权威 `netPaidCents`（净实收 = 有效成交实收 - 有效成交已退）；
   - `pendingRefunds`（`DashboardQueryService.java:138-142`）仅统计 `REQUESTED | UNKNOWN | ABNORMAL`，遗漏了正在微信渠道处理中的 `EXECUTING` 状态（与财务台 `PlatformFinancePage.tsx:279-284` 口径矛盾）；
   - `reconciliationMismatches`（`DashboardQueryService.java:144-147`）统计历史上所有 `!mismatches.isEmpty()` 的 `Reconciliation` 快照总数，既不受 `window` 约束，也不会在财务修正账单重新对账 `MATCHED` 后清零，导致看板长期悬挂幽灵差异告警；
   - `PlatformFinancePage.tsx:105-115, 272-296` 顶部财务总览金额卡片仅对 `/api/query` 首屏 `<=100` 条记录求和，单量破百即严重少算。

---

### 验证 5：供应商应结款（`SupplierDispatchSettlement` & `SupplierReconciliationQueryService`）计算依据与反例

1. **成本单价来源核查**：
   - 下单时：`CheckoutCases.java:187, 196, 219` 读取成交当时的 `ClearanceLot.supplierCostCents()` 或 `WholesaleOffer.supplierCostCents()` 写入不可变的 `OrderLine.supplierCostCents`。
   - 对账导出时：`SupplierReconciliationQueryService.java:117-123` 优先取 `OrderLine.supplierCostCents` 快照；只要下单时设置了供应底价，后续商家修改 `WholesaleOffer.supplierCostCents` **绝不影响历史已成交订单的供应商结算单价**（核心快照隔离正确）。
   - **边界缺陷（缺陷 `G-14`）**：若下单时商品未设供应底价（`OrderLine.supplierCostCents == null`），买家付款触发 `SupplierDispatchSettlement.onPayment`（`L38-45`）时，代码因 `line.supplierCostCents() == null` 回退去读付款当下的 `ClearanceLot`/`WholesaleOffer.supplierCostCents()`。若商家在“买家下单后、银行核验到账前”补填或修改了商品底价，派单会吸入下单后修改的新底价，破坏成交时刻快照一致性。
2. **退货退款（`RETURN_REFUND`）、仅退款（`REFUND_ONLY`）与部分行退款扣减反例验证**：
   - **单行与分阶段扣减（后端数学正确）**：无论是 `RETURN_REFUND` 还是 `REFUND_ONLY`，退款确认落账时均经过 `RefundFulfillmentAllocation.allocate`（`AfterSalesCases.java:371-379`）精确更新按 `lineId` 索引的 `paidQty`、`unshippedRefundedQty`、`inTransitRefundedQty`。
     - *反例检验 1（未发货仅退款）*：下单 10 件，未发货退 4 件 $\implies Q_{\text{ship}}=0, U=4 \implies Q_{\text{netShip}}=0, Q_{\text{netRecv}}=0$，且 `FulfillmentDispatch` 目标应发量同步缩减为 6 件（`FulfillmentDispatch.java:81`）。
     - *反例检验 2（已发货在途仅退款 `REFUND_ONLY`）*：下单 10 件，供应商已发 10 件，买家未签收发生仅退款 3 件 $\implies Q_{\text{ship}}=10, Q_{\text{recv}}=0, Q_{\text{ref}}=3, U=0, T=3 \implies P_{\text{post}}=0, D_{\text{ship}}=3 \implies Q_{\text{netShip}}=7, Q_{\text{netRecv}}=0$，应结发货成本准确按 7 件计算。
     - *反例检验 3（买家签收后退货退款 `RETURN_REFUND` 或仅退款 `REFUND_ONLY`）*：下单 10 件，已发 10 件，已收 10 件，售后退 2 件 $\implies Q_{\text{ref}}=2, U=0, T=0 \implies P_{\text{post}}=\min(10, 2)=2, D_{\text{ship}}=2 \implies Q_{\text{netShip}}=8, Q_{\text{netRecv}}=8$，发货与签收净成本均准确扣减为 8 件！
3. **同一订单多个代发派单 / 多行同 SKU 聚合维度核查**：
   - **数量与成本按 `lineId` 严格隔离**：`CheckoutCases.java:214` 为每条订单行生成唯一 `lineId = "line_" + (i + 1)`；`FulfillmentDispatch` 按 `(orderId, supplierId)` 聚合该供应商名下的 `DispatchLine(lineId, ...)`；`shipped`、`received`、`paidQty`、`unshippedRefundedQty`、`inTransitRefundedQty` 全部以 `lineId` 为键，因此多供应商拆派单或多行商品在**数量与成本**上互不串扰。
   - **反例证伪 —— 订单级零售退款金额串扰与泄露（高危缺陷 `G-05`）**：
     `SupplierReconciliationQueryService.java:83-84, 94-95, 159-160` 直接读取**整张交易订单**的零售级 `tradeOrder.refundBudget().refunded()` 与 `held()`，原样赋给每个供应商派单的每一行！
     - **反例**：同一订单含自营仓商品 A（售价 ¥500，全额退款 ¥500）与合作供应商乙代发商品 B（售价 ¥300，供应底价 ¥180，零退款正常签收）。商家导出供应商乙的 `supplier-reconciliation.csv` 发给供应商乙线下对账时，CSV 中商品 B 所在行的 `refundedCents` 赫然显示 `50000`（¥500），且 `summary.refundedOrderCount = 1`！若商品 B 自己发生全额退款，CSV 中 `unitCostCents = 18000`（底价 ¥180），而同行 `refundedCents = 30000`（买家零售价 ¥300），**直接把商家的终端零售成交价与毛利空间泄露给了外部代发供应商**！
4. **CSV 公式注入（CSV Injection）核查**：
   - **后端 `SupplierReconciliationQueryService.csvCell`（`L213-229`）**：检测首字符及 `stripLeading()` 后的首字符是否属于 `=+-@\t\r\n`，若是则前置单引号 `'`，并对包含 `,`、`"`、`\r`、`\n`、`\t` 的单元格做双引号包裹与 `""` 转义。
   - **前端 `clients/admin-web/src/utils/csv.ts`（`L18-29`）**：同样通过正则 `/^[=+\-@]/` 检测 `value` 与 `trimmedLeft` 前缀并加 `'` 转义。
   - **结论**：前后端 CSV 导出均具备完备的公式注入防护，**无 CSV Injection 漏洞**。

---

### 验证 6：重复对账幂等与无副作用

1. **相同 `Idempotency-Key` 重放**：
   - `ReconciliationCases.reconcile`（`L36-45`）通过 `CommandReceipt`（键为 `hash(userId + "\nReconcilePaymentStatement\n" + idempotencyKey)`）保证：同一请求重放直接返回原 `Reconciliation` 快照（同参数返回原结果，篡改参数抛 `409 IDEMPOTENCY_CONFLICT`），不重复落库。
2. **不同 `Idempotency-Key` 对同一期间重复执行对账**：
   - **核心资金事实无副作用（通过）**：`computeReconciliation` 在只读/事务快照中仅对 `Merchant`、`PaymentOrder`、`RefundOrder`、`TradeOrder` 执行 `get`/`query`/`findAll` 读取，只新增一条 `Reconciliation` 报告聚合，**绝不修改任何 `PaymentOrder`、`RefundOrder`、`TradeOrder`、库存或结算义务**（符合 `CoreVerification` T163 验证）。
   - **次生可观测副作用（缺陷 `G-13`）**：
     1. 每次差异对账新建一条 `Reconciliation` 记录，导致 `DashboardQueryService.java:144-147` 的 `reconciliationMismatches` 计数器**随重复对账线性累加且永不清零**；
     2. `ReconciliationCases.java:65-67` 写入的 `OutboxEvent` 携带了 `command.merchantId()`，`ReliabilityJobs.dispatch`（`L49-58`）据此向该商家店主投递 `InboxEntry("ReconciliationMismatchDetected")`，但商家角色无权访问 `Reconciliation`（读取返 `404`）。

---

### 验证 7：发票全生命周期不变量与状态机死胡同核查

1. **谁能申请开票？（准入边界核查 —— 全部通过）**
   - `InvoiceCases.request`（`L65-75`）逐一强校验：
     - 调用者必须是订单 `ownerId` 本人（`caseSupport.owner(buyer, order)`）；
     - 订单所属商家必须 `merchant.selfOperated() == true`（否则抛 `INVOICE_SELF_OPERATED_ONLY`，非自营第三方订单无法申请）；
     - `order.paymentState().equals("PAID")`（未付款 `UNPAID`、已关单、迟到款异常 `CAPTURED_EXCEPTION` / `REFUNDED_EXCEPTION` 均抛 `ORDER_NOT_PAID`）；
     - `!order.state().equals("CANCELLED") && !order.state().equals("PAYMENT_EXCEPTION")`（`CLOSING` 状态订单因 `paymentState != "PAID"` 已在前一步拦截）；
     - 全额已退订单：`invoicableCents = totalCents - refunded == 0`，被 `require(invoicableCents > 0, "INVOICE_AMOUNT_INVALID")` 拦截。
2. **在途售后 / 待处理退款防虚高开票核查（通过）**：
   - 当买家提交售后（`AfterSalesCases.apply`）或卖家同意退货/退款、或未发货取消生成待执行 `RefundOrder` 时，`RefundBudget.hold(amount)` 将在途退款金额冻结在 `order.refundBudget().held()` 中，直至退款最终 `SUCCEEDED`（转入 `refunded`）或售后 `REJECTED`/`CLOSED`（释放 `held`）。
   - **申请阶段**：`InvoiceCases.request`（`L73`）校验 `require(order.refundBudget().held() == 0, "REFUND_IN_PROGRESS_BLOCKS_INVOICE")`；
   - **开具阶段**：若买家先提交了开票申请（`REQUESTED`），随后在财务开票前发起部分/全额退款：
     - 若退款尚在途中（`held > 0`），财务调用 `InvoiceCases.issue`（`L146`）被 `REFUND_IN_PROGRESS_BLOCKS_INVOICE` 阻断；
     - 若退款已确认完成（`held == 0, refunded > 0`），财务调用 `InvoiceCases.issue`（`L147-148`）因 `currentNet != current.amountCents()` 被 `INVOICE_AMOUNT_STALE` 阻断（财务需先 `reject`，由买家按最新净额 `resubmit`）。**不会开出虚高金额蓝票**。
3. **多轮部分退款、红冲与重开蓝票状态机反证（证伪 —— 发现 P0 级缺陷 `G-01` 与 P1 级缺陷 `G-03`）**：
   - **场景 A（部分退款后再首次开票 —— 正常）**：实付 ¥3,000 $\to$ 部分退款 ¥1,000 完成 $\to$ 首次申请开票，服务端计算 `invoicableCents = 200000`（¥2,000），正确。
   - **场景 B（已开蓝票后连续发生两次部分退款，且第一次尚未红冲 —— 正常）**：实付 ¥3,000 $\to$ 蓝票 `ISSUED`（¥3,000） $\to$ 退款 #1（¥800）触发 `RED_FLUSH_REQUIRED` $\to$ 退款 #2（¥500）再次触发 `requireRedFlush`（`InvoiceRequest.java:167-174` 允许从 `RED_FLUSH_REQUIRED` 自转移并拼接原因 `"订单发生退款(ref_1)，需对已开发票执行红冲; 订单发生退款(ref_2)..."`）。
   - **场景 C（已开蓝票 $\to$ 第一次部分退款并完成红冲登记 $\to$ 后续重开或第二次退款 —— 致命业务矛盾 `G-01`）**：
     - 现行国家税务总局数电票实务中，针对部分退款有两种合法操作：① **全额红冲原蓝票**（开 `-¥3,000` 红票），再按剩余实付开 `+¥2,000` 新蓝票；② **部分红冲原蓝票**（仅就退货额开 `-¥1,000` 红票，原蓝票剩余 `¥2,000` 继续有效，无需重开蓝票）。
     - `InvoiceMarkRedFlushed` 命令既没有 `redFlushAmountCents` 字段，也没有“全额红冲 / 部分差额红冲”模式区分，财务界面（`InvoicesSection.tsx:605`）仅提示“请先在电子税务局开具对应红字发票”，而状态机却硬编码假设**每次红冲都是 100% 全额作废原蓝票**：
       1. **虚开超额税票反例**：财务对 ¥1,000 退款按常规开具 `-¥1,000` 部分红票并登记 `markRedFlushed` $\to$ 状态变为 `RED_FLUSHED` $\to$ 买家端立即亮起“可开 ¥2,000 · 重新开票”按钮 $\to$ 买家重提、财务开出第二张 `+¥2,000` 蓝票 $\to$ 买家实际净付 ¥2,000，却合法下载并持有 `+¥3,000 - ¥1,000 + ¥2,000 = ¥4,000` 增值税发票！
       2. **二次退款漏红冲死胡同反例**：同上，财务开具 `-¥1,000` 部分红票并登记 `RED_FLUSHED`，买家自然不再申请重开；一周后订单发生第二次部分退款 ¥500 $\to$ `AfterSalesCases.applyRefundFact`（`L416`）判断 `invoice.state().equals("ISSUED") || invoice.state().equals("RED_FLUSH_REQUIRED")` 为 **`false`**（因为当前是 `RED_FLUSHED`）！系统完全不触发红冲待办，财务工作台零提醒，买家多持 ¥500 税票造成税务流失！
   - **场景 D（全额红冲重开新蓝票后，历史税票访问权丧失 `G-03`）**：
     - 一旦买家在 `RED_FLUSHED` 后调用 `resubmit` 重开新蓝票，`InvoiceRequest.resubmit`（`L133`）将第一轮 `invoiceNo` 与 `evidenceId` 覆写为 `""`；若第二张蓝票日后又发生退款进入 `requireRedFlush`（`L178`），第一轮的 `redFlushInvoiceNo` 与 `redFlushEvidenceId` 也被覆写为 `""`。由于 `EvidenceCases.authorizedEvidence`（`L151, 168`）仅比对当前聚合上的 `evidenceId` 和 `redFlushEvidenceId`，买家与自营商家对历史蓝票/红票 PDF 的下载请求全部返回 `404 NOT_FOUND`！
4. **发票 `Evidence` 文件类型与下载权限核查（发现高危缺陷 `G-07`）**：
   - **文件类型校验漏洞**：`EvidenceCases.upload`（`L35-37`）条件为：
     ```java
     require((command.mediaType().equals("image/png") && png) || (command.mediaType().equals("image/jpeg") && jpeg)
             || (command.purpose().equals("INVOICE") && command.mediaType().equals("application/pdf") && pdf),
             "UNSUPPORTED_FILE_TYPE");
     ```
     当财务上传一张 `purpose = "INVOICE", mediaType = "image/png"` 的 PNG 截图时，第一项分支直接为 `true` 通过！而 `InvoiceCases.issue`（`L153`）与 `markRedFlushed`（`L192`）只校验 `file.purpose().equals("INVOICE")`，**未校验 `file.mediaType().equals("application/pdf")`**！结果：小程序端 `downloadInvoicePdf`（`clients/mini-program/utils/api.js:300-307`）强制调用 `wx.openDocument({ fileType: "pdf" })` 直接解析报错无法打开。
   - **跨买家 / 第三方商家下载隔离**：
     - 正常情况下，`EvidenceCases.authorizedEvidence`（`L121`）对 `purpose == "INVOICE"` 排除了通用的 `ownerId` 规则，严格限定仅：① 平台财务/对账角色（`platform.payment.verify` / `platform.reconciliation.read`）；② `InvoiceRequest.ownerId == actor.userId` 且 `id` 等于该申请的 `evidenceId` / `redFlushEvidenceId` 的买家本人；③ 拥有该订单所属自营商家 `merchant.order.read` 权限的成员可下载。其他买家与第三方商家访问 `/api/evidence/{id}` 均返回 `404 NOT_FOUND`。
     - **跨单复用 `evidenceId` 越权下载反例（缺陷 `G-07`）**：`InvoiceCases.issue` 与 `markRedFlushed` 未对 `evidenceId` / `redFlushEvidenceId` 执行 `tx.claim("invoiceEvidence", file.id(), current.id())` 唯一绑定。若财务人员在给买家 B 开票时手误粘贴了刚为买家 A 上传的发票 `fileId`，校验全部通过，买家 B 立即满足 `EvidenceCases.java:152`（`id.equals(invoiceB.evidenceId())`），可直接下载买家 A 的增值税专票 PDF（泄露买家 A 单位全称、税号、开户行及账号、注册地址电话与采购明细）！

---

### 验证 8：蓝票与红票唯一性（并发防重与发票号全局唯一）

1. **同一订单并发创建多张开票申请防重（通过）**：
   - `InvoiceCases.request`（`L66, 111-129`）先执行 `tx.getForUpdate(TradeOrder.class, orderId)` 获取订单悲观行锁，且发票聚合主键确定性派生为 `"inv_" + orderId`，创建时使用 `tx.save(saved, -1)`（底层 `INSERT` 主键唯一冲突保护），重提时使用 `tx.save(saved, current.version())` 乐观锁 + 行锁。同一订单并发请求绝不会产生两张并存的开票申请记录。
2. **发票号码（`invoiceNo` / `redFlushInvoiceNo`）唯一认领防重反证（证伪 —— 发现缺陷 `G-03`）**：
   - **跨订单同类型防重有效**：订单 1 占用了蓝票号 `NO-001` 后，订单 2 调用 `issue("NO-001")` 时，`tx.claim("invoiceNo", "NO-001", "inv_ord2")` 因 owner 为 `"inv_ord1"` 抛出 `409 UNIQUE_CLAIM_CONFLICT`（`MySqlVerification` M018 已覆盖）。
   - **反例 1（同订单多轮重开允许复用已红冲作废的原发票号）**：查看 `JdbcRepository.claim`（`JdbcRepository.java:56-63`）：当 `unique_claim` 已存在且 `existingOwner.equals(aggregateId)` 时直接幂等放行！由于同一订单所有轮次共用同一个 `aggregateId = "inv_" + orderId`：
     - 第 1 轮：开具蓝票 `BLUE-001` $\to$ 部分退款 $\to$ 红冲 `RED-001`（注意：`RED-001` 已在 `markRedFlushed` 中存入 `redFlushInvoiceNo`）$\to$ 买家 `resubmit` 重申剩余金额；
     - 第 2 轮：财务误将已红冲作废的旧蓝票号 `BLUE-001` 再次填入 `invoice.issue`：`InvoiceRequest.issue`（`L147`）只检查 `BLUE-001 != RED-001`（通过），`tx.claim("invoiceNo", "BLUE-001", "inv_ord1")` 因 owner 仍是 `"inv_ord1"` **静默放行**！同理，若第 2 轮再次退款红冲，财务误填第 1 轮已用过的 `RED-001`，`tx.claim("redFlushInvoiceNo", "RED-001", "inv_ord1")` 同样**静默放行**！
   - **反例 2（蓝票号与红票号分属不同命名空间，跨单可撞号）**：`InvoiceCases.java:154` 认领 `"invoiceNo"` 命名空间，`L195` 认领 `"redFlushInvoiceNo"` 命名空间。订单 1 已使用的有效蓝票号 `26332000000012345678`，在订单 2 执行 `markRedFlushed` 时可被原样登记为订单 2 的红字发票号而不触发冲突（反之亦然）！真实税务体系中数电蓝票与数电红票共享全国唯一 20 位发票号码空间，绝不允许跨单蓝红撞号。

---

### 验证 9：对账结果可回溯性

逐类检查 `StatementMatching.java` 生成并持久化于 `Reconciliation.mismatches`（`List<String>`）的全部 8 种差异编码（详见缺陷 **`G-10`**）：

| 差异编码格式 | 包含标识 | 缺失的直接回溯要素 | 前端展示行为（`domainLabels.ts:213-228`） |
| :--- | :--- | :--- | :--- |
| `EXTERNAL_MISSING:<paymentId>` | `paymentId` | 缺失 `orderId`、`providerTradeNo`、本地金额 `amountCents` | 截断为末 8 位 `#shortTail(paymentId)` |
| `AMOUNT_MISMATCH:<paymentId>` | `paymentId` | 缺失 `orderId`、`providerTradeNo`、本地金额 vs 外部账单金额 | 截断为末 8 位 `#shortTail(paymentId)` |
| `EXTERNAL_REFUND_MISSING:<refundId>` | `refundId` | 缺失 `orderId`、`paymentId`、`providerRefundNo`、本地退款额 | 截断为末 8 位 `#shortTail(refundId)` |
| `REFUND_AMOUNT_MISMATCH:<refundId>` | `refundId` | 缺失 `orderId`、`paymentId`、`providerRefundNo`、本地 vs 外部退款额 | 截断为末 8 位 `#shortTail(refundId)` |
| `PAYMENT_EXCEPTION:<orderId>` | `orderId` | 缺失关联迟到款 `paymentId` 与 `providerTradeNo` | 截断为末 8 位 `#shortTail(orderId)` |
| `UNKNOWN_EXTERNAL:<externalNo>` | 外部支付流水号 | 缺失该行账单申报的 `channel`、`payeeRef`、`paidCents` | 完整显示 `externalNo` |
| `UNKNOWN_EXTERNAL_REFUND:<externalNo>` | 外部退款流水号 | 缺失该行账单申报的 `channel`、`payeeRef`、`refundedCents` | 完整显示 `externalNo` |
| `AMBIGUOUS_TRADE_NO:<externalNo>` / `AMBIGUOUS_REFUND_NO:<externalNo>` | 外部流水号 | 缺失命中的多笔内部 `paymentId` / `refundId` 列表 | 完整显示 `externalNo` |

- **结论**：虽然通过后端数据库可根据完整 `paymentId`/`refundId` 二次反查聚合快照找回 `orderId` 和 `providerTradeNo`，但 `Reconciliation` 报告自身未快照保存三单映射（`orderId` ↔ `paymentId`/`refundId` ↔ `providerTradeNo`/`providerRefundNo`）及差额数值，且管理后台 UI 将内部单号截断为末尾 8 位（无法复制完整 ID 搜索），财务人员无法仅凭对账报告直接完成三单核销闭环。

---

### 验证 10：权限与成本保密防线（买家端、商家端、`#supplier` 合作供应商端、平台端）

全链路逐路由、逐 DTO 核查结果如下：

1. **买家端（小程序 & PC 商城）—— `supplierCostCents` 零泄露（通过）**：
   - 商品目录与详情：`CatalogQueryService` 公开视图、`ClearanceLot.publicDisclosureMap()`、`WholesaleOffer.publicDisclosureMap()`、`HistoricalSnapshot.disclosure()` 均严格剔除 `supplierCostCents`、`supplierId`、`supplierSkuCode`。
   - 订单查询与下单幂等回执：`TradeResponseMapper.from(TradeOrder)` 映射为 `BuyerOrderResponseDTO` / `BuyerOrderLineResponseDTO`（无成本与供应商字段）；`/api/query?view=orders&scope=mine` 与 `/api/resources/orders/{id}` 先经 `ResourceQueryService.maskOrder` 置 `supplierCostCents = null` 再序列化。`ScopedResponseContractTest` 已做字段级契约断言。
2. **合作供应商端（`#supplier`）—— 零售价零泄露，收件人信息符合代发履约最小必要原则（通过，但商家外发对账 CSV 存在缺陷 `G-05`）**：
   - `ReadAccessPolicy.java:105-120` 将 `scope=supplier` 严格限制在 `dispatches` 与 `shipments` 两个视图，访问 `orders`、`payments`、`refunds`、`invoices`、`suppliers-reconciliation` 全部拒绝（`403 FORBIDDEN`）。
   - `ResourceQueryService.java:244` 对 `scope=supplier` 强制调用 `FulfillmentDispatch.forSupplierView()`（`FulfillmentDispatch.java:124-129`），将 `DispatchLine.supplierCostCents` 抹除为 `null`，且 `FulfillmentDispatch` 与 `Shipment` 本身不含任何终端买家商品售价（`unitPriceCents`/`goodsCents`/`totalCents`）或买家账号 `ownerId`。
   - 收件人信息（`receiver`、`phone`、`address`）：因 `#supplier` 的核心职责即为一件代发打单寄件（`FulfillmentCases.supplierShip`），向履约供应商展示收货人姓名电话地址属于履约必需字段（`LogisticsQueryCases.java:108-120` 亦按手机号后四位做顺丰查件校验）。
   - **跨边界泄露点（缺陷 `G-05`）**：虽然供应商自己在 `#supplier` 在线看不到零售价，但商家从 `#merchant` 导出的线下对账单 `supplier-reconciliation.csv`（设计用途即为发给供应商线下核对结算）在每一行附带了整单买家零售退款额 `refundedCents` / `heldRefundCents`，构成线下交付物泄密！
3. **平台端非财务/非对账角色越权核查（证伪 —— 发现缺陷 `G-06` 与 `G-16`）**：
   - **`GET /api/dashboard` 越权暴露全平台/全店铺核心财务汇总（高危缺陷 `G-06`）**：
     - `DashboardQueryService.java:43-45` 仅判断 `!caseSupport.platformPermissions(tx, actor).isEmpty()`。这意味着一个仅有清仓商品审核权限（`platform.clearance.review`）的普通内容审核员 `REVIEWER`，或仅有客服仲裁权限（`platform.aftersales.decide`）的 `SUPPORT`，直接调用 `GET /api/dashboard?scope=platform&window=all` 即可获取全平台累计 `paidGmvCents`、`refundedCents`、`pendingBankVouchers`、`paymentExceptions`、`pendingRefunds`、`reconciliationMismatches`！
     - 同理，`L46-48` 在 `scope=merchant` 下仅判断 `!caseSupport.merchantPermissions(tx, actor, filterMerchant).isEmpty()`，导致仅有仓库盘点权限（`merchant.inventory.read`）或店铺装修权限（`merchant.shop.edit`）的普通店员可读取全店实收 GMV 与退款总额！
   - **`payment.closeUnpaid` 与 `/api/wechat/close` 向无 `platform.reconciliation.read` 角色泄露 `supplierCostCents`（缺陷 `G-16`）**：
     - `ResourceQueryService.java:57-65, 183-186` 明确规定：平台人员只有具备 `ADMIN` 角色或 `platform.reconciliation.read` 权限时才允许查看 `OrderLine.supplierCostCents`；仅持有 `platform.payment.verify`（收付款核验员）而无 `platform.reconciliation.read` 的人员查询订单时，`maskOrder` 会将 `supplierCostCents` 置为 `null`。
     - 然而在 `PaymentCommandRegistry.java:36-39`（`payment.closeUnpaid`）和 `ApiRouter.java:481-486`（`POST /api/wechat/close`）中，仅持有 `platform.payment.verify` 的操作员调用关单后，路由直接调用 `trade::forFinance` 将未脱敏的原始 `TradeOrder` 序列化为 `FinanceOrderResponseDTO` 返回，当场回传全部明细行的 `supplierCostCents`、`supplierId`、`supplierSkuCode`！

---

---

## 八、各专项原始发现编号与主缺陷台账（`BIZ-001` ～ `BIZ-019`）归并对照索引

| 专项域 | 原始发现编号与归并去向 |
|---|---|
| **全局身份/RBAC/Mode-A (`I`)** | `I-01 -> BIZ-015` · `I-02 -> BIZ-009` · `I-03 -> BIZ-016` · `I-04 -> BIZ-016` · `I-05 -> BIZ-010` · `I-06 -> BIZ-009` · `I-07 -> BIZ-015` · `I-08 -> BIZ-019` · `I-09 -> 后续安全运维专项登记` · `I-10 -> BIZ-016/前端契约同步` |
| **专项 A 商品/批发/清仓 (`A`)** | `A-01 -> BIZ-002` · `A-02 -> BIZ-014` · `A-03 -> BIZ-014` · `A-04 -> BIZ-013` · `A-05 -> BIZ-010/BIZ-014` · `A-06 -> BIZ-017` · `A-07 -> BIZ-016/BIZ-017` · `A-08 -> BIZ-008/BIZ-017` · `A-09 -> BIZ-014` · `A-10 -> BIZ-010` · `A-11 -> BIZ-018` · `A-12 -> BIZ-004/BIZ-016` · `A-13 -> BIZ-014` |
| **专项 B 进货车/报价/下单 (`B`)** | `B-01 -> BIZ-008` · `B-02 -> BIZ-013` · `B-03 -> BIZ-010` · `B-04 -> BIZ-014` · `B-05 -> BIZ-010` · `B-06 -> BIZ-014` · `B-07 -> BIZ-013` · `B-08 -> BIZ-004` · `B-09 -> BIZ-018` · `B-10 -> BIZ-013/BIZ-018` · `B-11 -> BIZ-018` · `B-12 -> BIZ-018` |
| **专项 C 库存与资产守恒 (`C`)** | `C-01 -> BIZ-001/BIZ-002` · `C-02 -> BIZ-002` · `C-03 -> BIZ-017` · `C-04 -> BIZ-011` · `C-05 -> BIZ-016` · `C-06 -> BIZ-010` · `C-07 -> BIZ-018` |
| **专项 D 支付/资金/退款 (`D`)** | `D-01 -> BIZ-004` · `D-02 -> BIZ-005` · `D-03 -> BIZ-005` · `D-04 -> BIZ-009` · `D-05 -> BIZ-011` · `D-06 -> BIZ-009` · `D-07 -> BIZ-011` · `D-08 -> BIZ-012/BIZ-019` · `D-09 -> BIZ-015` |
| **专项 E 履约/物流/自提 (`E`)** | `E-01 -> BIZ-007` · `E-02 -> BIZ-001` · `E-03 -> BIZ-001` · `E-04 -> BIZ-011` · `E-05 -> BIZ-003` · `E-06 -> BIZ-007` · `E-07 -> BIZ-003` · `E-08 -> BIZ-003/BIZ-018` · `E-09 -> BIZ-018` · `E-10 -> BIZ-010` · `E-11 -> BIZ-007` · `E-12 -> BIZ-001/BIZ-018` |
| **专项 F 售后/退货/跨领域 (`F`)** | `F-01 -> BIZ-001` · `F-02 -> BIZ-001` · `F-03 -> BIZ-006` · `F-04 -> BIZ-003` · `F-05 -> BIZ-002` · `F-06 -> BIZ-005` · `F-07 -> BIZ-011` · `F-08 -> BIZ-012` · `F-09 -> BIZ-007` · `F-10 -> BIZ-018` · `F-11 -> BIZ-015` · `F-12 -> BIZ-018` |
| **专项 G 财务/对账/发票 (`G`)** | `G-01 -> BIZ-006` · `G-02 -> BIZ-005` · `G-03 -> BIZ-006` · `G-04 -> BIZ-015` · `G-05 -> BIZ-015` · `G-06 -> BIZ-015` · `G-07 -> BIZ-006` · `G-08 -> BIZ-019` · `G-09 -> BIZ-004` · `G-10..G-12 -> 对账可读性细节随 PR-BIZ-05 收口` · `G-13 -> BIZ-015` · `G-14 -> BIZ-014` · `G-15 -> BIZ-015` · `G-16 -> BIZ-015` · `G-17 -> BIZ-006` |
| **专项 H 事务/并发/恢复 (`H`)** | `H-01 -> BIZ-007` · `H-02 -> BIZ-010` · `H-03 -> BIZ-010` · `H-04 -> BIZ-003` · `H-05 -> BIZ-009/BIZ-010` · `H-06 -> BIZ-007` · `H-07 -> BIZ-009` · `H-08 -> BIZ-011` · `H-09 -> BIZ-006/BIZ-019` · `H-10 -> BIZ-011` · `H-11 -> BIZ-019` · `H-12 -> BIZ-019` · `H-13 -> 后续数据库专项登记` |
