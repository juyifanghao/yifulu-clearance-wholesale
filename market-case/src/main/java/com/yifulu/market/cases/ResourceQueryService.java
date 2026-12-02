package com.yifulu.market.cases;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.RefundPoolAvailability;
import com.yifulu.market.domain.aftersales.service.RefundTargetPolicy;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.aftersales.model.valobj.TransitRefundBalance;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.time.Instant;
import java.util.*;
import java.util.function.Function;
import java.util.function.Predicate;

/** 通用资源读取与分页；权限解析委托给 ReadAccessPolicy。 */
public final class ResourceQueryService {
    private static final int DEFAULT_PAGE_LIMIT = 100;
    private static final Set<String> NEWEST_FIRST_VIEWS = Set.of(
            "orders", "payments", "vouchers", "refunds", "aftersales",
            "invoices", "reviews", "audit", "reconciliation", "shipments", "dispatches");
    private final CaseSupport caseSupport;
    private final ReadAccessPolicy access;

    public ResourceQueryService(CaseSupport support, ReadAccessPolicy access) {
        this.caseSupport = support;
        this.access = access;
    }

    public Aggregate resource(Actor actor, String kind, String id) {
        return resource(actor, kind, id, Function.identity(), this::maskOrderSupplierCost);
    }

    public <T> T resource(Actor actor, String kind, String id, Function<Aggregate, T> visible,
            Function<TradeOrder, T> restrictedOrder) {
        return resource(actor, kind, id, visible, restrictedOrder, view -> visible.apply(view.dispatch()));
    }

    public <T> T resource(Actor actor, String kind, String id, Function<Aggregate, T> visible,
            Function<TradeOrder, T> restrictedOrder, Function<SupplierDispatchView, T> dispatchView) {
        return caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, actor);
            Class<? extends Aggregate> type = ReadView.of(kind).type();
            Aggregate target = tx.get(type, id);
            access.authorizeResource(tx, actor, target, kind);
            if (target instanceof InvoiceRequest invoice)
                return visible.apply(InvoiceDocumentBindings.withArchivedDocuments(tx, caseSupport.codec, invoice));
            if (target instanceof TradeOrder order) {
                boolean merchantReader = caseSupport.hasMerchantAny(
                        tx,
                        actor,
                        order.merchantId(),
                        Set.of("merchant.order.read", "merchant.order.ship", "merchant.pickup.verify"));
                boolean canSeeSupplierCost = merchantReader
                        || caseSupport.platformRoles(tx, actor).contains("ADMIN")
                        || caseSupport.hasPlatformPermission(tx, actor, "platform.reconciliation.read");
                if (!order.ownerId().equals(actor.userId()) && !merchantReader) {
                    return visible.apply(maskOrder(order, !canSeeSupplierCost, canReadOrderOperations(tx, actor)));
                }
                if (!canSeeSupplierCost) {
                    return restrictedOrder.apply(order);
                }
            }
            if (target instanceof FulfillmentDispatch dispatch) {
                if (!caseSupport.platformRoles(tx, actor).contains("ADMIN")
                        && !caseSupport.hasPlatformPermission(tx, actor, "platform.reconciliation.read")
                        && !caseSupport.hasMerchantAny(tx, actor, dispatch.merchantId(),
                                Set.of("merchant.order.read", "merchant.order.ship"))) {
                    dispatch = dispatch.forSupplierView();
                }
                return dispatchView.apply(
                        SupplierDispatchView.of(dispatch, tx.find(TradeOrder.class, dispatch.orderId()).orElse(null)));
            }
            return visible.apply(target);
        });
    }

    public ReadPage list(
            Actor actor,
            String view,
            String scope,
            String merchantId,
            String cursor,
            String state) {
        return list(actor, view, scope, merchantId, null, cursor, state, null, false);
    }

    public ReadPage list(
            Actor actor,
            String view,
            String scope,
            String merchantId,
            String supplierId,
            String cursor,
            String state) {
        return list(actor, view, scope, merchantId, supplierId, cursor, state, null, false);
    }

    public ReadPage list(
            Actor actor,
            String view,
            String scope,
            String merchantId,
            String supplierId,
            String cursor,
            String state,
            String orderId,
            boolean enrich) {
        return list(actor, view, scope, merchantId, supplierId, cursor, state, orderId, enrich,
                SupplierDispatchView::dispatch);
    }

    ReadPage list(Actor actor, String view, String scope, String merchantId, String supplierId, String cursor,
            String state, String orderId, boolean enrich, Function<SupplierDispatchView, ?> dispatchView) {
        return caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, actor);
            Class<? extends Aggregate> type = ReadView.of(view).type();
            var listScope = access.listScope(tx, actor, view, scope, merchantId, supplierId);
            String filterOrderId = blank(orderId);
            boolean newestFirst = NEWEST_FIRST_VIEWS.contains(view);
            if ("supplier".equals(scope)) {
                Set<String> allowedSuppliers = (supplierId != null && !supplierId.isBlank())
                        ? Set.of(supplierId.strip())
                        : caseSupport.activeSupplierIds(tx, actor);
                if (view.equals("dispatches")) {
                    var page = scanFiltered(
                            tx,
                            FulfillmentDispatch.class,
                            listScope.ownerId(),
                            null,
                            state,
                            cursor,
                            DEFAULT_PAGE_LIMIT,
                            newestFirst,
                            d -> allowedSuppliers.contains(d.supplierId())
                                    && (filterOrderId == null || d.orderId().equals(filterOrderId)),
                            FulfillmentDispatch::forSupplierView);
                    return projectDispatchPage(tx, page, dispatchView);
                }
                if (view.equals("shipments")) {
                    return scanFiltered(
                            tx,
                            Shipment.class,
                            null,
                            null,
                            state,
                            cursor,
                            DEFAULT_PAGE_LIMIT,
                            newestFirst,
                            sh -> sh.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                                    && allowedSuppliers.contains(sh.supplierId())
                                    && (filterOrderId == null || sh.orderId().equals(filterOrderId)),
                            Function.identity());
                }
            }

            boolean filterReviewerScene = view.equals("listings")
                    && "platform".equals(scope)
                    && !caseSupport.hasPlatformPermission(tx, actor, "platform.catalog.manage");
            boolean clearanceAllowed = filterReviewerScene
                    && caseSupport.hasPlatformPermission(tx, actor, "platform.clearance.review");
            boolean wholesaleAllowed = filterReviewerScene
                    && caseSupport.hasPlatformPermission(tx, actor, "platform.wholesale.review");
            boolean maskPlatformOrder = view.equals("orders") && "platform".equals(scope);
            boolean orderOperations = maskPlatformOrder && canReadOrderOperations(tx, actor);
            boolean maskDispatchCost = view.equals("dispatches") && "platform".equals(scope)
                    && !caseSupport.platformRoles(tx, actor).contains("ADMIN")
                    && !caseSupport.hasPlatformPermission(tx, actor, "platform.reconciliation.read");

            Predicate<Aggregate> predicate = row -> {
                if (filterReviewerScene) {
                    var listing = (Listing) row;
                    boolean ok = listing.scene().equals("CLEARANCE") ? clearanceAllowed : wholesaleAllowed;
                    if (!ok)
                        return false;
                }
                if (filterOrderId != null) {
                    if (row instanceof PaymentOrder paymentOrder)
                        return paymentOrder.orderId().equals(filterOrderId);
                    if (row instanceof Shipment sh)
                        return sh.orderId().equals(filterOrderId);
                    if (row instanceof RefundOrder refundOrder)
                        return refundOrder.orderId().equals(filterOrderId);
                    if (row instanceof InvoiceRequest inv)
                        return inv.orderId().equals(filterOrderId);
                    if (row instanceof AfterSalesCase as)
                        return as.orderId().equals(filterOrderId);
                    if (row instanceof FulfillmentDispatch d)
                        return d.orderId().equals(filterOrderId);
                }
                return true;
            };

            boolean maskBuyerCost = view.equals("orders")
                    && !"merchant".equals(scope)
                    && !caseSupport.platformRoles(tx, actor).contains("ADMIN")
                    && !caseSupport.hasPlatformPermission(tx, actor, "platform.reconciliation.read");

            ReadPage page = scanFiltered(
                    tx,
                    type,
                    listScope.ownerId(),
                    listScope.merchantId(),
                    state,
                    cursor,
                    DEFAULT_PAGE_LIMIT,
                    newestFirst,
                    predicate,
                    row -> {
                        if (maskPlatformOrder)
                            return maskOrder((TradeOrder) row, maskBuyerCost, orderOperations);
                        if (maskDispatchCost)
                            return ((FulfillmentDispatch) row).forSupplierView();
                        return maskBuyerCost ? maskOrderSupplierCost((TradeOrder) row) : row;
                    });
            if (view.equals("dispatches"))
                return projectDispatchPage(tx, page, dispatchView);
            if (!enrich || page.items().isEmpty()) {
                return page;
            }
            boolean staffScope = Set.of("platform", "merchant", "supplier").contains(scope);
            return switch (view) {
                case "listings" -> enrichListings(tx, actor, page, "platform".equals(scope));
                case "merchants" -> enrichMerchants(tx, page);
                case "quotes" -> enrichQuotes(tx, scope, page);
                case "aftersales" -> enrichAfterSales(tx, actor, page, "platform".equals(scope));
                case "payments", "vouchers", "refunds", "reconciliation", "invoices" ->
                    staffScope ? enrichFinanceMerchants(tx, page) : page;
                case "roleBindings" ->
                    staffScope ? enrichRoleBindings(tx, page) : page;
                default -> page;
            };
        });
    }

    private static ReadPage projectDispatchPage(ReadRepository tx, ReadPage page,
            Function<SupplierDispatchView, ?> mapper) {
        var dispatches = page.items().stream().map(FulfillmentDispatch.class::cast).toList();
        var orderIds = dispatches.stream().map(FulfillmentDispatch::orderId).distinct().toList();
        var orders = tx.findAll(TradeOrder.class, orderIds);
        return new ReadPage(
                dispatches.stream().map(d -> SupplierDispatchView.of(d, orders.get(d.orderId()))).map(mapper).toList(),
                page.nextCursor());
    }

    private static <T extends Aggregate, R> ReadPage scanFiltered(
            ReadRepository tx,
            Class<T> type,
            String ownerId,
            String merchantId,
            String state,
            String cursor,
            int limit,
            boolean newestFirst,
            Predicate<? super T> filter,
            Function<? super T, ? extends R> mapper) {
        var accepted = new ArrayList<Object>(limit);
        String scanCursor = blank(cursor);
        String nextCursor = null;
        while (accepted.size() < limit) {
            var pageQuery = new Repository.Query(ownerId, merchantId, blank(state), scanCursor, 100);
            if (newestFirst) {
                var page = tx.queryNewestPage(type, pageQuery);
                var entries = page.entries();
                if (entries.isEmpty()) {
                    nextCursor = null;
                    break;
                }
                for (int i = 0; i < entries.size(); i++) {
                    var entry = entries.get(i);
                    T item = entry.item();
                    if (filter.test(item)) {
                        accepted.add(mapper.apply(item));
                        if (accepted.size() == limit) {
                            boolean moreInBatch = (i + 1) < entries.size();
                            boolean possiblyMoreInDb = entries.size() == 100;
                            nextCursor = (moreInBatch || possiblyMoreInDb) ? entry.cursor() : null;
                            break;
                        }
                    }
                }
                if (accepted.size() == limit)
                    break;
                if (entries.size() < 100) {
                    nextCursor = null;
                    break;
                }
                scanCursor = entries.get(entries.size() - 1).cursor();
            } else {
                var batch = tx.query(type, pageQuery);
                if (batch.isEmpty()) {
                    nextCursor = null;
                    break;
                }
                for (int i = 0; i < batch.size(); i++) {
                    T item = batch.get(i);
                    if (filter.test(item)) {
                        accepted.add(mapper.apply(item));
                        if (accepted.size() == limit) {
                            boolean moreInBatch = (i + 1) < batch.size();
                            boolean possiblyMoreInDb = batch.size() == 100;
                            nextCursor = (moreInBatch || possiblyMoreInDb) ? item.id() : null;
                            break;
                        }
                    }
                }
                if (accepted.size() == limit)
                    break;
                if (batch.size() < 100) {
                    nextCursor = null;
                    break;
                }
                scanCursor = batch.get(batch.size() - 1).id();
            }
        }
        return new ReadPage(accepted, nextCursor);
    }

    private ReadPage enrichListings(ReadRepository tx, Actor actor, ReadPage page, boolean platformScope) {
        var listings = new ArrayList<Listing>(page.items().size());
        var wholesaleIds = new ArrayList<String>();
        var clearanceIds = new ArrayList<String>();
        var merchantIds = new LinkedHashSet<String>();
        boolean isAdmin = caseSupport.platformRoles(tx, actor).contains("ADMIN");
        boolean canReviewCondition = platformScope
                && caseSupport.hasPlatformPermission(tx, actor, "platform.clearance.review");
        var invPermByMerchant = new HashMap<String, Boolean>();
        var allowedStockIds = new ArrayList<String>();
        for (Object raw : page.items()) {
            var listing = (Listing) raw;
            listings.add(listing);
            if (listing.scene().equals("WHOLESALE"))
                wholesaleIds.add(listing.targetId());
            else
                clearanceIds.add(listing.targetId());
            merchantIds.add(listing.merchantId());
            boolean canReadInv = invPermByMerchant.computeIfAbsent(listing.merchantId(),
                    mId -> isAdmin || caseSupport.hasMerchantAny(tx, actor, mId,
                            Set.of("merchant.inventory.read", "merchant.inventory.adjust")));
            if (canReadInv || canReviewCondition && listing.scene().equals("CLEARANCE"))
                allowedStockIds.add(listing.stockId());
        }
        var offers = wholesaleIds.isEmpty()
                ? Map.<String, WholesaleOffer>of()
                : tx.findAll(WholesaleOffer.class, wholesaleIds);
        var lots = clearanceIds.isEmpty()
                ? Map.<String, ClearanceLot>of()
                : tx.findAll(ClearanceLot.class, clearanceIds);
        var inventories = allowedStockIds.isEmpty()
                ? Map.<String, InventoryItem>of()
                : tx.findAll(InventoryItem.class, allowedStockIds);
        var merchants = tx.findAll(Merchant.class, merchantIds);
        var storefronts = tx.findAll(Storefront.class, merchantIds);
        Instant now = caseSupport.now();

        var enriched = new ArrayList<Object>(listings.size());
        for (var listing : listings) {
            var row = recordToMap(listing);
            Object detail = listing.scene().equals("WHOLESALE")
                    ? offers.get(listing.targetId())
                    : lots.get(listing.targetId());
            boolean canReadInv = Boolean.TRUE.equals(invPermByMerchant.get(listing.merchantId()));
            var merchant = merchants.get(listing.merchantId());
            var storefront = storefronts.get(listing.merchantId());
            String merchantName = resolveMerchantDisplayName(merchant, storefront);
            boolean expired = listing.scene().equals("CLEARANCE")
                    && detail instanceof ClearanceLot lot
                    && lot.isExpired(now);
            String effectiveState = listing.state().equals("PUBLISHED") && expired ? "EXPIRED" : listing.state();
            row.put("_detail", detail);
            row.put("_inventory", canReadInv ? inventories.get(listing.stockId()) : null);
            if (canReviewCondition && listing.scene().equals("CLEARANCE")) {
                var stock = inventories.get(listing.stockId());
                if (stock != null && stock.conditionReviewPending())
                    row.put("_conditionReviewRequired", true);
            }
            row.put("_merchantName", merchantName);
            row.put("_sellerType", merchant != null ? merchant.sellerType().name() : null);
            row.put("_merchantActive", merchant != null && merchant.state().equals("ACTIVE"));
            row.put("_expired", expired);
            row.put("_effectiveState", effectiveState);
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    private ReadPage enrichFinanceMerchants(ReadRepository tx, ReadPage page) {
        var merchantIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            if (raw instanceof Aggregate aggregate && aggregate.merchantId() != null
                    && !aggregate.merchantId().isBlank()) {
                merchantIds.add(aggregate.merchantId());
            }
        }
        var merchants = merchantIds.isEmpty() ? Map.<String, Merchant>of() : tx.findAll(Merchant.class, merchantIds);
        var storefronts = merchantIds.isEmpty()
                ? Map.<String, Storefront>of()
                : tx.findAll(Storefront.class, merchantIds);
        var enriched = new ArrayList<Object>(page.items().size());
        for (Object raw : page.items()) {
            var aggregate = (Aggregate) raw;
            var row = recordToMap((Record) raw);
            if (raw instanceof PaymentOrder) {
                row.remove("payerOpenId");
            } else if (raw instanceof InvoiceRequest invoice) {
                row.remove("tracksDocumentsFromCreation");
                row.put("redAmountVerificationRequired", invoice.requiresRedAmountVerification());
            }
            var merchant = merchants.get(aggregate.merchantId());
            var storefront = storefronts.get(aggregate.merchantId());
            row.put("_merchantName", resolveMerchantDisplayName(merchant, storefront));
            row.put("_sellerType", merchant != null ? merchant.sellerType().name() : null);
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    private static String resolveMerchantDisplayName(Merchant merchant, Storefront storefront) {
        if (storefront != null && storefront.shopName() != null && !storefront.shopName().isBlank()) {
            return storefront.shopName();
        }
        return merchant != null ? merchant.legalName() : "";
    }

    private ReadPage enrichRoleBindings(ReadRepository tx, ReadPage page) {
        var ownerIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            if (raw instanceof RoleBinding binding && binding.ownerId() != null && !binding.ownerId().isBlank()) {
                ownerIds.add(binding.ownerId());
            }
        }
        var users = ownerIds.isEmpty() ? Map.<String, UserAccount>of() : tx.findAll(UserAccount.class, ownerIds);
        var enriched = new ArrayList<Object>(page.items().size());
        for (Object raw : page.items()) {
            var binding = (RoleBinding) raw;
            var row = recordToMap(binding);
            var user = users.get(binding.ownerId());
            boolean deleted = user != null && user.login() != null && user.login().startsWith("deleted_");
            String ownerLogin = (user != null && !deleted && user.login() != null && !user.login().isBlank())
                    ? user.login()
                    : null;
            String ownerStatus = user == null
                    ? null
                    : (deleted ? "DELETED" : (user.enabled() ? "ACTIVE" : "DISABLED"));
            row.put("_ownerLogin", ownerLogin);
            row.put("_ownerStatus", ownerStatus);
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    private ReadPage enrichMerchants(ReadRepository tx, ReadPage page) {
        var merchants = new ArrayList<Merchant>(page.items().size());
        var merchantIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            var merchant = (Merchant) raw;
            merchants.add(merchant);
            merchantIds.add(merchant.id());
        }
        var storefronts = tx.findAll(Storefront.class, merchantIds);
        var pickupCounts = tx.countByMerchant(PickupPoint.class, merchantIds, "ACTIVE");

        var enriched = new ArrayList<Object>(merchants.size());
        for (var merchant : merchants) {
            var row = recordToMap(merchant);
            var sf = storefronts.get(merchant.id());
            row.put("_storefront", sf);
            row.put("_shopName", sf != null && !sf.shopName().isBlank() ? sf.shopName() : merchant.legalName());
            row.put("_servicePhone", sf != null ? sf.servicePhone() : "");
            row.put("_pickupAddress", sf != null ? sf.pickupAddress() : "");
            row.put("_logoRef", sf != null ? sf.logoRef() : "");
            row.put("_pickupPointCount", Math.toIntExact(pickupCounts.getOrDefault(merchant.id(), 0L)));
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    private ReadPage enrichQuotes(ReadRepository tx, String scope, ReadPage page) {
        var quotes = new ArrayList<Quotation>(page.items().size());
        var lotIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            var quotation = (Quotation) raw;
            quotes.add(quotation);
            lotIds.add(quotation.lotId());
        }
        var lots = tx.findAll(ClearanceLot.class, lotIds);
        var listings = tx.findAll(Listing.class, lotIds);
        Instant now = caseSupport.now();
        boolean buyerScope = !"platform".equals(scope) && !"merchant".equals(scope);
        var enriched = new ArrayList<Object>(quotes.size());
        for (var quotation : quotes) {
            var row = recordToMap(quotation);
            var lot = lots.get(quotation.lotId());
            var listing = listings.get(quotation.lotId());
            var validity = quotation.validity(
                    lot != null,
                    lot != null ? lot.version() : -1L,
                    lot != null ? lot.expiresAt() : null,
                    listing != null && "PUBLISHED".equals(listing.state()),
                    now);
            String unit = lot != null && !lot.assets().isEmpty()
                    ? (lot.saleMode().equals("TAKE_ALL") ? "批" : lot.assets().get(0).unit())
                    : "批";
            row.put("_lotTitle", lot != null ? lot.title() : "");
            row.put("_lotUnit", unit);
            row.put("_lot", lot == null ? null : (buyerScope ? lot.publicDisclosureMap() : lot));
            row.put("_effectiveState", validity.effectiveState());
            row.put("_expired", validity.expired());
            row.put("_invalidReason", validity.invalidReason());
            row.put("_actionable", validity.actionable());
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    private ReadPage enrichAfterSales(ReadRepository tx, Actor actor, ReadPage page, boolean platform) {
        var cases = new ArrayList<AfterSalesCase>(page.items().size());
        var orderIds = new LinkedHashSet<String>();
        var refundIds = new LinkedHashSet<String>();
        for (Object raw : page.items()) {
            var as = (AfterSalesCase) raw;
            cases.add(as);
            orderIds.add(as.orderId());
            refundIds.add("refund_" + as.id());
        }
        var orders = tx.findAll(TradeOrder.class, orderIds);
        var refunds = tx.findAll(RefundOrder.class, refundIds);
        var shipmentsByOrder = new HashMap<String, List<Shipment>>();
        var parcelOptionsByOrder = new HashMap<String, Map<String, TransitRefundBalance>>();
        var openCasesByOrder = new HashMap<String, List<AfterSalesCase>>();
        var canSeeRawOrderByMerchant = new HashMap<String, Boolean>();
        var stockReviewById = new HashMap<String, Map<String, Object>>();
        var enriched = new ArrayList<Object>(cases.size());
        for (var as : cases) {
            var row = recordToMap(as);
            row.remove("parcelRefundFact");
            row.remove("reviewedParcels");
            var order = orders.get(as.orderId());
            var options = new TreeMap<String, Map<String, Integer>>();
            boolean independentReviewer = platform && order != null
                    && order.merchantId().equals(as.merchantId())
                    && order.ownerId().equals(as.ownerId()) && !as.ownerId().equals(actor.userId())
                    && !caseSupport.isMerchantMember(tx, actor, as.merchantId())
                    && caseSupport.hasPlatformPermission(tx, actor, "platform.aftersales.decide");
            if (independentReviewer && order.refundBudget().pendingAttribution().containsKey(as.id())) {
                var sourceOrder = order;
                var shipments = shipmentsByOrder.computeIfAbsent(order.id(),
                        id -> OrderShipments.list(tx, sourceOrder));
                var active = openCasesByOrder.computeIfAbsent(order.id(),
                        id -> AfterSalesCases.listOpenCasesForOrder(tx, sourceOrder));
                for (String line : order.refundBudget().pendingAttribution().get(as.id()).keySet())
                    options.put(line, HistoricalRefundAllocation.options(tx, caseSupport.codec, order, line, shipments,
                            active, as));
            }
            row.put("_refundSourceOptions", options);
            if (independentReviewer && !order.refundBudget().inTransitRefundedQty().isEmpty()) {
                var sourceOrder = order;
                var balances = parcelOptionsByOrder.computeIfAbsent(order.id(), ignored -> {
                    var shipments = shipmentsByOrder.computeIfAbsent(sourceOrder.id(),
                            id -> OrderShipments.list(tx, sourceOrder));
                    var byLine = new TreeMap<String, TransitRefundBalance>();
                    for (String line : sourceOrder.refundBudget().inTransitRefundedQty().keySet())
                        byLine.put(line,
                                OrderShipments.refundBalance(tx, caseSupport.codec, sourceOrder, shipments, line));
                    return byLine;
                });
                var proven = new TreeMap<String, Map<String, Integer>>();
                var documents = new TreeMap<String, Map<String, Integer>>();
                balances.forEach((line, balance) -> {
                    if (balance.possible().containsKey(as.id())) {
                        var allowed = balance.proven().getOrDefault(as.id(), Map.of());
                        proven.put(line, allowed);
                        var uncertain = new TreeMap<>(balance.possible().get(as.id()));
                        uncertain.keySet().removeAll(allowed.keySet());
                        if (!uncertain.isEmpty())
                            documents.put(line, uncertain);
                    } else if (balance.unknown() && as.allocation().quantities().containsKey(line)) {
                        proven.put(line, Map.of());
                    }
                });
                row.put("_historicalShipmentOptions", proven);
                row.put("_historicalShipmentEvidenceOptions", documents);
            }
            if (independentReviewer && as.legacyRestockSource() && order.scene().equals("CLEARANCE")) {
                var reviews = new TreeMap<String, Map<String, Object>>();
                for (String lineId : as.allocation().quantities().keySet()) {
                    var stockId = order.line(lineId).stockId();
                    var review = stockReviewById.computeIfAbsent(stockId, id -> {
                        var stock = tx.get(InventoryItem.class, id);
                        if (!stock.merchantId().equals(as.merchantId()))
                            return Map.of();
                        boolean required = LegacyStockReview.legacyStockReviewRequired(tx, stock);
                        var count = stock.legacyStocktake();
                        if (!required && count == null)
                            return Map.of();
                        return Map.of("stockId", id, "saleMode", tx.get(ClearanceLot.class, id).saleMode(),
                                "version", stock.version(), "countRequired", required,
                                "onHand", stock.onHand(), "reserved", stock.reserved(),
                                "releaseLimit",
                                count == null ? 0 : Math.min(count.releaseLimit(), stock.frozenLegacyRestockQuota()),
                                "pendingOrders",
                                count == null ? List.of() : count.pendingOrders().stream().sorted().toList());
                    });
                    if (!review.isEmpty())
                        reviews.put(lineId, review);
                }
                row.put("_legacyStockReviews", reviews);
            }
            if (order != null) {
                boolean merchantReader = canSeeRawOrderByMerchant.computeIfAbsent(order.merchantId(),
                        merchantId -> caseSupport.hasMerchantAny(tx, actor, merchantId,
                                Set.of("merchant.order.read", "merchant.order.ship", "merchant.pickup.verify")));
                if (!merchantReader) {
                    if (order.ownerId().equals(actor.userId())) {
                        order = maskOrderSupplierCost(order);
                    } else {
                        order = maskOrder(order);
                    }
                }
            }
            row.put("_order", order);
            row.put("_refund", refunds.get("refund_" + as.id()));
            enriched.add(row);
        }
        return new ReadPage(enriched, page.nextCursor());
    }

    private static LinkedHashMap<String, Object> recordToMap(Record record) {
        var map = new LinkedHashMap<String, Object>();
        try {
            for (var c : record.getClass().getRecordComponents())
                map.put(c.getName(), c.getAccessor().invoke(record));
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
        return map;
    }

    private static String blank(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    private boolean canReadOrderOperations(ReadRepository tx, Actor actor) {
        return caseSupport.hasPlatformAny(tx, actor, Set.of("platform.order.read", "platform.aftersales.decide"));
    }

    private TradeOrder maskOrder(TradeOrder order) {
        return maskOrder(order, true, true);
    }

    private TradeOrder maskOrder(TradeOrder order, boolean hideSupplierCost, boolean orderOperations) {
        var delivery = order.delivery();
        var maskedLines = hideSupplierCost
                ? order.lines().stream().map(line -> orderOperations
                        ? line.withoutSupplierCost()
                        : maskSupplierReference(line)).toList()
                : order.lines();
        var maskedDelivery = new Delivery(
                delivery.method(),
                orderOperations ? delivery.receiver() : "***",
                maskPhone(delivery.phone()),
                orderOperations ? delivery.address() : "***",
                delivery.pickupPointId(),
                delivery.pickupPointName(),
                delivery.pickupPointPhone(),
                delivery.pickupPointHours());
        return rebuildOrder(order, maskedLines, maskedDelivery);
    }

    private static OrderLine maskSupplierReference(OrderLine line) {
        if (line.fulfillmentMode() != FulfillmentMode.SUPPLIER_DROPSHIP)
            return line.withoutSupplierCost();
        return new OrderLine(line.lineId(), line.listingId(), line.stockId(), line.contentVersion(), line.title(),
                line.quantity(), line.goodsCents(), line.priceBasis(), line.disclosureSnapshot(), line.quotationId(),
                line.fulfillmentMode(), "***", "", null);
    }

    private TradeOrder maskOrderSupplierCost(TradeOrder order) {
        boolean anyCost = order.lines().stream().anyMatch(l -> l.supplierCostCents() != null);
        if (!anyCost)
            return order;
        return rebuildOrder(
                order,
                order.lines().stream().map(OrderLine::withoutSupplierCost).toList(),
                order.delivery());
    }

    private static TradeOrder rebuildOrder(TradeOrder order, List<OrderLine> lines, Delivery delivery) {
        return new TradeOrder(
                order.id(),
                order.version(),
                order.ownerId(),
                order.merchantId(),
                order.scene(),
                lines,
                order.goodsCents(),
                order.freightCents(),
                order.totalCents(),
                delivery,
                order.payeeRef(),
                order.state(),
                order.paymentState(),
                order.shipped(),
                order.received(),
                order.refundBudget(),
                order.createdAt(),
                order.expiresAt(),
                order.sellerType());
    }

    public RefundPoolAvailability afterSalesPools(Actor buyer, String orderId) {
        return caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, buyer);
            var order = tx.get(TradeOrder.class, orderId);
            caseSupport.owner(buyer, order);
            com.yifulu.market.types.BusinessException.require(order.paymentState().equals("PAID"), "ORDER_NOT_PAID");
            var active = AfterSalesCases.listOpenCasesForOrder(tx, order);
            var shipments = !order.shipped().isEmpty()
                    ? OrderShipments.list(tx, order)
                    : List.<Shipment>of();
            var balances = new TreeMap<String, TransitRefundBalance>();
            for (var line : order.lines())
                balances.put(line.lineId(),
                        OrderShipments.refundBalance(tx, caseSupport.codec, order, shipments, line.lineId()));
            return RefundTargetPolicy.availability(order, active, balances);
        });
    }

    private static String maskPhone(String phone) {
        if (phone == null || phone.length() <= 7) {
            return "***";
        }
        return phone.substring(0, 3) + "****" + phone.substring(phone.length() - 4);
    }

}
