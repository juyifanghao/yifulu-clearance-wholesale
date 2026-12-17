package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.payment.LatePaymentRefundRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.api.dto.payment.StatementRowRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import java.time.ZoneId;
import java.util.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class DashboardFactsTest {
    @Test
    void pendingShipmentsCountsTheOrderUntilItsLastShippableUnitShips() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 4);
            f.paid(order);
            String line = order.lines().get(0).lineId();
            f.ship(order, 1);
            var proof = f.proof(BUYER, "AFTERSALES").id();
            var claim = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    order.id(), "REFUND_ONLY", Map.of(line, 2), false, "未发部分退款", List.of(proof),
                    "PRE_RECEIPT", null));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(claim.id(), true, "同意"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(claim.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(refund.id(), "REF-DASH-1", refund.amountCents()));

            var afterRefund = f.get(TradeOrder.class, order.id());
            assertEquals(1, afterRefund.shippableQuantity(line));
            assertEquals(1L,
                    f.query.dashboard(SELLER, "merchant", afterRefund.merchantId(), "all").get("pendingShipments"));

            f.ship(afterRefund, 1);
            var shippedOut = f.get(TradeOrder.class, order.id());
            assertEquals("ACTIVE", shippedOut.state());
            assertEquals(0L, shippedOut.refundBudget().held());
            assertEquals(0, shippedOut.shippableQuantity(line));
            reject("OVERSHIP", () -> f.ship(shippedOut, 1));
            assertEquals(0L,
                    f.query.dashboard(SELLER, "merchant", shippedOut.merchantId(), "all").get("pendingShipments"));
        }
    }

    @Test
    void pendingShipmentsExcludesPureSupplierDropshipOrders() {
        try (var f = new MarketTestWorld()) {
            var supplier = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreateRequestDTO(f.merchant.id(), "代发测试厂", "", "", ""));
            String imgId = f.proof(SELLER, "PRODUCT").id();
            var dropshipOffer = f.listings.wholesale(
                    SELLER,
                    f.key(),
                    new Commands.WholesaleCreate(
                            f.merchant.id(),
                            "spu-ds-pending",
                            "sku-ds-pending",
                            "纯代发不锈钢柜",
                            "GENERAL",
                            "件",
                            1,
                            1,
                            List.of(new WholesaleOffer.Tier(1, 1000)),
                            "",
                            Set.of(DeliveryMethod.SHIP),
                            0,
                            "desc",
                            List.of(imgId),
                            10,
                            Map.of(),
                            FulfillmentMode.SUPPLIER_DROPSHIP.name(),
                            supplier.id(),
                            "SUP-PENDING-1",
                            600L));
            f.listings.reviewListing(
                    REVIEWER,
                    f.key(),
                    new ListingReviewRequestDTO(dropshipOffer.id(), 0, true, "ok"));

            var dropshipOrder = f.order(dropshipOffer.id(), 2);
            f.paid(dropshipOrder);
            assertEquals("ACTIVE", f.get(TradeOrder.class, dropshipOrder.id()).state());
            assertEquals(0L, f.query.dashboard(SELLER, "merchant", f.merchant.id(), "all").get("pendingShipments"));

            var warehouseOffer = f.offer(1, 1, 8);
            f.paid(f.order(warehouseOffer.id(), 2));
            assertEquals(1L, f.query.dashboard(SELLER, "merchant", f.merchant.id(), "all").get("pendingShipments"));
        }
    }

    @Test
    void onlyAcceptedOrdersContributeToGmvBeforeAndAfterLatePaymentReversal() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 8);
            var normal = f.paid(f.order(offer.id(), 1));
            var expired = f.order(offer.id(), 1);
            var late = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(expired.id(), "TEST"));
            f.time.add(1801);
            f.jobs.expire();
            f.pay.testConfirm(FINANCE, f.key(),
                    new TestPaymentRequestDTO(late.id(), late.amountCents(), late.payeeRef(), "late"));
            assertEquals("PAYMENT_EXCEPTION", f.get(TradeOrder.class, expired.id()).state());
            f.order(offer.id(), 1);
            var day = normal.paidAt().atZone(ZoneId.of("Asia/Shanghai")).toLocalDate().toString();
            for (boolean reversed : List.of(false, true)) {
                if (reversed) {
                    var refund = f.after.resolveLatePayment(FINANCE, f.key(),
                            new LatePaymentRefundRequestDTO(expired.id(), "reverse"));
                    f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                            new RefundConfirmRequestDTO(refund.id(), "reversal", refund.amountCents()));
                    assertEquals("REFUNDED_EXCEPTION", f.get(TradeOrder.class, expired.id()).paymentState());
                }
                var states = (Map<?, ?>) f.query.dashboard(SELLER, "merchant", f.merchant.id(), "7d")
                        .get("ordersByState");
                assertEquals(
                        Map.of("ACTIVE", 1L, "PENDING_PAYMENT", 1L, reversed ? "CANCELLED" : "PAYMENT_EXCEPTION", 1L),
                        states);
                for (var dashboard : List.of(f.query.dashboard(FINANCE, "platform", null, "7d"),
                        f.query.dashboard(SELLER, "merchant", f.merchant.id(), "7d"))) {
                    assertEquals(1L, dashboard.get("pendingPaymentOrders"));
                    assertEquals(normal.amountCents(), dashboard.get("netPaidCents"));
                    if ("platform".equals(dashboard.get("scope"))) {
                        assertEquals(normal.amountCents() + late.amountCents(), dashboard.get("confirmedPaymentCents"));
                        assertEquals(reversed ? 0L : 1L, dashboard.get("pendingPayments"));
                    }
                    assertEquals(1L, dashboard.get("paidOrders"));
                    assertEquals(normal.amountCents(), dashboard.get("paidGmvCents"));
                    assertEquals(Map.of(day, Map.of("paidGmvCents", normal.amountCents(), "paidOrders", 1L)),
                            dashboard.get("paidByDay"));
                }
            }
        }
    }

    @Test
    void financeOverviewUsesEveryPageAndKeepsUnverifiedRedDocumentsInQueue() {
        try (var f = new MarketTestWorld()) {
            var now = f.time.instant();
            String shop = f.merchant.id();
            String buyer = BUYER.userId();
            f.db.transact(tx -> {
                for (int index = 0; index < 205; index++) {
                    String order = "order-" + index;
                    String payment = "payment-" + index;
                    tx.save(new PaymentOrder(payment, 0, buyer, shop, order, "TEST", "payee", 25L,
                            "SUCCEEDED", "trade-" + index, now, 5L), -1);
                    tx.save(new RefundOrder("refund-" + index, 0, buyer, shop, order, payment, "claim-" + index,
                            5L, "SUCCEEDED", "external-" + index, now, "", null, null), -1);
                    var invoice = InvoiceRequest.create("invoice-" + index, buyer, shop, order, 20L, "NORMAL",
                            "PERSONAL", "Buyer", "", "", "", "", "", "", now);
                    tx.save(invoice, -1);
                    if (index >= 202) {
                        var issued = invoice.issue("blue-" + index, "blue-file-" + index, FINANCE.userId(), now);
                        tx.save(issued, invoice.version());
                        var required = issued.requireRedFlush("refund", now);
                        tx.save(required, issued.version());
                        var registered = required.markRedFlushed("red-" + index, "red-file-" + index, null,
                                FINANCE.userId(),
                                now);
                        tx.save(registered, required.version());
                        if (index == 203) {
                            var confirmed = registered.markRedFlushed("red-" + index, "", 20L, FINANCE.userId(), now);
                            tx.save(confirmed, registered.version());
                        } else if (index == 204) {
                            // Historical red document registered before actual amount verification existed.
                            var historical = f.json.decodeSnapshot(f.json.encode(registered)
                                    .replace("RED_FLUSH_PENDING_VERIFICATION", "RED_FLUSHED")
                                    .replace("\"version\":" + registered.version(),
                                            "\"version\":" + (registered.version() + 1)),
                                    InvoiceRequest.class);
                            tx.save(historical, registered.version());
                        }
                    }
                }
                return null;
            });
            var first = f.query.list(FINANCE, "payments", "platform", null, null, null);
            assertEquals(100, first.items().size());
            assertNotNull(first.nextCursor());
            var dashboard = f.query.dashboard(FINANCE, "platform", null, "all");
            assertEquals(5125L, dashboard.get("confirmedPaymentCents"));
            assertEquals(1025L, dashboard.get("refundedCents"));
            assertEquals(204L, dashboard.get("pendingInvoices"));
            assertEquals(2L, dashboard.get("pendingRedFlushVerifications"));
        }
    }

    @Test
    void mismatchAlertTracksLatestResultForEachStatementScopeAndWindow() {
        try (var f = new MarketTestWorld()) {
            String shop = f.merchant.id();
            var end = f.time.instant();
            var start = end.minusSeconds(3600);
            var problem = List.of(new StatementRowRequestDTO("unmatched", 10, 0));
            for (String payee : List.of("first", "second", "first")) {
                var snapshot = f.reconciliation.reconcile(FINANCE, f.key(),
                        new ReconcileRequestDTO(shop, "original", problem, start, end, "BANK", payee));
                assertEquals("MISMATCH_DETECTED", snapshot.status());
            }
            assertEquals(2L, f.query.dashboard(FINANCE, "platform", null, "all").get("reconciliationMismatches"));
            f.time.add(1);
            for (String payee : List.of("first", "second")) {
                var corrected = f.reconciliation.reconcile(FINANCE, f.key(),
                        new ReconcileRequestDTO(shop, "revised", List.of(), start, end, "BANK", payee));
                assertEquals("MATCHED", corrected.status());
                assertEquals(payee.equals("first") ? 1L : 0L,
                        f.query.dashboard(FINANCE, "platform", null, "all").get("reconciliationMismatches"));
            }
            f.time.add(1);
            f.reconciliation.reconcile(FINANCE, f.key(),
                    new ReconcileRequestDTO(shop, "later", problem, start, end, "BANK", "first"));
            f.time.add(86401);
            // Unresolved reconciliation mismatches persist across trend windows (24h/7d/30d/all) until matched
            assertEquals(1L, f.query.dashboard(FINANCE, "platform", null, "24h").get("reconciliationMismatches"));
            assertEquals(1L, f.query.dashboard(FINANCE, "platform", null, "7d").get("reconciliationMismatches"));
            assertEquals(1L, f.query.dashboard(FINANCE, "platform", null, "all").get("reconciliationMismatches"));
            f.time.add(1);
            f.reconciliation.reconcile(FINANCE, f.key(),
                    new ReconcileRequestDTO(shop, "later-resolved", List.of(), start, end, "BANK", "first"));
            assertEquals(0L, f.query.dashboard(FINANCE, "platform", null, "24h").get("reconciliationMismatches"));
            assertEquals(0L, f.query.dashboard(FINANCE, "platform", null, "all").get("reconciliationMismatches"));
        }
    }

    @Test
    void refundWindowUsesExternalFactEvenWhenConfirmationArrivesTomorrow() {
        try (var f = new MarketTestWorld()) {
            var order = f.order(f.offer(1, 1, 8).id(), 1);
            f.paid(order);
            var claim = f.refund(order, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(claim.id(), true, "approved"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(claim.id()));
            var refundedAt = f.time.instant();
            f.time.add(86401);
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(refund.id(), "external-fact", refund.amountCents(), refundedAt));
            assertEquals(0L, f.query.dashboard(FINANCE, "platform", null, "24h").get("refundedCents"));
            var week = f.query.dashboard(FINANCE, "platform", null, "7d");
            assertEquals(refund.amountCents(), week.get("refundedCents"));
            assertEquals(order.totalCents() - refund.amountCents(), week.get("netPaidCents"));
        }
    }

    @Test
    void lowStockUsesUnreservedUnitsAndFinanceFieldsAreAbsentForInventoryOnlyStaff() {
        try (var f = new MarketTestWorld()) {
            var staff = new Actor(f.identity.register("inventory_reader", "Inventory#12345").userId());
            var shop = f.merchant.id();
            f.authorization.bind(SELLER, f.key(),
                    new RoleBindingChangeRequestDTO(staff.userId(), Role.CATALOG.code(), "MERCHANT", shop, true));
            var offer = f.offer(1, 1, 6);
            assertEquals(0L, f.query.dashboard(staff, "merchant", shop, "all").get("lowStockItems"));
            f.order(offer.id(), 1);
            var stock = f.query.dashboard(staff, "merchant", shop, "all");
            assertEquals(1L, stock.get("lowStockItems"));
            for (String field : List.of("paidOrders", "paidGmvCents", "refundedCents", "paidByDay",
                    "confirmedPaymentCents", "netPaidCents", "pendingInvoices")) {
                assertFalse(stock.containsKey(field));
                assertFalse(f.query.dashboard(SUPPORT, "platform", null, "all").containsKey(field));
            }
        }
    }

    @Test
    void approvedAfterSalesAndExecutingWechatRefundStayInTheirWorkQueues() {
        try (var f = new MarketTestWorld()) {
            f.bindBuyerWechatOpenId();
            var port = new FakeWechatPayPort();
            var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, port);
            var order = f.order(f.offer(1, 1, 3).id(), 1);
            var payment = pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(order.id(), "WECHAT"));
            port.fact = f.wechatPaymentFact(payment);
            wx.query(BUYER, payment.id());
            var claim = f.refund(order, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(claim.id(), true, "approved"));
            assertEquals(1L, f.query.dashboard(SELLER, "merchant", f.merchant.id(), "all").get("pendingAfterSales"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(claim.id()));
            assertEquals("EXECUTING", wx.executeRefund(FINANCE, refund.id()).state());
            assertEquals(1L, f.query.dashboard(FINANCE, "platform", null, "all").get("pendingRefunds"));
        }
    }

    @Test
    void expiredPendingClearanceLotIsExcludedFromPlatformPendingReviewCounts() {
        try (var f = new MarketTestWorld()) {
            var img = f.proof(SELLER, "PRODUCT");
            var disclosure = new Disclosure("USED_EQUIPMENT", "外壳有划痕", 2020, "测试城市", List.of(img.id()),
                    "自提装卸由双方确认", "依已发布售后规则处理", "test-policy-1");
            var assets = List.of(new ClearanceLot.AssetLine(f.key(), "椅子", 5, "件"));
            f.listings.clearance(SELLER, f.key(),
                    new Commands.ClearanceCreate(f.merchant.id(), "即将过期待审清仓", "EQUIPMENT", "PIECE", assets, 10000,
                            true, disclosure, Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 500,
                            f.time.instant().plusSeconds(3600)));

            var beforeExpiry = f.query.dashboard(REVIEWER, "platform", null, "all");
            assertEquals(1L, beforeExpiry.get("pendingClearanceReviews"));
            assertEquals(1L, beforeExpiry.get("pendingListingReviews"));

            f.time.add(3601);
            var afterExpiry = f.query.dashboard(REVIEWER, "platform", null, "all");
            assertEquals(0L, afterExpiry.get("pendingClearanceReviews"));
            assertEquals(0L, afterExpiry.get("pendingListingReviews"));
        }
    }
}
