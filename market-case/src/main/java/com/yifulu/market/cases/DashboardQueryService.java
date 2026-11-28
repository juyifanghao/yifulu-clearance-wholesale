package com.yifulu.market.cases;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.Records.Reconciliation;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;

/** 平台和商家经营看板的只读聚合。 */
public final class DashboardQueryService {
    private final CaseSupport s;

    public DashboardQueryService(CaseSupport support) {
        this.s = support;
    }

    public Map<String, Object> dashboard(Actor actor, String scope, String merchantId, String window) {
        return s.uow.readOnly(tx -> {
            s.user(tx, actor);
            String selectedScope = scope == null || scope.isBlank() ? "platform" : scope;
            require(Set.of("platform", "merchant").contains(selectedScope), "INVALID_DASHBOARD_SCOPE");
            String selectedWindow = window == null || window.isBlank() ? "7d" : window;
            Instant now = s.now();
            Instant windowStart = switch (selectedWindow) {
                case "24h" -> now.minusSeconds(86400);
                case "7d" -> now.minusSeconds(7L * 86400);
                case "30d" -> now.minusSeconds(30L * 86400);
                case "all" -> Instant.EPOCH;
                default -> throw new BusinessException("INVALID_DASHBOARD_WINDOW");
            };
            String filterMerchant = null;
            if (selectedScope.equals("platform")) {
                require(!s.platformPermissions(tx, actor).isEmpty(), "FORBIDDEN");
            } else {
                filterMerchant = Checks.text(merchantId, "MERCHANT", 80);
                require(!s.merchantPermissions(tx, actor, filterMerchant).isEmpty(), "FORBIDDEN");
            }
            var orders = scanAll(tx, TradeOrder.class, filterMerchant, null);
            var paidPayments = scanAll(tx, PaymentOrder.class, filterMerchant, "SUCCEEDED");
            var refunds = scanAll(tx, RefundOrder.class, filterMerchant, null);
            var listings = scanAll(tx, Listing.class, filterMerchant, null);
            var afterSales = scanAll(tx, AfterSalesCase.class, filterMerchant, null);
            long ordersCreated = orders.stream().filter(order -> !order.createdAt().isBefore(windowStart)).count();
            long paidOrders = paidPayments.stream()
                    .filter(payment -> payment.paidAt() != null && !payment.paidAt().isBefore(windowStart))
                    .count();
            long paidGmvCents = paidPayments.stream()
                    .filter(payment -> payment.paidAt() != null && !payment.paidAt().isBefore(windowStart))
                    .mapToLong(PaymentOrder::amountCents)
                    .reduce(0, Math::addExact);
            long refundedCents = refunds.stream()
                    .filter(refund -> refund.state().equals("SUCCEEDED")
                            && refund.confirmedAt() != null
                            && !refund.confirmedAt().isBefore(windowStart))
                    .mapToLong(RefundOrder::amountCents)
                    .reduce(0, Math::addExact);
            var result = new LinkedHashMap<String, Object>();
            result.put("scope", selectedScope);
            result.put("merchantId", filterMerchant == null ? "" : filterMerchant);
            result.put("window", selectedWindow);
            result.put("windowStart", windowStart);
            result.put("generatedAt", now);
            result.put("ordersCreated", ordersCreated);
            result.put("paidOrders", paidOrders);
            result.put("paidGmvCents", paidGmvCents);
            result.put("refundedCents", refundedCents);
            result.put("metricDefinitions", Map.of(
                    "ordersCreated", "统计窗口内创建的交易订单笔数",
                    "paidOrders", "统计窗口内已验证到账事实(PaymentOrder=SUCCEEDED)的支付单笔数",
                    "paidGmvCents", "统计窗口内已验证到账事实的实收总额(分)，不含未付意向单或仅上传水单",
                    "refundedCents", "统计窗口内已确认外部回执(RefundOrder=SUCCEEDED)的退款总额(分)"));
            if (selectedScope.equals("platform")) {
                var merchants = scanAll(tx, Merchant.class, null, null);
                var vouchers = scanAll(tx, PaymentVoucher.class, null, "SUBMITTED");
                var reconciliations = scanAll(tx, Reconciliation.class, null, null);
                result.put(
                        "pendingMerchantReviews",
                        merchants.stream().filter(merchant -> merchant.state().equals("APPLIED")).count());
                result.put(
                        "activeMerchants",
                        merchants.stream().filter(merchant -> merchant.state().equals("ACTIVE")).count());
                result.put(
                        "suspendedMerchants",
                        merchants.stream().filter(merchant -> merchant.state().equals("SUSPENDED")).count());
                result.put(
                        "pendingListingReviews",
                        listings.stream().filter(listing -> listing.state().equals("PENDING_REVIEW")).count());
                result.put(
                        "pendingClearanceReviews",
                        listings.stream()
                                .filter(listing -> listing.state().equals("PENDING_REVIEW")
                                        && listing.scene().equals("CLEARANCE"))
                                .count());
                result.put(
                        "pendingWholesaleReviews",
                        listings.stream()
                                .filter(listing -> listing.state().equals("PENDING_REVIEW")
                                        && listing.scene().equals("WHOLESALE"))
                                .count());
                result.put(
                        "publishedClearanceListings",
                        listings.stream()
                                .filter(listing -> listing.state().equals("PUBLISHED")
                                        && listing.scene().equals("CLEARANCE"))
                                .count());
                result.put(
                        "publishedWholesaleListings",
                        listings.stream()
                                .filter(listing -> listing.state().equals("PUBLISHED")
                                        && listing.scene().equals("WHOLESALE"))
                                .count());
                result.put(
                        "suspendedListings",
                        listings.stream().filter(listing -> listing.state().equals("SUSPENDED")).count());
                result.put("pendingBankVouchers", vouchers.size());
                result.put(
                        "closingOrders",
                        orders.stream().filter(order -> order.state().equals("CLOSING")).count());
                result.put(
                        "paymentExceptions",
                        orders.stream().filter(order -> order.state().equals("PAYMENT_EXCEPTION")).count());
                result.put(
                        "disputedAfterSales",
                        afterSales.stream().filter(afterSale -> afterSale.state().equals("DISPUTED")).count());
                result.put(
                        "pendingRefunds",
                        refunds.stream()
                                .filter(refund -> refund.state().equals("REQUESTED")
                                        || refund.state().equals("UNKNOWN")
                                        || refund.state().equals("ABNORMAL"))
                                .count());
                result.put(
                        "reconciliationMismatches",
                        reconciliations.stream()
                                .filter(reconciliation -> !reconciliation.mismatches().isEmpty())
                                .count());
            } else {
                var inventory = scanAll(tx, InventoryItem.class, filterMerchant, null);
                var quotes = scanAll(tx, Quotation.class, filterMerchant, "REQUESTED");
                var appointments = scanAll(
                        tx,
                        com.yifulu.market.domain.operations.model.aggregate.Records.Appointment.class,
                        filterMerchant,
                        "REQUESTED");
                result.put(
                        "publishedListings",
                        listings.stream().filter(listing -> listing.state().equals("PUBLISHED")).count());
                result.put(
                        "pendingListings",
                        listings.stream().filter(listing -> listing.state().equals("PENDING_REVIEW")).count());
                result.put(
                        "lowStockItems",
                        inventory.stream().filter(item -> item.available() <= 5).count());
                result.put(
                        "pendingShipments",
                        orders.stream()
                                .filter(order -> order.state().equals("ACTIVE")
                                        && !order.fulfillmentState().equals("RECEIVED")
                                        && order.refundBudget().held() == 0)
                                .count());
                result.put("pendingQuotes", quotes.size());
                result.put("pendingAppointments", appointments.size());
                result.put(
                        "pendingAfterSales",
                        afterSales.stream()
                                .filter(afterSale -> afterSale.state().equals("APPLIED")
                                        || afterSale.state().equals("RETURN_IN_TRANSIT"))
                                .count());
            }
            return result;
        });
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
