package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.cart.model.valobj.CartErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.quotation.model.valobj.QuotationErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.Money;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.LinePricing;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.service.CheckoutPricing;
import com.yifulu.market.domain.trade.service.CheckoutFreight;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.function.Function;
import com.yifulu.market.domain.inventory.adapter.repository.CheckoutStockRepository;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 双场景定价 + 一单一商家一场景 + 结算快照确认。 */
public final class CheckoutCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final Function<Repository, CheckoutStockRepository> stockRepository;

    public CheckoutCases(CaseSupport caseSupport, Function<Repository, CheckoutStockRepository> stockRepository) {
        this(caseSupport, caseSupport, caseSupport, caseSupport, stockRepository);
    }

    public CheckoutCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            Function<Repository, CheckoutStockRepository> stockRepository) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.stockRepository = stockRepository;
    }
    public CheckoutQuote preview(Actor buyer, String idempotencyKey, Commands.Preview command) {
        return commandKernel.write(buyer, CommandId.CHECKOUT_PREVIEW, idempotencyKey, command, CheckoutQuote.class,
                tx -> {
                }, tx -> {
                    authorization.lockActiveUser(tx, buyer);
                    require(command.selections() != null && !command.selections().isEmpty()
                            && command.selections().size() <= 50,
                            TradeErrorCode.INVALID_SELECTIONS);
                    Checks.notNull(command.delivery(), "DELIVERY");
                    require(command.selections().stream().map(Commands.Selection::listingId).distinct()
                            .count() == command
                                    .selections()
                                    .size(),
                            TradeErrorCode.DUPLICATE_SELECTION);
                    var sortedSelections = command.selections().stream()
                            .sorted(Comparator.comparing(Commands.Selection::listingId)).toList();
                    boolean fromCart = Boolean.TRUE.equals(command.fromCart());
                    Cart previewCart = null;
                    Map<String, Integer> requestedByListing = null;
                    if (fromCart) {
                        requestedByListing = new HashMap<>(sortedSelections.size());
                        for (var selection : sortedSelections) {
                            Checks.qty(selection.quantity());
                            requestedByListing.merge(selection.listingId(), selection.quantity(), Integer::sum);
                        }
                        previewCart = tx.find(Cart.class, buyer.userId())
                                .orElseThrow(() -> new BusinessException(CartErrorCode.CART_CHANGED_REPREVIEW));
                        previewCart.requireCoversSelectedCheckout(requestedByListing);
                    }
                    List<Listing> listings = new ArrayList<>();
                    for (var selection : sortedSelections) {
                        Checks.qty(selection.quantity());
                        var listing = tx.get(Listing.class, selection.listingId());
                        listing.purchasable();
                        listings.add(listing);
                    }
                    require(listings.stream().map(Listing::merchantId).distinct().count() == 1,
                            MerchantErrorCode.ONE_MERCHANT_PER_ORDER);
                    require(listings.stream().map(Listing::scene).distinct().count() == 1,
                            TradeErrorCode.ONE_SCENE_PER_ORDER);
                    String merchantId = listings.get(0).merchantId(), scene = listings.get(0).scene();
                    runtime.validation().requireSceneEnabled(scene);
                    if (fromCart) {
                        require(!scene.equals("CLEARANCE"), CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY);
                        previewCart.requireCoversSelectedCheckout(merchantId, requestedByListing);
                    }
                    var merchant = tx.get(Merchant.class, merchantId);
                    require(merchant.stateEnum() == MerchantState.ACTIVE, MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                    Checks.text(merchant.payeeRef(), "PAYEE_REF", 120);
                    var versions = new TreeMap<String, Long>();
                    versions.put("merchant:" + merchantId, merchant.version());
                    var lines = new ArrayList<OrderLine>();
                    var pricing = new ArrayList<LinePricing>();
                    var freight = new CheckoutFreight();
                    Instant expiry = runtime.now().plus(runtime.settings().quoteTtl());
                    if (scene.equals("CLEARANCE")) {
                        require(sortedSelections.size() == 1, CatalogErrorCode.ONE_CLEARANCE_LOT_PER_ORDER);
                        var selection = sortedSelections.get(0);
                        var listing = listings.get(0);
                        LegacyStockReview.requireSaleAllowed(tx, tx.get(InventoryItem.class, listing.stockId()));
                        var lot = tx.get(ClearanceLot.class, listing.targetId());
                        merchant.sell(lot.category());
                        runtime.validation().requireCategory(tx, lot.category(), "CLEARANCE");
                        require(runtime.now().isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
                        require(lot.deliveryMethods().contains(command.delivery().method()),
                                TradeErrorCode.DELIVERY_NOT_SUPPORTED);
                        require(listing.contentVersion() == lot.version(), CatalogErrorCode.CONTENT_VERSION_CONFLICT);
                        if (lot.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                            var supplier = tx.find(Supplier.class, lot.supplierId())
                                    .orElseThrow(() -> new BusinessException(MerchantErrorCode.SUPPLIER_DISABLED));
                            require(supplier.merchantId().equals(merchantId) && supplier.active(),
                                    MerchantErrorCode.SUPPLIER_DISABLED);
                            versions.put("supplier:" + supplier.id(), supplier.version());
                        }
                        long goodsTotalCents = lot.total(selection.quantity());
                        String quotationId = selection.quotationId() == null ? "" : selection.quotationId();
                        if (!quotationId.isBlank()) {
                            var quotation = tx.get(Quotation.class, quotationId);
                            quotation.validate(buyer.userId(), lot.id(), lot.version(), lot.saleMode(),
                                    selection.quantity(),
                                    runtime.now());
                            goodsTotalCents = quotation.goodsTotalCents();
                            versions.put("quotation:" + quotation.id(), quotation.version());
                            if (quotation.expiresAt().isBefore(expiry))
                                expiry = quotation.expiresAt();
                        }
                        if (lot.expiresAt().isBefore(expiry))
                            expiry = lot.expiresAt();
                        var line = new OrderLine(lot.id(), listing.id(), listing.stockId(), lot.version(), lot.title(),
                                selection.quantity(), goodsTotalCents, CheckoutPricing.clearanceBasis(lot, quotationId),
                                runtime.codec().encode(lot.publicDisclosureMap()), quotationId, lot.fulfillmentMode(),
                                lot.supplierId(), lot.supplierSkuCode(), lot.supplierCostCents());
                        lines.add(line);
                        pricing.add(CheckoutPricing.clearanceBreakdown(lot, line));
                        versions.put("clearance:" + lot.id(), lot.version());
                        versions.put("listing:" + listing.id(), listing.version());
                        freight.include(lot.id(), lot.deliveryFeeCents());
                    } else {
                        var offers = new ArrayList<WholesaleOffer>();
                        var quantityByOfferId = new TreeMap<String, Integer>();
                        var offersByMixedGroupId = new TreeMap<String, List<WholesaleOffer>>();
                        for (int i = 0; i < sortedSelections.size(); i++) {
                            var selection = sortedSelections.get(i);
                            require(selection.quotationId() == null || selection.quotationId().isBlank(),
                                    QuotationErrorCode.WHOLESALE_QUOTATION_NOT_SUPPORTED);
                            var listing = listings.get(i);
                            var offer = tx.get(WholesaleOffer.class, listing.targetId());
                            merchant.sell(offer.category());
                            runtime.validation().requireCategory(tx, offer.category(), "WHOLESALE");
                            require(listing.contentVersion() == offer.version(),
                                    CatalogErrorCode.CONTENT_VERSION_CONFLICT);
                            require(offer.deliveryMethods().contains(command.delivery().method()),
                                    TradeErrorCode.DELIVERY_NOT_SUPPORTED);
                            if (offer.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                                var supplier = tx.find(Supplier.class, offer.supplierId())
                                        .orElseThrow(() -> new BusinessException(MerchantErrorCode.SUPPLIER_DISABLED));
                                require(supplier.merchantId().equals(merchantId) && supplier.active(),
                                        MerchantErrorCode.SUPPLIER_DISABLED);
                                versions.put("supplier:" + supplier.id(), supplier.version());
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
                        for (int i = 0; i < offers.size(); i++) {
                            var offer = offers.get(i);
                            var offerListing = listings.get(i);
                            int quantity = quantityByOfferId.get(offer.id());
                            boolean skuMinimumWaived = !offer.mixedGroupId().isBlank()
                                    && policiesByGroupId.get(offer.mixedGroupId())
                                            .waivesSkuMinimumFor(offersByMixedGroupId.get(offer.mixedGroupId()).size());
                            var tier = offer.matchedTier(quantity);
                            long unitPriceCents = offer.unitPrice(quantity, skuMinimumWaived);
                            long goodsCents = new Money(unitPriceCents).multiply(quantity).cents();
                            var line = new OrderLine(offer.id(), offerListing.id(), offerListing.stockId(),
                                    offer.version(),
                                    offer.title(), quantity, goodsCents, "SKU_TIER_UNIT_" + unitPriceCents,
                                    runtime.codec().encode(offer.publicDisclosureMap()), "", offer.fulfillmentMode(),
                                    offer.supplierId(), offer.supplierSkuCode(), offer.supplierCostCents());
                            lines.add(line);
                            pricing.add(CheckoutPricing.wholesaleBreakdown(offer, line, tier, skuMinimumWaived));
                            freight.include(offer.spuId(), offer.deliveryFeeCents());
                        }
                    }
                    var inventory = stockRepository.apply(tx);
                    for (var line : lines)
                        require(inventory.availableQuantity(line.stockId()) >= line.quantity(),
                                InventoryErrorCode.OUT_OF_STOCK);
                    String deliveryPointId = command.delivery().pickupPointId();
                    String topPointId = command.pickupPointId() == null ? "" : command.pickupPointId().strip();
                    if (!deliveryPointId.isEmpty() && !topPointId.isEmpty())
                        require(deliveryPointId.equals(topPointId), FulfillmentErrorCode.PICKUP_POINT_MISMATCH);
                    String pointId = !deliveryPointId.isEmpty() ? deliveryPointId : topPointId;
                    Delivery resolvedDelivery;
                    if (command.delivery().method() == DeliveryMethod.SHIP) {
                        require(pointId.isEmpty(), CommonErrorCode.INVALID_DELIVERY);
                        resolvedDelivery = command.delivery();
                    } else if (!pointId.isEmpty()) {
                        var point = tx.find(PickupPoint.class, pointId)
                                .orElseThrow(() -> new BusinessException(FulfillmentErrorCode.PICKUP_POINT_NOT_FOUND));
                        require(point.merchantId().equals(merchantId),
                                FulfillmentErrorCode.PICKUP_POINT_MERCHANT_MISMATCH);
                        require(point.enabled(), FulfillmentErrorCode.PICKUP_POINT_DISABLED);
                        versions.put("pickupPoint:" + point.id(), point.version());
                        resolvedDelivery = new Delivery(DeliveryMethod.PICKUP, command.delivery().receiver(),
                                command.delivery().phone(),
                                point.address(), point.id(), point.name(), point.contactPhone(), point.businessHours());
                    } else {
                        boolean hasActivePoints = !tx
                                .query(PickupPoint.class, new Repository.Query(null, merchantId, "ACTIVE", null, 1))
                                .isEmpty();
                        require(!hasActivePoints, FulfillmentErrorCode.PICKUP_POINT_REQUIRED);
                        boolean hasAnyPoints = !tx
                                .query(PickupPoint.class, new Repository.Query(null, merchantId, null, null, 1))
                                .isEmpty();
                        var storefront = tx.find(Storefront.class, merchantId);
                        versions.put("storefront:" + merchantId, storefront.map(Storefront::version).orElse(-1L));
                        String storefrontPickup = storefront.map(Storefront::pickupAddress).orElse("").strip();
                        String resolvedAddress;
                        if (hasAnyPoints) {
                            require(!storefrontPickup.isEmpty(), FulfillmentErrorCode.PICKUP_POINT_DISABLED);
                            resolvedAddress = storefrontPickup;
                        } else if (!storefrontPickup.isEmpty()) {
                            resolvedAddress = storefrontPickup;
                        } else {
                            resolvedAddress = command.delivery().address();
                        }
                        Checks.text(resolvedAddress, "ADDRESS", 500);
                        resolvedDelivery = new Delivery(DeliveryMethod.PICKUP, command.delivery().receiver(),
                                command.delivery().phone(),
                                resolvedAddress);
                    }
                    long goodsTotalCents = lines.stream().mapToLong(OrderLine::goodsCents).reduce(0L,
                            Checks::addAmount);
                    long freightCents = freight.totalCents(resolvedDelivery.method());
                    var quote = new CheckoutQuote(runtime.id("checkout"), 0, buyer.userId(), merchantId, scene, lines,
                            pricing,
                            resolvedDelivery, goodsTotalCents, freightCents,
                            Checks.addAmount(goodsTotalCents, freightCents),
                            versions, merchant.payeeRef(),
                            expiry, Boolean.TRUE.equals(command.fromCart()), merchant.sellerType().name());
                    tx.save(quote, -1);
                    eventJournal.emit(tx, buyer, OutboxEventType.CHECKOUT_PRICE_QUOTED, quote);
                    return quote;
                }, (tx, committed) -> {
                    // Historical preview receipt replay enforces current ownership/account-active only;
                    // mutable scene/sellerType switches gate NEW execution inside action.
                    authorization.owner(buyer, committed);
                });
    }
    public TradeOrder place(Actor buyer, String idempotencyKey, ScalarRequests.PlaceOrder command) {
        return commandKernel.write(
                buyer,
                CommandId.ORDER_PLACE,
                idempotencyKey,
                command,
                TradeOrder.class,
                tx -> {
                    var quote = tx.get(CheckoutQuote.class, command.checkoutQuoteId());
                    authorization.owner(buyer, quote);
                },
                tx -> {
                    authorization.lockActiveUser(tx, buyer);
                    var quote = tx.get(CheckoutQuote.class, command.checkoutQuoteId());
                    runtime.validation().requireSceneEnabled(quote.scene());
                    require(runtime.now().isBefore(quote.expiresAt()), QuotationErrorCode.CHECKOUT_QUOTE_EXPIRED);
                    Map<String, Integer> orderedByListing = null;
                    if (quote.fromCart()) {
                        orderedByListing = new HashMap<>(quote.lines().size());
                        for (var line : quote.lines()) {
                            orderedByListing.merge(line.listingId(), line.quantity(), Integer::sum);
                        }
                        tx.find(Cart.class, buyer.userId())
                                .orElseThrow(() -> new BusinessException(CartErrorCode.CART_CHANGED_REPREVIEW))
                                .requireCoversSelectedCheckout(quote.merchantId(), orderedByListing);
                    }
                    if (quote.delivery().method() == DeliveryMethod.PICKUP) {
                        if (!quote.delivery().pickupPointId().isBlank()) {
                            var point = tx.find(PickupPoint.class, quote.delivery().pickupPointId())
                                    .orElseThrow(
                                            () -> new BusinessException(FulfillmentErrorCode.PICKUP_POINT_NOT_FOUND));
                            require(point.merchantId().equals(quote.merchantId()),
                                    FulfillmentErrorCode.PICKUP_POINT_MERCHANT_MISMATCH);
                            require(point.enabled(), FulfillmentErrorCode.PICKUP_POINT_DISABLED);
                        } else {
                            boolean hasActivePoints = !tx
                                    .query(PickupPoint.class,
                                            new Repository.Query(null, quote.merchantId(), "ACTIVE", null, 1))
                                    .isEmpty();
                            require(!hasActivePoints, FulfillmentErrorCode.PICKUP_POINT_REQUIRED);
                            boolean hasAnyPoints = !tx
                                    .query(PickupPoint.class,
                                            new Repository.Query(null, quote.merchantId(), null, null, 1))
                                    .isEmpty();
                            if (hasAnyPoints) {
                                String storefrontPickup = tx.find(Storefront.class, quote.merchantId())
                                        .map(Storefront::pickupAddress).orElse("").strip();
                                require(!storefrontPickup.isEmpty(), FulfillmentErrorCode.PICKUP_POINT_DISABLED);
                            }
                        }
                    }
                    for (var line : quote.lines()) {
                        if (line.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                            var supplier = tx.find(Supplier.class, line.supplierId())
                                    .orElseThrow(() -> new BusinessException(MerchantErrorCode.SUPPLIER_DISABLED));
                            require(supplier.merchantId().equals(quote.merchantId()) && supplier.active(),
                                    MerchantErrorCode.SUPPLIER_DISABLED);
                        }
                    }
                    validateBoundVersions(tx, quote, true);
                    var merchant = tx.get(Merchant.class, quote.merchantId());
                    require(merchant.stateEnum() == MerchantState.ACTIVE, MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                    String orderId = runtime.id("ord");
                    tx.claim("checkoutQuote", quote.id(), orderId);
                    var inventory = stockRepository.apply(tx);
                    var stocktakeCandidates = new TreeMap<String, Set<String>>();
                    var reservedQuantityByStockId = new TreeMap<String, Integer>();
                    for (var line : quote.lines().stream().sorted(Comparator.comparing(OrderLine::stockId)).toList()) {
                        var item = inventory.lockForReservation(line.stockId());
                        LegacyStockReview.requireSaleAllowed(tx, item);
                        var listing = tx.get(Listing.class, line.listingId());
                        listing.purchasable();
                        if (line.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                            var supplier = tx.find(Supplier.class, line.supplierId())
                                    .orElseThrow(() -> new BusinessException(MerchantErrorCode.SUPPLIER_DISABLED));
                            require(supplier.merchantId().equals(merchant.id()) && supplier.active(),
                                    MerchantErrorCode.SUPPLIER_DISABLED);
                        }
                        if (quote.sceneEnum() == MarketScene.CLEARANCE) {
                            var lot = tx.get(ClearanceLot.class, listing.targetId());
                            require(lot.version() == line.contentVersion(), TradeErrorCode.CHECKOUT_CHANGED_REPREVIEW);
                            merchant.sell(lot.category());
                            runtime.validation().requireCategory(tx, lot.category(), "CLEARANCE");
                            require(runtime.now().isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
                            lot.total(line.quantity());
                        } else {
                            var offer = tx.get(WholesaleOffer.class, listing.targetId());
                            require(offer.version() == line.contentVersion(),
                                    TradeErrorCode.CHECKOUT_CHANGED_REPREVIEW);
                            merchant.sell(offer.category());
                            runtime.validation().requireCategory(tx, offer.category(), "WHOLESALE");
                        }
                        inventory.reserve(item, line.quantity());
                        var candidates = item.stocktakeSaleCandidates();
                        if (!candidates.isEmpty())
                            stocktakeCandidates.put(item.id(), candidates);
                        reservedQuantityByStockId.put(item.id(), line.quantity());
                        if (!line.quotationId().isBlank()) {
                            var quotation = tx.getForUpdate(Quotation.class, line.quotationId());
                            var lot = tx.get(ClearanceLot.class, listing.targetId());
                            quotation.validate(buyer.userId(), lot.id(), lot.version(), lot.saleMode(), line.quantity(),
                                    runtime.now());
                            tx.claim("quotationUse", quotation.id(), orderId);
                            var consumedQuotation = quotation.consume(orderId);
                            tx.save(consumedQuotation, quotation.version());
                        }
                    }
                    validateBoundVersions(tx, quote, false);
                    Instant deadline = runtime.now().plus(runtime.settings().reservationTtl());
                    String resolvedSellerType = !quote.sellerType().isBlank()
                            ? quote.sellerType()
                            : merchant.sellerType().name();
                    var order = new TradeOrder(orderId, 0, buyer.userId(), merchant.id(), quote.scene(), quote.lines(),
                            quote.goodsCents(), quote.freightCents(), quote.totalCents(), quote.delivery(),
                            quote.payeeRef(), "PENDING_PAYMENT", "UNPAID", Map.of(), Map.of(), RefundBudget.empty(),
                            runtime.now(), deadline, resolvedSellerType);
                    tx.save(new StockReservation(orderId, 0, buyer.userId(), merchant.id(), reservedQuantityByStockId,
                            deadline,
                            "RESERVED", stocktakeCandidates), -1);
                    tx.save(order, -1);
                    if (quote.fromCart()) {
                        var lockedCart = tx.findForUpdate(Cart.class, buyer.userId())
                                .orElseThrow(() -> new BusinessException(CartErrorCode.CART_CHANGED_REPREVIEW));
                        var nextCart = lockedCart.deductOrdered(quote.merchantId(), orderedByListing);
                        tx.save(nextCart, lockedCart.version());
                        eventJournal.emit(tx, buyer, OutboxEventType.CART_UPDATED, nextCart);
                    }
                    eventJournal.emit(tx, buyer,
                            quote.sceneEnum() == MarketScene.CLEARANCE
                                    ? OutboxEventType.CLEARANCE_STOCK_RESERVED
                                    : OutboxEventType.WHOLESALE_STOCK_RESERVED,
                            order);
                    eventJournal.emit(tx, buyer, OutboxEventType.TRADE_ORDER_CREATED, order);
                    return order;
                },
                (tx, committed) -> authorization.owner(buyer, committed));
    }
    private static void validateBoundVersions(ReadRepository tx, CheckoutQuote quote, boolean includeQuotation) {
        for (var entry : quote.boundVersions().entrySet()) {
            String[] bindingParts = entry.getKey().split(":", 2);
            if ("quotation".equals(bindingParts[0]) && !includeQuotation) {
                continue;
            }
            if ("storefront".equals(bindingParts[0])) {
                long actualVersion = tx.find(Storefront.class, bindingParts[1])
                        .map(Storefront::version)
                        .orElse(-1L);
                require(actualVersion == entry.getValue(), TradeErrorCode.CHECKOUT_CHANGED_REPREVIEW);
                continue;
            }
            Aggregate target = switch (bindingParts[0]) {
                case "merchant" -> tx.get(Merchant.class, bindingParts[1]);
                case "pickupPoint" -> tx.get(PickupPoint.class, bindingParts[1]);
                case "supplier" -> tx.get(Supplier.class, bindingParts[1]);
                case "listing" -> tx.get(Listing.class, bindingParts[1]);
                case "clearance" -> tx.get(ClearanceLot.class, bindingParts[1]);
                case "wholesale" -> tx.get(WholesaleOffer.class, bindingParts[1]);
                case "mixed" -> tx.get(MixedBatchPolicy.class, bindingParts[1]);
                case "quotation" -> tx.get(Quotation.class, bindingParts[1]);
                default -> throw new BusinessException(QuotationErrorCode.INVALID_QUOTE_BINDING);
            };
            require(target.version() == entry.getValue(), TradeErrorCode.CHECKOUT_CHANGED_REPREVIEW);
        }
    }
}
