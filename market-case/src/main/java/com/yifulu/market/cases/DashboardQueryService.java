package com.yifulu.market.cases;

import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceRequestState;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.operations.model.valobj.ReconciliationStatus;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.payment.model.valobj.PaymentVoucherState;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.quotation.model.valobj.QuotationState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;

/** 平台和商家经营看板的只读聚合。 */
public final class DashboardQueryService {
    private static final ZoneId REPORT_ZONE = ZoneId.of("Asia/Shanghai");
    private static final Set<String> DASHBOARD_SCOPES = Set.of("platform", "merchant");
    private static final Set<String> MERCHANT_CATALOG_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_INVENTORY_READ,
            PermissionCatalog.MERCHANT_CLEARANCE_CREATE,
            PermissionCatalog.MERCHANT_CLEARANCE_EDIT,
            PermissionCatalog.MERCHANT_WHOLESALE_CREATE,
            PermissionCatalog.MERCHANT_WHOLESALE_EDIT);
    private static final Set<String> MERCHANT_INVENTORY_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_INVENTORY_READ,
            PermissionCatalog.MERCHANT_INVENTORY_ADJUST);
    private static final Set<String> MERCHANT_QUOTE_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_QUOTE_READ,
            PermissionCatalog.MERCHANT_QUOTE_REPLY);
    private static final Set<String> MERCHANT_AFTERSALES_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_AFTERSALES_READ,
            PermissionCatalog.MERCHANT_AFTERSALES_REVIEW,
            PermissionCatalog.MERCHANT_REFUND_REQUEST);

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;

    public DashboardQueryService(CaseSupport support) {
        this(support, support);
    }

    public DashboardQueryService(ActorAuthorization authorization, ReadOnlyCaseRuntime runtime) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    /**
     * 按调用者实时持有的平台/商家细粒度权限动态裁剪指标键（未授权财务或订单维度键必须物理缺席而非置 null），故保留有序 Map 而非固定字段 Record。
     */
    public Map<String, Object> dashboard(Actor actor, String scope, String merchantId, String window) {
        return runtime.readOnly(tx -> {
            var context = initializeDashboardContext(tx, actor, scope, merchantId, window);
            populateTradeAndFinanceMetrics(context);
            if (context.platform()) {
                populatePlatformReconciliationMetrics(context);
                populatePlatformMerchantMetrics(context);
                populatePlatformCatalogMetrics(context);
                populatePlatformAfterSalesMetrics(context);
            } else {
                populateMerchantCatalogAndInventoryMetrics(context);
                populateMerchantQuoteAndAppointmentMetrics(context);
                populateMerchantAfterSalesMetrics(context);
            }
            return context.result();
        });
    }

    private DashboardContext initializeDashboardContext(
            ReadRepository tx,
            Actor actor,
            String scope,
            String merchantId,
            String window) {
        authorization.user(tx, actor);
        String selectedScope = scope == null || scope.isBlank() ? "platform" : scope;
        require(DASHBOARD_SCOPES.contains(selectedScope), OperationsErrorCode.INVALID_DASHBOARD_SCOPE);
        String selectedWindow = window == null || window.isBlank() ? "7d" : window;
        Instant now = runtime.now();
        Instant windowStart = resolveWindowStart(selectedWindow, now);
        boolean platform = selectedScope.equals("platform");
        String merchant = platform ? null : Checks.text(merchantId, "MERCHANT", 80);
        var permissions = platform
                ? authorization.platformPermissions(tx, actor)
                : authorization.merchantPermissions(tx, actor, merchant);
        require(!permissions.isEmpty(), CommonErrorCode.FORBIDDEN);

        var result = new LinkedHashMap<String, Object>();
        result.put("scope", selectedScope);
        result.put("merchantId", platform ? "" : merchant);
        result.put("window", selectedWindow);
        result.put("windowStart", windowStart);
        result.put("generatedAt", now);
        var definitions = new LinkedHashMap<String, String>();
        result.put("metricDefinitions", definitions);
        return new DashboardContext(tx, platform, merchant, windowStart, now, permissions, result, definitions);
    }

    private static Instant resolveWindowStart(String selectedWindow, Instant now) {
        return switch (selectedWindow) {
            case "24h" -> now.minusSeconds(86400);
            case "7d" -> now.minusSeconds(7L * 86400);
            case "30d" -> now.minusSeconds(30L * 86400);
            case "all" -> Instant.EPOCH;
            default -> throw new BusinessException(OperationsErrorCode.INVALID_DASHBOARD_WINDOW);
        };
    }

    private static void populateTradeAndFinanceMetrics(DashboardContext context) {
        var access = resolveTradePermissions(context);
        if (!access.hasAnyAccess()) {
            return;
        }
        var projectedTrade = context.tx().summarizeTradeDashboard(
                context.merchantId(),
                context.windowStart(),
                context.now(),
                access.needsOrderSummary(context.platform()),
                access.needsMerchantPendingShipments(context.platform()),
                access.finance());
        long exceptionalOrders = projectedTrade.isPresent()
                ? applyProjectedTradeMetrics(context, access, projectedTrade.get())
                : applyFallbackTradeMetrics(context, access);
        populatePlatformFinanceQueues(context, access, exceptionalOrders);
    }

    private static TradePermissions resolveTradePermissions(DashboardContext context) {
        boolean platform = context.platform();
        boolean finance = platform
                ? context.hasPermission(PermissionCatalog.PLATFORM_RECONCILIATION_READ)
                : context.hasPermission(PermissionCatalog.MERCHANT_ORDER_READ);
        boolean verify = context.hasPermission(PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
        boolean orderReader = context.hasPermission(
                platform ? PermissionCatalog.PLATFORM_ORDER_READ : PermissionCatalog.MERCHANT_ORDER_READ);
        boolean merchantShip = context.hasPermission(PermissionCatalog.MERCHANT_ORDER_SHIP);
        return new TradePermissions(finance, verify, orderReader, merchantShip);
    }

    private static long applyProjectedTradeMetrics(
            DashboardContext context,
            TradePermissions access,
            ReadRepository.TradeDashboardSummary summary) {
        var result = context.result();
        if (access.needsOrderMetrics()) {
            result.put("ordersCreated", summary.ordersCreated());
            result.put("pendingPaymentOrders", stateCount(summary.ordersByState(), TradeOrderState.PENDING_PAYMENT));
            if (!context.platform()) {
                result.put("ordersByState", new TreeMap<>(summary.ordersByState()));
            }
            context.definitions().put("ordersCreated", "窗口内创建的订单笔数");
        }
        long exceptionalOrders = 0L;
        if (access.needsPlatformExceptionMetrics(context.platform())) {
            long closingOrders = stateCount(summary.ordersByState(), TradeOrderState.CLOSING);
            exceptionalOrders = stateCount(summary.ordersByState(), TradeOrderState.PAYMENT_EXCEPTION);
            result.put("closingOrders", closingOrders);
            result.put("paymentExceptions", exceptionalOrders);
        }
        if (access.needsMerchantPendingShipments(context.platform())) {
            result.put("pendingShipments", summary.pendingShipments());
        }
        if (access.finance()) {
            applyProjectedFinancialMetrics(context, summary);
        }
        return exceptionalOrders;
    }

    private static long applyFallbackTradeMetrics(DashboardContext context, TradePermissions access) {
        boolean needAllOrders = access.needsOrderMetrics();
        boolean needMerchantPendingShipments = access.needsMerchantPendingShipments(context.platform());
        List<TradeOrder> orders = loadFallbackOrders(context, needAllOrders, needMerchantPendingShipments);
        Map<String, Long> orderStateCounts = !needAllOrders && context.platform() && access.verify()
                ? context.tx().countByState(TradeOrder.class, null)
                : Map.of();
        var result = context.result();
        if (needAllOrders) {
            result.put("ordersCreated",
                    orders.stream().filter(order -> inWindow(order.createdAt(), context.windowStart(), context.now()))
                            .count());
            result.put("pendingPaymentOrders",
                    orders.stream().filter(order -> order.stateEnum() == TradeOrderState.PENDING_PAYMENT).count());
            if (!context.platform()) {
                var orderStates = new TreeMap<String, Long>();
                orders.forEach(order -> orderStates.merge(order.state(), 1L, Long::sum));
                result.put("ordersByState", orderStates);
            }
            context.definitions().put("ordersCreated", "窗口内创建的订单笔数");
        }
        long exceptionalOrders = 0L;
        if (access.needsPlatformExceptionMetrics(context.platform())) {
            long closingOrders = needAllOrders
                    ? orders.stream().filter(order -> order.stateEnum() == TradeOrderState.CLOSING).count()
                    : stateCount(orderStateCounts, TradeOrderState.CLOSING);
            exceptionalOrders = needAllOrders
                    ? orders.stream().filter(order -> order.stateEnum().isPaymentException()).count()
                    : stateCount(orderStateCounts, TradeOrderState.PAYMENT_EXCEPTION);
            result.put("closingOrders", closingOrders);
            result.put("paymentExceptions", exceptionalOrders);
        }
        if (needMerchantPendingShipments) {
            result.put("pendingShipments", countPendingShipments(orders));
        }
        if (access.finance()) {
            var succeededRefunds = scanAll(
                    context.tx(), RefundOrder.class, context.merchantId(), RefundOrderState.SUCCEEDED.name());
            applyFallbackFinancialMetrics(context, orders, succeededRefunds);
        }
        return exceptionalOrders;
    }

    private static List<TradeOrder> loadFallbackOrders(
            DashboardContext context,
            boolean needAllOrders,
            boolean needMerchantPendingShipments) {
        if (needAllOrders) {
            return scanAll(context.tx(), TradeOrder.class, context.merchantId(), null);
        }
        if (needMerchantPendingShipments) {
            return scanAll(context.tx(), TradeOrder.class, context.merchantId(), TradeOrderState.ACTIVE.name());
        }
        return List.of();
    }

    private static long countPendingShipments(List<TradeOrder> orders) {
        return orders.stream()
                .filter(order -> order.stateEnum().isActive()
                        && order.refundBudget().held() == 0
                        && order.lines().stream()
                                .anyMatch(line -> line.fulfillmentMode() == FulfillmentMode.COMPANY_WAREHOUSE
                                        && order.shippableQuantity(line.lineId()) > 0))
                .count();
    }

    private static void populatePlatformFinanceQueues(
            DashboardContext context,
            TradePermissions access,
            long exceptionalOrders) {
        if (!access.needsPlatformFinanceQueues(context.platform())) {
            return;
        }
        var tx = context.tx();
        var result = context.result();
        long pendingPayments = stateCount(tx.countByState(PaymentOrder.class, null), PaymentOrderState.PENDING);
        result.put("pendingPayments", Math.addExact(pendingPayments, exceptionalOrders));
        populatePlatformInvoiceQueues(context);
        result.put(
                "pendingBankVouchers",
                stateCount(tx.countByState(PaymentVoucher.class, null), PaymentVoucherState.SUBMITTED));
        var refundCounts = tx.countByState(RefundOrder.class, null);
        result.put("pendingRefunds",
                stateCount(refundCounts, RefundOrderState.REQUESTED)
                        + stateCount(refundCounts, RefundOrderState.EXECUTING)
                        + stateCount(refundCounts, RefundOrderState.UNKNOWN)
                        + stateCount(refundCounts, RefundOrderState.ABNORMAL));
    }

    private static void populatePlatformInvoiceQueues(DashboardContext context) {
        var tx = context.tx();
        var invoiceCounts = tx.countByState(InvoiceRequest.class, null);
        long pendingVerification = stateCount(invoiceCounts, InvoiceRequestState.RED_FLUSH_PENDING_VERIFICATION);
        long pendingInvoices = Math.addExact(
                Math.addExact(
                        stateCount(invoiceCounts, InvoiceRequestState.REQUESTED),
                        stateCount(invoiceCounts, InvoiceRequestState.RED_FLUSH_REQUIRED)),
                pendingVerification);
        if (stateCount(invoiceCounts, InvoiceRequestState.RED_FLUSHED) > 0L) {
            long unverifiedLegacyRedFlushes = scanAll(
                    tx, InvoiceRequest.class, null, InvoiceRequestState.RED_FLUSHED.name())
                    .stream()
                    .filter(InvoiceRequest::requiresRedAmountVerification)
                    .count();
            pendingVerification = Math.addExact(pendingVerification, unverifiedLegacyRedFlushes);
            pendingInvoices = Math.addExact(pendingInvoices, unverifiedLegacyRedFlushes);
        }
        context.result().put("pendingInvoices", pendingInvoices);
        context.result().put("pendingRedFlushVerifications", pendingVerification);
    }

    private static void populatePlatformReconciliationMetrics(DashboardContext context) {
        if (!context.hasPermission(PermissionCatalog.PLATFORM_RECONCILIATION_READ)) {
            return;
        }
        var tx = context.tx();
        var reconCounts = tx.countByState(Reconciliation.class, null);
        if (reconCounts.getOrDefault("", 0L) > 0L) {
            context.result().put(
                    "reconciliationMismatches",
                    countLegacyAwareReconciliationMismatches(tx, context.windowStart(), context.now()));
            return;
        }
        if (stateCount(reconCounts, ReconciliationStatus.MISMATCH_DETECTED) == 0L) {
            context.result().put("reconciliationMismatches", 0L);
            return;
        }
        var openByScope = latestInWindowMismatches(tx, context.windowStart(), context.now());
        if (!openByScope.isEmpty() && stateCount(reconCounts, ReconciliationStatus.MATCHED) > 0L) {
            removeResolvedMismatches(tx, openByScope, context.windowStart(), context.now());
        }
        context.result().put("reconciliationMismatches", (long) openByScope.size());
    }

    private static void populatePlatformMerchantMetrics(DashboardContext context) {
        if (!context.hasPermission(PermissionCatalog.PLATFORM_MERCHANT_REVIEW)) {
            return;
        }
        var merchantCounts = context.tx().countByState(Merchant.class, null);
        var result = context.result();
        result.put("pendingMerchantReviews", stateCount(merchantCounts, MerchantState.APPLIED));
        result.put("activeMerchants", stateCount(merchantCounts, MerchantState.ACTIVE));
        result.put("suspendedMerchants", stateCount(merchantCounts, MerchantState.SUSPENDED));
    }

    private static void populatePlatformCatalogMetrics(DashboardContext context) {
        boolean clearance = context.hasPermission(PermissionCatalog.PLATFORM_CLEARANCE_REVIEW)
                || context.hasPermission(PermissionCatalog.PLATFORM_CATALOG_MANAGE);
        boolean wholesale = context.hasPermission(PermissionCatalog.PLATFORM_WHOLESALE_REVIEW)
                || context.hasPermission(PermissionCatalog.PLATFORM_CATALOG_MANAGE);
        if (!clearance && !wholesale) {
            return;
        }
        var projected = context.tx().summarizeCatalogDashboard(null, context.now());
        if (projected.isPresent()) {
            applyProjectedPlatformCatalogMetrics(context, projected.get(), clearance, wholesale);
            return;
        }
        var listings = scanAll(context.tx(), Listing.class, null, null).stream()
                .filter(row -> row.sceneEnum() == MarketScene.CLEARANCE ? clearance : wholesale)
                .toList();
        var clearanceLots = clearance ? clearanceLotsById(context.tx(), listings) : Map.<String, ClearanceLot>of();
        var result = context.result();
        result.put("pendingListingReviews", listingCount(listings, ListingState.PENDING_REVIEW));
        result.put("suspendedListings", listingCount(listings, ListingState.SUSPENDED));
        if (clearance) {
            listingMetrics(context, listings, clearanceLots, MarketScene.CLEARANCE,
                    "pendingClearanceReviews", "publishedClearanceListings");
        }
        if (wholesale) {
            listingMetrics(context, listings, Map.of(), MarketScene.WHOLESALE,
                    "pendingWholesaleReviews", "publishedWholesaleListings");
        }
    }

    private static void applyProjectedPlatformCatalogMetrics(
            DashboardContext context,
            ReadRepository.CatalogDashboardSummary summary,
            boolean clearance,
            boolean wholesale) {
        long pendingReviews = Math.addExact(
                clearance ? summary.pendingClearance() : 0L,
                wholesale ? summary.pendingWholesale() : 0L);
        long suspendedListings = Math.addExact(
                clearance ? summary.suspendedClearance() : 0L,
                wholesale ? summary.suspendedWholesale() : 0L);
        var result = context.result();
        result.put("pendingListingReviews", pendingReviews);
        result.put("suspendedListings", suspendedListings);
        if (clearance) {
            result.put("pendingClearanceReviews", summary.pendingClearance());
            result.put("publishedClearanceListings", summary.publishedClearance());
        }
        if (wholesale) {
            result.put("pendingWholesaleReviews", summary.pendingWholesale());
            result.put("publishedWholesaleListings", summary.publishedWholesale());
        }
    }

    private static void populatePlatformAfterSalesMetrics(DashboardContext context) {
        if (!context.hasPermission(PermissionCatalog.PLATFORM_AFTERSALES_DECIDE)) {
            return;
        }
        context.result().put(
                "disputedAfterSales",
                stateCount(context.tx().countByState(AfterSalesCase.class, null), AfterSalesState.DISPUTED));
    }

    private static void populateMerchantCatalogAndInventoryMetrics(DashboardContext context) {
        boolean catalogAccess = context.hasAnyPermission(MERCHANT_CATALOG_PERMISSIONS);
        boolean inventoryAccess = context.hasAnyPermission(MERCHANT_INVENTORY_PERMISSIONS);
        if (!catalogAccess && !inventoryAccess) {
            return;
        }
        var summary = context.tx().summarizeCatalogDashboard(context.merchantId(), context.now()).orElse(null);
        if (catalogAccess) {
            populateMerchantCatalogMetrics(context, summary);
        }
        if (inventoryAccess) {
            populateMerchantInventoryMetrics(context, summary);
        }
    }

    private static void populateMerchantCatalogMetrics(
            DashboardContext context,
            ReadRepository.CatalogDashboardSummary summary) {
        var result = context.result();
        if (summary != null) {
            result.put(
                    "publishedListings",
                    Math.addExact(summary.publishedClearance(), summary.publishedWholesale()));
            result.put(
                    "pendingListings",
                    Math.addExact(summary.pendingClearance(), summary.pendingWholesale()));
            return;
        }
        var listings = scanAll(context.tx(), Listing.class, context.merchantId(), null);
        var clearanceLots = clearanceLotsById(context.tx(), listings);
        result.put("publishedListings", activePublishedCount(listings, clearanceLots, context.now()));
        result.put("pendingListings", listingCount(listings, ListingState.PENDING_REVIEW));
    }

    private static void populateMerchantInventoryMetrics(
            DashboardContext context,
            ReadRepository.CatalogDashboardSummary summary) {
        if (summary != null && summary.lowStockItems() != null) {
            context.result().put("lowStockItems", summary.lowStockItems());
            return;
        }
        long lowStockItems = scanAll(context.tx(), InventoryItem.class, context.merchantId(), null).stream()
                .filter(item -> item.available() <= 5)
                .count();
        context.result().put("lowStockItems", lowStockItems);
    }

    private static void populateMerchantQuoteAndAppointmentMetrics(DashboardContext context) {
        if (!context.hasAnyPermission(MERCHANT_QUOTE_PERMISSIONS)) {
            return;
        }
        var tx = context.tx();
        long pendingQuotes = tx.countActionablePendingQuotes(context.merchantId(), context.now())
                .orElseGet(() -> {
                    var requestedQuotes = scanAll(
                            tx, Quotation.class, context.merchantId(), QuotationState.REQUESTED.name());
                    return actionablePendingQuoteCount(tx, requestedQuotes, context.now());
                });
        var result = context.result();
        result.put("pendingQuotes", pendingQuotes);
        result.put(
                "pendingAppointments",
                stateCount(tx.countByState(Appointment.class, context.merchantId()), AppointmentState.REQUESTED));
    }

    private static void populateMerchantAfterSalesMetrics(DashboardContext context) {
        if (!context.hasAnyPermission(MERCHANT_AFTERSALES_PERMISSIONS)) {
            return;
        }
        var afterSalesCounts = context.tx().countByState(AfterSalesCase.class, context.merchantId());
        context.result().put("pendingAfterSales",
                stateCount(afterSalesCounts, AfterSalesState.APPLIED)
                        + stateCount(afterSalesCounts, AfterSalesState.APPROVED)
                        + stateCount(afterSalesCounts, AfterSalesState.RETURN_IN_TRANSIT));
    }

    private record DashboardContext(
            ReadRepository tx,
            boolean platform,
            String merchantId,
            Instant windowStart,
            Instant now,
            Set<String> permissions,
            Map<String, Object> result,
            Map<String, String> definitions) {
        boolean hasPermission(String permission) {
            return permissions.contains(permission);
        }

        boolean hasAnyPermission(Set<String> candidates) {
            return !Collections.disjoint(permissions, candidates);
        }
    }

    private record TradePermissions(
            boolean finance,
            boolean verify,
            boolean orderReader,
            boolean merchantShip) {
        boolean hasAnyAccess() {
            return finance || orderReader || verify || merchantShip;
        }

        boolean needsOrderMetrics() {
            return orderReader || finance;
        }

        boolean needsPlatformExceptionMetrics(boolean platform) {
            return platform && (verify || finance);
        }

        boolean needsPlatformFinanceQueues(boolean platform) {
            return platform && (finance || verify);
        }

        boolean needsMerchantPendingShipments(boolean platform) {
            return !platform && (orderReader || merchantShip);
        }

        boolean needsOrderSummary(boolean platform) {
            return needsOrderMetrics() || (platform && verify);
        }
    }

    private record FinancialTotals(
            long paidOrders,
            long paidGmvCents,
            Map<String, Map<String, Long>> paidByDay,
            long confirmedPaymentCents,
            long netPaidCents,
            long refundedCents) {}

    private record StatementScope(String merchant, Instant start, Instant end, String channel, String payee,
            String legacySource) {}

    private static long countLegacyAwareReconciliationMismatches(
            ReadRepository tx,
            Instant start,
            Instant now) {
        var allReports = scanAll(tx, Reconciliation.class, null, null);
        var openByScope = new HashMap<StatementScope, Instant>();
        for (var report : allReports) {
            if (report.statusEnum() == ReconciliationStatus.MISMATCH_DETECTED
                    && inWindow(report.createdAt(), start, now)) {
                openByScope.merge(
                        statementScopeOf(report),
                        report.createdAt(),
                        (first, second) -> second.isAfter(first) ? second : first);
            }
        }
        for (var report : allReports) {
            if (report.statusEnum() == ReconciliationStatus.MATCHED
                    && inWindow(report.createdAt(), start, now)) {
                var scope = statementScopeOf(report);
                Instant mismatchAt = openByScope.get(scope);
                if (mismatchAt != null && report.createdAt().isAfter(mismatchAt)) {
                    openByScope.remove(scope);
                }
            }
        }
        return openByScope.size();
    }

    private static Map<StatementScope, Instant> latestInWindowMismatches(
            ReadRepository tx,
            Instant start,
            Instant now) {
        var openByScope = new HashMap<StatementScope, Instant>();
        var mismatches = scanAll(tx, Reconciliation.class, null, ReconciliationStatus.MISMATCH_DETECTED.name());
        for (var report : mismatches) {
            if (!inWindow(report.createdAt(), start, now)) {
                continue;
            }
            // Random report IDs carry no chronology. At identical times keep an unresolved mismatch.
            openByScope.merge(
                    statementScopeOf(report),
                    report.createdAt(),
                    (first, second) -> second.isAfter(first) ? second : first);
        }
        return openByScope;
    }

    private static void removeResolvedMismatches(
            ReadRepository tx,
            Map<StatementScope, Instant> openByScope,
            Instant start,
            Instant now) {
        List<Reconciliation> matchedReports = loadCandidateMatchedReports(tx, openByScope);
        for (var matched : matchedReports) {
            if (!inWindow(matched.createdAt(), start, now)) {
                continue;
            }
            var scope = statementScopeOf(matched);
            Instant mismatchAt = openByScope.get(scope);
            if (mismatchAt != null && matched.createdAt().isAfter(mismatchAt)) {
                openByScope.remove(scope);
            }
        }
    }

    private static List<Reconciliation> loadCandidateMatchedReports(
            ReadRepository tx,
            Map<StatementScope, Instant> openByScope) {
        var merchantIds = new LinkedHashSet<String>();
        for (var scope : openByScope.keySet()) {
            if (scope.merchant() == null || scope.merchant().isBlank()) {
                return scanAll(tx, Reconciliation.class, null, ReconciliationStatus.MATCHED.name());
            }
            merchantIds.add(scope.merchant());
        }
        if (merchantIds.size() > 5) {
            return scanAll(tx, Reconciliation.class, null, ReconciliationStatus.MATCHED.name());
        }
        var matched = new ArrayList<Reconciliation>();
        for (String merchantId : merchantIds) {
            matched.addAll(scanAll(tx, Reconciliation.class, merchantId, ReconciliationStatus.MATCHED.name()));
        }
        return matched;
    }

    private static StatementScope statementScopeOf(Reconciliation report) {
        String legacySource = report.periodStart() == null ? report.sourceReference() : null;
        if (report.periodStart() == null && (legacySource == null || legacySource.isBlank())) {
            legacySource = report.id();
        }
        return new StatementScope(
                report.merchantId(),
                report.periodStart(),
                report.periodEnd(),
                report.channel(),
                report.payeeRef(),
                legacySource);
    }

    private static boolean inWindow(Instant fact, Instant start, Instant now) {
        return fact != null && !fact.isBefore(start) && !fact.isAfter(now);
    }

    private static long stateCount(Map<String, Long> counts, Enum<?> state) {
        return counts.getOrDefault(state.name(), 0L);
    }

    private static long listingCount(List<Listing> listings, ListingState state) {
        return listings.stream().filter(row -> row.stateEnum() == state).count();
    }

    private static Map<String, ClearanceLot> clearanceLotsById(ReadRepository tx, List<Listing> listings) {
        var ids = listings.stream()
                .filter(row -> row.sceneEnum() == MarketScene.CLEARANCE && row.isPublished())
                .map(Listing::targetId)
                .distinct()
                .toList();
        return ids.isEmpty() ? Map.of() : tx.findAll(ClearanceLot.class, ids);
    }

    private static long activePublishedCount(List<Listing> listings, Map<String, ClearanceLot> clearanceLots,
            Instant now) {
        return listings.stream().filter(row -> {
            if (!row.isPublished()) {
                return false;
            }
            if (row.sceneEnum() != MarketScene.CLEARANCE) {
                return true;
            }
            var lot = clearanceLots.get(row.targetId());
            return lot == null || !lot.isExpired(now);
        }).count();
    }

    private static long actionablePendingQuoteCount(ReadRepository tx, List<Quotation> quotes, Instant now) {
        if (quotes.isEmpty()) {
            return 0L;
        }
        var lotIds = quotes.stream().map(Quotation::lotId).distinct().toList();
        var lots = tx.findAll(ClearanceLot.class, lotIds);
        var listings = tx.findAll(Listing.class, lotIds);
        return quotes.stream().filter(quote -> {
            var lot = lots.get(quote.lotId());
            var listing = listings.get(quote.lotId());
            return quote.validity(
                    lot != null,
                    lot != null ? lot.version() : -1L,
                    lot != null ? lot.expiresAt() : null,
                    listing != null && listing.isPublished(),
                    now).actionable();
        }).count();
    }

    private static void listingMetrics(
            DashboardContext context,
            List<Listing> listings,
            Map<String, ClearanceLot> clearanceLots,
            MarketScene scene,
            String pendingKey,
            String publishedKey) {
        var scoped = listings.stream().filter(row -> row.sceneEnum() == scene).toList();
        var result = context.result();
        result.put(pendingKey, listingCount(scoped, ListingState.PENDING_REVIEW));
        result.put(publishedKey, activePublishedCount(scoped, clearanceLots, context.now()));
    }

    private static void applyProjectedFinancialMetrics(
            DashboardContext context,
            ReadRepository.TradeDashboardSummary summary) {
        var daily = new TreeMap<String, Map<String, Long>>();
        summary.paidByDay().forEach((day, total) -> {
            var entry = new TreeMap<String, Long>();
            entry.put("paidOrders", total.paidOrders());
            entry.put("paidGmvCents", total.paidGmvCents());
            daily.put(day, entry);
        });
        putFinancialMetrics(
                context,
                new FinancialTotals(
                        summary.paidOrders(),
                        summary.paidGmvCents(),
                        daily,
                        summary.confirmedPaymentCents(),
                        summary.netPaidCents(),
                        summary.refundedCents()));
    }

    private static void applyFallbackFinancialMetrics(
            DashboardContext context,
            List<TradeOrder> orders,
            List<RefundOrder> refunds) {
        var accepted = new HashMap<String, TradeOrder>();
        for (var order : orders) {
            if (order.isPaid()) {
                accepted.put(order.id(), order);
            }
        }
        long paidCount = 0;
        long paidAmount = 0;
        long confirmedAmount = 0;
        var daily = new TreeMap<String, Map<String, Long>>();
        for (var payment : scanAll(
                context.tx(), PaymentOrder.class, context.merchantId(), PaymentOrderState.SUCCEEDED.name())) {
            if (!inWindow(payment.paidAt(), context.windowStart(), context.now())) {
                continue;
            }
            confirmedAmount = Math.addExact(confirmedAmount, payment.amountCents());
            var order = accepted.get(payment.orderId());
            if (order == null || !order.merchantId().equals(payment.merchantId())) {
                continue;
            }
            paidCount++;
            paidAmount = Math.addExact(paidAmount, payment.amountCents());
            String day = payment.paidAt().atZone(REPORT_ZONE).toLocalDate().toString();
            var totals = daily.computeIfAbsent(day, ignored -> new TreeMap<>());
            totals.merge("paidOrders", 1L, Math::addExact);
            totals.merge("paidGmvCents", payment.amountCents(), Math::addExact);
        }
        long refundedAmount = 0;
        long netPaid = paidAmount;
        for (var refund : refunds) {
            if (!refund.isSucceeded()) {
                continue;
            }
            Instant effectiveTime = refund.providerRefundedAt() != null
                    ? refund.providerRefundedAt()
                    : refund.confirmedAt();
            if (!inWindow(effectiveTime, context.windowStart(), context.now())) {
                continue;
            }
            refundedAmount = Math.addExact(refundedAmount, refund.amountCents());
            var order = accepted.get(refund.orderId());
            if (order != null && order.merchantId().equals(refund.merchantId())) {
                netPaid = Math.subtractExact(netPaid, refund.amountCents());
            }
        }
        putFinancialMetrics(
                context,
                new FinancialTotals(paidCount, paidAmount, daily, confirmedAmount, netPaid, refundedAmount));
    }

    private static void putFinancialMetrics(DashboardContext context, FinancialTotals totals) {
        var result = context.result();
        var definitions = context.definitions();
        result.put("paidOrders", totals.paidOrders());
        result.put("paidGmvCents", totals.paidGmvCents());
        result.put("paidByDay", totals.paidByDay());
        if (context.merchantId() == null) {
            result.put("confirmedPaymentCents", totals.confirmedPaymentCents());
            definitions.put("confirmedPaymentCents", "按渠道到账时间累计全部成功收款金额（分），含异常迟到款");
        }
        result.put("netPaidCents", totals.netPaidCents());
        definitions.put("netPaidCents", "窗口内正常成交实收减去窗口内正常成交订单成功退款（分）");
        result.put("refundedCents", totals.refundedCents());
        definitions.put("paidOrders", "窗口内正常成交且到账的支付笔数");
        definitions.put("paidGmvCents", "按到账时间累计正常成交实收金额（分），不含异常迟到款");
        definitions.put("refundedCents", "按外部退款发生时间累计成功退款金额（分）");
    }

    private static <T extends Aggregate> List<T> scanAll(
            ReadRepository tx,
            Class<T> type,
            String merchantId,
            String state) {
        var all = new ArrayList<T>();
        String cursor = null;
        do {
            var page = tx.query(type, new Repository.Query(null, merchantId, state, cursor, 200));
            all.addAll(page);
            cursor = page.size() == 200 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return all;
    }
}
