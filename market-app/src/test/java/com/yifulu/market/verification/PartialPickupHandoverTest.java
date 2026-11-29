package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.PaymentCases;
import com.yifulu.market.cases.WechatPaymentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.operations.model.aggregate.Records.OutboxEvent;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class PartialPickupHandoverTest {
    private record History(TradeOrder order, Shipment parcel, String line, AfterSalesCase after, PaymentOrder paid) {
        void attribute(Fixture f, String source) {
            f.after.attributeRefundSource(SUPPORT, f.key(), new AttributeRefundSource(after.id(), line, source, 1,
                    after.evidenceIds().get(0), "核实完成"));
        }
    }

    private static History prepare(Fixture f, boolean mixedParcel) {
        String line = f.offer(1, 1, 10).id();
        var selections = new ArrayList<Commands.Selection>();
        selections.add(new Commands.Selection(line, 3, ""));
        var quantities = new TreeMap<String, Integer>();
        quantities.put(line, mixedParcel ? 1 : 2);
        if (mixedParcel) {
            String other = f.offer(1, 1, 10).id();
            selections.add(new Commands.Selection(other, 1, ""));
            quantities.put(other, 1);
        }
        var quote = f.checkout.preview(BUYER, f.key(), new Commands.Preview(selections, delivery("PICKUP")));
        var order = f.checkout.place(BUYER, f.key(), new PlaceOrder(quote.id()));
        WechatVerification.wechatUser(f);
        var port = new WechatVerification.FakePort();
        var payments = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
        var wx = new WechatPaymentCases(f.s, payments, f.after, port);
        var payment = payments.create(BUYER, f.key(), new PaymentCreate(order.id(), "WECHAT"));
        wx.prepare(BUYER, payment.id());
        port.fact = WechatVerification.fact(f, payment);
        wx.query(BUYER, payment.id());
        var parcel = f.fulfill.ship(SELLER, f.key(), new Ship(order.id(), quantities, "", "", "门店",
                f.time.instant().plusSeconds(600)));
        var after = f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(), "REFUND_ONLY", Map.of(line, 1),
                false, "核实备货来源", List.of(f.proof(BUYER, "AFTERSALES").id()), "PRE_RECEIPT", null));
        f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "同意"));
        var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
        f.db.transact(tx -> {
            var old = tx.get(AfterSalesCase.class, after.id());
            var fields = new TreeMap<String, Object>();
            ((Map<?, ?>) f.json.parse(f.json.encode(old))).forEach((k, v) -> fields.put((String) k, v));
            assertNotNull(fields.remove("refundTarget"));
            fields.remove("legacyRestockSource");
            fields.put("version", old.version() + 1);
            tx.save(f.json.convertSnapshot(fields, AfterSalesCase.class), old.version());
            return null;
        });
        port.refund = new WechatPayPort.RefundFact(payment.merchantId(), payment.payeeRef(),
                port.fact.outTradeNo(), f.s.security.hash(refund.id()).substring(0, 32), port.fact.transactionId(),
                "WX-" + refund.id(), payment.amountCents(), refund.amountCents(), "CNY", "SUCCESS", f.time.instant());
        wx.executeRefund(FINANCE, refund.id());
        var paid = f.get(PaymentOrder.class, "pay_" + order.id());
        return new History(order, parcel, line, after, paid);
    }

    @Test
    void fullyFrozenLineDoesNotPreventAnotherLineFromBeingHandedOver() {
        try (var f = new Fixture()) {
            var history = prepare(f, true);
            var parcel = history.parcel();
            String other = parcel.quantities().keySet().stream().filter(id -> !id.equals(history.line()))
                    .findFirst().orElseThrow();
            String code = f.fulfill.pickupCode(BUYER, parcel.id());
            assertPreview(f, parcel, code, other, false);
            var first = f.fulfill.pickup(SELLER, f.key(), new Pickup(parcel.id(), code));
            assertEquals(Map.of(other, 1), first.received());
            history.attribute(f, parcel.id());
            var closed = f.get(Shipment.class, parcel.id());
            assertEquals(first.received(), closed.quantities());
            assertEquals("RECEIVED", closed.state());
            assertEquals(closed.received(), f.get(TradeOrder.class, history.order().id()).received());
        }
    }

    @Test
    void aPreviewForOneUnitCannotSilentlyAuthorizeTwo() {
        try (var f = new Fixture()) {
            var history = prepare(f, false);
            var parcel = history.parcel();
            String code = f.fulfill.pickupCode(BUYER, parcel.id());
            assertPreview(f, parcel, code, history.line(), false);
            history.attribute(f, RefundBudget.UNSHIPPED);
            long events = f.count(OutboxEvent.class);
            reject("INVALID_PICKUP_CODE", () -> f.fulfill.lookupPickupByCode(SELLER, parcel.merchantId(), code));
            reject("INVALID_PICKUP_CODE", () -> f.fulfill.pickup(SELLER, f.key(), new Pickup(parcel.id(), code)));
            assertEquals(events, f.count(OutboxEvent.class));
            assertEquals(parcel, f.get(Shipment.class, parcel.id()));
            String next = f.fulfill.pickupCode(BUYER, parcel.id());
            assertEquals(f.s.security.pickupCode(parcel.id()), next);
            var role = f.authorization.create(SELLER, f.key(), new RoleCreate("MERCHANT", parcel.merchantId(),
                    "HANDOVER_CLERK", "核销员", Set.of("merchant.pickup.verify")));
            f.authorization.bind(SELLER, f.key(), new RoleBindingChange(OTHER.userId(), role.id(), "MERCHANT",
                    parcel.merchantId(), true));
            var command = new Pickup(parcel.id(), next);
            String key = f.key();
            var full = f.fulfill.pickup(OTHER, key, command);
            assertEquals(Map.of(history.line(), 2), full.received());
            f.authorization.bind(SELLER, f.key(), new RoleBindingChange(OTHER.userId(), role.id(), "MERCHANT",
                    parcel.merchantId(), false));
            reject("FORBIDDEN", () -> f.fulfill.pickup(OTHER, key, command));
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void oneSafeUnitCanBeHandedOverBeforeTheFrozenUnitIsAttributed(boolean refundUnshipped) {
        try (var f = new Fixture()) {
            var history = prepare(f, false);
            var order = history.order();
            var parcel = history.parcel();
            var line = history.line();
            var paid = history.paid();
            var budget = f.get(TradeOrder.class, order.id()).refundBudget();
            assertEquals(1, budget.pendingQuantity(line));

            String code = f.fulfill.pickupCode(BUYER, parcel.id());
            var command = new Pickup(parcel.id(), code);
            assertPreview(f, parcel, code, line, false);
            reject("FORBIDDEN", () -> f.fulfill.pickup(OTHER, f.key(), command));
            String key = f.key();
            var first = f.fulfill.pickup(SELLER, key, command);
            assertEquals("READY", first.state());
            assertEquals(Map.of(line, 2), first.quantities());
            assertEquals(Map.of(line, 1), first.received());
            assertEquals(first.received(), f.get(TradeOrder.class, order.id()).received());
            assertEquals(budget, f.get(TradeOrder.class, order.id()).refundBudget());
            reject("SHIPMENT_CANCEL_EXCEEDS_QUANTITY", () -> first.reduceOrCancelReadyPickup(Map.of(line, 2)));
            reject("OVER_RECEIPT", () -> f.fulfill.pickupCode(BUYER, parcel.id()));
            reject("OVER_RECEIPT", () -> f.fulfill.pickup(SELLER, f.key(), command));
            long events = f.count(OutboxEvent.class);
            assertEquals(first, f.fulfill.pickup(SELLER, key, command));
            assertEquals(events, f.count(OutboxEvent.class));

            // Consume the actual handover outbox event and capture the upload at the provider boundary.
            var uploads = new ArrayList<WechatShippingPort.UploadCommand>();
            var worker = new WechatShippingSyncCases(f.s, new WechatShippingPort() {
                public boolean configured() {
                    return true;
                }
                public UploadResult upload(UploadCommand cmd) {
                    uploads.add(cmd);
                    return new UploadResult(true, 0, "", "ack-" + uploads.size());
                }
            });
            f.jobs.attachWechatShipping(worker);
            f.jobs.dispatch();
            assertEquals(1, worker.sweep().get("synced"));
            assertFalse(uploads.get(0).allDelivered());

            history.attribute(f, refundUnshipped ? RefundBudget.UNSHIPPED : parcel.id());
            if (refundUnshipped) {
                var nextCode = f.fulfill.pickupCode(BUYER, parcel.id());
                assertNotEquals(code, nextCode);
                reject("INVALID_PICKUP_CODE", () -> f.fulfill.pickup(SELLER, f.key(), command));
                assertPreview(f, parcel, nextCode, line, true);
                var next = new Pickup(parcel.id(), nextCode);
                String nextKey = f.key();
                var second = f.fulfill.pickup(SELLER, nextKey, next);
                assertEquals(Map.of(line, 2), second.received());
                assertEquals(second, f.fulfill.pickup(SELLER, nextKey, next));
                assertEquals("COMPLETED", f.get(TradeOrder.class, order.id()).state());
            } else {
                var closed = f.get(Shipment.class, parcel.id());
                assertEquals(Map.of(line, 1), closed.quantities());
                assertEquals(first.received(), closed.received());
                assertEquals("ACTIVE", f.get(TradeOrder.class, order.id()).state());
                assertEquals(0, worker.sweep().get("synced"));
            }
            var closed = f.get(Shipment.class, parcel.id());
            assertEquals("RECEIVED", closed.state());
            assertEquals(closed.received(), f.get(TradeOrder.class, order.id()).received());
            assertEquals(paid, f.get(PaymentOrder.class, paid.id()));
            assertTrue(f.get(TradeOrder.class, order.id()).refundBudget().pendingAttribution().isEmpty());
            assertEquals(first, f.fulfill.pickup(SELLER, key, command));
            f.jobs.dispatch();
            assertEquals(refundUnshipped ? 1 : 0, worker.sweep().get("synced"));
            assertEquals(refundUnshipped ? List.of(false, true) : List.of(false),
                    uploads.stream().map(WechatShippingPort.UploadCommand::allDelivered).toList());
            assertTrue(uploads.stream().allMatch(u -> u.shipmentId().equals(parcel.id()) && u.logisticsType() == 4
                    && !u.splitDelivery()));
            assertEquals(0, worker.sweep().get("synced"));
        }
    }

    private static void assertPreview(Fixture f, Shipment parcel, String code, String line, boolean completes) {
        var preview = f.fulfill.lookupPickupByCode(SELLER, parcel.merchantId(), code);
        var lines = (List<?>) preview.get("lines");
        assertEquals(1, lines.size());
        var row = (Map<?, ?>) lines.get(0);
        assertEquals(line, row.get("lineId"));
        assertEquals(1, row.get("shipmentQty"));
        assertEquals(completes, preview.get("willCompleteOrder"));
    }
}
