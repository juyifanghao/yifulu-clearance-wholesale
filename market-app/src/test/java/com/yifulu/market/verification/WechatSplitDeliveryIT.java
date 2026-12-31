package com.yifulu.market.verification;

import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import static org.junit.jupiter.api.Assertions.*;

class WechatSplitDeliveryIT {
    private static IsolatedFulfillmentDatabase.ReusableSchema sharedSchema;

    @BeforeAll
    static void openSharedSchema() throws Exception {
        sharedSchema = IsolatedFulfillmentDatabase.openReusable();
    }

    @AfterAll
    static void closeSharedSchema() throws Exception {
        if (sharedSchema != null) {
            try {
                sharedSchema.close();
            } finally {
                sharedSchema = null;
            }
        }
    }

    @ParameterizedTest
    @EnumSource(WechatShippingFinalReportTest.Scenario.class)
    void siblingCorrectionBeforeFinalReservation(WechatShippingFinalReportTest.Scenario scenario) throws Exception {
        sharedSchema.resetAndVerify(f -> WechatShippingFinalReportTest.verify(f, scenario));
    }

    @Test
    void twoConcurrentPartialAcknowledgementsStillProduceAFinalSplitReport() throws Exception {
        sharedSchema.resetAndVerify(f -> {
            var order = f.order(f.offer(1, 1, 10).id(), 4);
            f.paid(order);
            var first = f.ship(order, 2);
            var second = f.ship(order, 2);
            var firstStarted = new CountDownLatch(1);
            var secondStarted = new CountDownLatch(1);
            var accepted = new CopyOnWriteArrayList<WechatShippingPort.UploadCommand>();
            WechatShippingPort provider = new WechatShippingPort() {
                public boolean configured() {
                    return true;
                }
                public UploadResult upload(UploadCommand command) {
                    if (!command.allDelivered()) {
                        var own = command.shipmentId().equals(first.id()) ? firstStarted : secondStarted;
                        var other = own == firstStarted ? secondStarted : firstStarted;
                        own.countDown();
                        try {
                            assertTrue(other.await(15, TimeUnit.SECONDS));
                        } catch (InterruptedException ex) {
                            throw new AssertionError(ex);
                        }
                    }
                    accepted.add(command);
                    return new UploadResult(true, 0, "", "local-ack");
                }
            };
            var workerA = new WechatShippingSyncCases(f.s, provider);
            var workerB = new WechatShippingSyncCases(f.s, provider);
            persistSync(f, first, "FAILED");
            var threads = Executors.newFixedThreadPool(2);
            try {
                var sweepA = threads.submit(workerA::sweep);
                assertTrue(firstStarted.await(15, TimeUnit.SECONDS));
                persistSync(f, second, "PENDING");
                var sweepB = threads.submit(workerB::sweep);
                sweepA.get(30, TimeUnit.SECONDS);
                sweepB.get(30, TimeUnit.SECONDS);
                workerA.sweep();
                assertTrue(accepted.stream().allMatch(WechatShippingPort.UploadCommand::splitDelivery));
                assertTrue(accepted.stream().filter(c -> !c.allDelivered())
                        .map(WechatShippingPort.UploadCommand::shipmentId)
                        .distinct().count() >= 2);
                assertEquals(1, accepted.stream().filter(WechatShippingPort.UploadCommand::allDelivered).count());
                for (var parcel : List.of(first, second))
                    assertEquals("SYNCED",
                            f.get(WechatShippingSync.class, WechatShippingSync.idForShipment(parcel.id())).state());
            } finally {
                firstStarted.countDown();
                secondStarted.countDown();
                threads.shutdownNow();
            }
        });
    }
    private static void persistSync(MarketTestWorld f, Shipment shipment, String state) {
        f.db.transact(tx -> {
            var now = f.time.instant();
            var id = WechatShippingSync.idForShipment(shipment.id());
            var existing = tx.find(WechatShippingSync.class, id).orElse(null);
            long nextVersion = existing == null ? 0 : existing.version() + 1;
            long expectedVersion = existing == null ? -1 : existing.version();
            tx.save(new WechatShippingSync(id, nextVersion, shipment.ownerId(),
                    shipment.merchantId(), shipment.orderId(), shipment.id(), "local-payment", "local-transaction",
                    1, "SF", shipment.trackingNo(), state, 0, "", "", now, null, now, "local-payer"), expectedVersion);
            return null;
        });
    }
}
