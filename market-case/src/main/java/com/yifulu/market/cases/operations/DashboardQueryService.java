package com.yifulu.market.cases.operations;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.identity.ReadAccessPolicy;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceRequestState;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.operations.model.valobj.ReconciliationStatus;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.payment.model.valobj.PaymentVoucherState;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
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
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 平台、商家与买家个人中心看板的只读聚合（纯 CQRS 读投影路径，严禁静默回退全表内存扫描）。 */
@Service
@Transactional(readOnly = true)
public class DashboardQueryService {
    private static final Set<String> DASHBOARD_SCOPES = Set.of("platform", "merchant", "buyer");
    private static final Set<String> MERCHANT_CATALOG_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_INVENTORY_READ,
            PermissionCatalog.MERCHANT_CLEARANCE_CREATE,
            PermissionCatalog.MERCHANT_CLEARANCE_EDIT,
            PermissionCatalog.MERCHANT_WHOLESALE_CREATE,
            PermissionCatalog.MERCHANT_WHOLESALE_EDIT);
    private static final Set<String> MERCHANT_INVENTORY_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_INVENTORY_READ,
            PermissionCatalog.MERCHANT_INVENTORY_ADJUST);
    private static final Set<String> MERCHANT_ORDER_SHIP_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_ORDER_SHIP,
            PermissionCatalog.MERCHANT_PICKUP_VERIFY);
    private static final Set<String> MERCHANT_QUOTE_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_QUOTE_READ,
            PermissionCatalog.MERCHANT_QUOTE_REPLY);
    private static final Set<String> MERCHANT_APPOINTMENT_PERMISSIONS = ReadAccessPolicy.MERCHANT_APPOINTMENT_READ_PERMISSIONS;
    private static final Set<String> MERCHANT_AFTERSALES_PERMISSIONS = ReadAccessPolicy.MERCHANT_AFTERSALES_READ_PERMISSIONS;

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;

    public DashboardQueryService(CaseSupport support) {
        this(support, support);
    }

    @Autowired
    public DashboardQueryService(ActorAuthorization authorization, ReadOnlyCaseRuntime runtime) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    /**
     * 按调用者实时持有的平台/商家细粒度权限动态裁剪指标键（未授权财务或订单维度键必须物理缺席而非置 null），故保留有序 Map 而非固定字段 Record。
     */
    public Map<String, Object> dashboard(Actor actor, String scope, String merchantId, String window) {
        return runtime.readOnly(tx -> {
            authorization.user(tx, actor);
            String selectedScope = scope == null || scope.isBlank() ? "platform" : scope;
            require(DASHBOARD_SCOPES.contains(selectedScope), OperationsErrorCode.INVALID_DASHBOARD_SCOPE);
            String selectedWindow = window == null || window.isBlank() ? "7d" : window;
            Instant now = runtime.now();
            Instant windowStart = resolveWindowStart(selectedWindow, now);
            if ("buyer".equals(selectedScope)) {
                return buildBuyerDashboard(tx, actor, selectedWindow, windowStart, now);
            }
            var context = initializeDashboardContext(tx, actor, selectedScope, merchantId, selectedWindow, windowStart,
                    now);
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

    private static Map<String, Object> buildBuyerDashboard(
            ReadRepository tx,
            Actor actor,
            String selectedWindow,
            Instant windowStart,
            Instant now) {
        var summary = tx.summarizeBuyerDashboard(actor.userId(), windowStart, now)
                .orElseThrow(() -> new IllegalStateException(
                        "ReadRepository.summarizeBuyerDashboard projection is unavailable"));
        var result = new LinkedHashMap<String, Object>();
        result.put("scope", "buyer");
        result.put("merchantId", "");
        result.put("window", selectedWindow);
        result.put("windowStart", windowStart);
        result.put("generatedAt", now);
        var definitions = new LinkedHashMap<String, String>();
        definitions.put("ordersCreated", "窗口内创建的订单笔数");
        result.put("metricDefinitions", definitions);
        result.put("ordersCreated", summary.ordersCreated());
        result.put("ordersByState", new TreeMap<>(summary.ordersByState()));
        result.put("pendingQuotes", summary.pendingQuotes());
        result.put("pendingAppointments", summary.pendingAppointments());
        result.put("pendingAfterSales", summary.pendingAfterSales());
        result.put("pendingPay", summary.pendingPay());
        result.put("pendingReceive", summary.pendingReceive());
        result.put("pendingPickup", summary.pendingPickup());
        result.put("invoiceCount", summary.invoiceCount());
        return result;
    }

    private DashboardContext initializeDashboardContext(
            ReadRepository tx,
            Actor actor,
            String selectedScope,
            String merchantId,
            String selectedWindow,
            Instant windowStart,
            Instant now) {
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
        boolean wholesaleEnabled = runtime.settings().isSceneEnabled(MarketScene.WHOLESALE);
        boolean clearanceEnabled = runtime.settings().isSceneEnabled(MarketScene.CLEARANCE);
        return new DashboardContext(
                tx, platform, merchant, windowStart, now, permissions, result, definitions,
                wholesaleEnabled, clearanceEnabled);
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
        var summary = context.tx().summarizeTradeDashboard(
                context.merchantId(),
                context.windowStart(),
                context.now(),
                access.needsOrderSummary(context.platform()),
                access.needsMerchantPendingShipments(context.platform()),
                access.finance())
                .orElseThrow(() -> new IllegalStateException(
                        "ReadRepository.summarizeTradeDashboard projection is unavailable"));
        long exceptionalOrders = applyProjectedTradeMetrics(context, access, summary);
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
        boolean merchantShip = context.hasAnyPermission(MERCHANT_ORDER_SHIP_PERMISSIONS);
        return new TradePermissions(finance, verify, orderReader, merchantShip);
    }

    private static long applyProjectedTradeMetrics(
            DashboardContext context,
            TradePermissions access,
            ReadRepository.TradeDashboardSummary summary) {
        var result = context.result();
        if (access.needsOrderMetrics()) {
            result.put("ordersCreated", summary.ordersCreated());
            result.put(
                    "pendingPaymentOrders",
                    Math.addExact(
                            Math.addExact(
                                    stateCount(summary.ordersByState(), TradeOrderState.PENDING_PAYMENT),
                                    stateCount(summary.ordersByState(), TradeOrderState.AWAITING_FREIGHT_QUOTE)),
                            stateCount(summary.ordersByState(), TradeOrderState.AWAITING_FREIGHT_CONFIRM)));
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
        var voucherCounts = tx.countByState(PaymentVoucher.class, null);
        result.put(
                "pendingBankVouchers",
                Math.addExact(
                        stateCount(voucherCounts, PaymentVoucherState.SUBMITTED),
                        stateCount(voucherCounts, PaymentVoucherState.PRE_VERIFIED)));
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
        long requested = countPlatformSelfOperatedInvoices(tx, invoiceCounts, InvoiceRequestState.REQUESTED);
        long redFlushRequired = countPlatformSelfOperatedInvoices(
                tx, invoiceCounts, InvoiceRequestState.RED_FLUSH_REQUIRED);
        long pendingVerification = countPlatformSelfOperatedInvoices(
                tx, invoiceCounts, InvoiceRequestState.RED_FLUSH_PENDING_VERIFICATION);
        long pendingInvoices = Math.addExact(Math.addExact(requested, redFlushRequired), pendingVerification);
        if (stateCount(invoiceCounts, InvoiceRequestState.RED_FLUSHED) > 0L) {
            long unverifiedLegacyRedFlushes = scanAll(
                    tx, InvoiceRequest.class, null, InvoiceRequestState.RED_FLUSHED.name())
                    .stream()
                    .filter(invoice -> !invoice.isMerchantDirect() && invoice.requiresRedAmountVerification())
                    .count();
            pendingVerification = Math.addExact(pendingVerification, unverifiedLegacyRedFlushes);
            pendingInvoices = Math.addExact(pendingInvoices, unverifiedLegacyRedFlushes);
        }
        context.result().put("pendingInvoices", pendingInvoices);
        context.result().put("pendingRedFlushVerifications", pendingVerification);
    }

    private static long countPlatformSelfOperatedInvoices(
            ReadRepository tx,
            Map<String, Long> invoiceCounts,
            InvoiceRequestState state) {
        if (stateCount(invoiceCounts, state) == 0L) {
            return 0L;
        }
        return scanAll(tx, InvoiceRequest.class, null, state.name())
                .stream()
                .filter(invoice -> !invoice.isMerchantDirect())
                .count();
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
                    countLegacyAwareReconciliationMismatches(tx));
            return;
        }
        if (stateCount(reconCounts, ReconciliationStatus.MISMATCH_DETECTED) == 0L) {
            context.result().put("reconciliationMismatches", 0L);
            return;
        }
        var openByScope = latestUnresolvedMismatches(tx);
        if (!openByScope.isEmpty() && stateCount(reconCounts, ReconciliationStatus.MATCHED) > 0L) {
            removeResolvedMismatches(tx, openByScope);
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
        boolean clearance = context.clearanceEnabled()
                && (context.hasPermission(PermissionCatalog.PLATFORM_CLEARANCE_REVIEW)
                        || context.hasPermission(PermissionCatalog.PLATFORM_CATALOG_MANAGE));
        boolean wholesale = context.wholesaleEnabled()
                && (context.hasPermission(PermissionCatalog.PLATFORM_WHOLESALE_REVIEW)
                        || context.hasPermission(PermissionCatalog.PLATFORM_CATALOG_MANAGE));
        if (!clearance && !wholesale) {
            return;
        }
        var summary = context.tx().summarizeCatalogDashboard(null, context.now())
                .orElseThrow(() -> new IllegalStateException(
                        "ReadRepository.summarizeCatalogDashboard projection is unavailable"));
        applyProjectedPlatformCatalogMetrics(context, summary, clearance, wholesale);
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
        var publishedByCategory = new java.util.TreeMap<String, Long>();
        if (clearance) {
            summary.publishedClearanceByCategory().forEach(
                    (code, count) -> publishedByCategory.merge(code, count, Math::addExact));
        }
        if (wholesale) {
            summary.publishedWholesaleByCategory().forEach(
                    (code, count) -> publishedByCategory.merge(code, count, Math::addExact));
        }
        var result = context.result();
        result.put("pendingListingReviews", pendingReviews);
        result.put("suspendedListings", suspendedListings);
        result.put("publishedByCategory", Map.copyOf(publishedByCategory));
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
        var summary = context.tx().summarizeCatalogDashboard(context.merchantId(), context.now())
                .orElseThrow(() -> new IllegalStateException(
                        "ReadRepository.summarizeCatalogDashboard projection is unavailable"));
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
        result.put(
                "publishedListings",
                Math.addExact(
                        context.clearanceEnabled() ? summary.publishedClearance() : 0L,
                        context.wholesaleEnabled() ? summary.publishedWholesale() : 0L));
        result.put(
                "pendingListings",
                Math.addExact(
                        context.clearanceEnabled() ? summary.pendingClearance() : 0L,
                        context.wholesaleEnabled() ? summary.pendingWholesale() : 0L));
    }

    private static void populateMerchantInventoryMetrics(
            DashboardContext context,
            ReadRepository.CatalogDashboardSummary summary) {
        if (summary.lowStockWholesale() == null || summary.lowStockClearance() == null) {
            throw new IllegalStateException("CatalogDashboardSummary.lowStockItems projection is unavailable");
        }
        long lowStockItems = Math.addExact(
                context.wholesaleEnabled() ? summary.lowStockWholesale() : 0L,
                context.clearanceEnabled() ? summary.lowStockClearance() : 0L);
        context.result().put("lowStockItems", lowStockItems);
    }

    private static void populateMerchantQuoteAndAppointmentMetrics(DashboardContext context) {
        boolean quoteAccess = context.hasAnyPermission(MERCHANT_QUOTE_PERMISSIONS);
        boolean appointmentAccess = context.hasAnyPermission(MERCHANT_APPOINTMENT_PERMISSIONS);
        if (!quoteAccess && !appointmentAccess) {
            return;
        }
        var tx = context.tx();
        var result = context.result();
        if (quoteAccess) {
            long pendingQuotes = tx.countActionablePendingQuotes(context.merchantId(), context.now())
                    .orElseThrow(() -> new IllegalStateException(
                            "ReadRepository.countActionablePendingQuotes projection is unavailable"));
            result.put("pendingQuotes", pendingQuotes);
        }
        if (appointmentAccess) {
            long pendingAppointments = tx.countActionablePendingAppointments(context.merchantId(), context.now())
                    .orElseThrow(() -> new IllegalStateException(
                            "ReadRepository.countActionablePendingAppointments projection is unavailable"));
            result.put("pendingAppointments", pendingAppointments);
        }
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
            Map<String, String> definitions,
            boolean wholesaleEnabled,
            boolean clearanceEnabled) {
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

    private static long countLegacyAwareReconciliationMismatches(ReadRepository tx) {
        var allReports = scanAll(tx, Reconciliation.class, null, null);
        var openByScope = new HashMap<StatementScope, Instant>();
        for (var report : allReports) {
            if (report.statusEnum() == ReconciliationStatus.MISMATCH_DETECTED
                    && report.createdAt() != null) {
                openByScope.merge(
                        statementScopeOf(report),
                        report.createdAt(),
                        (first, second) -> second.isAfter(first) ? second : first);
            }
        }
        for (var report : allReports) {
            if (report.statusEnum() == ReconciliationStatus.MATCHED
                    && report.createdAt() != null) {
                var scope = statementScopeOf(report);
                Instant mismatchAt = openByScope.get(scope);
                if (mismatchAt != null && report.createdAt().isAfter(mismatchAt)) {
                    openByScope.remove(scope);
                }
            }
        }
        return openByScope.size();
    }

    private static Map<StatementScope, Instant> latestUnresolvedMismatches(ReadRepository tx) {
        var openByScope = new HashMap<StatementScope, Instant>();
        var mismatches = scanAll(tx, Reconciliation.class, null, ReconciliationStatus.MISMATCH_DETECTED.name());
        for (var report : mismatches) {
            if (report.createdAt() == null) {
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
            Map<StatementScope, Instant> openByScope) {
        List<Reconciliation> matchedReports = loadCandidateMatchedReports(tx, openByScope);
        for (var matched : matchedReports) {
            if (matched.createdAt() == null) {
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

    private static long stateCount(Map<String, Long> counts, Enum<?> state) {
        return counts.getOrDefault(state.name(), 0L);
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
