package com.yifulu.market.cases.commerce;

import com.yifulu.market.api.dto.trade.OrderConfirmFreightRequestDTO;
import com.yifulu.market.api.dto.trade.OrderExtendDeadlineRequestDTO;
import com.yifulu.market.api.dto.trade.OrderQuoteFreightRequestDTO;
import com.yifulu.market.api.dto.trade.OrderUpdateAddressRequestDTO;
import com.yifulu.market.cases.catalog.ListingLifecycleCases;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandExecutionOutcome;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentDispatchState;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.inventory.adapter.repository.CheckoutStockRepository;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.quotation.model.valobj.QuotationErrorCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.Money;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.FreightPolicy;
import com.yifulu.market.domain.trade.model.valobj.LinePricing;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.trade.model.valobj.PurchasePurpose;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.model.valobj.StorefrontFreightConfig;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.trade.service.CheckoutFreight;
import com.yifulu.market.domain.trade.service.CheckoutPricing;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.lang.reflect.Constructor;
import java.lang.reflect.RecordComponent;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Function;
import com.yifulu.market.domain.cart.model.valobj.CartErrorCode;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 双场景纯内存只读试算 + expectedTotalCents 单事务比价锁库存下单。 */
@Service
public class CheckoutCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final WechatPayPort wechatPayPort;
    private final Function<Repository, CheckoutStockRepository> stockRepository;

    public CheckoutCases(CaseSupport caseSupport, Function<Repository, CheckoutStockRepository> stockRepository) {
        this(caseSupport, null, stockRepository);
    }

    public CheckoutCases(
            CaseSupport caseSupport,
            WechatPayPort wechatPayPort,
            Function<Repository, CheckoutStockRepository> stockRepository) {
        this(caseSupport, caseSupport, caseSupport, caseSupport, wechatPayPort, stockRepository);
    }

    public CheckoutCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            Function<Repository, CheckoutStockRepository> stockRepository) {
        this(commandKernel, authorization, eventJournal, runtime, null, stockRepository);
    }

    @Autowired
    public CheckoutCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            WechatPayPort wechatPayPort,
            Function<Repository, CheckoutStockRepository> stockRepository) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.wechatPayPort = wechatPayPort;
        this.stockRepository = stockRepository;
    }

    private record CartCheckoutCheck(Cart cart, Map<String, Integer> requestedByListing) {}

    private record ProductRef(String id, boolean clearance, String stockId) {}

    private record CheckoutScope(List<Aggregate> products, Merchant merchant, MarketScene scene) {}

    private record CheckoutPrefetch(
            Map<String, Merchant> merchants,
            Map<String, Storefront> storefronts,
            Map<String, Category> categories,
            Map<String, Supplier> suppliers,
            Map<String, MixedBatchPolicy> mixedPolicies) {
        private static final CheckoutPrefetch EMPTY = new CheckoutPrefetch(
                Map.of(), Map.of(), Map.of(), Map.of(), Map.of());
    }

    private record PricingDraft(
            Map<String, Long> versions,
            List<OrderLine> lines,
            List<LinePricing> pricing,
            CheckoutFreight freight,
            StorefrontFreightConfig freightConfig) {
        private static PricingDraft forMerchant(ReadRepository tx, Merchant merchant, CheckoutPrefetch prefetch) {
            var versions = new TreeMap<String, Long>();
            versions.put("merchant:" + merchant.id(), merchant.version());
            Storefront storefront = (prefetch != null && prefetch.storefronts().containsKey(merchant.id()))
                    ? prefetch.storefronts().get(merchant.id())
                    : tx.find(Storefront.class, merchant.id()).orElse(null);
            StorefrontFreightConfig freightConfig = storefront != null
                    ? storefront.freightConfig()
                    : StorefrontFreightConfig.empty();
            if (storefront != null && !freightConfig.isEmpty()) {
                versions.put("storefront:" + merchant.id(), storefront.version());
            }
            return new PricingDraft(versions, new ArrayList<>(), new ArrayList<>(), new CheckoutFreight(),
                    freightConfig);
        }
    }

    private record DisclosureAckInfo(boolean requiresDisclosureAck, String disclosureSummaryDigest) {
        private static final DisclosureAckInfo NONE = new DisclosureAckInfo(false, "");
    }

    private record WholesaleSelectionBatch(
            List<WholesaleOffer> offers,
            Map<String, Integer> quantityByOfferId,
            Map<String, List<WholesaleOffer>> offersByMixedGroupId) {}

    private record ClearanceLineResult(Instant expiry, Quotation lockedQuotation, DisclosureAckInfo disclosureAck) {}

    /** 纯只读内存试算：不落库 checkout_quote*、不写 command_receipt、不发 Outbox/站内信。 */
    public CheckoutQuote preview(Actor buyer, Commands.Preview command) {
        return preview(buyer, null, command);
    }

    /** 纯只读内存试算（兼容既有 3 参签名，忽略 idempotencyKey 且零写库零通知）。 */
    public CheckoutQuote preview(Actor buyer, String idempotencyKey, Commands.Preview command) {
        try {
            CheckoutQuote quote = commandKernel.readOnly(tx -> {
                authorization.user(tx, buyer);
                Checks.notNull(command, "COMMAND");
                List<Commands.Selection> sortedSelections = validateAndSortSelections(
                        command.selections(), command.delivery());
                boolean fromCart = Boolean.TRUE.equals(command.fromCart());
                CartCheckoutCheck cartCheck = fromCart
                        ? validateCartForCheckout(tx, buyer, sortedSelections)
                        : null;
                List<Aggregate> products = loadPurchasableProducts(tx, sortedSelections);
                CheckoutPrefetch prefetch = prefetchCheckoutMetadata(tx, products);
                CheckoutScope scope = resolveScope(tx, products, cartCheck, prefetch);
                PricingDraft draft = PricingDraft.forMerchant(tx, scope.merchant(), prefetch);
                Instant expiry = runtime.now().plus(runtime.settings().quoteTtl());
                DisclosureAckInfo disclosureAck = DisclosureAckInfo.NONE;
                if (scope.scene() == MarketScene.CLEARANCE) {
                    require(sortedSelections.size() == 1, CatalogErrorCode.ONE_CLEARANCE_LOT_PER_ORDER);
                    ClearanceLineResult clearanceResult = buildClearanceLine(
                            tx,
                            buyer,
                            scope,
                            command.delivery(),
                            sortedSelections.get(0),
                            expiry,
                            draft,
                            false,
                            prefetch);
                    expiry = clearanceResult.expiry();
                    disclosureAck = clearanceResult.disclosureAck();
                } else {
                    buildWholesaleLines(tx, scope, command.delivery(), sortedSelections, draft, prefetch);
                }
                verifyAvailableStockByStockId(tx, draft.lines());
                ClearanceLot clearanceLot = scope.scene() == MarketScene.CLEARANCE
                        ? (ClearanceLot) scope.products().get(0)
                        : null;
                Delivery resolvedDelivery = resolveDelivery(
                        tx, command.delivery(), command.pickupPointId(), scope.merchant().id(),
                        clearanceLot, draft.versions());
                long goodsTotalCents = draft.lines().stream()
                        .mapToLong(OrderLine::goodsCents)
                        .reduce(0L, Checks::addAmount);
                CheckoutFreight.Summary freightSummary = draft.freight().evaluate(resolvedDelivery.method());
                long freightCents = freightSummary.freightCents();
                long totalCents = Checks.addAmount(goodsTotalCents, freightCents);
                String previewId = deterministicPreviewId(
                        buyer.userId(),
                        scope.merchant().id(),
                        scope.scene().name(),
                        sortedSelections,
                        resolvedDelivery,
                        fromCart,
                        goodsTotalCents,
                        freightSummary,
                        disclosureAck,
                        draft.versions());
                return new CheckoutQuote(
                        previewId,
                        0,
                        buyer.userId(),
                        scope.merchant().id(),
                        scope.scene().name(),
                        draft.lines(),
                        draft.pricing(),
                        resolvedDelivery,
                        goodsTotalCents,
                        freightCents,
                        totalCents,
                        draft.versions(),
                        scope.merchant().payeeRef(),
                        expiry,
                        fromCart,
                        scope.merchant().sellerType().name(),
                        freightSummary.freightMode(),
                        freightSummary.freightSettlement(),
                        freightSummary.freightPendingConfirmation(),
                        freightSummary.estimatedFreightMinCents(),
                        freightSummary.estimatedFreightMaxCents(),
                        freightSummary.freightNote(),
                        freightSummary.handlingTerms(),
                        disclosureAck.requiresDisclosureAck(),
                        disclosureAck.disclosureSummaryDigest());
            });
            commandKernel.recordCommandOutcome(CommandExecutionOutcome.committed(false));
            return quote;
        } catch (BusinessException ex) {
            commandKernel.recordCommandOutcome(CommandExecutionOutcome.REJECTED_OUTCOME);
            throw ex;
        }
    }

    /**
     * 单事务比价加锁下单：
     * 按 UserAccount -> InventoryItem(stockId 升序) -> ClearanceLot/WholesaleOffer(id 升序) -> Quotation -> Cart
     * 全局一致锁序加锁，重算最新实付总价并与 expectedTotalCents 精确比对；不一致则立刻回滚返回 PRICE_CHANGED。
     */
    @RetryOnDeadlock
    @IdempotentCommand(command = "PlaceTradeOrder")
    public TradeOrder place(Actor buyer, String idempotencyKey, Commands.PlaceOrder command) {
        return commandKernel.write(
                buyer,
                CommandId.ORDER_PLACE,
                idempotencyKey,
                command,
                TradeOrder.class,
                tx -> {
                },
                tx -> {
                    authorization.lockActiveUser(tx, buyer);
                    Checks.notNull(command, "COMMAND");
                    Checks.amount(command.expectedTotalCents());
                    List<Commands.Selection> sortedSelections = validateAndSortSelections(
                            command.selections(), command.delivery());
                    boolean fromCart = Boolean.TRUE.equals(command.fromCart());

                    // 1. 批量预检商品引用并在持有库存排他锁前预取类目/供应商/商家/店铺/混批策略，严格按全局升序加排他行锁防死锁
                    List<Aggregate> peekedProducts = batchResolveListingTargets(tx, sortedSelections);
                    CheckoutPrefetch prefetch = prefetchCheckoutMetadata(tx, peekedProducts);
                    var peekedRefs = new ArrayList<ProductRef>(peekedProducts.size());
                    var distinctStockIds = new TreeSet<String>();
                    for (Aggregate target : peekedProducts) {
                        if (target instanceof ClearanceLot lot) {
                            peekedRefs.add(new ProductRef(lot.id(), true, lot.stockId()));
                            distinctStockIds.add(lot.stockId());
                        } else {
                            WholesaleOffer offer = (WholesaleOffer) target;
                            peekedRefs.add(new ProductRef(offer.id(), false, offer.stockId()));
                            distinctStockIds.add(offer.stockId());
                        }
                    }
                    CheckoutStockRepository inventory = stockRepository.apply(tx);
                    var lockedStocksById = new TreeMap<String, InventoryItem>();
                    for (String stockId : distinctStockIds) {
                        lockedStocksById.put(stockId, inventory.lockForReservation(stockId));
                    }

                    // 2. 按 listingId 升序锁定商品聚合，保证读取最新上下架态与最新价规
                    var lockedProducts = new ArrayList<Aggregate>(peekedRefs.size());
                    for (ProductRef ref : peekedRefs) {
                        Aggregate locked = ref.clearance()
                                ? tx.getForUpdate(ClearanceLot.class, ref.id())
                                : tx.getForUpdate(WholesaleOffer.class, ref.id());
                        lockedProducts.add(locked);
                    }

                    // 3. 在同一写事务内重验进货车覆盖、上架态、商家/类目/供应商/自提点并重算最新总价
                    CartCheckoutCheck cartCheck = fromCart
                            ? validateCartForCheckout(tx, buyer, sortedSelections)
                            : null;
                    CheckoutScope scope = resolveScope(tx, lockedProducts, cartCheck, prefetch);
                    PricingDraft draft = PricingDraft.forMerchant(tx, scope.merchant(), prefetch);
                    Instant initialExpiry = runtime.now().plus(runtime.settings().quoteTtl());
                    Quotation lockedQuotation = null;
                    DisclosureAckInfo disclosureAck = DisclosureAckInfo.NONE;
                    if (scope.scene() == MarketScene.CLEARANCE) {
                        require(sortedSelections.size() == 1, CatalogErrorCode.ONE_CLEARANCE_LOT_PER_ORDER);
                        ClearanceLineResult clearanceResult = buildClearanceLine(
                                tx,
                                buyer,
                                scope,
                                command.delivery(),
                                sortedSelections.get(0),
                                initialExpiry,
                                draft,
                                true,
                                prefetch);
                        lockedQuotation = clearanceResult.lockedQuotation();
                        disclosureAck = clearanceResult.disclosureAck();
                    } else {
                        buildWholesaleLines(tx, scope, command.delivery(), sortedSelections, draft, prefetch);
                    }
                    ClearanceLot clearanceLot = scope.scene() == MarketScene.CLEARANCE
                            ? (ClearanceLot) scope.products().get(0)
                            : null;
                    Delivery resolvedDelivery = resolveDelivery(
                            tx, command.delivery(), command.pickupPointId(), scope.merchant().id(),
                            clearanceLot, draft.versions());
                    long goodsTotalCents = draft.lines().stream()
                            .mapToLong(OrderLine::goodsCents)
                            .reduce(0L, Checks::addAmount);
                    CheckoutFreight.Summary freightSummary = draft.freight().evaluate(resolvedDelivery.method());
                    long freightCents = freightSummary.freightCents();
                    long actualTotalCents = Checks.addAmount(goodsTotalCents, freightCents);

                    // 4. 校验采购用途与清仓瑕疵知情确认守卫，再比价与核验试算摘要；任意失败整体回滚
                    boolean explicitPurpose = command.purchasePurpose() != null
                            && !command.purchasePurpose().isBlank();
                    PurchasePurpose purchasePurpose = explicitPurpose
                            ? PurchasePurpose.parse(command.purchasePurpose())
                            : PurchasePurpose.ENTERPRISE_PROCUREMENT;
                    if (disclosureAck.requiresDisclosureAck()
                            && !Boolean.TRUE.equals(command.disclosureAcknowledged())) {
                        throw new BusinessException(TradeErrorCode.CLEARANCE_DISCLOSURE_ACK_REQUIRED);
                    }
                    String ackDigest = Boolean.TRUE.equals(command.disclosureAcknowledged())
                            && !disclosureAck.disclosureSummaryDigest().isEmpty()
                                    ? disclosureAck.disclosureSummaryDigest()
                                    : "";
                    Instant ackAt = ackDigest.isEmpty() ? null : runtime.now();

                    require(actualTotalCents == command.expectedTotalCents(), TradeErrorCode.PRICE_CHANGED);
                    String actualPreviewBase = deterministicPreviewId(
                            buyer.userId(),
                            scope.merchant().id(),
                            scope.scene().name(),
                            sortedSelections,
                            resolvedDelivery,
                            fromCart,
                            goodsTotalCents,
                            freightSummary,
                            disclosureAck,
                            draft.versions());
                    String consumedPreviewId = null;
                    if (command.expectedPreviewId() != null && !command.expectedPreviewId().isBlank()) {
                        String submittedPreviewId = command.expectedPreviewId().strip();
                        String submittedBase = extractPreviewBase(submittedPreviewId);
                        require(actualPreviewBase.equals(submittedBase),
                                TradeErrorCode.CHECKOUT_CHANGED_REPREVIEW);
                        var existingOrder = tx.findOrderIdByOwnerAndPreviewId(buyer.userId(), submittedPreviewId);
                        if (existingOrder.isPresent()) {
                            var prevOrder = tx.find(TradeOrder.class, existingOrder.get());
                            boolean stillPending = prevOrder.isPresent() && switch (prevOrder.get().stateEnum()) {
                                case PENDING_PAYMENT, AWAITING_FREIGHT_QUOTE, AWAITING_FREIGHT_CONFIRM -> true;
                                default -> false;
                            };
                            if (stillPending && !Boolean.TRUE.equals(command.confirmDuplicate())) {
                                throw new BusinessException(TradeErrorCode.DUPLICATE_PENDING_ORDER);
                            }
                        } else {
                            consumedPreviewId = submittedPreviewId;
                        }
                    }

                    // 5. 按 stockId 升序汇总数量并原子预占库存（支持共享 stockId 多商品同单）
                    var requestedByStockId = new TreeMap<String, Long>();
                    for (OrderLine line : draft.lines()) {
                        requestedByStockId.merge(line.stockId(), (long) line.quantity(), Long::sum);
                    }
                    var reservedQuantityByStockId = new TreeMap<String, Integer>();
                    for (var entry : requestedByStockId.entrySet()) {
                        String stockId = entry.getKey();
                        long totalQty = entry.getValue();
                        InventoryItem lockedItem = lockedStocksById.get(stockId);
                        if (lockedItem == null) {
                            lockedItem = inventory.lockForReservation(stockId);
                            lockedStocksById.put(stockId, lockedItem);
                        }
                        require(totalQty <= lockedItem.available(), InventoryErrorCode.OUT_OF_STOCK);
                        int reservedQty = Math.toIntExact(totalQty);
                        inventory.reserve(lockedItem, reservedQty);
                        reservedQuantityByStockId.put(stockId, reservedQty);
                    }

                    // 6. 原子消费清仓议价单（若有）、落库库存预占单与交易订单，并同步扣减进货车
                    String orderId = runtime.id("ord");
                    if (lockedQuotation != null) {
                        Quotation consumedQuotation = lockedQuotation.consume(orderId);
                        tx.save(consumedQuotation, lockedQuotation.version());
                    }
                    Instant deadline = runtime.now().plus(runtime.settings().reservationTtl());
                    String initialState = freightSummary.freightPendingConfirmation()
                            ? TradeOrderState.AWAITING_FREIGHT_QUOTE.name()
                            : TradeOrderState.PENDING_PAYMENT.name();
                    TradeOrder order = new TradeOrder(
                            orderId,
                            0,
                            buyer.userId(),
                            scope.merchant().id(),
                            scope.scene().name(),
                            draft.lines(),
                            goodsTotalCents,
                            freightCents,
                            actualTotalCents,
                            resolvedDelivery,
                            scope.merchant().payeeRef(),
                            initialState,
                            "UNPAID",
                            Map.of(),
                            Map.of(),
                            RefundBudget.empty(),
                            runtime.now(),
                            deadline,
                            scope.merchant().sellerType().name(),
                            freightSummary.freightMode(),
                            freightSummary.freightSettlement(),
                            freightSummary.freightNote(),
                            purchasePurpose.name(),
                            ackDigest,
                            ackAt,
                            scope.merchant().taxPolicy(),
                            consumedPreviewId);
                    tx.save(new StockReservation(
                            orderId,
                            0,
                            buyer.userId(),
                            scope.merchant().id(),
                            reservedQuantityByStockId,
                            deadline,
                            "RESERVED"), -1);
                    tx.save(order, -1);
                    if (fromCart) {
                        deductOrderedItemsFromCart(tx, buyer, scope.merchant().id(), cartCheck.requestedByListing());
                    }
                    eventJournal.emit(tx, buyer,
                            scope.scene() == MarketScene.CLEARANCE
                                    ? OutboxEventType.CLEARANCE_STOCK_RESERVED
                                    : OutboxEventType.WHOLESALE_STOCK_RESERVED,
                            order);
                    eventJournal.emit(tx, buyer, OutboxEventType.TRADE_ORDER_CREATED, order);
                    return order;
                },
                (tx, committed) -> authorization.owner(buyer, committed));
    }

    private static final Set<String> FREIGHT_QUOTE_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_ORDER_SHIP,
            PermissionCatalog.MERCHANT_QUOTE_REPLY);

    /** 商家录入或修订大宗协商运费及装卸条款，将订单置为待买家确认（AWAITING_FREIGHT_CONFIRM）。 */
    @RetryOnDeadlock
    @IdempotentCommand(command = "QuoteOrderFreight")
    public TradeOrder quoteFreight(Actor actor, String idempotencyKey, OrderQuoteFreightRequestDTO command) {
        return commandKernel.write(
                actor,
                CommandId.ORDER_QUOTE_FREIGHT,
                idempotencyKey,
                command,
                TradeOrder.class,
                tx -> {
                    Checks.notNull(command, "COMMAND");
                    TradeOrder order = tx.get(TradeOrder.class, Checks.text(command.orderId(), "ORDER_ID", 80));
                    authorization.merchantAny(tx, actor, order.merchantId(), FREIGHT_QUOTE_PERMISSIONS);
                },
                tx -> {
                    Checks.notNull(command, "COMMAND");
                    String orderId = Checks.text(command.orderId(), "ORDER_ID", 80);
                    Checks.amount(command.freightCents());
                    TradeOrder order = tx.getForUpdate(TradeOrder.class, orderId);
                    authorization.merchantAny(tx, actor, order.merchantId(), FREIGHT_QUOTE_PERMISSIONS);
                    require(order.stateEnum().isAwaitingFreight(), TradeErrorCode.ORDER_FREIGHT_NOT_QUOTABLE);
                    require(!runtime.now().isAfter(order.expiresAt()), TradeErrorCode.ORDER_EXPIRED);
                    boolean explicitNoteProvided = command.handlingTerms() != null || command.note() != null;
                    String combinedNote = explicitNoteProvided
                            ? composeFreightQuoteNote(command.handlingTerms(), command.note())
                            : null;
                    Instant extendedDeadline = runtime.now().plus(runtime.settings().reservationTtl());
                    TradeOrder quoted = order.quoteFreight(command.freightCents(), combinedNote, extendedDeadline);
                    if (explicitNoteProvided && combinedNote.isEmpty() && !quoted.freightNote().isEmpty()) {
                        quoted = withClearedFreightNote(quoted);
                    }
                    StockReservation hold = tx.getForUpdate(StockReservation.class, order.id());
                    StockReservation extendedHold = hold.extendDeadline(quoted.expiresAt());
                    if (extendedHold != hold) {
                        tx.save(extendedHold, hold.version());
                    }
                    tx.save(quoted, order.version());
                    eventJournal.emit(tx, actor, OutboxEventType.ORDER_FREIGHT_QUOTED, quoted);
                    return quoted;
                },
                (tx, committed) -> authorization.merchantAny(
                        tx, actor, committed.merchantId(), FREIGHT_QUOTE_PERMISSIONS));
    }

    /** 买家确认或拒绝商家核定运费：接受则开放支付（PENDING_PAYMENT），拒绝则取消并原子释放预占库存。 */
    @RetryOnDeadlock
    @IdempotentCommand(command = "ConfirmOrderFreight")
    public TradeOrder confirmFreight(Actor buyer, String idempotencyKey, OrderConfirmFreightRequestDTO command) {
        return commandKernel.write(
                buyer,
                CommandId.ORDER_CONFIRM_FREIGHT,
                idempotencyKey,
                command,
                TradeOrder.class,
                tx -> {
                    Checks.notNull(command, "COMMAND");
                    authorization.owner(buyer,
                            tx.get(TradeOrder.class, Checks.text(command.orderId(), "ORDER_ID", 80)));
                },
                tx -> {
                    Checks.notNull(command, "COMMAND");
                    authorization.lockActiveUser(tx, buyer);
                    String orderId = Checks.text(command.orderId(), "ORDER_ID", 80);
                    TradeOrder order = tx.getForUpdate(TradeOrder.class, orderId);
                    authorization.owner(buyer, order);
                    require(order.stateEnum() == TradeOrderState.AWAITING_FREIGHT_CONFIRM,
                            TradeErrorCode.ORDER_FREIGHT_NOT_CONFIRMABLE);
                    if (command.accept()) {
                        require(!runtime.now().isAfter(order.expiresAt()), TradeErrorCode.ORDER_EXPIRED);
                        require(command.expectedTotalCents() != null
                                && command.expectedTotalCents().longValue() == order.totalCents(),
                                TradeErrorCode.PRICE_CHANGED);
                        Instant paymentDeadline = runtime.now().plus(runtime.settings().reservationTtl());
                        TradeOrder confirmed = order.confirmFreight(paymentDeadline);
                        StockReservation hold = tx.getForUpdate(StockReservation.class, order.id());
                        StockReservation extendedHold = hold.extendDeadline(confirmed.expiresAt());
                        if (extendedHold != hold) {
                            tx.save(extendedHold, hold.version());
                        }
                        tx.save(confirmed, order.version());
                        eventJournal.emit(tx, buyer, OutboxEventType.ORDER_FREIGHT_CONFIRMED, confirmed);
                        return confirmed;
                    }
                    StockReservation hold = tx.getForUpdate(StockReservation.class, order.id());
                    require(hold.isReserved(), InventoryErrorCode.RESERVATION_NOT_ACTIVE);
                    for (var entry : hold.quantities().entrySet()) {
                        InventoryItem stock = tx.getForUpdate(InventoryItem.class, entry.getKey());
                        tx.save(stock.release(entry.getValue()), stock.version());
                    }
                    tx.save(hold.release(), hold.version());
                    TradeOrder cancelled = order.cancel();
                    tx.save(cancelled, order.version());
                    eventJournal.emit(tx, buyer, OutboxEventType.STOCK_RELEASED, cancelled);
                    eventJournal.emit(tx, buyer, OutboxEventType.ORDER_CANCELLED, cancelled);
                    return cancelled;
                },
                (tx, committed) -> authorization.owner(buyer, committed));
    }

    private static final Set<String> ORDER_ADDRESS_MERCHANT_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_ORDER_SHIP,
            PermissionCatalog.MERCHANT_ORDER_READ);
    private static final Set<String> ORDER_ADDRESS_PLATFORM_PERMISSIONS = Set.of(
            PermissionCatalog.PLATFORM_ORDER_READ,
            PermissionCatalog.PLATFORM_AFTERSALES_DECIDE,
            PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
    private static final Set<String> ORDER_EXTEND_PLATFORM_PERMISSIONS = Set.of(
            PermissionCatalog.PLATFORM_ORDER_READ,
            PermissionCatalog.PLATFORM_PAYMENT_VERIFY);

    /** 未发货订单改收货地址（买家未付款前自助修改，或商家/平台运营在未发货前应急改址并同步未发代发派单）。 */
    @RetryOnDeadlock
    @IdempotentCommand(command = "UpdateOrderShippingAddress")
    public TradeOrder updateShippingAddress(
            Actor actor, String idempotencyKey, OrderUpdateAddressRequestDTO command) {
        return commandKernel.write(
                actor,
                CommandId.ORDER_UPDATE_SHIPPING_ADDRESS,
                idempotencyKey,
                command,
                TradeOrder.class,
                tx -> {
                    Checks.notNull(command, "COMMAND");
                    TradeOrder order = tx.get(TradeOrder.class, Checks.text(command.orderId(), "ORDER_ID", 80));
                    authorizeOrderAddressUpdate(tx, actor, order);
                },
                tx -> {
                    Checks.notNull(command, "COMMAND");
                    String orderId = Checks.text(command.orderId(), "ORDER_ID", 80);
                    TradeOrder order = tx.getForUpdate(TradeOrder.class, orderId);
                    authorizeOrderAddressUpdate(tx, actor, order);
                    String reason = command.reason() == null ? "" : command.reason().strip();
                    if (!reason.isEmpty()) {
                        Checks.text(reason, "REASON", 300);
                    }
                    TradeOrder updated = order.updateShippingAddress(
                            command.receiver(), command.phone(), command.address());
                    tx.save(updated, order.version());
                    if (updated.paymentStateEnum() == OrderPaymentState.PAID) {
                        syncPendingDispatchShippingAddress(tx, updated);
                    }
                    eventJournal.recordReview(
                            tx,
                            actor,
                            updated.merchantId(),
                            Aggregate.typeCode(TradeOrder.class),
                            updated.id(),
                            order.version(),
                            "ORDER_ADDRESS_UPDATED",
                            reason.isEmpty() ? updated.delivery().address() : reason,
                            order);
                    eventJournal.emit(tx, actor, OutboxEventType.ORDER_SHIPPING_ADDRESS_UPDATED, updated);
                    return updated;
                },
                (tx, committed) -> authorizeOrderAddressUpdate(tx, actor, committed));
    }

    private void authorizeOrderAddressUpdate(ReadRepository tx, Actor actor, TradeOrder order) {
        boolean isStaff = authorization.hasMerchantAny(tx, actor, order.merchantId(),
                ORDER_ADDRESS_MERCHANT_PERMISSIONS)
                || authorization.hasPlatformAny(tx, actor, ORDER_ADDRESS_PLATFORM_PERMISSIONS);
        if (isStaff) {
            return;
        }
        if (order.ownerId().equals(actor.userId())) {
            require(order.paymentStateEnum() == OrderPaymentState.UNPAID
                    && order.stateEnum().isCancellableUnpaidWindow(),
                    TradeErrorCode.ORDER_ALREADY_PAID);
            return;
        }
        throw new BusinessException(CommonErrorCode.FORBIDDEN);
    }

    private static void syncPendingDispatchShippingAddress(Repository tx, TradeOrder updated) {
        String cursor = null;
        var dispatchIds = new ArrayList<String>();
        do {
            var q = new Repository.Query(null, updated.merchantId(), FulfillmentDispatchState.PENDING.name(), cursor,
                    200);
            var pushed = tx.queryNewestPageByOrderId(FulfillmentDispatch.class, updated.id(), q);
            List<FulfillmentDispatch> page = pushed.isPresent()
                    ? pushed.get().items()
                    : tx.query(FulfillmentDispatch.class, q);
            for (FulfillmentDispatch dispatch : page) {
                if (dispatch.orderId().equals(updated.id())
                        && dispatch.stateEnum() == FulfillmentDispatchState.PENDING) {
                    dispatchIds.add(dispatch.id());
                }
            }
            cursor = pushed.isPresent()
                    ? pushed.get().nextCursor()
                    : (page.size() == 200 ? page.get(page.size() - 1).id() : null);
        } while (cursor != null);
        dispatchIds.sort(Comparator.naturalOrder());
        for (String dispatchId : dispatchIds) {
            FulfillmentDispatch locked = tx.getForUpdate(FulfillmentDispatch.class, dispatchId);
            if (locked.stateEnum() == FulfillmentDispatchState.PENDING
                    && locked.shipped().values().stream().allMatch(q -> q == null || q == 0)) {
                FulfillmentDispatch next = locked.updateShippingAddress(
                        updated.delivery().receiver(),
                        updated.delivery().phone(),
                        updated.delivery().address());
                tx.save(next, locked.version());
            }
        }
    }

    /** 运营/商家为未付款订单延长锁库与付款截止时间（1~168 小时），同步延期库存预占单。 */
    @RetryOnDeadlock
    @IdempotentCommand(command = "ExtendOrderPaymentDeadline")
    public TradeOrder extendPaymentDeadline(
            Actor actor, String idempotencyKey, OrderExtendDeadlineRequestDTO command) {
        return commandKernel.write(
                actor,
                CommandId.ORDER_EXTEND_PAYMENT_DEADLINE,
                idempotencyKey,
                command,
                TradeOrder.class,
                tx -> {
                    Checks.notNull(command, "COMMAND");
                    TradeOrder order = tx.get(TradeOrder.class, Checks.text(command.orderId(), "ORDER_ID", 80));
                    authorizeOrderDeadlineExtend(tx, actor, order);
                },
                tx -> {
                    Checks.notNull(command, "COMMAND");
                    String orderId = Checks.text(command.orderId(), "ORDER_ID", 80);
                    require(command.extendHours() >= 1 && command.extendHours() <= 168,
                            CommonErrorCode.INVALID_TIME_RANGE);
                    String reason = Checks.text(command.reason(), "REASON", 300);
                    TradeOrder order = tx.getForUpdate(TradeOrder.class, orderId);
                    authorizeOrderDeadlineExtend(tx, actor, order);
                    require(order.stateEnum().isCancellableUnpaidWindow()
                            && order.paymentStateEnum() == OrderPaymentState.UNPAID,
                            TradeErrorCode.ORDER_NOT_PAYABLE);
                    StockReservation hold = tx.getForUpdate(StockReservation.class, order.id());
                    require(hold.isReserved(), InventoryErrorCode.RESERVATION_NOT_ACTIVE);
                    Instant base = order.expiresAt().isAfter(runtime.now()) ? order.expiresAt() : runtime.now();
                    Instant nextDeadline = base.plus(Duration.ofHours(command.extendHours()));
                    TradeOrder extendedOrder = order.extendDeadline(nextDeadline);
                    StockReservation extendedHold = hold.extendDeadline(nextDeadline);
                    if (extendedHold != hold) {
                        tx.save(extendedHold, hold.version());
                    }
                    tx.save(extendedOrder, order.version());
                    eventJournal.recordReview(
                            tx,
                            actor,
                            extendedOrder.merchantId(),
                            Aggregate.typeCode(TradeOrder.class),
                            extendedOrder.id(),
                            order.version(),
                            "ORDER_DEADLINE_EXTENDED",
                            reason + " (+" + command.extendHours() + "h)",
                            order);
                    eventJournal.emit(tx, actor, OutboxEventType.ORDER_DEADLINE_EXTENDED, extendedOrder);
                    return extendedOrder;
                },
                (tx, committed) -> authorizeOrderDeadlineExtend(tx, actor, committed));
    }

    private void authorizeOrderDeadlineExtend(ReadRepository tx, Actor actor, TradeOrder order) {
        boolean allowed = authorization.hasMerchantAny(tx, actor, order.merchantId(), FREIGHT_QUOTE_PERMISSIONS)
                || authorization.hasPlatformAny(tx, actor, ORDER_EXTEND_PLATFORM_PERMISSIONS);
        require(allowed, CommonErrorCode.FORBIDDEN);
    }

    private static String composeFreightQuoteNote(String handlingTerms, String note) {
        String terms = handlingTerms == null ? "" : handlingTerms.strip();
        String extra = note == null ? "" : note.strip();
        if (terms.isEmpty() && extra.isEmpty()) {
            return "";
        }
        String joined = !terms.isEmpty() && !extra.isEmpty()
                ? terms + "｜" + extra
                : (!terms.isEmpty() ? terms : extra);
        return Checks.text(joined, "FREIGHT_NOTE", 500);
    }

    private static TradeOrder withClearedFreightNote(TradeOrder order) {
        try {
            RecordComponent[] components = TradeOrder.class.getRecordComponents();
            Class<?>[] paramTypes = new Class<?>[components.length];
            Object[] values = new Object[components.length];
            for (int i = 0; i < components.length; i++) {
                paramTypes[i] = components[i].getType();
                values[i] = "freightNote".equals(components[i].getName())
                        ? ""
                        : components[i].getAccessor().invoke(order);
            }
            Constructor<TradeOrder> canonical = TradeOrder.class.getDeclaredConstructor(paramTypes);
            return canonical.newInstance(values);
        } catch (ReflectiveOperationException ex) {
            throw new IllegalStateException("Failed to clear TradeOrder freightNote", ex);
        }
    }

    private String deterministicPreviewId(
            String buyerId,
            String merchantId,
            String scene,
            List<Commands.Selection> sortedSelections,
            Delivery resolvedDelivery,
            boolean fromCart,
            long goodsTotalCents,
            CheckoutFreight.Summary freightSummary,
            DisclosureAckInfo disclosureAck,
            Map<String, Long> versions) {
        var basis = new StringBuilder();
        basis.append(buyerId).append('|').append(merchantId).append('|').append(scene)
                .append('|').append(goodsTotalCents).append('|').append(freightSummary.freightCents())
                .append('|').append(freightSummary.freightMode())
                .append('|').append(freightSummary.freightSettlement())
                .append('|').append(freightSummary.freightPendingConfirmation())
                .append('|').append(disclosureAck.requiresDisclosureAck())
                .append('|').append(disclosureAck.disclosureSummaryDigest())
                .append('|').append(fromCart)
                .append('|').append(resolvedDelivery.method().name())
                .append('|').append(resolvedDelivery.pickupPointId())
                .append('|').append(resolvedDelivery.address());
        for (Commands.Selection s : sortedSelections) {
            basis.append('|').append(s.listingId()).append(':').append(s.quantity()).append(':')
                    .append(s.quotationId() == null ? "" : s.quotationId());
        }
        for (var entry : versions.entrySet()) {
            basis.append('|').append(entry.getKey()).append('=').append(entry.getValue());
        }
        String digest = runtime.security().hash(basis.toString());
        return "preview_" + digest.substring(0, Math.min(16, digest.length()));
    }

    private static String extractPreviewBase(String previewId) {
        if (previewId.startsWith("preview_") && previewId.length() > 25 && previewId.charAt(24) == '_') {
            return previewId.substring(0, 24);
        }
        return previewId;
    }

    private static List<Commands.Selection> validateAndSortSelections(
            List<Commands.Selection> selections, Delivery delivery) {
        require(selections != null && !selections.isEmpty() && selections.size() <= 50,
                TradeErrorCode.INVALID_SELECTIONS);
        Checks.notNull(delivery, "DELIVERY");
        for (Commands.Selection selection : selections) {
            Checks.notNull(selection, "SELECTION");
            Checks.text(selection.listingId(), "LISTING", 80);
            Checks.qty(selection.quantity());
        }
        require(selections.stream().map(Commands.Selection::listingId).distinct().count() == selections.size(),
                TradeErrorCode.DUPLICATE_SELECTION);
        return selections.stream()
                .sorted(Comparator.comparing(Commands.Selection::listingId))
                .toList();
    }

    private static CartCheckoutCheck validateCartForCheckout(
            ReadRepository tx, Actor buyer, List<Commands.Selection> sortedSelections) {
        var requestedByListing = new HashMap<String, Integer>(sortedSelections.size());
        for (Commands.Selection selection : sortedSelections) {
            Checks.qty(selection.quantity());
            requestedByListing.merge(selection.listingId(), selection.quantity(), Integer::sum);
        }
        Cart cart = tx.find(Cart.class, buyer.userId())
                .orElseThrow(() -> new BusinessException(CartErrorCode.CART_CHANGED_REPREVIEW));
        cart.requireCoversSelectedCheckout(requestedByListing);
        return new CartCheckoutCheck(cart, requestedByListing);
    }

    private static List<Aggregate> batchResolveListingTargets(
            ReadRepository tx, List<Commands.Selection> sortedSelections) {
        var ids = new ArrayList<String>(sortedSelections.size());
        for (Commands.Selection selection : sortedSelections) {
            ids.add(selection.listingId());
        }
        Map<String, WholesaleOffer> offers = tx.findAll(WholesaleOffer.class, ids);
        var missingIds = new ArrayList<String>();
        for (String id : ids) {
            if (!offers.containsKey(id)) {
                missingIds.add(id);
            }
        }
        Map<String, ClearanceLot> lots = missingIds.isEmpty()
                ? Map.of()
                : tx.findAll(ClearanceLot.class, missingIds);
        var products = new ArrayList<Aggregate>(sortedSelections.size());
        for (String id : ids) {
            Aggregate target = offers.get(id);
            if (target == null) {
                target = lots.get(id);
            }
            if (target == null) {
                throw new BusinessException(CommonErrorCode.NOT_FOUND);
            }
            products.add(target);
        }
        return products;
    }

    private static CheckoutPrefetch prefetchCheckoutMetadata(ReadRepository tx, List<Aggregate> products) {
        if (products.isEmpty()) {
            return CheckoutPrefetch.EMPTY;
        }
        var merchantIds = new LinkedHashSet<String>();
        var categoryCodes = new LinkedHashSet<String>();
        var supplierIds = new LinkedHashSet<String>();
        var mixedGroupIds = new LinkedHashSet<String>();
        for (Aggregate product : products) {
            merchantIds.add(product.merchantId());
            if (product instanceof WholesaleOffer offer) {
                if (offer.category() != null && !offer.category().isBlank()) {
                    categoryCodes.add(offer.category().strip());
                }
                if (offer.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP && !offer.supplierId().isBlank()) {
                    supplierIds.add(offer.supplierId());
                }
                if (!offer.mixedGroupId().isBlank()) {
                    mixedGroupIds.add(offer.mixedGroupId());
                }
            } else if (product instanceof ClearanceLot lot) {
                if (lot.category() != null && !lot.category().isBlank()) {
                    categoryCodes.add(lot.category().strip());
                }
                if (lot.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP && !lot.supplierId().isBlank()) {
                    supplierIds.add(lot.supplierId());
                }
            }
        }
        Map<String, Merchant> merchants = tx.findAll(Merchant.class, merchantIds);
        Map<String, Storefront> storefronts = tx.findAll(Storefront.class, merchantIds);
        Map<String, Category> categories = CommandValidation.prefetchCategoryHierarchy(tx, categoryCodes);
        Map<String, Supplier> suppliers = supplierIds.isEmpty() ? Map.of() : tx.findAll(Supplier.class, supplierIds);
        Map<String, MixedBatchPolicy> mixedPolicies = mixedGroupIds.isEmpty()
                ? Map.of()
                : tx.findAll(MixedBatchPolicy.class, mixedGroupIds);
        return new CheckoutPrefetch(merchants, storefronts, categories, suppliers, mixedPolicies);
    }

    private static List<Aggregate> loadPurchasableProducts(
            ReadRepository tx, List<Commands.Selection> sortedSelections) {
        List<Aggregate> products = batchResolveListingTargets(tx, sortedSelections);
        for (Aggregate target : products) {
            if (target instanceof ClearanceLot lot) {
                lot.purchasable();
            } else {
                ((WholesaleOffer) target).purchasable();
            }
        }
        return products;
    }

    private CheckoutScope resolveScope(
            ReadRepository tx, List<Aggregate> products, CartCheckoutCheck cartCheck, CheckoutPrefetch prefetch) {
        for (Aggregate product : products) {
            if (product instanceof ClearanceLot lot) {
                lot.purchasable();
            } else {
                ((WholesaleOffer) product).purchasable();
            }
        }
        require(products.stream().map(Aggregate::merchantId).distinct().count() == 1,
                MerchantErrorCode.ONE_MERCHANT_PER_ORDER);
        require(products.stream().map(CheckoutCases::sceneOf).distinct().count() == 1,
                TradeErrorCode.ONE_SCENE_PER_ORDER);
        String merchantId = products.get(0).merchantId();
        MarketScene scene = sceneOf(products.get(0));
        CommandValidation validation = runtime.validation();
        validation.requireSceneEnabled(scene.name());
        if (cartCheck != null) {
            require(scene != MarketScene.CLEARANCE, CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY);
            cartCheck.cart().requireCoversSelectedCheckout(merchantId, cartCheck.requestedByListing());
        }
        Merchant merchant = (prefetch != null && prefetch.merchants().containsKey(merchantId))
                ? prefetch.merchants().get(merchantId)
                : tx.get(Merchant.class, merchantId);
        require(merchant.stateEnum() == MerchantState.ACTIVE, MerchantErrorCode.MERCHANT_NOT_ACTIVE);
        validation.requireSellerTypeAllowed(merchant.sellerType());
        Checks.text(merchant.payeeRef(), "PAYEE_REF", 120);
        requireMerchantPayableChannelAvailable(merchant);
        return new CheckoutScope(products, merchant, scene);
    }

    private void requireMerchantPayableChannelAvailable(Merchant merchant) {
        boolean testAvailable = !runtime.settings().liveMode() && runtime.settings().testPaymentEnabled();
        boolean bankAvailable = runtime.settings().bankTransferEnabled() && merchant.selfOperated();
        boolean wechatAvailable = wechatPayPort != null
                && wechatPayPort.enabled()
                && wechatPayPort.configured(merchant.id(), merchant.payeeRef());
        if (!testAvailable && !bankAvailable && !wechatAvailable) {
            if (wechatPayPort != null && wechatPayPort.enabled()) {
                throw new BusinessException(PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED);
            }
            throw new BusinessException(PaymentErrorCode.PAYMENT_CHANNEL_NOT_ENABLED);
        }
    }

    private static MarketScene sceneOf(Aggregate product) {
        return product instanceof ClearanceLot ? MarketScene.CLEARANCE : MarketScene.WHOLESALE;
    }

    private ClearanceLineResult buildClearanceLine(
            ReadRepository tx,
            Actor buyer,
            CheckoutScope scope,
            Delivery requestedDelivery,
            Commands.Selection selection,
            Instant initialExpiry,
            PricingDraft draft,
            boolean lockQuotation,
            CheckoutPrefetch prefetch) {
        Instant expiry = initialExpiry;
        Merchant merchant = scope.merchant();
        ClearanceLot lot = (ClearanceLot) scope.products().get(0);
        merchant.sell(lot.category());
        CommandValidation validation = runtime.validation();
        requirePrefetchedCategory(tx, validation, prefetch, lot.category(), "CLEARANCE");
        require(runtime.now().isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
        require(lot.deliveryMethods().contains(requestedDelivery.method()), TradeErrorCode.DELIVERY_NOT_SUPPORTED);
        Supplier dropshipSupplier = requirePrefetchedDropshipSupplier(
                tx, validation, prefetch, merchant.id(), lot.fulfillmentMode(), lot.supplierId());
        if (dropshipSupplier != null) {
            draft.versions().put("supplier:" + dropshipSupplier.id(), dropshipSupplier.version());
        }
        long goodsTotalCents = lot.total(selection.quantity());
        String quotationId = selection.quotationId() == null ? "" : selection.quotationId();
        Quotation lockedQuotation = null;
        if (!quotationId.isBlank()) {
            Quotation quotation = lockQuotation && tx instanceof Repository writeTx
                    ? writeTx.getForUpdate(Quotation.class, quotationId)
                    : tx.get(Quotation.class, quotationId);
            quotation.validate(buyer.userId(), lot.id(), lot.version(), lot.saleMode(),
                    selection.quantity(), runtime.now());
            goodsTotalCents = quotation.goodsTotalCents();
            draft.versions().put("quotation:" + quotation.id(), quotation.version());
            if (quotation.expiresAt().isBefore(expiry))
                expiry = quotation.expiresAt();
            lockedQuotation = quotation;
        }
        if (lot.expiresAt().isBefore(expiry))
            expiry = lot.expiresAt();
        OrderLine line = new OrderLine(lot.id(), lot.id(), lot.stockId(), lot.version(), lot.title(),
                selection.quantity(), goodsTotalCents, CheckoutPricing.clearanceBasis(lot, quotationId),
                runtime.codec().encode(lot.publicDisclosureMap()), quotationId, lot.fulfillmentMode(),
                lot.supplierId(), lot.supplierSkuCode(), lot.supplierCostCents());
        draft.lines().add(line);
        draft.pricing().add(CheckoutPricing.clearanceBreakdown(lot, line));
        draft.versions().put("clearance:" + lot.id(), lot.version());
        FreightPolicy policy = draft.freightConfig().resolveForListing(lot.id(), lot.deliveryFeeCents());
        draft.freight().include(lot.id(), selection.quantity(), policy);
        DisclosureAckInfo disclosureAck = new DisclosureAckInfo(
                requiresClearanceDisclosureAck(lot),
                clearanceDisclosureDigest(lot));
        return new ClearanceLineResult(expiry, lockedQuotation, disclosureAck);
    }

    private static boolean requiresClearanceDisclosureAck(ClearanceLot lot) {
        Disclosure disclosure = lot.disclosure();
        String condition = disclosure.condition();
        boolean brandNewCondition = "NEW".equalsIgnoreCase(condition)
                || "BRAND_NEW".equalsIgnoreCase(condition)
                || "NEW_OVERSTOCK".equalsIgnoreCase(condition);
        String defects = disclosure.defects() == null ? "" : disclosure.defects().strip();
        boolean noDefects = defects.isEmpty()
                || "无".equals(defects)
                || "无瑕疵".equals(defects)
                || "无缺陷".equals(defects)
                || "none".equalsIgnoreCase(defects);
        return !brandNewCondition || !noDefects;
    }

    private String clearanceDisclosureDigest(ClearanceLot lot) {
        Disclosure d = lot.disclosure();
        String payload = lot.id() + "|" + lot.version() + "|" + d.condition() + "|" + d.defects()
                + "|" + d.handoverTerms() + "|" + d.afterSalesTerms() + "|" + d.policyVersion();
        String hash = runtime.security().hash(payload);
        return "disc_" + hash.substring(0, Math.min(32, hash.length()));
    }

    private void buildWholesaleLines(
            ReadRepository tx,
            CheckoutScope scope,
            Delivery requestedDelivery,
            List<Commands.Selection> sortedSelections,
            PricingDraft draft,
            CheckoutPrefetch prefetch) {
        WholesaleSelectionBatch batch = loadWholesaleSelectionBatch(
                tx, scope, requestedDelivery, sortedSelections, draft.versions(), prefetch);
        Map<String, MixedBatchPolicy> policiesByGroupId = validateMixedBatchPolicies(
                tx, batch, draft.versions(), prefetch);
        for (WholesaleOffer offer : batch.offers()) {
            int quantity = batch.quantityByOfferId().get(offer.id());
            boolean skuMinimumWaived = !offer.mixedGroupId().isBlank()
                    && policiesByGroupId.get(offer.mixedGroupId())
                            .waivesSkuMinimumFor(batch.offersByMixedGroupId().get(offer.mixedGroupId()).size());
            WholesaleOffer.Tier tier = offer.matchedTier(quantity);
            long unitPriceCents = offer.unitPrice(quantity, skuMinimumWaived);
            long goodsCents = new Money(unitPriceCents).multiply(quantity).cents();
            OrderLine line = new OrderLine(offer.id(), offer.id(), offer.stockId(),
                    offer.version(),
                    offer.title(), quantity, goodsCents, "SKU_TIER_UNIT_" + unitPriceCents,
                    runtime.codec().encode(offer.publicDisclosureMap()), "", offer.fulfillmentMode(),
                    offer.supplierId(), offer.supplierSkuCode(), offer.supplierCostCents());
            draft.lines().add(line);
            draft.pricing().add(CheckoutPricing.wholesaleBreakdown(offer, line, tier, skuMinimumWaived));
            FreightPolicy policy = draft.freightConfig().resolveForListing(offer.id(), offer.deliveryFeeCents());
            draft.freight().include(offer.spuId(), quantity, policy);
        }
    }

    private WholesaleSelectionBatch loadWholesaleSelectionBatch(
            ReadRepository tx,
            CheckoutScope scope,
            Delivery requestedDelivery,
            List<Commands.Selection> sortedSelections,
            Map<String, Long> versions,
            CheckoutPrefetch prefetch) {
        CommandValidation validation = runtime.validation();
        Merchant merchant = scope.merchant();
        var offers = new ArrayList<WholesaleOffer>(sortedSelections.size());
        var quantityByOfferId = new TreeMap<String, Integer>();
        var offersByMixedGroupId = new TreeMap<String, List<WholesaleOffer>>();
        for (int selectionIndex = 0; selectionIndex < sortedSelections.size(); selectionIndex++) {
            Commands.Selection selection = sortedSelections.get(selectionIndex);
            require(selection.quotationId() == null || selection.quotationId().isBlank(),
                    QuotationErrorCode.WHOLESALE_QUOTATION_NOT_SUPPORTED);
            WholesaleOffer offer = (WholesaleOffer) scope.products().get(selectionIndex);
            merchant.sell(offer.category());
            requirePrefetchedCategory(tx, validation, prefetch, offer.category(), "WHOLESALE");
            require(offer.deliveryMethods().contains(requestedDelivery.method()),
                    TradeErrorCode.DELIVERY_NOT_SUPPORTED);
            Supplier dropshipSupplier = requirePrefetchedDropshipSupplier(
                    tx, validation, prefetch, merchant.id(), offer.fulfillmentMode(), offer.supplierId());
            if (dropshipSupplier != null) {
                versions.put("supplier:" + dropshipSupplier.id(), dropshipSupplier.version());
            }
            offers.add(offer);
            quantityByOfferId.put(offer.id(), selection.quantity());
            if (!offer.mixedGroupId().isBlank()) {
                offersByMixedGroupId.computeIfAbsent(offer.mixedGroupId(), groupId -> new ArrayList<>())
                        .add(offer);
            }
            versions.put("wholesale:" + offer.id(), offer.version());
        }
        return new WholesaleSelectionBatch(offers, quantityByOfferId, offersByMixedGroupId);
    }

    private static void requirePrefetchedCategory(
            ReadRepository tx,
            CommandValidation validation,
            CheckoutPrefetch prefetch,
            String category,
            String scene) {
        if (prefetch != null && category != null && !category.isBlank()
                && prefetch.categories().containsKey(category.strip())) {
            validation.requireCategory(prefetch.categories(), category, scene);
            return;
        }
        validation.requireCategory(tx, category, scene);
    }

    private static Supplier requirePrefetchedDropshipSupplier(
            ReadRepository tx,
            CommandValidation validation,
            CheckoutPrefetch prefetch,
            String merchantId,
            FulfillmentMode fulfillmentMode,
            String supplierId) {
        if (fulfillmentMode != FulfillmentMode.SUPPLIER_DROPSHIP) {
            return null;
        }
        if (prefetch != null && supplierId != null && prefetch.suppliers().containsKey(supplierId)) {
            return validation.requireActiveDropshipSupplier(
                    prefetch.suppliers(), merchantId, fulfillmentMode, supplierId);
        }
        return validation.requireActiveDropshipSupplier(tx, merchantId, fulfillmentMode, supplierId);
    }

    private static Map<String, MixedBatchPolicy> validateMixedBatchPolicies(
            ReadRepository tx,
            WholesaleSelectionBatch batch,
            Map<String, Long> versions,
            CheckoutPrefetch prefetch) {
        var missingGroupIds = new LinkedHashSet<String>();
        for (String groupId : batch.offersByMixedGroupId().keySet()) {
            if (prefetch == null || !prefetch.mixedPolicies().containsKey(groupId)) {
                missingGroupIds.add(groupId);
            }
        }
        Map<String, MixedBatchPolicy> fallbackPolicies = missingGroupIds.isEmpty()
                ? Map.of()
                : tx.findAll(MixedBatchPolicy.class, missingGroupIds);
        var policiesByGroupId = new HashMap<String, MixedBatchPolicy>();
        for (var group : batch.offersByMixedGroupId().entrySet()) {
            MixedBatchPolicy policy = (prefetch != null && prefetch.mixedPolicies().containsKey(group.getKey()))
                    ? prefetch.mixedPolicies().get(group.getKey())
                    : fallbackPolicies.get(group.getKey());
            if (policy == null) {
                throw new BusinessException(CommonErrorCode.NOT_FOUND);
            }
            policy.validate(group.getValue(), batch.quantityByOfferId());
            policiesByGroupId.put(policy.id(), policy);
            versions.put("mixed:" + policy.id(), policy.version());
        }
        return policiesByGroupId;
    }

    private static void verifyAvailableStockByStockId(ReadRepository tx, List<OrderLine> lines) {
        var requestedByStockId = new TreeMap<String, Long>();
        for (OrderLine line : lines) {
            requestedByStockId.merge(line.stockId(), (long) line.quantity(), Long::sum);
        }
        Map<String, InventoryItem> stocks = tx.findAll(InventoryItem.class, requestedByStockId.keySet());
        for (var entry : requestedByStockId.entrySet()) {
            InventoryItem item = stocks.get(entry.getKey());
            if (item == null) {
                throw new BusinessException(CommonErrorCode.NOT_FOUND);
            }
            require(item.available() >= entry.getValue(), InventoryErrorCode.OUT_OF_STOCK);
        }
    }

    private static Delivery resolveDelivery(
            ReadRepository tx,
            Delivery requestedDelivery,
            String topPickupPointId,
            String merchantId,
            ClearanceLot clearanceLotOrNull,
            Map<String, Long> versions) {
        String deliveryPointId = requestedDelivery.pickupPointId();
        String topPointId = topPickupPointId == null ? "" : topPickupPointId.strip();
        if (!deliveryPointId.isEmpty() && !topPointId.isEmpty())
            require(deliveryPointId.equals(topPointId), FulfillmentErrorCode.PICKUP_POINT_MISMATCH);
        String pointId = !deliveryPointId.isEmpty() ? deliveryPointId : topPointId;
        if (requestedDelivery.method() == DeliveryMethod.SHIP) {
            require(pointId.isEmpty(), CommonErrorCode.INVALID_DELIVERY);
            return requestedDelivery;
        }
        if (!pointId.isEmpty()) {
            PickupPoint point = requireEnabledPickupPoint(tx, merchantId, pointId);
            if (clearanceLotOrNull != null) {
                if (!clearanceLotOrNull.allowedPickupPointIds().isEmpty()) {
                    require(clearanceLotOrNull.allowedPickupPointIds().contains(point.id()),
                            FulfillmentErrorCode.PICKUP_POINT_DISABLED);
                } else if (clearanceLotOrNull.isTakeAll()) {
                    require(point.supportsHeavyClearance(), FulfillmentErrorCode.PICKUP_POINT_DISABLED);
                }
            }
            versions.put("pickupPoint:" + point.id(), point.version());
            return new Delivery(DeliveryMethod.PICKUP, requestedDelivery.receiver(),
                    requestedDelivery.phone(),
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
            resolvedAddress = requestedDelivery.address();
        }
        Checks.text(resolvedAddress, "ADDRESS", 500);
        return new Delivery(DeliveryMethod.PICKUP, requestedDelivery.receiver(),
                requestedDelivery.phone(),
                resolvedAddress);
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

    private void deductOrderedItemsFromCart(
            Repository tx, Actor buyer, String merchantId, Map<String, Integer> orderedByListing) {
        Cart lockedCart = tx.findForUpdate(Cart.class, buyer.userId())
                .orElseThrow(() -> new BusinessException(CartErrorCode.CART_CHANGED_REPREVIEW));
        Cart nextCart = lockedCart.deductOrdered(merchantId, orderedByListing);
        tx.save(nextCart, lockedCart.version());
        eventJournal.emit(tx, buyer, OutboxEventType.CART_UPDATED, nextCart);
    }
}
