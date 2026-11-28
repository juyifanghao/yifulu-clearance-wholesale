package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.cart.Cart;
import com.yifulu.market.domain.merchant.*;
import com.yifulu.market.domain.catalog.*;
import com.yifulu.market.domain.wholesale.*;
import com.yifulu.market.domain.inventory.*;
import com.yifulu.market.domain.quotation.*;
import com.yifulu.market.domain.trade.*;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 双场景定价 + 一单一商家一场景 + 结算快照确认。 */
public final class CheckoutCases {
    private final CaseSupport caseSupport;
    public CheckoutCases(CaseSupport caseSupport) {
        this.caseSupport = caseSupport;
    }
    public CheckoutQuote preview(Actor actor, String idempotencyKey, Commands.Preview command) {
        return caseSupport.write(actor, "PreviewCheckout", idempotencyKey, command, CheckoutQuote.class, tx -> {
        }, tx -> {
            caseSupport.lockActiveUser(tx, actor);
            require(command.selections() != null && !command.selections().isEmpty()
                    && command.selections().size() <= 50,
                    "INVALID_SELECTIONS");
            Checks.notNull(command.delivery(), "DELIVERY");
            require(command.selections().stream().map(Commands.Selection::listingId).distinct().count() == command
                    .selections()
                    .size(), "DUPLICATE_SELECTION");
            var sortedSelections = command.selections().stream()
                    .sorted(Comparator.comparing(Commands.Selection::listingId)).toList();
            List<Listing> listings = new ArrayList<>();
            for (var selection : sortedSelections) {
                Checks.qty(selection.quantity());
                var listing = tx.get(Listing.class, selection.listingId());
                listing.purchasable();
                listings.add(listing);
            }
            require(listings.stream().map(Listing::merchantId).distinct().count() == 1, "ONE_MERCHANT_PER_ORDER");
            require(listings.stream().map(Listing::scene).distinct().count() == 1, "ONE_SCENE_PER_ORDER");
            String merchantId = listings.get(0).merchantId(), scene = listings.get(0).scene();
            caseSupport.requireSceneEnabled(scene);
            var merchant = tx.get(Merchant.class, merchantId);
            require(merchant.state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
            caseSupport.requireSellerTypeAllowed(merchant.sellerType());
            Checks.text(merchant.payeeRef(), "PAYEE_REF", 120);
            var versions = new TreeMap<String, Long>();
            versions.put("merchant:" + merchantId, merchant.version());
            var lines = new ArrayList<OrderLine>();
            var pricing = new ArrayList<LinePricing>();
            var freightCentsByProductId = new TreeMap<String, Long>();
            Instant expiry = caseSupport.now().plus(caseSupport.settings.quoteTtl());
            if (scene.equals("CLEARANCE")) {
                require(sortedSelections.size() == 1, "ONE_CLEARANCE_LOT_PER_ORDER");
                var selection = sortedSelections.get(0);
                var listing = listings.get(0);
                var lot = tx.get(ClearanceLot.class, listing.targetId());
                merchant.sell(lot.category());
                caseSupport.requireCategory(tx, lot.category(), "CLEARANCE");
                require(caseSupport.now().isBefore(lot.expiresAt()), "LISTING_EXPIRED");
                require(lot.deliveryMethods().contains(command.delivery().method()), "DELIVERY_NOT_SUPPORTED");
                require(listing.contentVersion() == lot.version(), "CONTENT_VERSION_CONFLICT");
                if (lot.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                    var supplier = tx.find(Supplier.class, lot.supplierId())
                            .orElseThrow(() -> new BusinessException("SUPPLIER_DISABLED"));
                    require(supplier.merchantId().equals(merchantId) && supplier.active(), "SUPPLIER_DISABLED");
                }
                long goodsTotalCents = lot.total(selection.quantity());
                String pricingBasis = lot.saleMode().equals("TAKE_ALL") ? "LOT_TOTAL" : "PIECE_PRICE";
                String quotationId = selection.quotationId() == null ? "" : selection.quotationId();
                if (!quotationId.isBlank()) {
                    var quotation = tx.get(Quotation.class, quotationId);
                    quotation.validate(actor.userId(), lot.id(), lot.version(), lot.saleMode(), selection.quantity(),
                            caseSupport.now());
                    goodsTotalCents = quotation.goodsTotalCents();
                    pricingBasis = "NEGOTIATED_GOODS_TOTAL";
                    versions.put("quotation:" + quotation.id(), quotation.version());
                    if (quotation.expiresAt().isBefore(expiry))
                        expiry = quotation.expiresAt();
                }
                if (lot.expiresAt().isBefore(expiry))
                    expiry = lot.expiresAt();
                lines.add(new OrderLine(lot.id(), listing.id(), lot.id(), lot.version(), lot.title(),
                        selection.quantity(),
                        goodsTotalCents, pricingBasis, caseSupport.codec.encode(lot.publicDisclosureMap()), quotationId,
                        lot.fulfillmentMode(),
                        lot.supplierId(), lot.supplierSkuCode(), lot.supplierCostCents()));
                String pricingExplanation = !quotationId.isBlank()
                        ? "清仓议价单 " + quotationId + " 锁定商品总价 " + goodsTotalCents + " 分（原挂牌价 " + lot.unitOrLotPriceCents()
                                + " 分）"
                        : lot.saleMode().equals("TAKE_ALL")
                                ? "清仓整批一口价（固定1批，包含全部资产明细，不按资产件数相乘）"
                                : "清仓按件计价：单价 " + lot.unitOrLotPriceCents() + " 分 × " + selection.quantity() + " 件";
                pricing.add(new LinePricing(lot.id(), listing.id(), "CLEARANCE", pricingBasis, selection.quantity(), 1,
                        1, 1,
                        lot.unitOrLotPriceCents(), goodsTotalCents, "", false, pricingExplanation));
                versions.put("clearance:" + lot.id(), lot.version());
                versions.put("listing:" + listing.id(), listing.version());
                freightCentsByProductId.put(lot.id(), lot.deliveryFeeCents());
            } else {
                var offers = new ArrayList<WholesaleOffer>();
                var quantityByOfferId = new TreeMap<String, Integer>();
                var offersByMixedGroupId = new TreeMap<String, List<WholesaleOffer>>();
                for (int i = 0; i < sortedSelections.size(); i++) {
                    var selection = sortedSelections.get(i);
                    require(selection.quotationId() == null || selection.quotationId().isBlank(),
                            "WHOLESALE_QUOTATION_NOT_SUPPORTED");
                    var listing = listings.get(i);
                    var offer = tx.get(WholesaleOffer.class, listing.targetId());
                    merchant.sell(offer.category());
                    caseSupport.requireCategory(tx, offer.category(), "WHOLESALE");
                    require(listing.contentVersion() == offer.version(), "CONTENT_VERSION_CONFLICT");
                    require(offer.deliveryMethods().contains(command.delivery().method()), "DELIVERY_NOT_SUPPORTED");
                    if (offer.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                        var supplier = tx.find(Supplier.class, offer.supplierId())
                                .orElseThrow(() -> new BusinessException("SUPPLIER_DISABLED"));
                        require(supplier.merchantId().equals(merchantId) && supplier.active(), "SUPPLIER_DISABLED");
                    }
                    offers.add(offer);
                    quantityByOfferId.put(offer.id(), selection.quantity());
                    if (!offer.mixedGroupId().isBlank())
                        offersByMixedGroupId.computeIfAbsent(offer.mixedGroupId(), groupId -> new ArrayList<>())
                                .add(offer);
                    versions.put("listing:" + listing.id(), listing.version());
                    versions.put("wholesale:" + offer.id(), offer.version());
                }
                var policiesByGroupId = new HashMap<String, MixedBatchPolicy>();
                for (var group : offersByMixedGroupId.entrySet()) {
                    var policy = tx.get(MixedBatchPolicy.class, group.getKey());
                    policy.validate(group.getValue(), quantityByOfferId);
                    policiesByGroupId.put(policy.id(), policy);
                    versions.put("mixed:" + policy.id(), policy.version());
                }
                for (var offer : offers) {
                    int quantity = quantityByOfferId.get(offer.id());
                    boolean skuMinimumWaived = !offer.mixedGroupId().isBlank()
                            && offersByMixedGroupId.get(offer.mixedGroupId()).size() >= 2
                            && policiesByGroupId.get(offer.mixedGroupId()).waiveSkuMinimum();
                    var tier = offer.matchedTier(quantity);
                    long unitPriceCents = offer.unitPrice(quantity, skuMinimumWaived);
                    long lineTotalCents = new Money(unitPriceCents).multiply(quantity).cents();
                    lines.add(
                            new OrderLine(offer.id(), offer.id(), offer.id(), offer.version(), offer.title(), quantity,
                                    lineTotalCents, "SKU_TIER_UNIT_" + unitPriceCents,
                                    caseSupport.codec.encode(offer.publicDisclosureMap()), "",
                                    offer.fulfillmentMode(), offer.supplierId(), offer.supplierSkuCode(),
                                    offer.supplierCostCents()));
                    String ruleCode = offer.mixedGroupId().isBlank()
                            ? "TIER_STANDARD"
                            : (skuMinimumWaived ? "TIER_MIXED_WAIVED" : "TIER_MIXED_GROUP");
                    String pricingExplanation = "命中阶梯 >=" + tier.threshold() + offer.unit() + " 单价 " + unitPriceCents
                            + " 分"
                            + (offer.mixedGroupId().isBlank()
                                    ? "（单SKU起批 " + offer.minOrderQty() + offer.unit() + "，步进 " + offer.purchaseStep()
                                            + offer.unit() + "）"
                                    : (skuMinimumWaived
                                            ? "（混批组 " + offer.mixedGroupId() + " 达标并豁免单SKU起批 " + offer.minOrderQty()
                                                    + offer.unit() + "，按步进 " + offer.purchaseStep() + offer.unit()
                                                    + " 校验）"
                                            : "（混批组 " + offer.mixedGroupId() + " 达标，单SKU仍须满足起批 " + offer.minOrderQty()
                                                    + offer.unit() + " 与步进 " + offer.purchaseStep() + offer.unit()
                                                    + "）"));
                    pricing.add(new LinePricing(offer.id(), offer.id(), "WHOLESALE", ruleCode, quantity,
                            offer.minOrderQty(),
                            offer.purchaseStep(), tier.threshold(), unitPriceCents, lineTotalCents,
                            offer.mixedGroupId(), skuMinimumWaived, pricingExplanation));
                    freightCentsByProductId.merge(offer.spuId(), offer.deliveryFeeCents(), Math::max);
                }
            }
            for (var line : lines)
                require(tx.get(InventoryItem.class, line.stockId()).available() >= line.quantity(), "OUT_OF_STOCK");
            String deliveryPointId = command.delivery().pickupPointId();
            String topPointId = command.pickupPointId() == null ? "" : command.pickupPointId().strip();
            if (!deliveryPointId.isEmpty() && !topPointId.isEmpty())
                require(deliveryPointId.equals(topPointId), "PICKUP_POINT_MISMATCH");
            String pointId = !deliveryPointId.isEmpty() ? deliveryPointId : topPointId;
            Delivery resolvedDelivery;
            if (command.delivery().method() == DeliveryMethod.SHIP) {
                require(pointId.isEmpty(), "INVALID_DELIVERY");
                resolvedDelivery = command.delivery();
            } else if (!pointId.isEmpty()) {
                var point = tx.find(PickupPoint.class, pointId)
                        .orElseThrow(() -> new BusinessException("PICKUP_POINT_NOT_FOUND"));
                require(point.merchantId().equals(merchantId), "PICKUP_POINT_MERCHANT_MISMATCH");
                require(point.enabled(), "PICKUP_POINT_DISABLED");
                versions.put("pickupPoint:" + point.id(), point.version());
                resolvedDelivery = new Delivery(DeliveryMethod.PICKUP, command.delivery().receiver(),
                        command.delivery().phone(),
                        point.address(), point.id(), point.name(), point.contactPhone(), point.businessHours());
            } else {
                boolean hasActivePoints = !tx
                        .query(PickupPoint.class, new Repository.Query(null, merchantId, "ACTIVE", null, 1)).isEmpty();
                require(!hasActivePoints, "PICKUP_POINT_REQUIRED");
                boolean hasAnyPoints = !tx
                        .query(PickupPoint.class, new Repository.Query(null, merchantId, null, null, 1)).isEmpty();
                var storefront = tx.find(Storefront.class, merchantId);
                String storefrontPickup = storefront.map(Storefront::pickupAddress).orElse("").strip();
                String resolvedAddress;
                if (hasAnyPoints) {
                    require(!storefrontPickup.isEmpty(), "PICKUP_POINT_DISABLED");
                    resolvedAddress = storefrontPickup;
                    versions.put("storefront:" + merchantId, storefront.get().version());
                } else {
                    resolvedAddress = command.delivery().address();
                    if (resolvedAddress.isBlank() && !storefrontPickup.isEmpty()) {
                        resolvedAddress = storefrontPickup;
                        versions.put("storefront:" + merchantId, storefront.get().version());
                    }
                }
                Checks.text(resolvedAddress, "ADDRESS", 500);
                resolvedDelivery = new Delivery(DeliveryMethod.PICKUP, command.delivery().receiver(),
                        command.delivery().phone(),
                        resolvedAddress);
            }
            long goodsTotalCents = lines.stream().mapToLong(OrderLine::goodsCents).reduce(0, Math::addExact);
            // 工程基线：同 SPU 多规格取一次最高固定运费，不同 SPU 相加；自提运费为零。无隐含包邮/促销。
            long freightCents = resolvedDelivery.method() == DeliveryMethod.PICKUP
                    ? 0
                    : freightCentsByProductId.values().stream().mapToLong(Long::longValue).reduce(0, Math::addExact);
            var quote = new CheckoutQuote(caseSupport.id("checkout"), 0, actor.userId(), merchantId, scene, lines,
                    pricing,
                    resolvedDelivery, goodsTotalCents, freightCents, Math.addExact(goodsTotalCents, freightCents),
                    versions, merchant.payeeRef(),
                    expiry, Boolean.TRUE.equals(command.fromCart()));
            tx.save(quote, -1);
            caseSupport.emit(tx, actor, "CheckoutPriceQuoted", quote);
            return quote;
        });
    }
    public TradeOrder place(Actor actor, String idempotencyKey, Commands.PlaceOrder command) {
        return caseSupport.write(actor, "PlaceTradeOrder", idempotencyKey, command, TradeOrder.class,
                tx -> caseSupport.owner(actor, tx.get(CheckoutQuote.class, command.checkoutQuoteId())), tx -> {
                    caseSupport.lockActiveUser(tx, actor);
                    var quote = tx.get(CheckoutQuote.class, command.checkoutQuoteId());
                    caseSupport.requireSceneEnabled(quote.scene());
                    require(caseSupport.now().isBefore(quote.expiresAt()), "CHECKOUT_QUOTE_EXPIRED");
                    if (quote.delivery().method() == DeliveryMethod.PICKUP
                            && !quote.delivery().pickupPointId().isBlank()) {
                        var point = tx.find(PickupPoint.class, quote.delivery().pickupPointId())
                                .orElseThrow(() -> new BusinessException("PICKUP_POINT_NOT_FOUND"));
                        require(point.merchantId().equals(quote.merchantId()), "PICKUP_POINT_MERCHANT_MISMATCH");
                        require(point.enabled(), "PICKUP_POINT_DISABLED");
                    }
                    validateBoundVersions(tx, quote, true);
                    var merchant = tx.get(Merchant.class, quote.merchantId());
                    require(merchant.state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    String orderId = caseSupport.id("ord");
                    tx.claim("checkoutQuote", quote.id(), orderId);
                    var reservedQuantityByStockId = new TreeMap<String, Integer>();
                    for (var line : quote.lines().stream().sorted(Comparator.comparing(OrderLine::stockId)).toList()) {
                        var item = tx.getForUpdate(InventoryItem.class, line.stockId());
                        tx.get(Listing.class, line.listingId()).purchasable();
                        if (line.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                            var supplier = tx.find(Supplier.class, line.supplierId())
                                    .orElseThrow(() -> new BusinessException("SUPPLIER_DISABLED"));
                            require(supplier.merchantId().equals(merchant.id()) && supplier.active(),
                                    "SUPPLIER_DISABLED");
                        }
                        if (quote.scene().equals("CLEARANCE")) {
                            var lot = tx.get(ClearanceLot.class, line.stockId());
                            require(lot.version() == line.contentVersion(), "CHECKOUT_CHANGED_REPREVIEW");
                            require(caseSupport.now().isBefore(lot.expiresAt()), "LISTING_EXPIRED");
                            lot.total(line.quantity());
                        } else {
                            var offer = tx.get(WholesaleOffer.class, line.stockId());
                            require(offer.version() == line.contentVersion(), "CHECKOUT_CHANGED_REPREVIEW");
                        }
                        var reserved = item.reserve(line.quantity());
                        tx.save(reserved, item.version());
                        reservedQuantityByStockId.put(item.id(), line.quantity());
                        if (!line.quotationId().isBlank()) {
                            var quotation = tx.getForUpdate(Quotation.class, line.quotationId());
                            var lot = tx.get(ClearanceLot.class, line.stockId());
                            quotation.validate(actor.userId(), lot.id(), lot.version(), lot.saleMode(), line.quantity(),
                                    caseSupport.now());
                            tx.claim("quotationUse", quotation.id(), orderId);
                            var consumedQuotation = quotation.consume(orderId);
                            tx.save(consumedQuotation, quotation.version());
                        }
                    }
                    validateBoundVersions(tx, quote, false);
                    Instant deadline = caseSupport.now().plus(caseSupport.settings.reservationTtl());
                    var order = new TradeOrder(orderId, 0, actor.userId(), merchant.id(), quote.scene(), quote.lines(),
                            quote.goodsCents(), quote.freightCents(), quote.totalCents(), quote.delivery(),
                            quote.payeeRef(), "PENDING_PAYMENT", "UNPAID", Map.of(), Map.of(), RefundBudget.empty(),
                            caseSupport.now(), deadline);
                    tx.save(new StockReservation(orderId, 0, actor.userId(), merchant.id(), reservedQuantityByStockId,
                            deadline,
                            "RESERVED"), -1);
                    tx.save(order, -1);
                    if (quote.fromCart()) {
                        var cartOpt = tx.findForUpdate(Cart.class, actor.userId());
                        if (cartOpt.isPresent()) {
                            var oldCart = cartOpt.get();
                            var orderedByListing = new HashMap<String, Integer>();
                            for (var line : quote.lines()) {
                                orderedByListing.merge(line.listingId(), line.quantity(), Integer::sum);
                            }
                            var nextCart = oldCart.deductOrdered(orderedByListing);
                            if (nextCart != oldCart) {
                                tx.save(nextCart, oldCart.version());
                                caseSupport.emit(tx, actor, "CartUpdated", nextCart);
                            }
                        }
                    }
                    caseSupport.emit(tx, actor,
                            quote.scene().equals("CLEARANCE") ? "ClearanceStockReserved" : "WholesaleStockReserved",
                            order);
                    caseSupport.emit(tx, actor, "TradeOrderCreated", order);
                    return order;
                });
    }
    private static void validateBoundVersions(ReadRepository tx, CheckoutQuote quote, boolean includeQuotation) {
        for (var entry : quote.boundVersions().entrySet()) {
            String[] bindingParts = entry.getKey().split(":", 2);
            if ("quotation".equals(bindingParts[0]) && !includeQuotation) {
                continue;
            }
            Aggregate target = switch (bindingParts[0]) {
                case "merchant" -> tx.get(Merchant.class, bindingParts[1]);
                case "storefront" -> tx.get(Storefront.class, bindingParts[1]);
                case "pickupPoint" -> tx.get(PickupPoint.class, bindingParts[1]);
                case "listing" -> tx.get(Listing.class, bindingParts[1]);
                case "clearance" -> tx.get(ClearanceLot.class, bindingParts[1]);
                case "wholesale" -> tx.get(WholesaleOffer.class, bindingParts[1]);
                case "mixed" -> tx.get(MixedBatchPolicy.class, bindingParts[1]);
                case "quotation" -> tx.get(Quotation.class, bindingParts[1]);
                default -> throw new BusinessException("INVALID_QUOTE_BINDING");
            };
            require(target.version() == entry.getValue(), "CHECKOUT_CHANGED_REPREVIEW");
        }
    }
}
