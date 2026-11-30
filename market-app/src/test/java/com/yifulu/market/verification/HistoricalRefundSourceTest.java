package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.cases.PaymentCases;
import com.yifulu.market.cases.WechatPaymentCases;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.types.BusinessException;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class HistoricalRefundSourceTest {
    record History(TradeOrder order, Shipment parcel, PaymentOrder payment, List<AfterSalesCase> cases) {
        String line() {
            return order.lines().get(0).lineId();
        }
        AttributeRefundSource command(int index, String source) {
            var after = cases.get(index);
            return new AttributeRefundSource(after.id(), line(), source, 1, after.evidenceIds().get(0), "核对售后凭证");
        }
    }

    static History prepare(Fixture f, int ordered, int shipped) {
        var port = new WechatVerification.FakePort();
        var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
        var wx = new WechatPaymentCases(f.s, pay, f.after, port);
        WechatVerification.wechatUser(f);
        var order = f.order(f.offer(1, 1, 12).id(), ordered);
        var payment = pay.create(BUYER, f.key(), new PaymentCreate(order.id(), "WECHAT"));
        wx.prepare(BUYER, payment.id());
        port.fact = WechatVerification.fact(f, payment);
        wx.query(BUYER, payment.id());
        String line = order.lines().get(0).lineId();
        var parcel = f.fulfill.ship(SELLER, f.key(), new Ship(order.id(), Map.of(line, shipped),
                "顺丰", "LEGACY-1", "", null));
        var cases = new ArrayList<AfterSalesCase>();
        var refunds = new ArrayList<RefundOrder>();
        for (int index = 0; index < 2; index++) {
            var after = f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(), "REFUND_ONLY", Map.of(line, 1),
                    false, "运输受损", List.of(f.proof(BUYER, "AFTERSALES").id()), "PRE_RECEIPT",
                    index == 0 ? parcel.id() : null));
            f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "同意"));
            refunds.add(f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id())));
            cases.add(after);
        }
        // Rehydrate both live refund intents with the pre-target snapshot before either SUCCESS arrives.
        removeTargets(f, cases);
        for (var refund : refunds) {
            port.refund = new WechatPayPort.RefundFact(payment.merchantId(), payment.payeeRef(),
                    port.fact.outTradeNo(), f.s.security.hash(refund.id()).substring(0, 32), port.fact.transactionId(),
                    "WX-" + refund.id(), payment.amountCents(), refund.amountCents(), "CNY", "SUCCESS",
                    f.time.instant());
            assertEquals("SUCCEEDED", wx.executeRefund(FINANCE, refund.id()).state());
            wx.notification("fixture", Map.of(), "redelivery");
        }
        var paid = f.get(PaymentOrder.class, payment.id());
        var updated = f.get(TradeOrder.class, order.id());
        long amount = refunds.stream().mapToLong(RefundOrder::amountCents).sum();
        assertEquals(amount, paid.refundedCents());
        assertEquals(amount, updated.refundBudget().refunded());
        assertEquals(0, updated.refundBudget().held());
        assertEquals(2, updated.refundBudget().pendingQuantity(line));
        return new History(updated, parcel, paid, cases);
    }

    private static AfterSalesCase open(Fixture f, TradeOrder order, String type, String pool, String parcel, int qty) {
        String line = order.lines().get(0).lineId();
        return f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(), type, Map.of(line, qty), false, "核对退款",
                List.of(f.proof(BUYER, "AFTERSALES").id()), pool, parcel));
    }

    private static RefundOrder ready(Fixture f, AfterSalesCase after) {
        f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "同意"));
        if (after.type().equals("RETURN_REFUND")) {
            f.after.returnGoods(BUYER, f.key(), new ReturnGoods(after.id(), "SF", "RETURN"));
            f.after.inspect(SELLER, f.key(), new ReturnInspect(after.id(), true, "验收"));
        }
        return f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
    }

    private static void confirm(Fixture f, RefundOrder refund) {
        f.after.confirmRefund(FINANCE, f.key(),
                new RefundConfirm(refund.id(), "R-" + refund.id(), refund.amountCents()));
    }

    private static void assign(Fixture f, AfterSalesCase after, String source) {
        String line = after.allocation().quantities().keySet().iterator().next();
        var command = new AttributeRefundSource(after.id(), line, source, 1, after.evidenceIds().get(0), "核对原件");
        String key = f.key();
        var receipt = f.after.attributeRefundSource(SUPPORT, key, command);
        assertEquals(receipt, f.after.attributeRefundSource(SUPPORT, key, command));
    }

    private static Map<?, ?> options(Fixture f, AfterSalesCase after, String line) {
        var page = f.query.list(SUPPORT, "aftersales", "platform", null, null, null, null, after.orderId(), true);
        var row = page.items().stream().map(Map.class::cast).filter(item -> after.id().equals(item.get("id")))
                .findFirst().orElseThrow();
        var lines = (Map<?, ?>) row.get("_refundSourceOptions");
        return lines.containsKey(line) ? (Map<?, ?>) lines.get(line) : Map.of();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void liveReturnOwnsItsReceivedUnitAcrossBothConfirmationOrders(boolean returnFirst) {
        try (var f = new Fixture()) {
            var order = f.order(f.offer(1, 1, 8).id(), 3);
            f.paid(order);
            String line = order.lines().get(0).lineId();
            var parcel = f.ship(order, 2);
            f.fulfill.receive(BUYER, f.key(), new Receive(parcel.id(), Map.of(line, 2)));
            var returned = open(f, order, "RETURN_REFUND", "POST_RECEIPT", null, 1);
            var first = open(f, order, "REFUND_ONLY", "POST_RECEIPT", null, 1);
            var second = open(f, order, "REFUND_ONLY", "PRE_RECEIPT", null, 1);
            var rr = ready(f, returned);
            var ra = ready(f, first);
            var rb = ready(f, second);
            removeTargets(f, List.of(returned, first, second));
            if (returnFirst)
                confirm(f, rr);
            confirm(f, ra);
            confirm(f, rb);
            assertEquals(Map.of(RefundBudget.UNSHIPPED, 1, RefundBudget.RECEIVED, 1), options(f, first, line));
            assign(f, first, RefundBudget.RECEIVED);
            assertEquals(Map.of(RefundBudget.UNSHIPPED, 1), options(f, second, line));
            reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED", () -> assign(f, second, RefundBudget.RECEIVED));
            assign(f, second, RefundBudget.UNSHIPPED);
            if (!returnFirst)
                confirm(f, rr);
            var budget = f.get(TradeOrder.class, order.id()).refundBudget();
            assertEquals(2, budget.confirmedReceived(line));
            assertEquals(1, budget.unshippedRefundedQty().get(line));
            assertEquals(0, budget.pendingQuantity(line));
            assertEquals(ra.amountCents() + rb.amountCents() + rr.amountCents(), budget.refunded());
        }
    }

    @ParameterizedTest
    @CsvSource({"true,0", "false,0", "true,1", "false,1"})
    void boundPickupAndHistoricalSuccessCanShareReadyParcels(boolean historicalFirst, int extraUnshipped) {
        try (var f = new Fixture()) {
            var order = f.checkout.place(BUYER, f.key(), new PlaceOrder(
                    f.previewPickup(f.offer(1, 1, 8).id(), 2 + extraUnshipped).id()));
            var port = new WechatVerification.FakePort();
            var payments = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, payments, f.after, port);
            WechatVerification.wechatUser(f);
            var p = payments.create(BUYER, f.key(), new PaymentCreate(order.id(), "WECHAT"));
            wx.prepare(BUYER, p.id());
            port.fact = WechatVerification.fact(f, p);
            wx.query(BUYER, p.id());
            var parcels = List.of(f.ship(order, 1), f.ship(order, 1));
            var legacy = open(f, order, "REFUND_ONLY", "PRE_RECEIPT", null, 1);
            var bound = open(f, order, "REFUND_ONLY", "PRE_RECEIPT", null, 1);
            var ra = ready(f, legacy);
            var rb = ready(f, bound);
            removeTargets(f, List.of(legacy));
            for (var refund : historicalFirst ? List.of(ra, rb) : List.of(rb, ra)) {
                port.refund = new WechatPayPort.RefundFact(p.merchantId(), p.payeeRef(), port.fact.outTradeNo(),
                        f.s.security.hash(refund.id()).substring(0, 32), port.fact.transactionId(), "WX-" + refund.id(),
                        p.amountCents(), refund.amountCents(), "CNY", "SUCCESS", f.time.instant());
                assertEquals("SUCCEEDED", wx.executeRefund(FINANCE, refund.id()).state());
                wx.notification("fixture", Map.of(), "redelivery");
            }
            String line = order.lines().get(0).lineId();
            var remaining = options(f, legacy, line);
            if (!remaining.isEmpty()) {
                assertFalse(remaining.containsKey(RefundBudget.UNSHIPPED));
                String parcel = parcels.stream().map(Shipment::id).filter(remaining::containsKey).findFirst()
                        .orElseThrow();
                assign(f, legacy, parcel);
            }
            var end = f.get(TradeOrder.class, order.id());
            assertEquals(0, end.refundBudget().pendingQuantity(line));
            assertEquals(2, end.refundBudget().unshippedRefundedQty().get(line));
            assertEquals(ra.amountCents() + rb.amountCents(), end.refundBudget().refunded());
            assertEquals(end.refundBudget().refunded(), f.get(PaymentOrder.class, p.id()).refundedCents());
            assertEquals(2, f.get(InventoryItem.class, order.lines().get(0).stockId()).refundRestockQuota());
            var ready = parcels.stream().map(s -> f.get(Shipment.class, s.id())).filter(s -> s.state().equals("READY"))
                    .toList();
            assertEquals(extraUnshipped, ready.size());
            for (var parcel : ready)
                f.fulfill.pickup(SELLER, f.key(), new Pickup(parcel.id(), f.fulfill.pickupCode(BUYER, parcel.id())));
        }
    }

    @ParameterizedTest
    @CsvSource({"0,true", "0,false", "1,true", "1,false"})
    void historicalTransitHasOneSharedCapacityAcrossParcels(int extraUnshipped, boolean priorAttributionFirst) {
        try (var f = new Fixture()) {
            var order = f.order(f.offer(1, 1, 8).id(), 3 + extraUnshipped);
            f.paid(order);
            String line = order.lines().get(0).lineId();
            var first = f.ship(order, 1);
            var second = f.ship(order, 1);
            var original = open(f, order, "REFUND_ONLY", "PRE_RECEIPT", first.id(), 1);
            confirm(f, ready(f, original));
            var legacy = open(f, order, "REFUND_ONLY", "PRE_RECEIPT", null, 2);
            var refund = ready(f, legacy);
            removeTargets(f, List.of(legacy));
            HistoricalShipmentRefundTest.omitBindings(f, original.id());
            f.db.transact(tx -> {
                var parcel = tx.getForUpdate(Shipment.class, first.id());
                var fields = new TreeMap<String, Object>();
                ((Map<?, ?>) f.json.parse(f.json.encode(parcel))).forEach((k, v) -> fields.put((String) k, v));
                fields.remove("inTransitRefunded");
                fields.put("state", "SHIPPED");
                fields.put("version", parcel.version() + 1);
                tx.save(f.json.convertSnapshot(fields, Shipment.class), parcel.version());
                return null;
            });
            confirm(f, refund);
            var budget = f.get(TradeOrder.class, order.id()).refundBudget();
            assertEquals(1, budget.pendingQuantity(line));
            assertEquals(1, budget.unshippedRefundedQty().get(line));
            assertEquals(1, f.get(InventoryItem.class, order.lines().get(0).stockId()).refundRestockQuota());
            var available = options(f, legacy, line);
            assertEquals(1, available.get(first.id()));
            assertEquals(1, available.get(second.id()));
            assertEquals(extraUnshipped > 0, available.containsKey(RefundBudget.UNSHIPPED));
            var prior = new AttributeHistoricalRefund(first.id(), line, 1, "历史退款凭据");
            if (priorAttributionFirst) {
                f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(), prior);
                assertFalse(options(f, legacy, line).containsKey(first.id()));
                reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED", () -> assign(f, legacy, first.id()));
            }
            assign(f, legacy, second.id());
            if (!priorAttributionFirst)
                f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(), prior);
            var end = f.get(TradeOrder.class, order.id());
            assertEquals(2, end.refundBudget().inTransitRefundedQty().get(line));
            assertEquals(0, end.refundBudget().pendingQuantity(line));
            assertEquals(extraUnshipped, end.shippableQuantity(line));
            assertEquals(budget.refunded(), end.refundBudget().refunded());
        }
    }

    @Test
    void concurrentEvidenceAssignmentsCannotBothUseTheSameUnit() throws Exception {
        try (var f = new Fixture()) {
            raceForOneUnit(f);
        }
    }

    static void raceForOneUnit(Fixture f) throws Exception {
        var history = prepare(f, 2, 1);
        var barrier = new CyclicBarrier(2);
        var executor = Executors.newFixedThreadPool(2);
        var results = new ArrayList<Future<String>>();
        try {
            for (int i = 0; i < 2; i++) {
                var command = history.command(i, RefundBudget.UNSHIPPED);
                String key = f.key();
                results.add(executor.submit(() -> {
                    barrier.await(10, TimeUnit.SECONDS);
                    try {
                        f.after.attributeRefundSource(SUPPORT, key, command);
                        return "APPLIED";
                    } catch (BusinessException error) {
                        return error.code();
                    }
                }));
            }
            var outcomes = new ArrayList<String>();
            for (var result : results)
                outcomes.add(result.get(30, TimeUnit.SECONDS));
            assertEquals(1, Collections.frequency(outcomes, "APPLIED"));
            assertEquals(1, Collections.frequency(outcomes, "HISTORICAL_REFUND_QUANTITY_EXCEEDED"));
            int other = outcomes.indexOf("HISTORICAL_REFUND_QUANTITY_EXCEEDED");
            f.after.attributeRefundSource(SUPPORT, f.key(), history.command(other, history.parcel().id()));
            var budget = f.get(TradeOrder.class, history.order().id()).refundBudget();
            assertEquals(0, budget.pendingQuantity(history.line()));
            assertEquals(1, budget.unshippedRefundedQty().get(history.line()));
            assertEquals(1, budget.inTransitRefundedQty().get(history.line()));
            assertEquals(history.payment(), f.get(PaymentOrder.class, history.payment().id()));
        } finally {
            executor.shutdownNow();
        }
    }

    private static void removeTargets(Fixture f, List<AfterSalesCase> cases) {
        f.db.transact(tx -> {
            for (var after : cases) {
                var current = tx.getForUpdate(AfterSalesCase.class, after.id());
                var json = new TreeMap<String, Object>();
                ((Map<?, ?>) f.json.parse(f.json.encode(current)))
                        .forEach((key, value) -> json.put((String) key, value));
                assertNotNull(json.remove("refundTarget"));
                json.put("version", current.version() + 1);
                tx.save(f.json.convertSnapshot(f.json.parse(f.json.encode(json)), AfterSalesCase.class),
                        current.version());
            }
            return null;
        });
    }

    @Test
    void pickupAppliesForcedQuantitiesAndResumesAfterEvidenceResolvesTheOneDisputedUnit() {
        try (var f = new Fixture()) {
            var offer = f.offer(1, 1, 10);
            var order = f.checkout.place(BUYER, f.key(), new PlaceOrder(f.previewPickup(offer.id(), 5).id()));
            f.paid(order);
            String line = order.lines().get(0).lineId();
            var parcel = f.ship(order, 2);
            String code = f.fulfill.pickupCode(BUYER, parcel.id());
            var after = f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(), "REFUND_ONLY", Map.of(line, 4),
                    false, "核对", List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "同意"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
            removeTargets(f, List.of(after));
            f.after.confirmRefund(FINANCE, f.key(), new RefundConfirm(refund.id(), "PK-LEGACY", refund.amountCents()));
            var budget = f.get(TradeOrder.class, order.id()).refundBudget();
            assertEquals(1, budget.pendingQuantity(line));
            assertEquals(3, budget.unshippedRefundedQty().get(line));
            assertEquals(1, f.get(Shipment.class, parcel.id()).quantities().get(line));
            reject("OVER_RECEIPT", () -> f.fulfill.pickup(SELLER, f.key(), new Pickup(parcel.id(), code)));
            f.after.attributeRefundSource(SUPPORT, f.key(), new AttributeRefundSource(after.id(), line,
                    RefundBudget.UNSHIPPED, 1, after.evidenceIds().get(0), "未备货清单"));
            f.fulfill.pickup(SELLER, f.key(), new Pickup(parcel.id(), code));
            assertEquals("COMPLETED", f.get(TradeOrder.class, order.id()).state());
        }
    }

    @Test
    void twoChannelSuccessesPostBeforeEitherSourceIsKnownAndCannotConsumeOneUnitTwice() {
        try (var f = new Fixture()) {
            var history = prepare(f, 2, 1);
            String firstKey = f.key();
            var first = history.command(0, RefundBudget.UNSHIPPED);
            reject("FORBIDDEN", () -> f.after.attributeRefundSource(SELLER, f.key(), first));
            var wrongProof = new AttributeRefundSource(first.afterSalesId(), first.lineId(), first.source(),
                    1, f.proof(OTHER, "AFTERSALES").id(), first.reason());
            reject("INVALID_ATTRIBUTION_EVIDENCE", () -> f.after.attributeRefundSource(SUPPORT, f.key(), wrongProof));
            var stock = history.order().lines().get(0).stockId();
            var before = f.get(InventoryItem.class, stock);
            var result = f.after.attributeRefundSource(SUPPORT, firstKey, first);
            assertEquals(result, f.after.attributeRefundSource(SUPPORT, firstKey, first));
            reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED", () -> f.after.attributeRefundSource(SUPPORT, f.key(), first));
            reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED", () -> f.after.attributeRefundSource(SUPPORT, f.key(),
                    history.command(1, RefundBudget.UNSHIPPED)));
            reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED", () -> f.after.attributeRefundSource(SUPPORT, f.key(),
                    history.command(1, "foreign-parcel")));
            f.after.attributeRefundSource(SUPPORT, f.key(), history.command(1, history.parcel().id()));
            var finalOrder = f.get(TradeOrder.class, history.order().id());
            assertTrue(finalOrder.refundBudget().pendingAttribution().isEmpty());
            assertEquals(1, finalOrder.refundBudget().unshippedRefundedQty().get(history.line()));
            assertEquals(1, finalOrder.refundBudget().inTransitRefundedQty().get(history.line()));
            assertEquals(1, f.get(Shipment.class, history.parcel().id()).inTransitRefunded().get(history.line()));
            assertEquals(before.refundRestockQuota() + 1, f.get(InventoryItem.class, stock).refundRestockQuota());
            assertEquals(before.onHand(), f.get(InventoryItem.class, stock).onHand());
            assertEquals(history.payment(), f.get(PaymentOrder.class, history.payment().id()));
            assertEquals(history.order().refundBudget().refunded(), finalOrder.refundBudget().refunded());
        }
    }

    @Test
    void undisputedRemainderCanShipAndReceiveAndNewParcelIsOutsideTheOldDispute() {
        try (var f = new Fixture()) {
            var history = prepare(f, 6, 3);
            String line = history.line();
            assertEquals(1, history.order().shippableQuantity(line));
            assertEquals(1, history.order().receivableQuantity(line, history.parcel().id(), 3));
            reject("OVERSHIP", () -> f.fulfill.ship(SELLER, f.key(), new Ship(history.order().id(),
                    Map.of(line, 2), "顺丰", "EXCESS", "", null)));
            var extra = f.fulfill.ship(SELLER, f.key(), new Ship(history.order().id(), Map.of(line, 1),
                    "顺丰", "SAFE", "", null));
            reject("OVER_RECEIPT",
                    () -> f.fulfill.receive(BUYER, f.key(), new Receive(history.parcel().id(), Map.of(line, 2))));
            f.fulfill.receive(BUYER, f.key(), new Receive(history.parcel().id(), Map.of(line, 1)));
            f.fulfill.receive(BUYER, f.key(), new Receive(extra.id(), Map.of(line, 1)));
            reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED", () -> f.after.attributeRefundSource(SUPPORT, f.key(),
                    history.command(0, extra.id())));
        }
    }
}
