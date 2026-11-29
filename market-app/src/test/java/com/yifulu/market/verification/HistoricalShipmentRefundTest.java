package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.operations.model.aggregate.Records.ReviewRecord;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.util.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class HistoricalShipmentRefundTest {
    record History(TradeOrder order, String line, String otherLine, Shipment first, Shipment second) {}
    static History prepare(Fixture f, boolean twoParcels) {
        return prepare(f, twoParcels, 4);
    }
    private static History prepare(Fixture f, boolean twoParcels, int ordered) {
        String item = f.offer(1, 1, 10).id();
        String other = f.offer(1, 1, 10).id();
        var preview = f.checkout.preview(BUYER, f.key(), new Commands.Preview(List.of(
                new Commands.Selection(item, ordered, ""), new Commands.Selection(other, 1, "")), delivery("SHIP")));
        var order = f.checkout.place(BUYER, f.key(), new PlaceOrder(preview.id()));
        f.paid(order);
        String line = order.lines().stream().filter(l -> l.listingId().equals(item)).findFirst().orElseThrow().lineId();
        String otherLine = order.lines().stream().filter(l -> !l.lineId().equals(line)).findFirst().orElseThrow()
                .lineId();
        var first = f.fulfill.ship(SELLER, f.key(), new Ship(order.id(), Map.of(line, twoParcels ? 2 : 4, otherLine, 1),
                "顺丰", "HISTORY-FIRST", "", null));
        var second = twoParcels
                ? f.fulfill.ship(SELLER, f.key(), new Ship(order.id(), Map.of(line, 2),
                        "顺丰", "HISTORY-SECOND", "", null))
                : first;
        var after = f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(), "REFUND_ONLY", Map.of(line, 1),
                false, "运输损坏", List.of(f.proof(BUYER, "AFTERSALES").id()), "PRE_RECEIPT", second.id()));
        f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "同意"));
        var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
        f.after.confirmRefund(FINANCE, f.key(),
                new RefundConfirm(refund.id(), "HIST-" + f.key(), refund.amountCents()));
        // Rehydrate the old parcel wire format, while keeping the actual confirmed monetary transaction.
        f.db.transact(tx -> {
            var parcel = tx.getForUpdate(Shipment.class, second.id());
            var json = new TreeMap<String, Object>();
            ((Map<?, ?>) f.json.parse(f.json.encode(parcel))).forEach((k, v) -> json.put((String) k, v));
            assertNotNull(json.remove("inTransitRefunded"));
            json.put("version", parcel.version() + 1);
            tx.save(f.json.decodeSnapshot(f.json.encode(json), Shipment.class), parcel.version());
            return null;
        });
        return new History(f.get(TradeOrder.class, order.id()), line, otherLine, first, second);
    }
    @Test
    void ambiguousHistoryFreezesOnlyTheAffectedLineUntilIndependentAttribution() {
        try (var f = new Fixture()) {
            var history = prepare(f, true);
            var first = history.first();
            var second = history.second();
            String line = history.line();
            var pending = new Receive(first.id(), Map.of(line, 1));
            reject("HISTORICAL_SHIPMENT_REVIEW_REQUIRED", () -> f.fulfill.receive(BUYER, f.key(), pending));
            var evidence = List.of(f.proof(BUYER, "AFTERSALES").id());
            reject("HISTORICAL_SHIPMENT_REVIEW_REQUIRED", () -> f.after.open(BUYER, f.key(),
                    new AfterSalesOpen(history.order().id(), "REFUND_ONLY", Map.of(line, 1), false, "途中破损", evidence,
                            "PRE_RECEIPT", first.id())));
            f.fulfill.receive(BUYER, f.key(), new Receive(first.id(), Map.of(history.otherLine(), 1)));
            var expectedOrder = f.get(TradeOrder.class, history.order().id());
            var command = new AttributeHistoricalRefund(second.id(), line, 1, "经承运回单与旧退款核对");
            String key = f.key();
            reject("FORBIDDEN", () -> f.fulfill.attributeHistoricalRefund(SELLER, key, command));
            var updated = f.fulfill.attributeHistoricalRefund(SUPPORT, key, command);
            assertEquals(updated, f.fulfill.attributeHistoricalRefund(SUPPORT, key, command));
            assertEquals(expectedOrder, f.get(TradeOrder.class, expectedOrder.id()));
            assertEquals(Map.of(line, 1), updated.inTransitRefunded());
            reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED",
                    () -> f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(), command));
            var reviews = f.db.readOnly(tx -> tx.query(ReviewRecord.class, Repository.Query.all()));
            assertEquals(1,
                    reviews.stream()
                            .filter(r -> r.targetId().equals(second.id()) && r.ownerId().equals(SUPPORT.userId())
                                    && r.reason().equals(command.reason()))
                            .count());
            f.fulfill.receive(BUYER, f.key(), new Receive(first.id(), Map.of(line, 2)));
            f.fulfill.receive(BUYER, f.key(), new Receive(second.id(), Map.of(line, 1)));
            assertEquals("COMPLETED", f.get(TradeOrder.class, expectedOrder.id()).state());
        }
    }
    @Test
    void outstandingUnshippedUnitCannotBypassAmbiguousHistoricalParcelAttribution() {
        try (var f = new Fixture()) {
            var h = prepare(f, true, 5);
            assertEquals(4, h.order().shipped().get(h.line()));
            var evidence = List.of(f.proof(BUYER, "AFTERSALES").id());
            String key = f.key();
            var request = new AfterSalesOpen(h.order().id(), "REFUND_ONLY", Map.of(h.line(), 1), false,
                    "未发部分退款", evidence, "PRE_RECEIPT", null);
            reject("HISTORICAL_SHIPMENT_REVIEW_REQUIRED", () -> f.after.open(BUYER, key, request));
            reject("HISTORICAL_SHIPMENT_REVIEW_REQUIRED", () -> f.after.open(BUYER, f.key(),
                    new AfterSalesOpen(h.order().id(), "REFUND_ONLY", Map.of(h.line(), 1), false, "未发部分退款", evidence)));
            assertEquals(h.order(), f.get(TradeOrder.class, h.order().id()));

            f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(),
                    new AttributeHistoricalRefund(h.second().id(), h.line(), 1, "已核对原包裹"));
            var accepted = f.after.open(BUYER, key, request);
            assertEquals(Map.of(h.line(), 1), accepted.refundTarget().unshipped());
            assertTrue(accepted.refundTarget().inTransit().isEmpty());
        }
    }
    @Test
    void soleOutstandingParcelCanReceiveOnlyItsHistoricalNetQuantity() {
        try (var f = new Fixture()) {
            var history = prepare(f, false);
            reject("OVER_RECEIPT", () -> f.fulfill.receive(BUYER, f.key(),
                    new Receive(history.first().id(), Map.of(history.line(), 4))));
            var receipt = f.fulfill.receive(BUYER, f.key(),
                    new Receive(history.first().id(), Map.of(history.line(), 3)));
            assertEquals(Map.of(history.line(), 1), receipt.inTransitRefunded());
        }
    }
}
