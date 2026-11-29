package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.cases.WechatShippingSyncCases;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.util.*;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class WechatShippingAcknowledgementTest {
    private static class Provider implements WechatShippingPort {
        final List<UploadCommand> uploads = new ArrayList<>();
        Consumer<UploadCommand> duringFirst;
        boolean rejectFirst;

        public boolean configured() {
            return true;
        }

        public UploadResult upload(UploadCommand command) {
            uploads.add(command);
            int call = uploads.size();
            if (call == 1 && duringFirst != null)
                duringFirst.accept(command);
            boolean accepted = call != 1 || !rejectFirst;
            return new UploadResult(accepted, accepted ? 0 : 17, "", "ack-" + call);
        }
    }

    // Seed only the WeChat queue entry. Shipment, tracking correction, refund and sweep use real cases.
    private static WechatShippingSync entry(Fixture f, Shipment parcel) {
        boolean pickup = parcel.method() == DeliveryMethod.PICKUP;
        return new WechatShippingSync(WechatShippingSync.idForShipment(parcel.id()), 0, parcel.ownerId(),
                parcel.merchantId(), parcel.orderId(), parcel.id(), "pay_" + parcel.orderId(), "test-transaction",
                pickup ? 4 : 1, pickup ? "" : "SF", parcel.trackingNo(), "PENDING", 0, "", "",
                f.time.instant(), null, f.time.instant(), "test-payer");
    }

    private static void insert(Fixture f, WechatShippingSync sync) {
        f.db.transact(tx -> {
            tx.save(sync, -1);
            return null;
        });
    }

    private static void refundOne(Fixture f, TradeOrder order) {
        var after = f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(), "REFUND_ONLY",
                Map.of(order.lines().get(0).lineId(), 1), false, "退未交付余量",
                List.of(f.proof(BUYER, "AFTERSALES").id()), "PRE_RECEIPT", null));
        f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "ok"));
        var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
        f.after.confirmRefund(FINANCE, f.key(), new RefundConfirm(refund.id(), f.key(), refund.amountCents()));
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void oldPartialReplyArrivesAfterCorrectedFinalReply(boolean oldAccepted) {
        try (var f = new Fixture()) {
            var order = f.order(f.offer(1, 1, 5).id(), 2);
            f.paid(order);
            var parcel = f.ship(order, 1);
            var sync = entry(f, parcel);
            insert(f, sync);
            var provider = new Provider();
            var older = new WechatShippingSyncCases(f.s, provider);
            var newer = new WechatShippingSyncCases(f.s, provider);
            provider.rejectFirst = !oldAccepted;
            provider.duringFirst = old -> {
                assertFalse(old.allDelivered());
                assertTrue(old.splitDelivery());
                assertEquals(parcel.trackingNo(), old.trackingNo());
                f.fulfill.correctTracking(SELLER, f.key(),
                        new CorrectTracking(parcel.id(), "顺丰", "SF", "SF-NEW", "换单"));
                refundOne(f, order);
                assertEquals(1, newer.sweep().get("synced"));
                assertEquals("ack-2", f.get(WechatShippingSync.class, sync.id()).providerTraceId());
            };
            assertEquals(1, older.sweep().get("skipped"));
            var current = f.get(WechatShippingSync.class, sync.id());
            assertEquals("ack-2", current.providerTraceId());
            assertEquals(oldAccepted ? "PENDING" : "SYNCED", current.state());
            assertEquals(oldAccepted ? 1 : 0, newer.sweep().get("synced"));
            assertEquals(oldAccepted ? 3 : 2, provider.uploads.size());
            for (var command : provider.uploads.subList(1, provider.uploads.size())) {
                assertEquals("SF-NEW", command.trackingNo());
                assertTrue(command.allDelivered());
                assertTrue(command.splitDelivery(), "The first partial upload was already in flight");
            }
            assertEquals("SYNCED", f.get(WechatShippingSync.class, sync.id()).state());
            assertEquals(0, newer.sweep().get("synced"));
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void legacyExpressSnapshotUsesPriorAcceptanceWhenRefundCompletesDelivery(boolean previouslyAccepted) {
        try (var f = new Fixture()) {
            var order = f.order(f.offer(1, 1, 5).id(), 2);
            f.paid(order);
            var sync = entry(f, f.ship(order, 1));
            var historical = previouslyAccepted ? sync.markSynced("old-ack", f.time.instant()) : sync;
            var fields = new LinkedHashMap<>((Map<?, ?>) f.json.parse(f.json.encode(historical)));
            assertNotNull(fields.remove("reportedSplitDelivery"));
            var restored = f.json.decodeSnapshot(f.json.encode(fields), WechatShippingSync.class);
            // Import a historical aggregate at its persisted version.
            if (previouslyAccepted)
                insert(f, sync);
            f.db.transact(tx -> {
                tx.save(restored, restored.version() - 1);
                return null;
            });
            refundOne(f, order);
            var provider = new Provider();
            var worker = new WechatShippingSyncCases(f.s, provider);
            assertEquals(1, worker.sweep().get("synced"));
            var last = provider.uploads.get(0);
            assertEquals(sync.shipmentId(), last.shipmentId());
            assertTrue(last.allDelivered());
            assertEquals(previouslyAccepted, last.splitDelivery());
            assertEquals(0, worker.sweep().get("synced"));
        }
    }

    @Test
    void refundCancellingRemainingReadyPickupFinalizesHandedOverParcelOnly() {
        try (var f = new Fixture()) {
            var quote = f.previewPickup(f.offer(1, 1, 5).id(), 2);
            var order = f.checkout.place(BUYER, f.key(), new PlaceOrder(quote.id()));
            f.paid(order);
            var handed = f.ship(order, 1);
            var ready = f.ship(order, 1);
            f.fulfill.pickup(SELLER, f.key(), new Pickup(handed.id(), f.fulfill.pickupCode(BUYER, handed.id())));
            var sync = entry(f, handed);
            insert(f, sync);
            var provider = new Provider();
            var worker = new WechatShippingSyncCases(f.s, provider);
            assertEquals(1, worker.sweep().get("synced"));
            assertFalse(provider.uploads.get(0).allDelivered());
            assertEquals("READY", f.get(Shipment.class, ready.id()).state());
            refundOne(f, order);
            assertEquals("CANCELLED", f.get(Shipment.class, ready.id()).state());
            assertTrue(f.db.readOnly(tx -> tx.find(WechatShippingSync.class,
                    WechatShippingSync.idForShipment(ready.id())).isEmpty()).booleanValue());
            assertEquals(1, worker.sweep().get("synced"));
            assertTrue(provider.uploads.get(1).allDelivered());
            assertEquals(2, provider.uploads.size());
            for (var command : provider.uploads) {
                assertEquals(handed.id(), command.shipmentId());
                assertEquals(4, command.logisticsType());
                assertFalse(command.splitDelivery());
            }
            assertEquals(0, worker.sweep().get("synced"));
        }
    }
}
