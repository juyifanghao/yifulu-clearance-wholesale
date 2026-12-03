package com.yifulu.market.cases;

import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import java.time.Instant;
import java.time.ZoneId;
import static com.yifulu.market.types.BusinessException.require;

/** 平台和商家经营看板的只读聚合。 */
public final class DashboardQueryService {
    private static final ZoneId REPORT_ZONE = ZoneId.of("Asia/Shanghai");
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
            authorization.user(tx, actor);
            String selectedScope = scope == null || scope.isBlank() ? "platform" : scope;
            require(Set.of("platform", "merchant").contains(selectedScope),
                    OperationsErrorCode.INVALID_DASHBOARD_SCOPE);
            String selectedWindow = window == null || window.isBlank() ? "7d" : window;
            Instant now = runtime.now();
            Instant windowStart = switch (selectedWindow) {
                case "24h" -> now.minusSeconds(86400);
                case "7d" -> now.minusSeconds(7L * 86400);
                case "30d" -> now.minusSeconds(30L * 86400);
                case "all" -> Instant.EPOCH;
                default -> throw new BusinessException(OperationsErrorCode.INVALID_DASHBOARD_WINDOW);
            };
            boolean platform = selectedScope.equals("platform");
            String merchant = platform ? null : Checks.text(merchantId, "MERCHANT", 80);
            var permissions = platform
                    ? authorization.platformPermissions(tx, actor)
                    : authorization.merchantPermissions(tx, actor, merchant);
            require(!permissions.isEmpty(), CommonErrorCode.FORBIDDEN);
            boolean finance = platform
                    ? permissions.contains(PermissionCatalog.PLATFORM_RECONCILIATION_READ)
                    : permissions.contains(PermissionCatalog.MERCHANT_ORDER_READ);
            boolean verify = permissions.contains(PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
            boolean orderReader = permissions
                    .contains(platform ? PermissionCatalog.PLATFORM_ORDER_READ : PermissionCatalog.MERCHANT_ORDER_READ);
            var result = new LinkedHashMap<String, Object>();
            result.put("scope", selectedScope);
            result.put("merchantId", platform ? "" : merchant);
            result.put("window", selectedWindow);
            result.put("windowStart", windowStart);
            result.put("generatedAt", now);
            var definitions = new LinkedHashMap<String, String>();
            result.put("metricDefinitions", definitions);
            if (finance || orderReader || verify || permissions.contains(PermissionCatalog.MERCHANT_ORDER_SHIP)) {
                boolean needAllOrders = orderReader || finance;
                boolean needMerchantPendingShipments = !platform
                        && (orderReader || permissions.contains(PermissionCatalog.MERCHANT_ORDER_SHIP));
                boolean needOrderSummary = needAllOrders || (platform && verify);
                var projectedTrade = tx.summarizeTradeDashboard(
                        merchant,
                        windowStart,
                        now,
                        needOrderSummary,
                        needMerchantPendingShipments,
                        finance);
                long exceptionalOrders = 0L;
                if (projectedTrade.isPresent()) {
                    var summary = projectedTrade.get();
                    if (orderReader || finance) {
                        result.put("ordersCreated", summary.ordersCreated());
                        result.put("pendingPaymentOrders",
                                summary.ordersByState().getOrDefault("PENDING_PAYMENT", 0L));
                        if (!platform) {
                            result.put("ordersByState", new TreeMap<>(summary.ordersByState()));
                        }
                        definitions.put("ordersCreated", "窗口内创建的订单笔数");
                    }
                    if (platform && (verify || finance)) {
                        long closingOrders = summary.ordersByState().getOrDefault("CLOSING", 0L);
                        exceptionalOrders = summary.ordersByState().getOrDefault("PAYMENT_EXCEPTION", 0L);
                        result.put("closingOrders", closingOrders);
                        result.put("paymentExceptions", exceptionalOrders);
                    }
                    if (needMerchantPendingShipments) {
                        result.put("pendingShipments", summary.pendingShipments());
                    }
                    if (finance) {
                        applyProjectedFinancialMetrics(merchant, summary, result, definitions);
                    }
                } else {
                    List<TradeOrder> orders = needAllOrders
                            ? scanAll(tx, TradeOrder.class, merchant, null)
                            : (needMerchantPendingShipments
                                    ? scanAll(tx, TradeOrder.class, merchant, "ACTIVE")
                                    : List.of());
                    Map<String, Long> orderStateCounts = !needAllOrders && platform && verify
                            ? tx.countByState(TradeOrder.class, null)
                            : Map.of();
                    if (orderReader || finance) {
                        result.put("ordersCreated",
                                orders.stream().filter(order -> inWindow(order.createdAt(), windowStart, now)).count());
                        result.put("pendingPaymentOrders",
                                orders.stream().filter(order -> order.stateEnum() == TradeOrderState.PENDING_PAYMENT)
                                        .count());
                        if (!platform) {
                            var orderStates = new TreeMap<String, Long>();
                            orders.forEach(order -> orderStates.merge(order.state(), 1L, Long::sum));
                            result.put("ordersByState", orderStates);
                        }
                        definitions.put("ordersCreated", "窗口内创建的订单笔数");
                    }
                    if (platform && (verify || finance)) {
                        long closingOrders = needAllOrders
                                ? orders.stream().filter(order -> order.stateEnum() == TradeOrderState.CLOSING).count()
                                : orderStateCounts.getOrDefault("CLOSING", 0L);
                        exceptionalOrders = needAllOrders
                                ? orders.stream().filter(order -> order.stateEnum().isPaymentException()).count()
                                : orderStateCounts.getOrDefault("PAYMENT_EXCEPTION", 0L);
                        result.put("closingOrders", closingOrders);
                        result.put("paymentExceptions", exceptionalOrders);
                    }
                    if (needMerchantPendingShipments) {
                        result.put("pendingShipments", orders.stream().filter(order -> order.stateEnum().isActive()
                                && order.refundBudget().held() == 0
                                && order.lines().stream().anyMatch(line -> order.shippableQuantity(line.lineId()) > 0))
                                .count());
                    }
                    if (finance) {
                        var succeededRefunds = scanAll(tx, RefundOrder.class, merchant, "SUCCEEDED");
                        financialMetrics(tx, merchant, orders, succeededRefunds, windowStart, now, result, definitions);
                    }
                }
                if (platform && (finance || verify)) {
                    long pendingPayments = tx.countByState(PaymentOrder.class, null).getOrDefault("PENDING", 0L);
                    result.put("pendingPayments", Math.addExact(pendingPayments, exceptionalOrders));
                    var invoiceCounts = tx.countByState(InvoiceRequest.class, null);
                    long pendingVerification = invoiceCounts.getOrDefault("RED_FLUSH_PENDING_VERIFICATION", 0L);
                    long pendingInvoices = Math.addExact(
                            Math.addExact(
                                    invoiceCounts.getOrDefault("REQUESTED", 0L),
                                    invoiceCounts.getOrDefault("RED_FLUSH_REQUIRED", 0L)),
                            pendingVerification);
                    if (invoiceCounts.getOrDefault("RED_FLUSHED", 0L) > 0L) {
                        for (var invoice : scanAll(tx, InvoiceRequest.class, null, "RED_FLUSHED")) {
                            if (invoice.requiresRedAmountVerification()) {
                                pendingVerification = Math.incrementExact(pendingVerification);
                                pendingInvoices = Math.incrementExact(pendingInvoices);
                            }
                        }
                    }
                    result.put("pendingInvoices", pendingInvoices);
                    result.put("pendingRedFlushVerifications", pendingVerification);
                    result.put("pendingBankVouchers",
                            tx.countByState(PaymentVoucher.class, null).getOrDefault("SUBMITTED", 0L));
                    var refundCounts = tx.countByState(RefundOrder.class, null);
                    result.put("pendingRefunds",
                            refundCounts.getOrDefault("REQUESTED", 0L)
                                    + refundCounts.getOrDefault("EXECUTING", 0L)
                                    + refundCounts.getOrDefault("UNKNOWN", 0L)
                                    + refundCounts.getOrDefault("ABNORMAL", 0L));
                }
            }
            if (platform && permissions.contains(PermissionCatalog.PLATFORM_RECONCILIATION_READ)) {
                result.put("reconciliationMismatches",
                        openMismatchCount(scanAll(tx, Reconciliation.class, null, null), windowStart, now));
            }
            if (platform && permissions.contains(PermissionCatalog.PLATFORM_MERCHANT_REVIEW)) {
                var merchantCounts = tx.countByState(Merchant.class, null);
                result.put("pendingMerchantReviews", merchantCounts.getOrDefault("APPLIED", 0L));
                result.put("activeMerchants", merchantCounts.getOrDefault("ACTIVE", 0L));
                result.put("suspendedMerchants", merchantCounts.getOrDefault("SUSPENDED", 0L));
            }
            boolean clearance = permissions.contains(PermissionCatalog.PLATFORM_CLEARANCE_REVIEW)
                    || permissions.contains(PermissionCatalog.PLATFORM_CATALOG_MANAGE);
            boolean wholesale = permissions.contains(PermissionCatalog.PLATFORM_WHOLESALE_REVIEW)
                    || permissions.contains(PermissionCatalog.PLATFORM_CATALOG_MANAGE);
            if (platform && (clearance || wholesale)) {
                var listings = scanAll(tx, Listing.class, null, null).stream()
                        .filter(row -> row.sceneEnum() == MarketScene.CLEARANCE ? clearance : wholesale).toList();
                var clearanceLots = clearance ? clearanceLotsById(tx, listings) : Map.<String, ClearanceLot>of();
                result.put("pendingListingReviews", listingCount(listings, "PENDING_REVIEW"));
                result.put("suspendedListings", listingCount(listings, "SUSPENDED"));
                if (clearance)
                    listingMetrics(result, listings, clearanceLots, now, "CLEARANCE", "pendingClearanceReviews",
                            "publishedClearanceListings");
                if (wholesale)
                    listingMetrics(result, listings, Map.of(), now, "WHOLESALE", "pendingWholesaleReviews",
                            "publishedWholesaleListings");
            }
            if (!platform
                    && !Collections.disjoint(permissions, Set.of(PermissionCatalog.MERCHANT_INVENTORY_READ,
                            PermissionCatalog.MERCHANT_CLEARANCE_CREATE,
                            PermissionCatalog.MERCHANT_CLEARANCE_EDIT, PermissionCatalog.MERCHANT_WHOLESALE_CREATE,
                            PermissionCatalog.MERCHANT_WHOLESALE_EDIT))) {
                var listings = scanAll(tx, Listing.class, merchant, null);
                var clearanceLots = clearanceLotsById(tx, listings);
                result.put("publishedListings", activePublishedCount(listings, clearanceLots, now));
                result.put("pendingListings", listingCount(listings, "PENDING_REVIEW"));
            }
            if (!platform && !Collections.disjoint(permissions,
                    Set.of(PermissionCatalog.MERCHANT_INVENTORY_READ, PermissionCatalog.MERCHANT_INVENTORY_ADJUST)))
                result.put("lowStockItems", scanAll(tx, InventoryItem.class, merchant, null).stream()
                        .filter(item -> item.available() <= 5).count());
            if (!platform
                    && !Collections.disjoint(permissions,
                            Set.of(PermissionCatalog.MERCHANT_QUOTE_READ, PermissionCatalog.MERCHANT_QUOTE_REPLY))) {
                var requestedQuotes = scanAll(tx, Quotation.class, merchant, "REQUESTED");
                result.put("pendingQuotes", actionablePendingQuoteCount(tx, requestedQuotes, now));
                result.put("pendingAppointments", tx.countByState(
                        com.yifulu.market.domain.operations.model.aggregate.Appointment.class, merchant)
                        .getOrDefault("REQUESTED", 0L));
            }
            if (platform && permissions.contains(PermissionCatalog.PLATFORM_AFTERSALES_DECIDE))
                result.put("disputedAfterSales",
                        tx.countByState(AfterSalesCase.class, null).getOrDefault("DISPUTED", 0L));
            if (!platform && !Collections.disjoint(permissions,
                    Set.of(PermissionCatalog.MERCHANT_AFTERSALES_READ, PermissionCatalog.MERCHANT_AFTERSALES_REVIEW,
                            PermissionCatalog.MERCHANT_REFUND_REQUEST))) {
                var afterSalesCounts = tx.countByState(AfterSalesCase.class, merchant);
                result.put("pendingAfterSales",
                        afterSalesCounts.getOrDefault("APPLIED", 0L)
                                + afterSalesCounts.getOrDefault("APPROVED", 0L)
                                + afterSalesCounts.getOrDefault("RETURN_IN_TRANSIT", 0L));
            }
            return result;
        });
    }

    private record StatementScope(String merchant, Instant start, Instant end, String channel, String payee,
            String legacySource) {}

    private static long openMismatchCount(List<Reconciliation> reports, Instant start, Instant now) {
        var latest = new HashMap<StatementScope, Reconciliation>();
        for (var report : reports) {
            if (!inWindow(report.createdAt(), start, now))
                continue;
            String legacySource = report.periodStart() == null ? report.sourceReference() : null;
            if (report.periodStart() == null && (legacySource == null || legacySource.isBlank()))
                legacySource = report.id();
            var scope = new StatementScope(report.merchantId(), report.periodStart(), report.periodEnd(),
                    report.channel(), report.payeeRef(), legacySource);
            // Random report IDs carry no chronology. At identical times keep an unresolved mismatch.
            latest.merge(scope, report, (first, second) -> second.createdAt().isAfter(first.createdAt())
                    || (second.createdAt().equals(first.createdAt()) && second.statusEnum().isMismatchDetected())
                            ? second
                            : first);
        }
        return latest.values().stream().filter(report -> report.statusEnum().isMismatchDetected()).count();
    }

    private static boolean inWindow(Instant fact, Instant start, Instant now) {
        return fact != null && !fact.isBefore(start) && !fact.isAfter(now);
    }

    private static long listingCount(List<Listing> listings, String state) {
        return listings.stream().filter(row -> row.state().equals(state)).count();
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
            if (!row.isPublished())
                return false;
            if (row.sceneEnum() != MarketScene.CLEARANCE)
                return true;
            var lot = clearanceLots.get(row.targetId());
            return lot == null || !lot.isExpired(now);
        }).count();
    }

    private static long actionablePendingQuoteCount(ReadRepository tx, List<Quotation> quotes, Instant now) {
        if (quotes.isEmpty())
            return 0L;
        var lotIds = quotes.stream().map(Quotation::lotId).distinct().toList();
        var lots = tx.findAll(ClearanceLot.class, lotIds);
        var listings = tx.findAll(Listing.class, lotIds);
        return quotes.stream().filter(q -> {
            var lot = lots.get(q.lotId());
            var listing = listings.get(q.lotId());
            return q.validity(
                    lot != null,
                    lot != null ? lot.version() : -1L,
                    lot != null ? lot.expiresAt() : null,
                    listing != null && listing.isPublished(),
                    now).actionable();
        }).count();
    }

    private static void listingMetrics(Map<String, Object> result, List<Listing> listings,
            Map<String, ClearanceLot> clearanceLots, Instant now, String scene,
            String pendingKey, String publishedKey) {
        var scoped = listings.stream().filter(row -> row.scene().equals(scene)).toList();
        result.put(pendingKey, listingCount(scoped, "PENDING_REVIEW"));
        result.put(publishedKey, activePublishedCount(scoped, clearanceLots, now));
    }

    private static void applyProjectedFinancialMetrics(
            String merchant,
            ReadRepository.TradeDashboardSummary summary,
            Map<String, Object> result,
            Map<String, String> definitions) {
        result.put("paidOrders", summary.paidOrders());
        result.put("paidGmvCents", summary.paidGmvCents());
        var daily = new TreeMap<String, Map<String, Long>>();
        summary.paidByDay().forEach((day, total) -> {
            var entry = new TreeMap<String, Long>();
            entry.put("paidOrders", total.paidOrders());
            entry.put("paidGmvCents", total.paidGmvCents());
            daily.put(day, entry);
        });
        result.put("paidByDay", daily);
        if (merchant == null) {
            result.put("confirmedPaymentCents", summary.confirmedPaymentCents());
            definitions.put("confirmedPaymentCents", "按渠道到账时间累计全部成功收款金额（分），含异常迟到款");
        }
        result.put("netPaidCents", summary.netPaidCents());
        definitions.put("netPaidCents", "窗口内正常成交实收减去窗口内正常成交订单成功退款（分）");
        result.put("refundedCents", summary.refundedCents());
        definitions.put("paidOrders", "窗口内正常成交且到账的支付笔数");
        definitions.put("paidGmvCents", "按到账时间累计正常成交实收金额（分），不含异常迟到款");
        definitions.put("refundedCents", "按外部退款发生时间累计成功退款金额（分）");
    }

    private void financialMetrics(ReadRepository tx, String merchant, List<TradeOrder> orders,
            List<RefundOrder> refunds,
            Instant start, Instant now, Map<String, Object> result, Map<String, String> definitions) {
        var accepted = new HashMap<String, TradeOrder>();
        for (var order : orders)
            if (order.isPaid())
                accepted.put(order.id(), order);
        long paidCount = 0, paidAmount = 0, confirmedAmount = 0;
        var daily = new TreeMap<String, Map<String, Long>>();
        for (var payment : scanAll(tx, PaymentOrder.class, merchant, "SUCCEEDED")) {
            if (!inWindow(payment.paidAt(), start, now))
                continue;
            confirmedAmount = Math.addExact(confirmedAmount, payment.amountCents());
            var order = accepted.get(payment.orderId());
            if (order == null || !order.merchantId().equals(payment.merchantId()))
                continue;
            paidCount++;
            paidAmount = Math.addExact(paidAmount, payment.amountCents());
            String day = payment.paidAt().atZone(REPORT_ZONE).toLocalDate().toString();
            var totals = daily.computeIfAbsent(day, ignored -> new TreeMap<>());
            totals.merge("paidOrders", 1L, Math::addExact);
            totals.merge("paidGmvCents", payment.amountCents(), Math::addExact);
        }
        result.put("paidOrders", paidCount);
        result.put("paidGmvCents", paidAmount);
        result.put("paidByDay", daily);
        long refundedAmount = 0, netPaid = paidAmount;
        for (var refund : refunds) {
            if (!refund.isSucceeded() || !inWindow(refund.providerRefundedAt() != null
                    ? refund.providerRefundedAt()
                    : refund.confirmedAt(), start, now))
                continue;
            refundedAmount = Math.addExact(refundedAmount, refund.amountCents());
            var order = accepted.get(refund.orderId());
            if (order != null && order.merchantId().equals(refund.merchantId()))
                netPaid = Math.subtractExact(netPaid, refund.amountCents());
        }
        if (merchant == null) {
            result.put("confirmedPaymentCents", confirmedAmount);
            definitions.put("confirmedPaymentCents", "按渠道到账时间累计全部成功收款金额（分），含异常迟到款");
        }
        result.put("netPaidCents", netPaid);
        definitions.put("netPaidCents", "窗口内正常成交实收减去窗口内正常成交订单成功退款（分）");
        result.put("refundedCents", refundedAmount);
        definitions.put("paidOrders", "窗口内正常成交且到账的支付笔数");
        definitions.put("paidGmvCents", "按到账时间累计正常成交实收金额（分），不含异常迟到款");
        definitions.put("refundedCents", "按外部退款发生时间累计成功退款金额（分）");
    }

    private <T extends Aggregate> List<T> scanAll(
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
