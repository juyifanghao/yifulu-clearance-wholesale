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
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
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
import java.time.Instant;
import java.util.function.Function;
import com.yifulu.market.domain.inventory.adapter.repository.CheckoutStockRepository;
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
    private record CartCheckoutCheck(Cart cart, Map<String, Integer> requestedByListing) {}

    private record PreviewScope(List<Listing> listings, Merchant merchant, MarketScene scene) {}

    private record PreviewAccumulator(
            Map<String, Long> versions,
            List<OrderLine> lines,
            List<LinePricing> pricing,
            CheckoutFreight freight) {
        private static PreviewAccumulator forMerchant(Merchant merchant) {
            var versions = new TreeMap<String, Long>();
            versions.put("merchant:" + merchant.id(), merchant.version());
            return new PreviewAccumulator(versions, new ArrayList<>(), new ArrayList<>(), new CheckoutFreight());
        }
    }

    private record WholesaleSelectionBatch(
            List<WholesaleOffer> offers,
            Map<String, Integer> quantityByOfferId,
            Map<String, List<WholesaleOffer>> offersByMixedGroupId) {}

    private record PlacementContext(Merchant merchant, Map<String, Integer> orderedByListing) {}

    private record StockReservationTotals(
            Map<String, Set<String>> stocktakeCandidates,
            Map<String, Integer> reservedQuantityByStockId) {}

    public CheckoutQuote preview(Actor buyer, String idempotencyKey, Commands.Preview command) {
        return commandKernel.write(buyer, CommandId.CHECKOUT_PREVIEW, idempotencyKey, command, CheckoutQuote.class,
                tx -> {
                }, tx -> {
                    authorization.lockActiveUser(tx, buyer);
                    List<Commands.Selection> sortedSelections = validateAndSortSelections(command);
                    boolean fromCart = Boolean.TRUE.equals(command.fromCart());
                    CartCheckoutCheck cartCheck = fromCart
                            ? validateCartForPreview(tx, buyer, sortedSelections)
                            : null;
                    PreviewScope scope = resolvePreviewScope(tx, sortedSelections, cartCheck);
                    PreviewAccumulator draft = PreviewAccumulator.forMerchant(scope.merchant());
                    Instant expiry = runtime.now().plus(runtime.settings().quoteTtl());
                    if (scope.scene() == MarketScene.CLEARANCE) {
                        require(sortedSelections.size() == 1, CatalogErrorCode.ONE_CLEARANCE_LOT_PER_ORDER);
                        expiry = buildClearancePreviewLine(
                                tx,
                                buyer,
                                scope,
                                command.delivery(),
                                sortedSelections.get(0),
                                expiry,
                                draft);
                    } else {
                        buildWholesalePreviewLines(tx, scope, command.delivery(), sortedSelections, draft);
                    }
                    verifyAvailableStockByStockId(tx, draft.lines());
                    Delivery resolvedDelivery = resolvePreviewDelivery(
                            tx, command, scope.merchant().id(), draft.versions());
                    long goodsTotalCents = draft.lines().stream()
                            .mapToLong(OrderLine::goodsCents)
                            .reduce(0L, Checks::addAmount);
                    long freightCents = draft.freight().totalCents(resolvedDelivery.method());
                    CheckoutQuote quote = new CheckoutQuote(
                            runtime.id("checkout"),
                            0,
                            buyer.userId(),
                            scope.merchant().id(),
                            scope.scene().name(),
                            draft.lines(),
                            draft.pricing(),
                            resolvedDelivery,
                            goodsTotalCents,
                            freightCents,
                            Checks.addAmount(goodsTotalCents, freightCents),
                            draft.versions(),
                            scope.merchant().payeeRef(),
                            expiry,
                            fromCart,
                            scope.merchant().sellerType().name());
                    tx.save(quote, -1);
                    eventJournal.emit(tx, buyer, OutboxEventType.CHECKOUT_PRICE_QUOTED, quote);
                    return quote;
                }, (tx, committed) -> {
                    // Historical preview receipt replay enforces current ownership/account-active only;
                    // mutable scene/sellerType switches gate NEW execution inside action.
                    authorization.owner(buyer, committed);
                });
    }

    private static CartCheckoutCheck validateCartForPreview(
            ReadRepository tx, Actor buyer, List<Commands.Selection> sortedSelections) {
        var requestedByListing = new HashMap<String, Integer>(sortedSelections.size());
        for (Commands.Selection selection : sortedSelections) {
            Checks.qty(selection.quantity());
            requestedByListing.merge(selection.listingId(), selection.quantity(), Integer::sum);
        }
        Cart previewCart = tx.find(Cart.class, buyer.userId())
                .orElseThrow(() -> new BusinessException(CartErrorCode.CART_CHANGED_REPREVIEW));
        previewCart.requireCoversSelectedCheckout(requestedByListing);
        return new CartCheckoutCheck(previewCart, requestedByListing);
    }

    private PreviewScope resolvePreviewScope(
            ReadRepository tx, List<Commands.Selection> sortedSelections, CartCheckoutCheck cartCheck) {
        List<Listing> listings = loadPurchasableListings(tx, sortedSelections);
        require(listings.stream().map(Listing::merchantId).distinct().count() == 1,
                MerchantErrorCode.ONE_MERCHANT_PER_ORDER);
        require(listings.stream().map(Listing::scene).distinct().count() == 1,
                TradeErrorCode.ONE_SCENE_PER_ORDER);
        String merchantId = listings.get(0).merchantId();
        MarketScene scene = listings.get(0).sceneEnum();
        CommandValidation validation = runtime.validation();
        validation.requireSceneEnabled(scene.name());
        if (cartCheck != null) {
            require(scene != MarketScene.CLEARANCE, CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY);
            cartCheck.cart().requireCoversSelectedCheckout(merchantId, cartCheck.requestedByListing());
        }
        Merchant merchant = tx.get(Merchant.class, merchantId);
        require(merchant.stateEnum() == MerchantState.ACTIVE, MerchantErrorCode.MERCHANT_NOT_ACTIVE);
        validation.requireSellerTypeAllowed(merchant.sellerType());
        Checks.text(merchant.payeeRef(), "PAYEE_REF", 120);
        return new PreviewScope(listings, merchant, scene);
    }

    private static List<Commands.Selection> validateAndSortSelections(Commands.Preview command) {
        require(command.selections() != null && !command.selections().isEmpty()
                && command.selections().size() <= 50,
                TradeErrorCode.INVALID_SELECTIONS);
        Checks.notNull(command.delivery(), "DELIVERY");
        require(command.selections().stream().map(Commands.Selection::listingId).distinct()
                .count() == command.selections().size(),
                TradeErrorCode.DUPLICATE_SELECTION);
        return command.selections().stream()
                .sorted(Comparator.comparing(Commands.Selection::listingId))
                .toList();
    }

    private static List<Listing> loadPurchasableListings(
            ReadRepository tx, List<Commands.Selection> sortedSelections) {
        var listings = new ArrayList<Listing>(sortedSelections.size());
        for (Commands.Selection selection : sortedSelections) {
            Checks.qty(selection.quantity());
            Listing listing = tx.get(Listing.class, selection.listingId());
            listing.purchasable();
            listings.add(listing);
        }
        return listings;
    }

    private Instant buildClearancePreviewLine(
            ReadRepository tx,
            Actor buyer,
            PreviewScope scope,
            Delivery requestedDelivery,
            Commands.Selection selection,
            Instant initialExpiry,
            PreviewAccumulator draft) {
        Instant expiry = initialExpiry;
        Merchant merchant = scope.merchant();
        Listing listing = scope.listings().get(0);
        LegacyStockReview.requireSaleAllowed(tx, tx.get(InventoryItem.class, listing.stockId()));
        ClearanceLot lot = tx.get(ClearanceLot.class, listing.targetId());
        merchant.sell(lot.category());
        CommandValidation validation = runtime.validation();
        validation.requireCategory(tx, lot.category(), "CLEARANCE");
        require(runtime.now().isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
        require(lot.deliveryMethods().contains(requestedDelivery.method()), TradeErrorCode.DELIVERY_NOT_SUPPORTED);
        require(listing.contentVersion() == lot.version(), CatalogErrorCode.CONTENT_VERSION_CONFLICT);
        Supplier dropshipSupplier = validation.requireActiveDropshipSupplier(
                tx, merchant.id(), lot.fulfillmentMode(), lot.supplierId());
        if (dropshipSupplier != null) {
            draft.versions().put("supplier:" + dropshipSupplier.id(), dropshipSupplier.version());
        }
        long goodsTotalCents = lot.total(selection.quantity());
        String quotationId = selection.quotationId() == null ? "" : selection.quotationId();
        if (!quotationId.isBlank()) {
            Quotation quotation = tx.get(Quotation.class, quotationId);
            quotation.validate(buyer.userId(), lot.id(), lot.version(), lot.saleMode(),
                    selection.quantity(), runtime.now());
            goodsTotalCents = quotation.goodsTotalCents();
            draft.versions().put("quotation:" + quotation.id(), quotation.version());
            if (quotation.expiresAt().isBefore(expiry))
                expiry = quotation.expiresAt();
        }
        if (lot.expiresAt().isBefore(expiry))
            expiry = lot.expiresAt();
        OrderLine line = new OrderLine(lot.id(), listing.id(), listing.stockId(), lot.version(), lot.title(),
                selection.quantity(), goodsTotalCents, CheckoutPricing.clearanceBasis(lot, quotationId),
                runtime.codec().encode(lot.publicDisclosureMap()), quotationId, lot.fulfillmentMode(),
                lot.supplierId(), lot.supplierSkuCode(), lot.supplierCostCents());
        draft.lines().add(line);
        draft.pricing().add(CheckoutPricing.clearanceBreakdown(lot, line));
        draft.versions().put("clearance:" + lot.id(), lot.version());
        draft.versions().put("listing:" + listing.id(), listing.version());
        draft.freight().include(lot.id(), lot.deliveryFeeCents());
        return expiry;
    }

    private void buildWholesalePreviewLines(
            ReadRepository tx,
            PreviewScope scope,
            Delivery requestedDelivery,
            List<Commands.Selection> sortedSelections,
            PreviewAccumulator draft) {
        WholesaleSelectionBatch batch = loadWholesaleSelectionBatch(
                tx, scope, requestedDelivery, sortedSelections, draft.versions());
        Map<String, MixedBatchPolicy> policiesByGroupId = validateMixedBatchPolicies(tx, batch, draft.versions());
        for (int offerIndex = 0; offerIndex < batch.offers().size(); offerIndex++) {
            WholesaleOffer offer = batch.offers().get(offerIndex);
            Listing offerListing = scope.listings().get(offerIndex);
            int quantity = batch.quantityByOfferId().get(offer.id());
            boolean skuMinimumWaived = !offer.mixedGroupId().isBlank()
                    && policiesByGroupId.get(offer.mixedGroupId())
                            .waivesSkuMinimumFor(batch.offersByMixedGroupId().get(offer.mixedGroupId()).size());
            WholesaleOffer.Tier tier = offer.matchedTier(quantity);
            long unitPriceCents = offer.unitPrice(quantity, skuMinimumWaived);
            long goodsCents = new Money(unitPriceCents).multiply(quantity).cents();
            OrderLine line = new OrderLine(offer.id(), offerListing.id(), offerListing.stockId(),
                    offer.version(),
                    offer.title(), quantity, goodsCents, "SKU_TIER_UNIT_" + unitPriceCents,
                    runtime.codec().encode(offer.publicDisclosureMap()), "", offer.fulfillmentMode(),
                    offer.supplierId(), offer.supplierSkuCode(), offer.supplierCostCents());
            draft.lines().add(line);
            draft.pricing().add(CheckoutPricing.wholesaleBreakdown(offer, line, tier, skuMinimumWaived));
            draft.freight().include(offer.spuId(), offer.deliveryFeeCents());
        }
    }

    private WholesaleSelectionBatch loadWholesaleSelectionBatch(
            ReadRepository tx,
            PreviewScope scope,
            Delivery requestedDelivery,
            List<Commands.Selection> sortedSelections,
            Map<String, Long> versions) {
        CommandValidation validation = runtime.validation();
        Merchant merchant = scope.merchant();
        var offers = new ArrayList<WholesaleOffer>();
        var quantityByOfferId = new TreeMap<String, Integer>();
        var offersByMixedGroupId = new TreeMap<String, List<WholesaleOffer>>();
        for (int selectionIndex = 0; selectionIndex < sortedSelections.size(); selectionIndex++) {
            Commands.Selection selection = sortedSelections.get(selectionIndex);
            require(selection.quotationId() == null || selection.quotationId().isBlank(),
                    QuotationErrorCode.WHOLESALE_QUOTATION_NOT_SUPPORTED);
            Listing listing = scope.listings().get(selectionIndex);
            WholesaleOffer offer = tx.get(WholesaleOffer.class, listing.targetId());
            merchant.sell(offer.category());
            validation.requireCategory(tx, offer.category(), "WHOLESALE");
            require(listing.contentVersion() == offer.version(), CatalogErrorCode.CONTENT_VERSION_CONFLICT);
            require(offer.deliveryMethods().contains(requestedDelivery.method()),
                    TradeErrorCode.DELIVERY_NOT_SUPPORTED);
            Supplier dropshipSupplier = validation.requireActiveDropshipSupplier(
                    tx, merchant.id(), offer.fulfillmentMode(), offer.supplierId());
            if (dropshipSupplier != null) {
                versions.put("supplier:" + dropshipSupplier.id(), dropshipSupplier.version());
            }
            offers.add(offer);
            quantityByOfferId.put(offer.id(), selection.quantity());
            if (!offer.mixedGroupId().isBlank()) {
                offersByMixedGroupId.computeIfAbsent(offer.mixedGroupId(), groupId -> new ArrayList<>())
                        .add(offer);
            }
            versions.put("listing:" + listing.id(), listing.version());
            versions.put("wholesale:" + offer.id(), offer.version());
        }
        return new WholesaleSelectionBatch(offers, quantityByOfferId, offersByMixedGroupId);
    }

    private static Map<String, MixedBatchPolicy> validateMixedBatchPolicies(
            ReadRepository tx, WholesaleSelectionBatch batch, Map<String, Long> versions) {
        var policiesByGroupId = new HashMap<String, MixedBatchPolicy>();
        for (var group : batch.offersByMixedGroupId().entrySet()) {
            MixedBatchPolicy policy = tx.get(MixedBatchPolicy.class, group.getKey());
            policy.validate(group.getValue(), batch.quantityByOfferId());
            policiesByGroupId.put(policy.id(), policy);
            versions.put("mixed:" + policy.id(), policy.version());
        }
        return policiesByGroupId;
    }

    private void verifyAvailableStockByStockId(Repository tx, List<OrderLine> lines) {
        CheckoutStockRepository inventory = stockRepository.apply(tx);
        var requestedByStockId = new TreeMap<String, Long>();
        for (OrderLine line : lines) {
            requestedByStockId.merge(line.stockId(), (long) line.quantity(), Long::sum);
        }
        for (var entry : requestedByStockId.entrySet()) {
            require(inventory.availableQuantity(entry.getKey()) >= entry.getValue(),
                    InventoryErrorCode.OUT_OF_STOCK);
        }
    }

    private Delivery resolvePreviewDelivery(
            ReadRepository tx, Commands.Preview command, String merchantId, Map<String, Long> versions) {
        String deliveryPointId = command.delivery().pickupPointId();
        String topPointId = command.pickupPointId() == null ? "" : command.pickupPointId().strip();
        if (!deliveryPointId.isEmpty() && !topPointId.isEmpty())
            require(deliveryPointId.equals(topPointId), FulfillmentErrorCode.PICKUP_POINT_MISMATCH);
        String pointId = !deliveryPointId.isEmpty() ? deliveryPointId : topPointId;
        if (command.delivery().method() == DeliveryMethod.SHIP) {
            require(pointId.isEmpty(), CommonErrorCode.INVALID_DELIVERY);
            return command.delivery();
        }
        if (!pointId.isEmpty()) {
            PickupPoint point = requireEnabledPickupPoint(tx, merchantId, pointId);
            versions.put("pickupPoint:" + point.id(), point.version());
            return new Delivery(DeliveryMethod.PICKUP, command.delivery().receiver(),
                    command.delivery().phone(),
                    point.address(), point.id(), point.name(), point.contactPhone(), point.businessHours());
        }
        boolean hasAnyPoints = requireNoActivePickupPointsAndCheckAny(tx, merchantId);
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
        return new Delivery(DeliveryMethod.PICKUP, command.delivery().receiver(),
                command.delivery().phone(),
                resolvedAddress);
    }

    public TradeOrder place(Actor buyer, String idempotencyKey, ScalarRequests.PlaceOrder command) {
        return commandKernel.write(
                buyer,
                CommandId.ORDER_PLACE,
                idempotencyKey,
                command,
                TradeOrder.class,
                tx -> {
                    CheckoutQuote quote = tx.get(CheckoutQuote.class, command.checkoutQuoteId());
                    authorization.owner(buyer, quote);
                },
                tx -> {
                    authorization.lockActiveUser(tx, buyer);
                    CheckoutQuote quote = tx.get(CheckoutQuote.class, command.checkoutQuoteId());
                    PlacementContext context = validateQuoteForPlacement(tx, buyer, quote);
                    String orderId = runtime.id("ord");
                    tx.claim("checkoutQuote", quote.id(), orderId);
                    StockReservationTotals reserved = reserveQuoteLinesInStockOrder(
                            tx, buyer, quote, context.merchant(), orderId);
                    validateBoundVersions(tx, quote, false);
                    Instant deadline = runtime.now().plus(runtime.settings().reservationTtl());
                    String resolvedSellerType = !quote.sellerType().isBlank()
                            ? quote.sellerType()
                            : context.merchant().sellerType().name();
                    TradeOrder order = new TradeOrder(orderId, 0, buyer.userId(), context.merchant().id(),
                            quote.scene(),
                            quote.lines(),
                            quote.goodsCents(), quote.freightCents(), quote.totalCents(), quote.delivery(),
                            quote.payeeRef(), "PENDING_PAYMENT", "UNPAID", Map.of(), Map.of(), RefundBudget.empty(),
                            runtime.now(), deadline, resolvedSellerType);
                    tx.save(new StockReservation(orderId, 0, buyer.userId(), context.merchant().id(),
                            reserved.reservedQuantityByStockId(),
                            deadline,
                            "RESERVED", reserved.stocktakeCandidates()), -1);
                    tx.save(order, -1);
                    if (quote.fromCart()) {
                        deductOrderedItemsFromCart(tx, buyer, quote, context.orderedByListing());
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

    private PlacementContext validateQuoteForPlacement(ReadRepository tx, Actor buyer, CheckoutQuote quote) {
        CommandValidation validation = runtime.validation();
        validation.requireSceneEnabled(quote.scene());
        require(runtime.now().isBefore(quote.expiresAt()), QuotationErrorCode.CHECKOUT_QUOTE_EXPIRED);
        Map<String, Integer> orderedByListing = validateCartCoverageForPlace(tx, buyer, quote);
        verifyPickupEligibilityForPlace(tx, quote);
        for (OrderLine line : quote.lines()) {
            validation.requireActiveDropshipSupplier(
                    tx, quote.merchantId(), line.fulfillmentMode(), line.supplierId());
        }
        validateBoundVersions(tx, quote, true);
        Merchant merchant = tx.get(Merchant.class, quote.merchantId());
        require(merchant.stateEnum() == MerchantState.ACTIVE, MerchantErrorCode.MERCHANT_NOT_ACTIVE);
        validation.requireSellerTypeAllowed(merchant.sellerType());
        return new PlacementContext(merchant, orderedByListing);
    }

    private StockReservationTotals reserveQuoteLinesInStockOrder(
            Repository tx, Actor buyer, CheckoutQuote quote, Merchant merchant, String orderId) {
        CheckoutStockRepository inventory = stockRepository.apply(tx);
        var stocktakeCandidates = new TreeMap<String, Set<String>>();
        var reservedQuantityByStockId = new TreeMap<String, Integer>();
        var linesByStockId = new TreeMap<String, List<OrderLine>>();
        for (OrderLine line : quote.lines()) {
            linesByStockId.computeIfAbsent(line.stockId(), ignored -> new ArrayList<>()).add(line);
        }
        for (var entry : linesByStockId.entrySet()) {
            reserveStockGroupAndConsumeQuotations(
                    tx,
                    buyer,
                    quote,
                    merchant,
                    orderId,
                    inventory,
                    entry.getKey(),
                    entry.getValue(),
                    stocktakeCandidates,
                    reservedQuantityByStockId);
        }
        return new StockReservationTotals(stocktakeCandidates, reservedQuantityByStockId);
    }

    private static Map<String, Integer> validateCartCoverageForPlace(
            ReadRepository tx, Actor buyer, CheckoutQuote quote) {
        if (!quote.fromCart()) {
            return null;
        }
        var orderedByListing = new HashMap<String, Integer>(quote.lines().size());
        for (OrderLine line : quote.lines()) {
            orderedByListing.merge(line.listingId(), line.quantity(), Integer::sum);
        }
        Cart cart = tx.find(Cart.class, buyer.userId())
                .orElseThrow(() -> new BusinessException(CartErrorCode.CART_CHANGED_REPREVIEW));
        cart.requireCoversSelectedCheckout(quote.merchantId(), orderedByListing);
        return orderedByListing;
    }

    private static void verifyPickupEligibilityForPlace(ReadRepository tx, CheckoutQuote quote) {
        if (quote.delivery().method() != DeliveryMethod.PICKUP) {
            return;
        }
        if (!quote.delivery().pickupPointId().isBlank()) {
            requireEnabledPickupPoint(tx, quote.merchantId(), quote.delivery().pickupPointId());
            return;
        }
        if (requireNoActivePickupPointsAndCheckAny(tx, quote.merchantId())) {
            String storefrontPickup = tx.find(Storefront.class, quote.merchantId())
                    .map(Storefront::pickupAddress).orElse("").strip();
            require(!storefrontPickup.isEmpty(), FulfillmentErrorCode.PICKUP_POINT_DISABLED);
        }
    }

    private static PickupPoint requireEnabledPickupPoint(ReadRepository tx, String merchantId, String pointId) {
        PickupPoint point = tx.find(PickupPoint.class, pointId)
                .orElseThrow(() -> new BusinessException(FulfillmentErrorCode.PICKUP_POINT_NOT_FOUND));
        require(point.merchantId().equals(merchantId), FulfillmentErrorCode.PICKUP_POINT_MERCHANT_MISMATCH);
        require(point.enabled(), FulfillmentErrorCode.PICKUP_POINT_DISABLED);
        return point;
    }

    private static boolean requireNoActivePickupPointsAndCheckAny(ReadRepository tx, String merchantId) {
        boolean hasActivePoints = !tx
                .query(PickupPoint.class, new Repository.Query(null, merchantId, "ACTIVE", null, 1))
                .isEmpty();
        require(!hasActivePoints, FulfillmentErrorCode.PICKUP_POINT_REQUIRED);
        return !tx.query(PickupPoint.class, new Repository.Query(null, merchantId, null, null, 1)).isEmpty();
    }

    private void reserveStockGroupAndConsumeQuotations(
            Repository tx,
            Actor buyer,
            CheckoutQuote quote,
            Merchant merchant,
            String orderId,
            CheckoutStockRepository inventory,
            String stockId,
            List<OrderLine> stockLines,
            Map<String, Set<String>> stocktakeCandidates,
            Map<String, Integer> reservedQuantityByStockId) {
        InventoryItem item = inventory.lockForReservation(stockId);
        LegacyStockReview.requireSaleAllowed(tx, item);
        var listings = new ArrayList<Listing>(stockLines.size());
        long totalQuantity = 0L;
        for (OrderLine line : stockLines) {
            listings.add(validateLineForPlacement(tx, quote, merchant, line));
            totalQuantity = Math.addExact(totalQuantity, line.quantity());
        }
        require(totalQuantity <= item.available(), InventoryErrorCode.OUT_OF_STOCK);
        int reservedQuantity = Math.toIntExact(totalQuantity);
        inventory.reserve(item, reservedQuantity);
        Set<String> candidates = item.stocktakeSaleCandidates();
        if (!candidates.isEmpty()) {
            stocktakeCandidates.put(item.id(), candidates);
        }
        reservedQuantityByStockId.put(item.id(), reservedQuantity);
        for (int i = 0; i < stockLines.size(); i++) {
            OrderLine line = stockLines.get(i);
            if (!line.quotationId().isBlank()) {
                consumeLineQuotation(tx, buyer, orderId, line, listings.get(i).targetId());
            }
        }
    }

    private Listing validateLineForPlacement(
            ReadRepository tx, CheckoutQuote quote, Merchant merchant, OrderLine line) {
        Listing listing = tx.get(Listing.class, line.listingId());
        listing.purchasable();
        CommandValidation validation = runtime.validation();
        validation.requireActiveDropshipSupplier(
                tx, merchant.id(), line.fulfillmentMode(), line.supplierId());
        if (quote.sceneEnum() == MarketScene.CLEARANCE) {
            ClearanceLot lot = tx.get(ClearanceLot.class, listing.targetId());
            require(lot.version() == line.contentVersion(), TradeErrorCode.CHECKOUT_CHANGED_REPREVIEW);
            merchant.sell(lot.category());
            validation.requireCategory(tx, lot.category(), "CLEARANCE");
            require(runtime.now().isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
            lot.total(line.quantity());
        } else {
            WholesaleOffer offer = tx.get(WholesaleOffer.class, listing.targetId());
            require(offer.version() == line.contentVersion(), TradeErrorCode.CHECKOUT_CHANGED_REPREVIEW);
            merchant.sell(offer.category());
            validation.requireCategory(tx, offer.category(), "WHOLESALE");
        }
        return listing;
    }

    private void consumeLineQuotation(
            Repository tx, Actor buyer, String orderId, OrderLine line, String clearanceLotId) {
        Quotation quotation = tx.getForUpdate(Quotation.class, line.quotationId());
        ClearanceLot lot = tx.get(ClearanceLot.class, clearanceLotId);
        quotation.validate(buyer.userId(), lot.id(), lot.version(), lot.saleMode(), line.quantity(),
                runtime.now());
        tx.claim("quotationUse", quotation.id(), orderId);
        Quotation consumedQuotation = quotation.consume(orderId);
        tx.save(consumedQuotation, quotation.version());
    }

    private void deductOrderedItemsFromCart(
            Repository tx, Actor buyer, CheckoutQuote quote, Map<String, Integer> orderedByListing) {
        Cart lockedCart = tx.findForUpdate(Cart.class, buyer.userId())
                .orElseThrow(() -> new BusinessException(CartErrorCode.CART_CHANGED_REPREVIEW));
        Cart nextCart = lockedCart.deductOrdered(quote.merchantId(), orderedByListing);
        tx.save(nextCart, lockedCart.version());
        eventJournal.emit(tx, buyer, OutboxEventType.CART_UPDATED, nextCart);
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
