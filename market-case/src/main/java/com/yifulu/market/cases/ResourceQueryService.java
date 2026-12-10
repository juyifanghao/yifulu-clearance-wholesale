package com.yifulu.market.cases;

import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.RefundPoolAvailability;
import com.yifulu.market.domain.aftersales.service.RefundTargetPolicy;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.OperationsKeysetPage;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.function.Predicate;

/** 通用资源读取与分页；权限解析委托给 ReadAccessPolicy，脱敏与列表富化委托给专用协作者。 */
public final class ResourceQueryService {
    private static final int DEFAULT_PAGE_LIMIT = 100;
    private static final Set<String> NEWEST_FIRST_VIEWS = Set.of(
            "orders", "payments", "vouchers", "refunds", "aftersales",
            "invoices", "reviews", "audit", "reconciliation", "shipments", "dispatches");

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;
    private final ReadAccessPolicy access;
    private final AuditLogStore auditLogs;
    private final InboxStore inboxEntries;
    private final ReviewRecordStore reviewRecords;
    private final ResourceMaskingPolicy maskingPolicy;
    private final ResourceListEnricher listEnricher;

    public ResourceQueryService(CaseSupport support, ReadAccessPolicy access) {
        this(
                support,
                support,
                access,
                Objects.requireNonNull(support, "support").auditLogStore(),
                support.inboxStore(),
                support.reviewRecordStore());
    }

    public ResourceQueryService(
            ActorAuthorization authorization,
            ReadOnlyCaseRuntime runtime,
            ReadAccessPolicy access,
            AuditLogStore auditLogs,
            InboxStore inboxEntries,
            ReviewRecordStore reviewRecords) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.access = Objects.requireNonNull(access, "access");
        this.auditLogs = Objects.requireNonNull(auditLogs, "auditLogs");
        this.inboxEntries = Objects.requireNonNull(inboxEntries, "inboxEntries");
        this.reviewRecords = Objects.requireNonNull(reviewRecords, "reviewRecords");
        this.maskingPolicy = new ResourceMaskingPolicy(this.authorization);
        this.listEnricher = new ResourceListEnricher(this.authorization, this.runtime, this.maskingPolicy);
    }

    public Object resource(Actor actor, String kind, String id) {
        return resource(actor, kind, id, Function.identity(), maskingPolicy::maskOrderSupplierCost);
    }

    public <T> T resource(Actor actor, String kind, String id, Function<Object, T> visible,
            Function<TradeOrder, T> restrictedOrder) {
        return resource(actor, kind, id, visible, restrictedOrder, view -> visible.apply(view.dispatch()));
    }

    public <T> T resource(Actor actor, String kind, String id, Function<Object, T> visible,
            Function<TradeOrder, T> restrictedOrder, Function<SupplierDispatchView, T> dispatchView) {
        return runtime.readOnly(tx -> {
            authorization.user(tx, actor);
            ReadView readView = ReadView.of(kind);
            if (readView == ReadView.AUDIT) {
                AuditEntry entry = auditLogs.findById(id)
                        .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
                access.authorizeResource(tx, actor, entry.ownerId(), entry.merchantId(), kind);
                return visible.apply(entry);
            }
            if (readView == ReadView.INBOX) {
                InboxEntry entry = inboxEntries.findById(id)
                        .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
                access.authorizeResource(tx, actor, entry.ownerId(), entry.merchantId(), kind);
                return visible.apply(entry);
            }
            if (readView == ReadView.REVIEWS) {
                ReviewRecord record = reviewRecords.findById(id)
                        .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
                access.authorizeResource(tx, actor, record.ownerId(), record.merchantId(), kind);
                return visible.apply(record);
            }
            Class<? extends Aggregate> type = readView.aggregateType();
            Aggregate target = tx.get(type, id);
            access.authorizeResource(tx, actor, target, kind);
            if (target instanceof InvoiceRequest invoice) {
                return visible.apply(invoice);
            }
            if (target instanceof TradeOrder order) {
                return maskingPolicy.projectOrderResource(tx, actor, order, visible, restrictedOrder);
            }
            if (target instanceof FulfillmentDispatch dispatch) {
                var visibleDispatch = maskingPolicy.projectDispatchResource(tx, actor, dispatch);
                return dispatchView.apply(SupplierDispatchView.of(
                        visibleDispatch, tx.find(TradeOrder.class, visibleDispatch.orderId()).orElse(null)));
            }
            return visible.apply(target);
        });
    }

    public ReadPage list(Actor actor, String view, String scope, String merchantId, String cursor, String state) {
        return list(actor, view, scope, merchantId, null, cursor, state, null, false);
    }

    public ReadPage list(Actor actor, String view, String scope, String merchantId, String supplierId, String cursor,
            String state) {
        return list(actor, view, scope, merchantId, supplierId, cursor, state, null, false);
    }

    public ReadPage list(Actor actor, String view, String scope, String merchantId, String supplierId, String cursor,
            String state, String orderId, boolean enrich) {
        return list(actor, view, scope, merchantId, supplierId, cursor, state, orderId, enrich,
                SupplierDispatchView::dispatch);
    }

    ReadPage list(Actor actor, String view, String scope, String merchantId, String supplierId, String cursor,
            String state, String orderId, boolean enrich, Function<SupplierDispatchView, ?> dispatchView) {
        return runtime.readOnly(tx -> {
            authorization.user(tx, actor);
            ReadView readView = ReadView.of(view);
            var listScope = access.listScope(tx, actor, view, scope, merchantId, supplierId);
            if (readView == ReadView.AUDIT) {
                return listAuditPage(state, cursor);
            }
            if (readView == ReadView.INBOX) {
                return listInboxPage(listScope.ownerId(), state, cursor);
            }
            if (readView == ReadView.REVIEWS) {
                return listReviewPage(listScope.merchantId(), state, cursor);
            }
            Class<? extends Aggregate> type = readView.aggregateType();
            String filterOrderId = blank(orderId);
            boolean newestFirst = NEWEST_FIRST_VIEWS.contains(view);
            if ("supplier".equals(scope)) {
                var supplierPage = listSupplierView(tx, actor, view, supplierId, listScope.ownerId(), state, cursor,
                        filterOrderId, newestFirst, dispatchView);
                if (supplierPage != null) {
                    return supplierPage;
                }
            }

            boolean filterReviewerScene = view.equals("listings")
                    && "platform".equals(scope)
                    && !authorization.hasPlatformPermission(tx, actor, PermissionCatalog.PLATFORM_CATALOG_MANAGE);
            boolean clearanceAllowed = filterReviewerScene
                    && authorization.hasPlatformPermission(tx, actor, PermissionCatalog.PLATFORM_CLEARANCE_REVIEW);
            boolean wholesaleAllowed = filterReviewerScene
                    && authorization.hasPlatformPermission(tx, actor, PermissionCatalog.PLATFORM_WHOLESALE_REVIEW);

            Predicate<Aggregate> predicate = row -> {
                if (filterReviewerScene) {
                    var listing = (Listing) row;
                    boolean allowed = listing.sceneEnum() == MarketScene.CLEARANCE
                            ? clearanceAllowed
                            : wholesaleAllowed;
                    if (!allowed) {
                        return false;
                    }
                }
                return filterOrderId == null || orderIdMatches(row, filterOrderId);
            };

            var rowMasker = maskingPolicy.listRowMasker(tx, actor, view, scope);
            ReadPage page = queryListPage(tx, type, listScope, filterOrderId, state, cursor, newestFirst,
                    filterReviewerScene, predicate, rowMasker);
            if (view.equals("dispatches")) {
                return listEnricher.projectDispatchPage(tx, page, dispatchView);
            }
            if (!enrich || page.items().isEmpty()) {
                return page;
            }
            return listEnricher.enrich(tx, actor, view, scope, page);
        });
    }

    private static ReadPage queryListPage(
            ReadRepository tx,
            Class<? extends Aggregate> type,
            ReadAccessPolicy.ListScope listScope,
            String filterOrderId,
            String state,
            String cursor,
            boolean newestFirst,
            boolean filterReviewerScene,
            Predicate<Aggregate> predicate,
            Function<Aggregate, ?> rowMasker) {
        if (newestFirst && filterOrderId != null && !filterReviewerScene) {
            var pushed = tx.queryNewestPageByOrderId(
                    type,
                    filterOrderId,
                    new Repository.Query(
                            listScope.ownerId(),
                            listScope.merchantId(),
                            blank(state),
                            blank(cursor),
                            DEFAULT_PAGE_LIMIT));
            if (pushed.isPresent()) {
                return mapNewestPage(pushed.get(), rowMasker);
            }
        }
        return scanFiltered(tx, type, listScope.ownerId(), listScope.merchantId(), state, cursor,
                DEFAULT_PAGE_LIMIT, newestFirst, predicate, rowMasker);
    }

    public RefundPoolAvailability afterSalesPools(Actor buyer, String orderId) {
        return runtime.readOnly(tx -> {
            authorization.user(tx, buyer);
            var order = tx.get(TradeOrder.class, orderId);
            authorization.owner(buyer, order);
            BusinessException.require(order.paymentStateEnum() == OrderPaymentState.PAID,
                    TradeErrorCode.ORDER_NOT_PAID);
            var active = AfterSalesCases.listOpenCasesForOrder(tx, order);
            var shipments = !order.shipped().isEmpty() ? OrderShipments.list(tx, order) : List.<Shipment>of();
            var inTransitByLine = new TreeMap<String, Map<String, Integer>>();
            for (var line : order.lines()) {
                inTransitByLine.put(line.lineId(),
                        OrderShipments.remainingInTransitByShipment(order, shipments, line.lineId()));
            }
            return RefundTargetPolicy.availability(order, active, inTransitByLine);
        });
    }

    private ReadPage listSupplierView(ReadRepository tx, Actor actor, String view, String supplierId, String ownerId,
            String state, String cursor, String filterOrderId, boolean newestFirst,
            Function<SupplierDispatchView, ?> dispatchView) {
        Set<String> allowedSuppliers = (supplierId != null && !supplierId.isBlank())
                ? Set.of(supplierId.strip())
                : authorization.activeSupplierIds(tx, actor);
        if (view.equals("dispatches")) {
            if (allowedSuppliers.isEmpty()) {
                return new ReadPage(List.of(), null);
            }
            ReadPage page = null;
            if (newestFirst) {
                var pushed = tx.queryNewestPageBySuppliers(
                        FulfillmentDispatch.class,
                        allowedSuppliers,
                        filterOrderId,
                        blank(state),
                        blank(cursor),
                        DEFAULT_PAGE_LIMIT);
                if (pushed.isPresent()) {
                    page = mapNewestPage(pushed.get(), FulfillmentDispatch::forSupplierView);
                }
            }
            if (page == null) {
                page = scanFiltered(tx, FulfillmentDispatch.class, ownerId, null, state, cursor, DEFAULT_PAGE_LIMIT,
                        newestFirst,
                        dispatch -> allowedSuppliers.contains(dispatch.supplierId())
                                && (filterOrderId == null || dispatch.orderId().equals(filterOrderId)),
                        FulfillmentDispatch::forSupplierView);
            }
            return listEnricher.projectDispatchPage(tx, page, dispatchView);
        }
        if (view.equals("shipments")) {
            if (allowedSuppliers.isEmpty()) {
                return new ReadPage(List.of(), null);
            }
            if (newestFirst) {
                var pushed = tx.queryNewestPageBySuppliers(
                        Shipment.class,
                        allowedSuppliers,
                        filterOrderId,
                        blank(state),
                        blank(cursor),
                        DEFAULT_PAGE_LIMIT);
                if (pushed.isPresent()) {
                    return mapNewestPage(pushed.get(), Function.identity());
                }
            }
            return scanFiltered(tx, Shipment.class, null, null, state, cursor, DEFAULT_PAGE_LIMIT, newestFirst,
                    shipment -> shipment.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                            && allowedSuppliers.contains(shipment.supplierId())
                            && (filterOrderId == null || shipment.orderId().equals(filterOrderId)),
                    Function.identity());
        }
        return null;
    }

    private static <T extends Aggregate, R> ReadPage mapNewestPage(
            ReadRepository.NewestPage<T> pushed, Function<? super T, ? extends R> mapper) {
        var items = new ArrayList<Object>(pushed.entries().size());
        for (var entry : pushed.entries()) {
            items.add(mapper.apply(entry.item()));
        }
        return new ReadPage(items, pushed.nextCursor());
    }

    private static boolean orderIdMatches(Aggregate row, String filterOrderId) {
        if (row instanceof PaymentOrder paymentOrder) {
            return paymentOrder.orderId().equals(filterOrderId);
        }
        if (row instanceof Shipment shipment) {
            return shipment.orderId().equals(filterOrderId);
        }
        if (row instanceof RefundOrder refundOrder) {
            return refundOrder.orderId().equals(filterOrderId);
        }
        if (row instanceof InvoiceRequest invoice) {
            return invoice.orderId().equals(filterOrderId);
        }
        if (row instanceof AfterSalesCase afterSales) {
            return afterSales.orderId().equals(filterOrderId);
        }
        if (row instanceof FulfillmentDispatch dispatch) {
            return dispatch.orderId().equals(filterOrderId);
        }
        return true;
    }

    private static <T extends Aggregate, R> ReadPage scanFiltered(ReadRepository tx, Class<T> type, String ownerId,
            String merchantId, String state, String cursor, int limit, boolean newestFirst,
            Predicate<? super T> filter, Function<? super T, ? extends R> mapper) {
        String normalizedState = blank(state);
        if (newestFirst) {
            return scanBatches(limit, cursor,
                    scanCursor -> tx.queryNewestPage(type,
                            new Repository.Query(ownerId, merchantId, normalizedState, scanCursor, DEFAULT_PAGE_LIMIT))
                            .entries(),
                    ReadRepository.NewestEntry::item, ReadRepository.NewestEntry::cursor, filter, mapper);
        }
        return scanBatches(limit, cursor,
                scanCursor -> tx.query(type,
                        new Repository.Query(ownerId, merchantId, normalizedState, scanCursor, DEFAULT_PAGE_LIMIT)),
                Function.identity(), Aggregate::id, filter, mapper);
    }

    private static <T extends Aggregate, E, R> ReadPage scanBatches(int limit, String cursor,
            Function<String, List<E>> batchLoader, Function<E, T> itemOf, Function<E, String> cursorOf,
            Predicate<? super T> filter, Function<? super T, ? extends R> mapper) {
        var accepted = new ArrayList<Object>(limit);
        String scanCursor = blank(cursor);
        String nextCursor = null;
        while (accepted.size() < limit) {
            var batch = batchLoader.apply(scanCursor);
            if (batch.isEmpty()) {
                nextCursor = null;
                break;
            }
            for (int index = 0; index < batch.size(); index++) {
                var entry = batch.get(index);
                T item = itemOf.apply(entry);
                if (filter.test(item)) {
                    accepted.add(mapper.apply(item));
                    if (accepted.size() == limit) {
                        boolean moreInBatch = (index + 1) < batch.size();
                        boolean possiblyMoreInDb = batch.size() == DEFAULT_PAGE_LIMIT;
                        nextCursor = (moreInBatch || possiblyMoreInDb) ? cursorOf.apply(entry) : null;
                        break;
                    }
                }
            }
            if (accepted.size() == limit) {
                break;
            }
            if (batch.size() < DEFAULT_PAGE_LIMIT) {
                nextCursor = null;
                break;
            }
            scanCursor = cursorOf.apply(batch.get(batch.size() - 1));
        }
        return new ReadPage(accepted, nextCursor);
    }

    private ReadPage listAuditPage(String state, String cursor) {
        if (blank(state) != null) {
            return new ReadPage(List.of(), null);
        }
        String normalizedCursor = blank(cursor);
        Instant cursorTime = null;
        String cursorId = null;
        if (normalizedCursor != null) {
            var parsed = ReadRepository.CompositeCursor.tryParse(normalizedCursor);
            if (parsed.isPresent()) {
                cursorTime = Instant.ofEpochMilli(parsed.get().updatedAtMs());
                cursorId = parsed.get().aggregateId();
            } else {
                var anchor = auditLogs.findById(normalizedCursor);
                if (anchor.isEmpty()) {
                    return new ReadPage(List.of(), null);
                }
                cursorTime = anchor.get().occurredAt();
                cursorId = anchor.get().id();
            }
        }
        return toReadPage(auditLogs.listKeyset(cursorTime, cursorId, DEFAULT_PAGE_LIMIT));
    }

    private ReadPage listInboxPage(String ownerId, String state, String cursor) {
        if (blank(state) != null || ownerId == null || ownerId.isBlank()) {
            return new ReadPage(List.of(), null);
        }
        String normalizedCursor = blank(cursor);
        Instant cursorTime = null;
        String cursorId = null;
        if (normalizedCursor != null) {
            var parsed = ReadRepository.CompositeCursor.tryParse(normalizedCursor);
            if (parsed.isPresent()) {
                cursorTime = Instant.ofEpochMilli(parsed.get().updatedAtMs());
                cursorId = parsed.get().aggregateId();
            } else {
                var anchor = inboxEntries.findById(normalizedCursor);
                if (anchor.isEmpty() || !ownerId.equals(anchor.get().ownerId())) {
                    return new ReadPage(List.of(), null);
                }
                cursorTime = anchor.get().occurredAt();
                cursorId = anchor.get().id();
            }
        }
        return toReadPage(inboxEntries.listByOwnerKeyset(ownerId, cursorTime, cursorId, DEFAULT_PAGE_LIMIT));
    }

    private ReadPage listReviewPage(String merchantId, String state, String cursor) {
        String normalizedDecision = blank(state);
        String normalizedCursor = blank(cursor);
        Instant cursorTime = null;
        String cursorId = null;
        if (normalizedCursor != null) {
            var parsed = ReadRepository.CompositeCursor.tryParse(normalizedCursor);
            if (parsed.isPresent()) {
                cursorTime = Instant.ofEpochMilli(parsed.get().updatedAtMs());
                cursorId = parsed.get().aggregateId();
            } else {
                var anchor = reviewRecords.findById(normalizedCursor);
                if (anchor.isEmpty()
                        || (merchantId != null && !merchantId.equals(anchor.get().merchantId()))
                        || (normalizedDecision != null && !normalizedDecision.equals(anchor.get().decision()))) {
                    return new ReadPage(List.of(), null);
                }
                cursorTime = anchor.get().reviewedAt();
                cursorId = anchor.get().id();
            }
        }
        return toReadPage(
                reviewRecords.listKeyset(merchantId, normalizedDecision, cursorTime, cursorId, DEFAULT_PAGE_LIMIT));
    }

    private static ReadPage toReadPage(OperationsKeysetPage<?> page) {
        String nextCursor = page.hasMore()
                ? page.nextCursorTime().toEpochMilli() + ":" + page.nextCursorId()
                : null;
        return new ReadPage(page.items(), nextCursor);
    }

    private static String blank(String value) {
        return value == null || value.isBlank() ? null : value;
    }
}
