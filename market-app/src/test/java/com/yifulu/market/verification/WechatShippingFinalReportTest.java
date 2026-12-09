package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.CorrectTracking;
import com.yifulu.market.api.dto.ScalarRequests.WechatShippingRetry;
import com.yifulu.market.cases.WechatShippingSyncCases;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static com.yifulu.market.verification.WechatShippingAcknowledgementTest.*;
import static org.junit.jupiter.api.Assertions.*;

class WechatShippingFinalReportTest {
    enum Scenario {
        DISPLAY_ONLY, MANUAL_RETRY, NEW_TRACKING, PRE_GUARD_SNAPSHOT, FINAL_REJECTED
    }

    @ParameterizedTest
    @EnumSource(Scenario.class)
    void queuedFinalCannotRepeatUnknownPartial(Scenario scenario) {
        try (var f = new MarketTestWorld()) {
            verify(f, scenario);
        }
    }

    /** Temporary IT bridge for WechatSplitDeliveryIT until ITs migrate to MarketTestWorld. */
    static void verify(CoreVerification.Fixture legacy, Scenario scenario) {
        verify(new MarketTestWorld(legacy.db), scenario);
    }

    static void verify(MarketTestWorld f, Scenario scenario) {
        var order = f.order(f.offer(1, 1, 8).id(), 3);
        f.paid(order);
        var a = entry(f, f.ship(order, 1));
        var b = entry(f, f.ship(order, 1));
        var calls = new ArrayList<WechatShippingPort.UploadCommand>();
        var channel = new WechatShippingPort() {
            boolean rejectB;
            boolean rejectFinal = scenario == Scenario.FINAL_REJECTED;
            public boolean configured() {
                return true;
            }
            public UploadResult upload(UploadCommand cmd) {
                calls.add(cmd);
                if (calls.size() == 1)
                    throw new IllegalStateException("A partial applied; reply lost");
                if ((rejectB && cmd.shipmentId().equals(b.shipmentId())) || (rejectFinal && cmd.allDelivered()))
                    return new UploadResult(false, 17, "rejected", "");
                return new UploadResult(true, 0, "", "ack-" + calls.size());
            }
        };
        var worker = new WechatShippingSyncCases(f.s, channel);
        insert(f, a);
        worker.sweep();
        var original = calls.get(0);
        assertFalse(original.allDelivered());
        assertTrue(f.get(WechatShippingSync.class, a.id()).awaitingVerification());
        insert(f, b);
        worker.sweep();
        assertEquals("ack-2", f.get(WechatShippingSync.class, b.id()).providerTraceId());
        refundOne(f, order);
        var queued = f.get(WechatShippingSync.class, a.id());
        assertEquals("PENDING", queued.state());
        assertTrue(queued.finalReportOnly());
        if (scenario == Scenario.PRE_GUARD_SNAPSHOT) {
            // Previous release persisted PENDING with no indication why it requeued the partial.
            var fields = new LinkedHashMap<Object, Object>((Map<?, ?>) f.json.parse(f.json.encode(queued)));
            fields.remove("finalReportOnly");
            fields.put("version", queued.version() + 1);
            var restored = f.json.decodeSnapshot(f.json.encode(fields), WechatShippingSync.class);
            f.db.transact(tx -> {
                tx.save(restored, queued.version());
                return null;
            });
        }
        if (scenario == Scenario.FINAL_REJECTED) {
            worker.sweep();
            assertEquals("FAILED", f.get(WechatShippingSync.class, a.id()).state());
            assertTrue(calls.get(2).allDelivered());
            f.time.add(60);
        }

        // B changes in a separate committed transaction, after A was queued and before reservation.
        f.fulfill.correctTracking(SELLER, f.key(),
                new CorrectTracking(b.shipmentId(), "corrected B", "YTO", "YTO-B", "verified"));
        channel.rejectB = true;
        if (scenario == Scenario.DISPLAY_ONLY)
            f.fulfill.correctTracking(SELLER, f.key(),
                    new CorrectTracking(a.shipmentId(), "renamed SF", "SF", a.trackingNo(), "verified"));
        var waiting = f.get(WechatShippingSync.class, a.id());
        int before = calls.size();
        var restarted = new WechatShippingSyncCases(f.s, channel);
        restarted.sweep();
        restarted.sweep();
        assertEquals(before + 1, calls.size());
        assertEquals(b.shipmentId(), calls.get(before).shipmentId());
        assertEquals("YTO-B", calls.get(before).trackingNo());
        assertFalse(calls.get(before).allDelivered());
        assertEquals(waiting, f.get(WechatShippingSync.class, a.id()));

        boolean authorizedPartial = scenario == Scenario.MANUAL_RETRY || scenario == Scenario.NEW_TRACKING;
        if (scenario == Scenario.MANUAL_RETRY) {
            var command = new WechatShippingRetry(a.id());
            reject("FORBIDDEN", () -> restarted.retry(BUYER, f.key(), command));
            String key = f.key();
            var reset = restarted.retry(FINANCE, key, command);
            assertFalse(reset.finalReportOnly());
            assertEquals(reset, restarted.retry(FINANCE, key, command));
        } else if (scenario == Scenario.NEW_TRACKING) {
            f.fulfill.correctTracking(SELLER, f.key(),
                    new CorrectTracking(a.shipmentId(), "corrected A", "SF", "SF-A2", "verified"));
        }
        if (authorizedPartial) {
            assertEquals(1, restarted.sweep().get("synced"));
            var partial = calls.get(before + 1);
            assertEquals(a.shipmentId(), partial.shipmentId());
            assertFalse(partial.allDelivered());
            if (scenario == Scenario.MANUAL_RETRY)
                assertEquals(original, partial);
            else
                assertEquals("SF-A2", partial.trackingNo());
        }

        channel.rejectB = false;
        channel.rejectFinal = false;
        f.time.add(60);
        restarted.sweep();
        restarted.sweep();
        assertEquals(0, restarted.sweep().get("synced"));
        assertEquals(before + 3, calls.size());
        var last = calls.get(calls.size() - 1);
        var finalParcel = authorizedPartial ? b : a;
        assertEquals(finalParcel.shipmentId(), last.shipmentId());
        assertTrue(last.allDelivered());
        assertEquals(authorizedPartial ? "YTO-B" : original.trackingNo(), last.trackingNo());
        assertTrue(calls.stream().allMatch(WechatShippingPort.UploadCommand::splitDelivery));
        for (var parcel : List.of(a, b)) {
            var row = f.get(WechatShippingSync.class, parcel.id());
            var own = calls.stream().filter(c -> c.shipmentId().equals(parcel.shipmentId())).toList();
            var latest = own.get(own.size() - 1);
            assertEquals("SYNCED", row.state());
            assertEquals("ack-" + (calls.lastIndexOf(latest) + 1), row.providerTraceId());
            assertEquals(latest.trackingNo(), row.trackingNo());
            assertEquals(latest.allDelivered(), row.lastUploadAllDelivered());
        }
    }
}
