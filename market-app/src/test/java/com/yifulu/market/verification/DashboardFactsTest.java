package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.cases.PaymentCases;
import com.yifulu.market.cases.WechatPaymentCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import java.time.ZoneId;
import java.util.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class DashboardFactsTest {
    @Test
    void onlyAcceptedOrdersContributeToGmvBeforeAndAfterLatePaymentReversal() {
        try (var f = new Fixture()) {
            var offer = f.offer(1, 1, 8);
            var normal = f.paid(f.order(offer.id(), 1));
            var expired = f.order(offer.id(), 1);
            var late = f.pay.create(BUYER, f.key(), new PaymentCreate(expired.id(), "TEST"));
            f.time.add(1801);
            f.jobs.expire();
            f.pay.testConfirm(FINANCE, f.key(), new TestPayment(late.id(), late.amountCents(), late.payeeRef(), "late"));
            assertEquals("PAYMENT_EXCEPTION", f.get(TradeOrder.class, expired.id()).state());
            f.order(offer.id(), 1);
            var day = normal.paidAt().atZone(ZoneId.of("Asia/Shanghai")).toLocalDate().toString();
            for (boolean reversed : List.of(false, true)) {
                if (reversed) {
                    var refund = f.after.resolveLatePayment(FINANCE, f.key(), new LatePaymentRefund(expired.id(), "reverse"));
                    f.after.confirmRefund(FINANCE_CHECKER, f.key(), new RefundConfirm(refund.id(), "reversal", refund.amountCents()));
                    assertEquals("REFUNDED_EXCEPTION", f.get(TradeOrder.class, expired.id()).paymentState());
                }
                var states = (Map<?, ?>) f.query.dashboard(SELLER, "merchant", f.merchant.id(), "7d").get("ordersByState");
                assertEquals(Map.of("ACTIVE", 1L, "PENDING_PAYMENT", 1L, reversed ? "CANCELLED" : "PAYMENT_EXCEPTION", 1L), states);
                for (var dashboard : List.of(f.query.dashboard(FINANCE, "platform", null, "7d"),
                        f.query.dashboard(SELLER, "merchant", f.merchant.id(), "7d"))) {
                    assertEquals(1L, dashboard.get("pendingPaymentOrders"));
                    assertEquals(1L, dashboard.get("paidOrders"));
                    assertEquals(normal.amountCents(), dashboard.get("paidGmvCents"));
                    assertEquals(Map.of(day, Map.of("paidGmvCents", normal.amountCents(), "paidOrders", 1L)), dashboard.get("paidByDay"));
                }
            }
        }
    }

    @Test
    void refundWindowUsesExternalFactEvenWhenConfirmationArrivesTomorrow() {
        try (var f = new Fixture()) {
            var order = f.order(f.offer(1, 1, 8).id(), 1);
            f.paid(order);
            var claim = f.refund(order, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReview(claim.id(), true, "approved"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(claim.id()));
            var refundedAt = f.time.instant();
            f.time.add(86401);
            f.after.confirmRefund(FINANCE, f.key(), new RefundConfirm(refund.id(), "external-fact", refund.amountCents(), refundedAt));
            assertEquals(0L, f.query.dashboard(FINANCE, "platform", null, "24h").get("refundedCents"));
            assertEquals(refund.amountCents(), f.query.dashboard(FINANCE, "platform", null, "7d").get("refundedCents"));
        }
    }

    @Test
    void lowStockUsesUnreservedUnitsAndFinanceFieldsAreAbsentForInventoryOnlyStaff() {
        try (var f = new Fixture()) {
            var staff = new Actor(f.identity.register("inventory_reader", "Inventory#12345").userId());
            var shop = f.merchant.id();
            var role = f.authorization.create(SELLER, f.key(), new RoleCreate("MERCHANT", shop, "STOCK_READ",
                    "Stock", Set.of("merchant.inventory.read")));
            f.authorization.bind(SELLER, f.key(), new RoleBindingChange(staff.userId(), role.id(), "MERCHANT", shop, true));
            var offer = f.offer(1, 1, 6);
            assertEquals(0L, f.query.dashboard(staff, "merchant", shop, "all").get("lowStockItems"));
            f.order(offer.id(), 1);
            var stock = f.query.dashboard(staff, "merchant", shop, "all");
            assertEquals(1L, stock.get("lowStockItems"));
            for (String field : List.of("paidOrders", "paidGmvCents", "refundedCents", "paidByDay")) {
                assertFalse(stock.containsKey(field));
                assertFalse(f.query.dashboard(SUPPORT, "platform", null, "all").containsKey(field));
            }
        }
    }

    @Test
    void approvedAfterSalesAndExecutingWechatRefundStayInTheirWorkQueues() {
        try (var f = new Fixture()) {
            WechatVerification.wechatUser(f);
            var port = new WechatVerification.FakePort();
            var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, port);
            var order = f.order(f.offer(1, 1, 3).id(), 1);
            var payment = pay.create(BUYER, f.key(), new PaymentCreate(order.id(), "WECHAT"));
            port.fact = WechatVerification.fact(f, payment);
            wx.query(BUYER, payment.id());
            var claim = f.refund(order, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReview(claim.id(), true, "approved"));
            assertEquals(1L, f.query.dashboard(SELLER, "merchant", f.merchant.id(), "all").get("pendingAfterSales"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(claim.id()));
            assertEquals("EXECUTING", wx.executeRefund(FINANCE, refund.id()).state());
            assertEquals(1L, f.query.dashboard(FINANCE, "platform", null, "all").get("pendingRefunds"));
        }
    }
}
