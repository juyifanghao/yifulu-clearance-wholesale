package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.fulfillment.CorrectTrackingRequestDTO;
import com.yifulu.market.api.dto.fulfillment.PickupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.WechatShippingRetryRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.util.*;
import java.util.function.Consumer;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.junit.jupiter.params.provider.CsvSource;
import static com.yifulu.market.verification.MarketTestWorld.*;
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
    static WechatShippingSync entry(MarketTestWorld f, Shipment parcel) {
        boolean pickup = parcel.method() == DeliveryMethod.PICKUP;
        return new WechatShippingSync(WechatShippingSync.idForShipment(parcel.id()), 0, parcel.ownerId(),
                parcel.merchantId(), parcel.orderId(), parcel.id(), "pay_" + parcel.orderId(), "test-transaction",
                pickup ? 4 : 1, pickup ? "" : "SF", parcel.trackingNo(), "PENDING", 0, "", "",
                f.time.instant(), null, f.time.instant(), "test-payer");
    }

    static WechatShippingSync insert(MarketTestWorld f, WechatShippingSync sync) {
        return f.db.transact(tx -> {
            var existing = tx.find(WechatShippingSync.class, sync.id()).orElse(null);
            if (existing == null) {
                tx.save(sync, -1);
                return sync;
            }
            var replaced = new WechatShippingSync(sync.id(), existing.version() + 1, sync.buyerUserId(),
                    sync.merchantId(), sync.orderId(), sync.shipmentId(), sync.paymentId(), sync.transactionId(),
                    sync.logisticsType(), sync.expressCompany(), sync.trackingNo(), sync.state(), sync.attempts(),
                    sync.lastError(), sync.providerTraceId(), sync.nextAttemptAt(), sync.syncedAt(),
                    sync.updatedAt(), sync.payerOpenId(), sync.reportedSplitDelivery(),
                    sync.lastUploadAllDelivered(), sync.finalReportOnly());
            tx.save(replaced, existing.version());
            return replaced;
        });
    }

    static void refundOne(MarketTestWorld f, TradeOrder order) {
        var after = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(order.id(), "REFUND_ONLY",
                Map.of(order.lines().get(0).lineId(), 1), false, "退未交付余量",
                List.of(f.proof(BUYER, "AFTERSALES").id()), "PRE_RECEIPT", null));
        f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(after.id(), true, "ok"));
        var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(after.id()));
        f.after.confirmRefund(FINANCE, f.key(),
                new RefundConfirmRequestDTO(refund.id(), f.key(), refund.amountCents()));
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void oldPartialReplyArrivesAfterCorrectedFinalReply(boolean oldAccepted) {
        try (var f = new MarketTestWorld()) {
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
                        new CorrectTrackingRequestDTO(parcel.id(), "顺丰", "SF", "SF-NEW", "换单"));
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
    void lostOldReplyAfterNewerAcceptanceRepairsOnlyChangedReport(boolean correctTracking) {
        try (var f = new MarketTestWorld()) {
            var order = f.order(f.offer(1, 1, 8).id(), 2);
            f.paid(order);
            var parcel = f.ship(order, 1);
            var sync = entry(f, parcel);
            insert(f, sync);
            var channelTracking = new ArrayList<String>();
            var provider = new Provider() {
                @Override
                public UploadResult upload(UploadCommand command) {
                    boolean first = uploads.isEmpty();
                    var reply = super.upload(command);
                    channelTracking.add(command.trackingNo());
                    if (first)
                        throw new IllegalStateException("accepted, reply lost");
                    return reply;
                }
            };
            var newer = new WechatShippingSyncCases(f.s, provider);
            String latest = correctTracking ? "SF-NEW" : parcel.trackingNo();
            provider.duringFirst = old -> {
                if (correctTracking) {
                    f.fulfill.correctTracking(SELLER, f.key(),
                            new CorrectTrackingRequestDTO(parcel.id(), "顺丰", "SF", latest, "换单"));
                } else {
                    var retry = new WechatShippingRetryRequestDTO(sync.id());
                    f.time.add(299);
                    assertEquals(0, newer.sweep().get("synced"));
                    assertTrue(f.get(WechatShippingSync.class, sync.id()).uploadInProgress());
                    reject("WECHAT_SHIPPING_NOT_RETRYABLE", () -> newer.retry(FINANCE, f.key(), retry));
                    f.time.add(1);
                    assertEquals(0, newer.sweep().get("synced"));
                    var unknown = f.get(WechatShippingSync.class, sync.id());
                    assertEquals("DEAD", unknown.state());
                    assertEquals("WECHAT_SHIPPING_VERIFY_RESULT", unknown.lastError());
                    assertEquals("", unknown.providerTraceId());
                    assertEquals(List.of(old), provider.uploads);
                    f.time.add(1);
                    assertEquals(0, new WechatShippingSyncCases(f.s, provider).sweep().get("synced"));
                    reject("FORBIDDEN", () -> newer.retry(BUYER, f.key(), retry));
                    String key = f.key();
                    var queued = newer.retry(FINANCE, key, retry);
                    assertEquals("PENDING", queued.state());
                    assertEquals(queued, newer.retry(FINANCE, key, retry));
                }
                assertEquals(1, newer.sweep().get("synced"));
                assertEquals("ack-2", f.get(WechatShippingSync.class, sync.id()).providerTraceId());
            };
            assertEquals(1, new WechatShippingSyncCases(f.s, provider).sweep().get("skipped"));
            assertEquals(List.of(latest, parcel.trackingNo()), channelTracking);
            var afterLoss = f.get(WechatShippingSync.class, sync.id());
            assertEquals("ack-2", afterLoss.providerTraceId());
            assertEquals(latest, afterLoss.trackingNo());
            assertEquals(correctTracking ? "PENDING" : "SYNCED", afterLoss.state());
            assertEquals(correctTracking ? 1 : 0, newer.sweep().get("synced"));
            assertEquals(correctTracking ? List.of(latest, parcel.trackingNo(), latest) : List.of(latest, latest),
                    channelTracking);
            assertTrue(provider.uploads.stream().allMatch(c -> c.splitDelivery() && !c.allDelivered()));
            var repaired = f.get(WechatShippingSync.class, sync.id());
            assertEquals("SYNCED", repaired.state());
            var expectedTracking = correctTracking
                    ? List.of(parcel.trackingNo(), latest, latest)
                    : List.of(parcel.trackingNo(), latest);
            assertEquals(expectedTracking,
                    provider.uploads.stream().map(WechatShippingPort.UploadCommand::trackingNo).toList());
            assertEquals(latest, repaired.trackingNo());
            assertEquals(correctTracking ? "ack-3" : "ack-2", repaired.providerTraceId());
            assertEquals(Map.of("synced", 0, "skipped", 0, "failed", 0), newer.sweep());
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void expiredReservationsAcceptAChangedTrackingNumber(boolean legacy) {
        try (var f = new MarketTestWorld()) {
            var order = f.order(f.offer(1, 1, 5).id(), 2);
            f.paid(order);
            var parcel = f.ship(order, 1);
            var row = insert(f, entry(f, parcel));
            var now = f.time.instant();
            int timeout = legacy ? 120 : 300;
            // #102 stored its lease in nextAttemptAt and could reserve an already FAILED row.
            var reserved = legacy
                    ? new WechatShippingSync(row.id(), row.version() + 1, row.buyerUserId(), row.merchantId(),
                            row.orderId(), row.shipmentId(), row.paymentId(), row.transactionId(), 1, "SF",
                            row.trackingNo(), "FAILED", 2, "prior rejection", "", now.plusSeconds(timeout), null, now,
                            row.payerOpenId(), true)
                    : row.beginUpload(true, now);
            f.db.transact(tx -> {
                tx.save(reserved, row.version());
                return null;
            });
            var port = new Provider();
            var worker = new WechatShippingSyncCases(f.s, port);
            f.time.add(timeout - 1);
            worker.sweep();
            assertEquals(reserved, f.get(WechatShippingSync.class, row.id()));
            f.time.add(1);
            new WechatShippingSyncCases(f.s, port).sweep();
            var unknown = f.get(WechatShippingSync.class, row.id());
            assertEquals("DEAD", unknown.state());
            assertEquals("WECHAT_SHIPPING_VERIFY_RESULT", unknown.lastError());
            assertEquals("", unknown.providerTraceId());
            assertTrue(unknown.reportedSplitDelivery());
            f.fulfill.correctTracking(SELLER, f.key(),
                    new CorrectTrackingRequestDTO(parcel.id(), "顺丰", "SF", "SF-REVIEWED", "核实新单号"));
            assertTrue(port.uploads.isEmpty());
            var queued = f.get(WechatShippingSync.class, row.id());
            assertEquals("PENDING", queued.state());
            assertEquals("", queued.providerTraceId());
            assertEquals("SF-REVIEWED", queued.trackingNo());
            assertEquals(1, worker.sweep().get("synced"));
            assertEquals(0, worker.sweep().get("synced"));
            assertEquals(List.of("SF-REVIEWED"),
                    port.uploads.stream().map(WechatShippingPort.UploadCommand::trackingNo).toList());
            var confirmed = f.get(WechatShippingSync.class, row.id());
            assertEquals("ack-1", confirmed.providerTraceId());
            assertEquals("SF-REVIEWED", confirmed.trackingNo());
            assertEquals("SYNCED", confirmed.state());
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void lateOldAcceptanceDuringCorrectedUploadRequiresExactlyOneRepair(boolean manualRetry) throws Exception {
        try (var f = new MarketTestWorld()) {
            var order = f.order(f.offer(1, 1, 5).id(), 2);
            f.paid(order);
            var parcel = f.ship(order, 1);
            var sync = entry(f, parcel);
            insert(f, sync);
            var calls = new CopyOnWriteArrayList<String>();
            var firstStarted = new CountDownLatch(1);
            var secondStarted = new CountDownLatch(1);
            var releaseFirst = new CountDownLatch(1);
            var releaseSecond = new CountDownLatch(1);
            var port = new WechatShippingPort() {
                public boolean configured() {
                    return true;
                }
                public UploadResult upload(UploadCommand command) {
                    calls.add(command.trackingNo());
                    int call = calls.size();
                    if (call <= 2) {
                        (call == 1 ? firstStarted : secondStarted).countDown();
                        try {
                            assertTrue((call == 1 ? releaseFirst : releaseSecond).await(8, TimeUnit.SECONDS));
                        } catch (InterruptedException error) {
                            Thread.currentThread().interrupt();
                            throw new AssertionError(error);
                        }
                    }
                    return new UploadResult(true, 0, "", "ack-" + call);
                }
            };
            var older = new WechatShippingSyncCases(f.s, port);
            var newer = new WechatShippingSyncCases(f.s, port);
            var pool = Executors.newFixedThreadPool(2);
            try {
                var first = pool.submit(older::sweep);
                assertTrue(firstStarted.await(8, TimeUnit.SECONDS));
                if (manualRetry) {
                    f.time.add(300);
                    newer.sweep();
                    assertEquals("DEAD", f.get(WechatShippingSync.class, sync.id()).state());
                    newer.retry(FINANCE, f.key(), new WechatShippingRetryRequestDTO(sync.id()));
                }
                f.fulfill.correctTracking(SELLER, f.key(),
                        new CorrectTrackingRequestDTO(parcel.id(), "顺丰", "SF", "SF-NEW", "更正"));
                var second = pool.submit(newer::sweep);
                assertTrue(secondStarted.await(8, TimeUnit.SECONDS));
                releaseFirst.countDown();
                assertEquals(1, first.get(8, TimeUnit.SECONDS).get("skipped"));
                assertEquals(0, older.sweep().get("synced"));
                assertEquals(List.of(parcel.trackingNo(), "SF-NEW"), calls);
                var active = f.get(WechatShippingSync.class, sync.id());
                assertTrue(active.uploadInProgress());
                assertEquals("", active.providerTraceId());
                releaseSecond.countDown();
                assertEquals(1, second.get(8, TimeUnit.SECONDS).get("synced"));
                var repair = f.get(WechatShippingSync.class, sync.id());
                assertEquals("PENDING", repair.state());
                assertEquals("ack-2", repair.providerTraceId());
                assertEquals(1, older.sweep().get("synced"));
                assertEquals(0, newer.sweep().get("synced"));
                assertEquals(List.of(parcel.trackingNo(), "SF-NEW", "SF-NEW"), calls);
                var confirmed = f.get(WechatShippingSync.class, sync.id());
                assertEquals("SYNCED", confirmed.state());
                assertEquals("SF-NEW", confirmed.trackingNo());
                assertEquals("ack-3", confirmed.providerTraceId());
            } finally {
                releaseFirst.countDown();
                releaseSecond.countDown();
                pool.shutdownNow();
            }
        }
    }

    @ParameterizedTest
    @CsvSource({"DISPLAY,ACCEPT", "DISPLAY,LOST", "COURIER,ACCEPT", "COURIER,REJECT", "TRACKING,ACCEPT",
            "TRACKING,LOST", "FINAL,ACCEPT", "FINAL,LOST", "FINAL,REJECT"})
    void correctionAfterTimeoutUsesTheActualChannelFields(String change, String oldReply) {
        try (var f = new MarketTestWorld()) {
            verifyCorrectionAfterTimeout(f, change, oldReply);
        }
    }

    static void verifyCorrectionAfterTimeout(MarketTestWorld f, String change, String oldReply) {
        var order = f.order(f.offer(1, 1, 5).id(), 2);
        f.paid(order);
        var parcel = f.ship(order, 1);
        var row = entry(f, parcel);
        insert(f, row);
        boolean different = !change.equals("DISPLAY");
        String courier = change.equals("COURIER") ? "YTO" : "SF";
        String tracking = change.equals("TRACKING") ? "SF-NEW" : parcel.trackingNo();
        boolean complete = change.equals("FINAL");
        var port = new Provider() {
            public UploadResult upload(UploadCommand command) {
                boolean first = uploads.isEmpty();
                var reply = super.upload(command);
                if (first && oldReply.equals("LOST"))
                    throw new IllegalStateException("channel applied old report; reply lost");
                return reply;
            }
        };
        port.rejectFirst = oldReply.equals("REJECT");
        var second = new WechatShippingSyncCases(f.s, port);
        port.duringFirst = old -> {
            f.time.add(300);
            second.sweep();
            var expired = f.get(WechatShippingSync.class, row.id());
            assertEquals("DEAD", expired.state());
            assertEquals("WECHAT_SHIPPING_VERIFY_RESULT", expired.lastError());
            assertEquals(List.of(old), port.uploads);
            if (complete)
                refundOne(f, order);
            else
                f.fulfill.correctTracking(SELLER, f.key(),
                        new CorrectTrackingRequestDTO(parcel.id(), "承运商显示名称", courier, tracking, "核实面单"));
            assertEquals(different ? 1 : 0, second.sweep().get("synced"));
            assertEquals(different ? "ack-2" : "", f.get(WechatShippingSync.class, row.id()).providerTraceId());
        };
        assertEquals(1, new WechatShippingSyncCases(f.s, port).sweep().get("skipped"));
        boolean needsRepair = different && !oldReply.equals("REJECT");
        assertEquals(needsRepair ? 1 : 0, second.sweep().get("synced"));
        assertEquals(0, second.sweep().get("synced"));
        int calls = needsRepair ? 3 : different ? 2 : 1;
        assertEquals(calls, port.uploads.size());
        for (int i = 0; i < calls; i++) {
            var sent = port.uploads.get(i);
            assertEquals(parcel.id(), sent.shipmentId());
            assertEquals(i == 0 ? "SF" : courier, sent.expressCompany());
            assertEquals(i == 0 ? parcel.trackingNo() : tracking, sent.trackingNo());
            assertEquals(i > 0 && complete, sent.allDelivered());
            assertTrue(sent.splitDelivery());
        }
        var latest = f.get(WechatShippingSync.class, row.id());
        assertEquals(different ? "SYNCED" : "DEAD", latest.state());
        assertEquals(different ? "ack-" + calls : "", latest.providerTraceId());
        assertEquals(courier, latest.expressCompany());
        assertEquals(tracking, latest.trackingNo());
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void legacyUnknownNeedsProofOfPartialDeliveryBeforeSendingTheFinalReport(boolean completingRefund) {
        try (var f = new MarketTestWorld()) {
            var order = f.order(f.offer(1, 1, 8).id(), completingRefund ? 3 : 2);
            f.paid(order);
            var legacyParcel = insert(f, entry(f, f.ship(order, 1)));
            var sibling = entry(f, f.ship(order, 1));
            var now = f.time.instant();
            var snapshot = new WechatShippingSync(legacyParcel.id(), legacyParcel.version() + 1,
                    legacyParcel.buyerUserId(), legacyParcel.merchantId(), order.id(), legacyParcel.shipmentId(),
                    legacyParcel.paymentId(), legacyParcel.transactionId(), 1, "SF", legacyParcel.trackingNo(),
                    "PENDING", 0, "", "", now.plusSeconds(120), null, now, legacyParcel.payerOpenId(), true);
            var fields = new LinkedHashMap<>((Map<?, ?>) f.json.parse(f.json.encode(snapshot)));
            fields.remove("lastUploadAllDelivered");
            var restored = f.json.decodeSnapshot(f.json.encode(fields), WechatShippingSync.class);
            f.db.transact(tx -> {
                tx.save(restored, legacyParcel.version());
                return null;
            });
            var provider = new Provider();
            var worker = new WechatShippingSyncCases(f.s, provider);
            f.time.add(120);
            worker.sweep();
            insert(f, sibling);
            if (completingRefund)
                refundOne(f, order);
            var unknown = f.get(WechatShippingSync.class, legacyParcel.id());
            assertTrue(unknown.awaitingVerification());
            assertEquals(completingRefund ? Boolean.FALSE : null, unknown.lastUploadAllDelivered());
            worker.sweep();
            f.time.add(900);
            worker.sweep();
            assertEquals(completingRefund ? List.of(false, true) : List.of(false),
                    provider.uploads.stream().map(WechatShippingPort.UploadCommand::allDelivered).toList());
            assertEquals("ack-1", f.get(WechatShippingSync.class, sibling.id()).providerTraceId());
            var result = f.get(WechatShippingSync.class, legacyParcel.id());
            assertEquals(completingRefund ? "ack-2" : "", result.providerTraceId());
            assertEquals(completingRefund ? "SYNCED" : "DEAD", result.state());
            assertEquals(0, worker.sweep().get("synced"));
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void siblingAcknowledgementReopensOnlyAPreviouslyPartialUnknown(boolean previouslyFinal) {
        try (var f = new MarketTestWorld()) {
            var order = f.order(f.offer(1, 1, 5).id(), 2);
            f.paid(order);
            var first = entry(f, f.ship(order, 1));
            var sibling = entry(f, f.ship(order, 1));
            insert(f, first);
            if (previouslyFinal) {
                var savedSibling = insert(f, sibling);
                f.db.transact(tx -> {
                    tx.save(savedSibling.markSynced("earlier", f.time.instant()), savedSibling.version());
                    return null;
                });
            }
            var port = new Provider();
            var worker = new WechatShippingSyncCases(f.s, port);
            port.duringFirst = old -> {
                assertEquals(first.shipmentId(), old.shipmentId());
                assertEquals(previouslyFinal, old.allDelivered());
                f.time.add(300);
                worker.sweep();
                assertEquals("DEAD", f.get(WechatShippingSync.class, first.id()).state());
                if (previouslyFinal)
                    f.fulfill.correctTracking(SELLER, f.key(),
                            new CorrectTrackingRequestDTO(sibling.shipmentId(), "换单", "SF", "SF-SIBLING", "更正"));
                else
                    insert(f, sibling);
                assertEquals(1, worker.sweep().get("synced"));
                assertEquals(previouslyFinal ? 0 : 1, worker.sweep().get("synced"));
            };
            assertEquals(1, worker.sweep().get("skipped"));
            assertEquals(previouslyFinal ? 0 : 1, worker.sweep().get("synced"));
            assertEquals(0, worker.sweep().get("synced"));
            assertEquals(previouslyFinal
                    ? List.of(first.shipmentId(), sibling.shipmentId())
                    : List.of(first.shipmentId(), sibling.shipmentId(), first.shipmentId(), first.shipmentId()),
                    port.uploads.stream().map(WechatShippingPort.UploadCommand::shipmentId).toList());
            assertEquals(previouslyFinal ? List.of(true, false) : List.of(false, false, true, true),
                    port.uploads.stream().map(WechatShippingPort.UploadCommand::allDelivered).toList());
            var result = f.get(WechatShippingSync.class, first.id());
            assertEquals(previouslyFinal ? "DEAD" : "SYNCED", result.state());
            assertEquals(previouslyFinal ? "" : "ack-4", result.providerTraceId());
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void finalReportSurvivesSiblingAcceptanceJustBeforeTheOldResultBecomesUnknown(boolean timeout) {
        try (var f = new MarketTestWorld()) {
            var order = f.order(f.offer(1, 1, 5).id(), 2);
            f.paid(order);
            var first = entry(f, f.ship(order, 1));
            var sibling = entry(f, f.ship(order, 1));
            insert(f, first);
            var port = new Provider() {
                public UploadResult upload(UploadCommand cmd) {
                    boolean firstCall = uploads.isEmpty();
                    var result = super.upload(cmd);
                    if (firstCall && !timeout)
                        throw new IllegalStateException("reply lost");
                    return result;
                }
            };
            var worker = new WechatShippingSyncCases(f.s, port);
            port.duringFirst = old -> {
                insert(f, sibling);
                assertEquals(1, worker.sweep().get("synced"));
                assertTrue(f.get(WechatShippingSync.class, first.id()).uploadInProgress());
                if (timeout) {
                    f.time.add(300);
                    worker.sweep();
                }
            };
            worker.sweep();
            assertEquals(1, worker.sweep().get("synced"));
            assertEquals(0, worker.sweep().get("synced"));
            assertEquals(List.of(first.shipmentId(), sibling.shipmentId(), first.shipmentId()),
                    port.uploads.stream().map(WechatShippingPort.UploadCommand::shipmentId).toList());
            assertEquals(List.of(false, false, true),
                    port.uploads.stream().map(WechatShippingPort.UploadCommand::allDelivered).toList());
            assertEquals("ack-3", f.get(WechatShippingSync.class, first.id()).providerTraceId());
        }
    }

    @Test
    void refundKeepsTheOutstandingPartialReportWhenASiblingHasNoAcknowledgement() {
        try (var f = new MarketTestWorld()) {
            var order = f.order(f.offer(1, 1, 8).id(), 3);
            f.paid(order);
            var parcels = new ArrayList<>(List.of(f.ship(order, 1), f.ship(order, 1)));
            parcels.sort(Comparator.comparing(Shipment::id));
            var deferred = insert(f, entry(f, parcels.get(0)));
            var uploading = insert(f, entry(f, parcels.get(1)));
            f.db.transact(tx -> {
                tx.save(deferred.markFailed("prior rejection", f.time.instant()), deferred.version());
                return null;
            });
            var port = new Provider();
            var worker = new WechatShippingSyncCases(f.s, port);
            port.duringFirst = partial -> {
                assertFalse(partial.allDelivered());
                refundOne(f, order);
                assertEquals(0, new WechatShippingSyncCases(f.s, port).sweep().get("synced"));
                assertEquals(List.of(partial), port.uploads);
            };
            assertEquals(1, worker.sweep().get("synced"));
            f.time.add(30);
            assertEquals(1, worker.sweep().get("synced"));
            assertEquals(0, worker.sweep().get("synced"));
            assertEquals(List.of(uploading.shipmentId(), deferred.shipmentId()),
                    port.uploads.stream().map(WechatShippingPort.UploadCommand::shipmentId).toList());
            assertEquals(List.of(false, true),
                    port.uploads.stream().map(WechatShippingPort.UploadCommand::allDelivered).toList());
            assertTrue(port.uploads.stream().allMatch(WechatShippingPort.UploadCommand::splitDelivery));
            assertEquals("ack-1", f.get(WechatShippingSync.class, uploading.id()).providerTraceId());
            assertEquals("ack-2", f.get(WechatShippingSync.class, deferred.id()).providerTraceId());
        }
    }

    @Test
    void carrierDisplayCorrectionPreservesAlreadyAcknowledgedWireReport() {
        try (var f = new MarketTestWorld()) {
            var order = f.order(f.offer(1, 1, 5).id(), 1);
            f.paid(order);
            var parcel = f.ship(order, 1);
            var sync = entry(f, parcel);
            insert(f, sync);
            var port = new Provider();
            var worker = new WechatShippingSyncCases(f.s, port);
            f.jobs.attachWechatShipping(worker);
            assertEquals(1, worker.sweep().get("synced"));
            var accepted = f.get(WechatShippingSync.class, sync.id());
            var corrected = f.fulfill.correctTracking(SELLER, f.key(),
                    new CorrectTrackingRequestDTO(parcel.id(), "顺丰速运", "SF", parcel.trackingNo(), "核实承运商显示名称"));
            assertEquals("顺丰速运", corrected.carrier());
            f.jobs.dispatch();
            assertEquals(0, worker.sweep().get("synced"));
            assertEquals(accepted, f.get(WechatShippingSync.class, sync.id()));
            assertEquals(List.of(parcel.trackingNo()),
                    port.uploads.stream().map(WechatShippingPort.UploadCommand::trackingNo).toList());
            assertEquals("ack-1", accepted.providerTraceId());
        }
    }

    @Test
    void pendingSiblingAcknowledgedWhileFailedParcelUploadIsInFlightProducesOneFinalReport() {
        try (var f = new MarketTestWorld()) {
            var order = f.order(f.offer(1, 1, 8).id(), 4);
            f.paid(order);
            var first = insert(f, entry(f, f.ship(order, 2)));
            var second = entry(f, f.ship(order, 2));
            f.db.transact(tx -> {
                tx.save(first.markFailed("prior failure", f.time.instant()), first.version());
                return null;
            });
            f.time.add(10);
            var provider = new Provider();
            var workerA = new WechatShippingSyncCases(f.s, provider);
            var workerB = new WechatShippingSyncCases(f.s, provider);
            provider.duringFirst = command -> {
                assertEquals(first.shipmentId(), command.shipmentId());
                insert(f, second);
                workerB.sweep(); // Scans PENDING before FAILED while the first partial upload is outstanding.
            };
            workerA.sweep();
            workerA.sweep();
            assertEquals(1, provider.uploads.stream().filter(WechatShippingPort.UploadCommand::allDelivered).count());
            assertEquals(List.of(first.shipmentId(), second.shipmentId(), first.shipmentId()),
                    provider.uploads.stream().map(WechatShippingPort.UploadCommand::shipmentId).toList());
            assertTrue(provider.uploads.stream().allMatch(WechatShippingPort.UploadCommand::splitDelivery));
            for (var sync : List.of(first, second))
                assertEquals("SYNCED", f.get(WechatShippingSync.class, sync.id()).state());
            assertEquals(Map.of("synced", 0, "skipped", 0, "failed", 0), workerB.sweep());
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void legacyExpressSnapshotUsesPriorAcceptanceWhenRefundCompletesDelivery(boolean previouslyAccepted) {
        try (var f = new MarketTestWorld()) {
            var order = f.order(f.offer(1, 1, 5).id(), 2);
            f.paid(order);
            var sync = entry(f, f.ship(order, 1));
            var historical = previouslyAccepted ? sync.markSynced("old-ack", f.time.instant()) : sync;
            var fields = new LinkedHashMap<>((Map<?, ?>) f.json.parse(f.json.encode(historical)));
            assertNotNull(fields.remove("reportedSplitDelivery"));
            fields.remove("lastUploadAllDelivered");
            var restored = f.json.decodeSnapshot(f.json.encode(fields), WechatShippingSync.class);
            assertNull(restored.lastUploadAllDelivered());
            // Import a historical aggregate at its persisted version.
            insert(f, restored);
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
        try (var f = new MarketTestWorld()) {
            var quote = f.previewPickup(f.offer(1, 1, 5).id(), 2);
            var order = f.checkout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(quote));
            f.paid(order);
            var handed = f.ship(order, 1);
            var ready = f.ship(order, 1);
            f.fulfill.pickup(SELLER, f.key(),
                    new PickupRequestDTO(handed.id(), f.fulfill.pickupCode(BUYER, handed.id())));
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
