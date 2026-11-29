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
import java.util.*;
import org.junit.jupiter.api.Test;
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
