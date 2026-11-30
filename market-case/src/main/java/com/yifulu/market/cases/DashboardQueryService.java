package com.yifulu.market.cases;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.Records.Reconciliation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.time.ZoneId;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;

/** 平台和商家经营看板的只读聚合。 */
public final class DashboardQueryService {
    private static final ZoneId REPORT_ZONE = ZoneId.of("Asia/Shanghai");
    private final CaseSupport caseSupport;

    public DashboardQueryService(CaseSupport support) {
        this.caseSupport = support;
    }

    public Map<String, Object> dashboard(Actor actor, String scope, String merchantId, String window) {
        return caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, actor);
            String selectedScope = scope == null || scope.isBlank() ? "platform" : scope;
            require(Set.of("platform", "merchant").contains(selectedScope), "INVALID_DASHBOARD_SCOPE");
            String selectedWindow = window == null || window.isBlank() ? "7d" : window;
            Instant now = caseSupport.now();
            Instant windowStart = switch (selectedWindow) {
                case "24h" -> now.minusSeconds(86400);
                case "7d" -> now.minusSeconds(7L * 86400);
                case "30d" -> now.minusSeconds(30L * 86400);
                case "all" -> Instant.EPOCH;
                default -> throw new BusinessException("INVALID_DASHBOARD_WINDOW");
            };
            boolean platform = selectedScope.equals("platform");
            String merchant = platform ? null : Checks.text(merchantId, "MERCHANT", 80);
            var permissions = platform ? caseSupport.platformPermissions(tx, actor)
                    : caseSupport.merchantPermissions(tx, actor, merchant);
            require(!permissions.isEmpty(), "FORBIDDEN");
            boolean finance = platform ? permissions.contains("platform.reconciliation.read")
                    : permissions.contains("merchant.order.read");
            boolean verify = permissions.contains("platform.payment.verify");
            boolean orderReader = permissions.contains(platform ? "platform.order.read" : "merchant.order.read");
            var result = new LinkedHashMap<String, Object>();
            result.put("scope", selectedScope);
            result.put("merchantId", platform ? "" : merchant);
            result.put("window", selectedWindow);
            result.put("windowStart", windowStart);
            result.put("generatedAt", now);
            var definitions = new LinkedHashMap<String, String>();
            result.put("metricDefinitions", definitions);
            if (finance || orderReader || verify || permissions.contains("merchant.order.ship")) {
                var orders = scanAll(tx, TradeOrder.class, merchant, null);
                if (orderReader || finance) {
                    result.put("ordersCreated", orders.stream().filter(order -> inWindow(order.createdAt(), windowStart, now)).count());
                    result.put("pendingPaymentOrders", orders.stream().filter(order -> order.state().equals("PENDING_PAYMENT")).count());
                    if (!platform) {
                        var orderStates = new TreeMap<String, Long>();
                        orders.forEach(order -> orderStates.merge(order.state(), 1L, Long::sum));
                        result.put("ordersByState", orderStates);
                    }
                    definitions.put("ordersCreated", "窗口内创建的订单笔数");
                }
                if (platform && (verify || finance)) {
                    result.put("closingOrders", orders.stream().filter(order -> order.state().equals("CLOSING")).count());
                    result.put("paymentExceptions", orders.stream().filter(order -> order.state().equals("PAYMENT_EXCEPTION")).count());
                }
                if (!platform && (orderReader || permissions.contains("merchant.order.ship"))) {
                    result.put("pendingShipments", orders.stream().filter(order -> order.state().equals("ACTIVE")
                            && order.refundBudget().held() == 0 && order.lines().stream().anyMatch(line -> line.quantity()
                                    > order.shipped().getOrDefault(line.lineId(), 0)
                                            + order.refundBudget().unshippedRefundedQty().getOrDefault(line.lineId(), 0))).count());
                }
                var refunds = finance || verify ? scanAll(tx, RefundOrder.class, merchant, null) : List.<RefundOrder>of();
                if (finance)
                    financialMetrics(tx, merchant, orders, refunds, windowStart, now, result, definitions);
                if (platform && (finance || verify)) {
                    result.put("pendingBankVouchers", scanAll(tx, PaymentVoucher.class, null, "SUBMITTED").size());
                    result.put("pendingRefunds", refunds.stream().filter(refund ->
                            Set.of("REQUESTED", "EXECUTING", "UNKNOWN", "ABNORMAL").contains(refund.state())).count());
                }
            }
            if (platform && permissions.contains("platform.reconciliation.read")) {
                result.put("reconciliationMismatches", scanAll(tx, Reconciliation.class, null, null).stream()
                        .filter(row -> !row.mismatches().isEmpty()).count());
            }
            if (platform && permissions.contains("platform.merchant.review")) {
                var merchants = scanAll(tx, Merchant.class, null, null);
                result.put("pendingMerchantReviews", merchants.stream().filter(row -> row.state().equals("APPLIED")).count());
                result.put("activeMerchants", merchants.stream().filter(row -> row.state().equals("ACTIVE")).count());
                result.put("suspendedMerchants", merchants.stream().filter(row -> row.state().equals("SUSPENDED")).count());
            }
            boolean clearance = permissions.contains("platform.clearance.review") || permissions.contains("platform.catalog.manage");
            boolean wholesale = permissions.contains("platform.wholesale.review") || permissions.contains("platform.catalog.manage");
            if (platform && (clearance || wholesale)) {
                var listings = scanAll(tx, Listing.class, null, null).stream().filter(row ->
                        row.scene().equals("CLEARANCE") ? clearance : wholesale).toList();
                result.put("pendingListingReviews", listingCount(listings, "PENDING_REVIEW"));
                result.put("suspendedListings", listingCount(listings, "SUSPENDED"));
                if (clearance)
                    listingMetrics(result, listings, "CLEARANCE", "pendingClearanceReviews", "publishedClearanceListings");
                if (wholesale)
                    listingMetrics(result, listings, "WHOLESALE", "pendingWholesaleReviews", "publishedWholesaleListings");
            }
            if (!platform && !Collections.disjoint(permissions, Set.of("merchant.inventory.read", "merchant.clearance.create",
                    "merchant.clearance.edit", "merchant.wholesale.create", "merchant.wholesale.edit"))) {
                var listings = scanAll(tx, Listing.class, merchant, null);
                result.put("publishedListings", listingCount(listings, "PUBLISHED"));
                result.put("pendingListings", listingCount(listings, "PENDING_REVIEW"));
            }
            if (!platform && !Collections.disjoint(permissions, Set.of("merchant.inventory.read", "merchant.inventory.adjust")))
                result.put("lowStockItems", scanAll(tx, InventoryItem.class, merchant, null).stream()
                        .filter(item -> item.available() <= 5).count());
            if (!platform && !Collections.disjoint(permissions, Set.of("merchant.quote.read", "merchant.quote.reply"))) {
                result.put("pendingQuotes", scanAll(tx, Quotation.class, merchant, "REQUESTED").size());
                result.put("pendingAppointments", scanAll(tx, com.yifulu.market.domain.operations.model.aggregate.Records.Appointment.class,
                        merchant, "REQUESTED").size());
            }
            if (platform && permissions.contains("platform.aftersales.decide"))
                result.put("disputedAfterSales", scanAll(tx, AfterSalesCase.class, null, "DISPUTED").size());
            if (!platform && !Collections.disjoint(permissions, Set.of("merchant.aftersales.read", "merchant.aftersales.review", "merchant.refund.request")))
                result.put("pendingAfterSales", scanAll(tx, AfterSalesCase.class, merchant, null).stream()
                        .filter(row -> Set.of("APPLIED", "APPROVED", "RETURN_IN_TRANSIT").contains(row.state())).count());
            return result;
        });
    }

    private static boolean inWindow(Instant fact, Instant start, Instant now) {
        return fact != null && !fact.isBefore(start) && !fact.isAfter(now);
    }

    private static long listingCount(List<Listing> listings, String state) {
        return listings.stream().filter(row -> row.state().equals(state)).count();
    }

    private static void listingMetrics(Map<String, Object> result, List<Listing> listings, String scene,
            String pendingKey, String publishedKey) {
        var scoped = listings.stream().filter(row -> row.scene().equals(scene)).toList();
        result.put(pendingKey, listingCount(scoped, "PENDING_REVIEW"));
        result.put(publishedKey, listingCount(scoped, "PUBLISHED"));
    }

    private void financialMetrics(ReadRepository tx, String merchant, List<TradeOrder> orders, List<RefundOrder> refunds,
            Instant start, Instant now, Map<String, Object> result, Map<String, String> definitions) {
        var accepted = new HashMap<String, TradeOrder>();
        for (var order : orders)
            if ("PAID".equals(order.paymentState()))
                accepted.put(order.id(), order);
        long paidCount = 0, paidAmount = 0;
        var daily = new TreeMap<String, Map<String, Long>>();
        for (var payment : scanAll(tx, PaymentOrder.class, merchant, "SUCCEEDED")) {
            var order = accepted.get(payment.orderId());
            if (order == null || !order.merchantId().equals(payment.merchantId()) || !inWindow(payment.paidAt(), start, now))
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
        long refundedAmount = refunds.stream()
                .filter(refund -> refund.state().equals("SUCCEEDED"))
                .filter(refund -> inWindow(refund.providerRefundedAt() != null
                        ? refund.providerRefundedAt() : refund.confirmedAt(), start, now))
                .mapToLong(RefundOrder::amountCents).reduce(0, Math::addExact);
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
