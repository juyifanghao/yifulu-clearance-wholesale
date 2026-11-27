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
    private final CaseSupport s;
    public CheckoutCases(CaseSupport s) {
        this.s = s;
    }
    public CheckoutQuote preview(Actor a, String key, Commands.Preview c) {
        return s.write(a, "PreviewCheckout", key, c, CheckoutQuote.class, tx -> {
        }, tx -> {
            s.lockActiveUser(tx, a);
            require(c.selections() != null && !c.selections().isEmpty() && c.selections().size() <= 50,
                    "INVALID_SELECTIONS");
            Checks.notNull(c.delivery(), "DELIVERY");
            require(c.selections().stream().map(Commands.Selection::listingId).distinct().count() == c.selections()
                    .size(), "DUPLICATE_SELECTION");
            var selected = c.selections().stream().sorted(Comparator.comparing(Commands.Selection::listingId)).toList();
            List<Listing> listings = new ArrayList<>();
            for (var choice : selected) {
                Checks.qty(choice.quantity());
                var l = tx.get(Listing.class, choice.listingId());
                l.purchasable();
                listings.add(l);
            }
            require(listings.stream().map(Listing::merchantId).distinct().count() == 1, "ONE_MERCHANT_PER_ORDER");
            require(listings.stream().map(Listing::scene).distinct().count() == 1, "ONE_SCENE_PER_ORDER");
            String merchantId = listings.get(0).merchantId(), scene = listings.get(0).scene();
            s.requireSceneEnabled(scene);
            var merchant = tx.get(Merchant.class, merchantId);
            require(merchant.state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
            s.requireSellerTypeAllowed(merchant.sellerType());
            Checks.text(merchant.payeeRef(), "PAYEE_REF", 120);
            var versions = new TreeMap<String, Long>();
            versions.put("merchant:" + merchantId, merchant.version());
            var lines = new ArrayList<OrderLine>();
            var pricing = new ArrayList<LinePricing>();
            var feeByProduct = new TreeMap<String, Long>();
            Instant expiry = s.now().plus(s.settings.quoteTtl());
            if (scene.equals("CLEARANCE")) {
                require(selected.size() == 1, "ONE_CLEARANCE_LOT_PER_ORDER");
                var pick = selected.get(0);
                var listing = listings.get(0);
                var lot = tx.get(ClearanceLot.class, listing.targetId());
                merchant.sell(lot.category());
                s.requireCategory(tx, lot.category(), "CLEARANCE");
                require(s.now().isBefore(lot.expiresAt()), "LISTING_EXPIRED");
                require(lot.deliveryMethods().contains(c.delivery().method()), "DELIVERY_NOT_SUPPORTED");
                require(listing.contentVersion() == lot.version(), "CONTENT_VERSION_CONFLICT");
                if (lot.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                    var sup = tx.find(Supplier.class, lot.supplierId())
                            .orElseThrow(() -> new BusinessException("SUPPLIER_DISABLED"));
                    require(sup.merchantId().equals(merchantId) && sup.active(), "SUPPLIER_DISABLED");
                }
                long price = lot.total(pick.quantity());
                String basis = lot.saleMode().equals("TAKE_ALL") ? "LOT_TOTAL" : "PIECE_PRICE";
                String quotation = pick.quotationId() == null ? "" : pick.quotationId();
                if (!quotation.isBlank()) {
                    var q = tx.get(Quotation.class, quotation);
                    q.validate(a.userId(), lot.id(), lot.version(), lot.saleMode(), pick.quantity(), s.now());
                    price = q.goodsTotalCents();
                    basis = "NEGOTIATED_GOODS_TOTAL";
                    versions.put("quotation:" + q.id(), q.version());
                    if (q.expiresAt().isBefore(expiry))
                        expiry = q.expiresAt();
                }
                if (lot.expiresAt().isBefore(expiry))
                    expiry = lot.expiresAt();
                lines.add(new OrderLine(lot.id(), listing.id(), lot.id(), lot.version(), lot.title(), pick.quantity(),
                        price, basis, s.codec.encode(lot.publicDisclosureMap()), quotation, lot.fulfillmentMode(),
                        lot.supplierId(), lot.supplierSkuCode(), lot.supplierCostCents()));
                String explain = !quotation.isBlank()
                        ? "清仓议价单 " + quotation + " 锁定商品总价 " + price + " 分（原挂牌价 " + lot.unitOrLotPriceCents() + " 分）"
                        : lot.saleMode().equals("TAKE_ALL")
                                ? "清仓整批一口价（固定1批，包含全部资产明细，不按资产件数相乘）"
                                : "清仓按件计价：单价 " + lot.unitOrLotPriceCents() + " 分 × " + pick.quantity() + " 件";
                pricing.add(new LinePricing(lot.id(), listing.id(), "CLEARANCE", basis, pick.quantity(), 1, 1, 1,
                        lot.unitOrLotPriceCents(), price, "", false, explain));
                versions.put("clearance:" + lot.id(), lot.version());
                versions.put("listing:" + listing.id(), listing.version());
                feeByProduct.put(lot.id(), lot.deliveryFeeCents());
            } else {
                var offers = new ArrayList<WholesaleOffer>();
                var quantities = new TreeMap<String, Integer>();
                var groupOffers = new TreeMap<String, List<WholesaleOffer>>();
                for (int i = 0; i < selected.size(); i++) {
                    var pick = selected.get(i);
                    require(pick.quotationId() == null || pick.quotationId().isBlank(),
                            "WHOLESALE_QUOTATION_NOT_SUPPORTED");
                    var l = listings.get(i);
                    var o = tx.get(WholesaleOffer.class, l.targetId());
                    merchant.sell(o.category());
                    s.requireCategory(tx, o.category(), "WHOLESALE");
                    require(l.contentVersion() == o.version(), "CONTENT_VERSION_CONFLICT");
                    require(o.deliveryMethods().contains(c.delivery().method()), "DELIVERY_NOT_SUPPORTED");
                    if (o.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                        var sup = tx.find(Supplier.class, o.supplierId())
                                .orElseThrow(() -> new BusinessException("SUPPLIER_DISABLED"));
                        require(sup.merchantId().equals(merchantId) && sup.active(), "SUPPLIER_DISABLED");
                    }
                    offers.add(o);
                    quantities.put(o.id(), pick.quantity());
                    if (!o.mixedGroupId().isBlank())
                        groupOffers.computeIfAbsent(o.mixedGroupId(), x -> new ArrayList<>()).add(o);
                    versions.put("listing:" + l.id(), l.version());
                    versions.put("wholesale:" + o.id(), o.version());
                }
                var policies = new HashMap<String, MixedBatchPolicy>();
                for (var group : groupOffers.entrySet()) {
                    var policy = tx.get(MixedBatchPolicy.class, group.getKey());
                    policy.validate(group.getValue(), quantities);
                    policies.put(policy.id(), policy);
                    versions.put("mixed:" + policy.id(), policy.version());
                }
                for (var offer : offers) {
                    int qty = quantities.get(offer.id());
                    boolean waive = !offer.mixedGroupId().isBlank()
                            && groupOffers.get(offer.mixedGroupId()).size() >= 2
                            && policies.get(offer.mixedGroupId()).waiveSkuMinimum();
                    var tier = offer.matchedTier(qty);
                    long unit = offer.unitPrice(qty, waive);
                    long total = new Money(unit).multiply(qty).cents();
                    lines.add(new OrderLine(offer.id(), offer.id(), offer.id(), offer.version(), offer.title(), qty,
                            total, "SKU_TIER_UNIT_" + unit, s.codec.encode(offer.publicDisclosureMap()), "",
                            offer.fulfillmentMode(), offer.supplierId(), offer.supplierSkuCode(),
                            offer.supplierCostCents()));
                    String ruleCode = offer.mixedGroupId().isBlank()
                            ? "TIER_STANDARD"
                            : (waive ? "TIER_MIXED_WAIVED" : "TIER_MIXED_GROUP");
                    String explain = "命中阶梯 >=" + tier.threshold() + offer.unit() + " 单价 " + unit + " 分"
                            + (offer.mixedGroupId().isBlank()
                                    ? "（单SKU起批 " + offer.minOrderQty() + offer.unit() + "，步进 " + offer.purchaseStep()
                                            + offer.unit() + "）"
                                    : (waive
                                            ? "（混批组 " + offer.mixedGroupId() + " 达标并豁免单SKU起批 " + offer.minOrderQty()
                                                    + offer.unit() + "，按步进 " + offer.purchaseStep() + offer.unit()
                                                    + " 校验）"
                                            : "（混批组 " + offer.mixedGroupId() + " 达标，单SKU仍须满足起批 " + offer.minOrderQty()
                                                    + offer.unit() + " 与步进 " + offer.purchaseStep() + offer.unit()
                                                    + "）"));
                    pricing.add(new LinePricing(offer.id(), offer.id(), "WHOLESALE", ruleCode, qty, offer.minOrderQty(),
                            offer.purchaseStep(), tier.threshold(), unit, total, offer.mixedGroupId(), waive, explain));
                    feeByProduct.merge(offer.spuId(), offer.deliveryFeeCents(), Math::max);
                }
            }
            for (var line : lines)
                require(tx.get(InventoryItem.class, line.stockId()).available() >= line.quantity(), "OUT_OF_STOCK");
            String deliveryPointId = c.delivery().pickupPointId();
            String topPointId = c.pickupPointId() == null ? "" : c.pickupPointId().strip();
            if (!deliveryPointId.isEmpty() && !topPointId.isEmpty())
                require(deliveryPointId.equals(topPointId), "PICKUP_POINT_MISMATCH");
            String pointId = !deliveryPointId.isEmpty() ? deliveryPointId : topPointId;
            Delivery resolvedDelivery;
            if (c.delivery().method() == DeliveryMethod.SHIP) {
                require(pointId.isEmpty(), "INVALID_DELIVERY");
                resolvedDelivery = c.delivery();
            } else if (!pointId.isEmpty()) {
                var point = tx.find(PickupPoint.class, pointId)
                        .orElseThrow(() -> new BusinessException("PICKUP_POINT_NOT_FOUND"));
                require(point.merchantId().equals(merchantId), "PICKUP_POINT_MERCHANT_MISMATCH");
                require(point.enabled(), "PICKUP_POINT_DISABLED");
                versions.put("pickupPoint:" + point.id(), point.version());
                resolvedDelivery = new Delivery(DeliveryMethod.PICKUP, c.delivery().receiver(), c.delivery().phone(),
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
                    resolvedAddress = c.delivery().address();
                    if (resolvedAddress.isBlank() && !storefrontPickup.isEmpty()) {
                        resolvedAddress = storefrontPickup;
                        versions.put("storefront:" + merchantId, storefront.get().version());
                    }
                }
                Checks.text(resolvedAddress, "ADDRESS", 500);
                resolvedDelivery = new Delivery(DeliveryMethod.PICKUP, c.delivery().receiver(), c.delivery().phone(),
                        resolvedAddress);
            }
            long goods = lines.stream().mapToLong(OrderLine::goodsCents).reduce(0, Math::addExact);
            // 工程基线：同 SPU 多规格取一次最高固定运费，不同 SPU 相加；自提运费为零。无隐含包邮/促销。
            long freight = resolvedDelivery.method() == DeliveryMethod.PICKUP
                    ? 0
                    : feeByProduct.values().stream().mapToLong(Long::longValue).reduce(0, Math::addExact);
            var quote = new CheckoutQuote(s.id("checkout"), 0, a.userId(), merchantId, scene, lines, pricing,
                    resolvedDelivery, goods, freight, Math.addExact(goods, freight), versions, merchant.payeeRef(),
                    expiry, Boolean.TRUE.equals(c.fromCart()));
            tx.save(quote, -1);
            s.emit(tx, a, "CheckoutPriceQuoted", quote);
            return quote;
        });
    }
    public TradeOrder place(Actor a, String key, Commands.PlaceOrder c) {
        return s.write(a, "PlaceTradeOrder", key, c, TradeOrder.class,
                tx -> s.owner(a, tx.get(CheckoutQuote.class, c.checkoutQuoteId())), tx -> {
                    s.lockActiveUser(tx, a);
                    var quote = tx.get(CheckoutQuote.class, c.checkoutQuoteId());
                    s.requireSceneEnabled(quote.scene());
                    require(s.now().isBefore(quote.expiresAt()), "CHECKOUT_QUOTE_EXPIRED");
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
                    s.requireSellerTypeAllowed(merchant.sellerType());
                    String orderId = s.id("ord");
                    tx.claim("checkoutQuote", quote.id(), orderId);
                    var quantities = new TreeMap<String, Integer>();
                    for (var line : quote.lines().stream().sorted(Comparator.comparing(OrderLine::stockId)).toList()) {
                        var item = tx.getForUpdate(InventoryItem.class, line.stockId());
                        tx.get(Listing.class, line.listingId()).purchasable();
                        if (line.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                            var sup = tx.find(Supplier.class, line.supplierId())
                                    .orElseThrow(() -> new BusinessException("SUPPLIER_DISABLED"));
                            require(sup.merchantId().equals(merchant.id()) && sup.active(), "SUPPLIER_DISABLED");
                        }
                        if (quote.scene().equals("CLEARANCE")) {
                            var lot = tx.get(ClearanceLot.class, line.stockId());
                            require(lot.version() == line.contentVersion(), "CHECKOUT_CHANGED_REPREVIEW");
                            require(s.now().isBefore(lot.expiresAt()), "LISTING_EXPIRED");
                            lot.total(line.quantity());
                        } else {
                            var offer = tx.get(WholesaleOffer.class, line.stockId());
                            require(offer.version() == line.contentVersion(), "CHECKOUT_CHANGED_REPREVIEW");
                        }
                        var reserved = item.reserve(line.quantity());
                        tx.save(reserved, item.version());
                        quantities.put(item.id(), line.quantity());
                        if (!line.quotationId().isBlank()) {
                            var q = tx.getForUpdate(Quotation.class, line.quotationId());
                            var lot = tx.get(ClearanceLot.class, line.stockId());
                            q.validate(a.userId(), lot.id(), lot.version(), lot.saleMode(), line.quantity(), s.now());
                            tx.claim("quotationUse", q.id(), orderId);
                            var used = q.consume(orderId);
                            tx.save(used, q.version());
                        }
                    }
                    validateBoundVersions(tx, quote, false);
                    Instant deadline = s.now().plus(s.settings.reservationTtl());
                    var order = new TradeOrder(orderId, 0, a.userId(), merchant.id(), quote.scene(), quote.lines(),
                            quote.goodsCents(), quote.freightCents(), quote.totalCents(), quote.delivery(),
                            quote.payeeRef(), "PENDING_PAYMENT", "UNPAID", Map.of(), Map.of(), RefundBudget.empty(),
                            s.now(), deadline);
                    tx.save(new StockReservation(orderId, 0, a.userId(), merchant.id(), quantities, deadline,
                            "RESERVED"), -1);
                    tx.save(order, -1);
                    if (quote.fromCart()) {
                        var cartOpt = tx.findForUpdate(Cart.class, a.userId());
                        if (cartOpt.isPresent()) {
                            var oldCart = cartOpt.get();
                            var orderedByListing = new HashMap<String, Integer>();
                            for (var line : quote.lines()) {
                                orderedByListing.merge(line.listingId(), line.quantity(), Integer::sum);
                            }
                            var nextCart = oldCart.deductOrdered(orderedByListing);
                            if (nextCart != oldCart) {
                                tx.save(nextCart, oldCart.version());
                                s.emit(tx, a, "CartUpdated", nextCart);
                            }
                        }
                    }
                    s.emit(tx, a,
                            quote.scene().equals("CLEARANCE") ? "ClearanceStockReserved" : "WholesaleStockReserved",
                            order);
                    s.emit(tx, a, "TradeOrderCreated", order);
                    return order;
                });
    }
    private static void validateBoundVersions(ReadRepository tx, CheckoutQuote quote, boolean includeQuotation) {
        for (var entry : quote.boundVersions().entrySet()) {
            String[] p = entry.getKey().split(":", 2);
            if ("quotation".equals(p[0]) && !includeQuotation) {
                continue;
            }
            Aggregate target = switch (p[0]) {
                case "merchant" -> tx.get(Merchant.class, p[1]);
                case "storefront" -> tx.get(Storefront.class, p[1]);
                case "pickupPoint" -> tx.get(PickupPoint.class, p[1]);
                case "listing" -> tx.get(Listing.class, p[1]);
                case "clearance" -> tx.get(ClearanceLot.class, p[1]);
                case "wholesale" -> tx.get(WholesaleOffer.class, p[1]);
                case "mixed" -> tx.get(MixedBatchPolicy.class, p[1]);
                case "quotation" -> tx.get(Quotation.class, p[1]);
                default -> throw new BusinessException("INVALID_QUOTE_BINDING");
            };
            require(target.version() == entry.getValue(), "CHECKOUT_CHANGED_REPREVIEW");
        }
    }
}
