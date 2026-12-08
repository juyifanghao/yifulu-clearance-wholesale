> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# 命令聚合的 HTTP 输出审查

通过 Java 17 反射读取编译后的 record 组件，递归展开泛型集合和嵌套对象，不读取业务数据。候选栏只提示需要对照角色权限的字段。JSON 字符串内的结构、Map 的动态键、人工拼装视图、二进制和专用 HTTP 路由需要另查。

| 返回类型 | 关联命令数 | 需按角色审核的字段路径 |
|---|---:|---|
| AfterSalesCase | 6 | evidenceIds |
| Appointment | 3 | 未命中所列主题 |
| Cart | 2 | 未命中所列主题 |
| Category | 1 | 未命中所列主题 |
| CheckoutQuote | 1 | lines.disclosureSnapshot, lines.supplierId, lines.supplierSkuCode, lines.supplierCostCents, delivery.phone, delivery.address, delivery.pickupPointPhone, boundVersions, payeeRef |
| ClearanceLot | 2 | disclosure, disclosure.condition, disclosure.defects, disclosure.manufactureYear, disclosure.publicLocation, disclosure.images, disclosure.handoverTerms, disclosure.afterSalesTerms, disclosure.policyVersion, disclosure.ownershipDeclaration, supplierId, supplierSkuCode, supplierCostCents |
| Evidence | 1 | storageKey |
| InventoryItem | 1 | 未命中所列主题 |
| InvoiceProfile | 2 | taxId, email, bankName, bankAccount, registerAddress, registerPhone |
| InvoiceRequest | 4 | taxId, email, bankName, bankAccount, registerAddress, registerPhone, evidenceId, redFlushEvidenceId |
| Listing | 3 | 未命中所列主题 |
| Merchant | 7 | members, payeeRef |
| MixedBatchPolicy | 1 | 未命中所列主题 |
| PaymentOrder | 3 | payeeRef, payerOpenId |
| PaymentVoucher | 2 | evidenceIds, payerNote, bankReference |
| PickupPoint | 2 | address, contactPhone |
| Quotation | 4 | 未命中所列主题 |
| Reconciliation | 1 | payeeRef |
| RefundOrder | 3 | 未命中所列主题 |
| RoleBinding | 1 | 未命中所列主题 |
| RoleDefinition | 2 | permissions |
| Shipment | 5 | pickupHash, supplierId, externalShipmentNo |
| Storefront | 1 | servicePhone, pickupAddress |
| Supplier | 5 | contactPhone, memberUserIds, apiKeyHash |
| TradeOrder | 3 | lines.disclosureSnapshot, lines.supplierId, lines.supplierSkuCode, lines.supplierCostCents, delivery.phone, delivery.address, delivery.pickupPointPhone, payeeRef |
| UserAccount | 3 | passwordHash, openId |
| WechatShippingSync | 1 | payerOpenId |
| WholesaleOffer | 3 | supplierId, supplierSkuCode, supplierCostCents |

当前通用 JSON 递归裁剪 passwordHash、openId、payerOpenId、pickupHash、storageKey、resultJson、apiKeyHash。反射表含这些已裁剪项。发票税号、邮箱、地址及账户出现在发票主体的合法业务流中；需要按买家所有权、财务权限分别验收。

## 路由分支定位

以下为 ApiRouter 正常 JSON 输出点。固定路径、角色判定和输出参数需一起复核。

| 输出点 | 代码 |
|---|---|
| [ApiRouter L353](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L353) | return completeSuccess(r, actorId, requestId, startNanos, ok(shipment, requestId)); |
| [ApiRouter L381](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L381) | return completeSuccess(r, actorId, requestId, startNanos, ok(result, requestId)); |
| [ApiRouter L434](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L434) | ok(queries.categories(r.query().get("scene")), requestId)); |
| [ApiRouter L437](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L437) | ok(queries.shop(r.path().substring("/api/shops/".length())), requestId)); |
| [ApiRouter L440](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L440) | ok(queries.catalog(r.query().get("scene"), r.query().get("category"), r.query().get("saleMode"), |
| [ApiRouter L445](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L445) | ok(queries.detail(r.path().substring("/api/catalog/".length())), requestId)); |
| [ApiRouter L486](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L486) | return completeSuccess(r, actorId, requestId, startNanos, ok(result, requestId)); |
| [ApiRouter L489](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L489) | return completeSuccess(r, actorId, requestId, startNanos, ok(queries.me(actor), requestId)); |
| [ApiRouter L492](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L492) | ok(queries.dashboard(actor, r.query().get("scope"), r.query().get("merchantId"), |
| [ApiRouter L495](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L495) | return completeSuccess(r, actorId, requestId, startNanos, ok(queries.cartView(actor), requestId)); |
| [ApiRouter L498](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L498) | ok(queries.list(actor, r.query().getOrDefault("view", "orders"), |
| [ApiRouter L509](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L509) | ok(suppliers.rotateApiKey(actor, supplierId), requestId)); |
| [ApiRouter L524](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L524) | return completeSuccess(r, actorId, requestId, startNanos, ok(report, requestId)); |
| [ApiRouter L531](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L531) | ok(queries.resource(actor, parts[0], parts[1]), requestId)); |
| [ApiRouter L540](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L540) | return completeSuccess(r, actorId, requestId, startNanos, ok(preview, requestId)); |
| [ApiRouter L544](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L544) | ok(Map.of("code", fulfillment.pickupCode(actor, r.path().substring(17))), requestId)); |
| [ApiRouter L552](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L552) | ok(logistics.shipmentTracking(actor, sid), requestId)); |
| [ApiRouter L559](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L559) | ok(logistics.issueWaybill(actor, payload), requestId)); |
| [ApiRouter L600](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L600) | return completeSuccess(r, actorId, requestId, startNanos, ok(out, requestId)); |
| [ApiRouter L603](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L603) | return completeSuccess(r, actorId, requestId, startNanos, ok(out, requestId)); |
| [ApiRouter L611](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L611) | ok(Map.of("expiredOrders", jobs.expire(), "deliveredEvents", jobs.dispatch(), "wechatSweep", |
| [ApiRouter L635](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L635) | return completeSuccess(r, actorId, requestId, startNanos, ok(out, requestId)); |
| [ApiRouter L677](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L677) | return completeSuccess(r, actorId, requestId, startNanos, ok(out, requestId)); |
