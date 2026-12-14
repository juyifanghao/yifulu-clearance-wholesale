package com.yifulu.market.trigger;

import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ShippingReceiptProjectionTest {
    @Test
    void financeCanIdentifyAQueuedFinalWithoutOfferingAnActiveUploadForRetry() {
        var now = Instant.parse("2026-11-30T00:00:00Z");
        var pending = new WechatShippingSync("wxship_package", 0, "buyer", "shop", "order", "package",
                "payment", "transaction", 1, "SF", "SF-1", "PENDING", 0, "", "", now, null, now);
        assertEquals("", CommandResponseMapper.from(pending).lastError());
        var partial = pending.beginUpload(true, false, now);
        var unknown = partial.awaitVerification(now.plusSeconds(300));
        assertEquals("WECHAT_SHIPPING_VERIFY_RESULT", CommandResponseMapper.from(unknown).lastError());
        var finalReport = unknown.requeueFinalDelivery(now.plusSeconds(300));
        assertEquals("WECHAT_SHIPPING_WAITING_FOR_FINAL", CommandResponseMapper.from(finalReport).lastError());
        var active = finalReport.beginUpload(true, true, now.plusSeconds(301));
        assertFalse(active.waitingForFinalReport());
        assertTrue(active.uploadInProgress());
        assertEquals("WECHAT_SHIPPING_IN_PROGRESS", CommandResponseMapper.from(active).lastError());
        var repair = active.requireRepairAfterUpload();
        assertTrue(repair.uploadInProgress());
        assertEquals("WECHAT_SHIPPING_IN_PROGRESS", CommandResponseMapper.from(repair).lastError());
        assertEquals("", CommandResponseMapper.from(active.markSynced("trace", now.plusSeconds(302))).lastError());
    }
}
