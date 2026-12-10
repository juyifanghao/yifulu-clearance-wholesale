package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.cases.AfterSalesCases;
import com.yifulu.market.cases.AuthorizationCases;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.CheckoutCases;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.EvidenceCases;
import com.yifulu.market.cases.FulfillmentCases;
import com.yifulu.market.cases.IdentityCases;
import com.yifulu.market.cases.InventoryCases;
import com.yifulu.market.cases.JobLeaseCoordinator;
import com.yifulu.market.cases.JobProgress;
import com.yifulu.market.cases.ListingLifecycleCases;
import com.yifulu.market.cases.MerchantOnboardingCases;
import com.yifulu.market.cases.PaymentCases;
import com.yifulu.market.cases.ReliabilityJobs;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.cases.WechatPaymentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalCheckoutStockRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalShipmentRecordingRepository;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Phase 4 多实例后台定时任务协调与租约过期重叠幂等验证：
 * 覆盖 {@link SchedulerLease} 互斥/续租/围栏早释放、Outbox 并发投递、订单与售后超时释放守恒、微信退款外呼单飞与回调防回退。
 */
class MultiInstanceJobCoordinationTest {
    private static final Actor SELLER = new Actor("seller");
    private static final Actor BUYER = new Actor("buyer");
    private static final Actor REVIEWER = new Actor("reviewer");
    private static final Actor FINANCE = new Actor("finance");
    private static final Actor FINANCE_CHECKER = new Actor("finance_checker");
    private static final String PNG_BASE64 = Base64.getEncoder().encodeToString(new byte[]{
            (byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
            0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
            0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
            0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, (byte) 0xC4,
            (byte) 0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41,
            0x54, 0x78, (byte) 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
            0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, (byte) 0xB4, 0x00,
            0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, (byte) 0xAE,
            0x42, 0x60, (byte) 0x82
    });

    private static final class AtomicClock extends Clock {
        private final AtomicReference<Instant> current = new AtomicReference<>(
                Instant.parse("2026-11-15T00:00:00Z"));

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current.get();
        }

        void advanceSeconds(long seconds) {
            current.updateAndGet(prev -> prev.plusSeconds(seconds));
        }
    }

    private static final class ReadOnlyHookUnitOfWork extends MemoryUnitOfWork.DelegatingUnitOfWork {
        private final CatalogUnitOfWork delegate;
        private final Runnable afterReadOnly;

        ReadOnlyHookUnitOfWork(CatalogUnitOfWork delegate, Runnable afterReadOnly) {
            super(delegate);
            this.delegate = delegate;
            this.afterReadOnly = afterReadOnly;
        }

        @Override
        public <T> T readOnly(Function<ReadRepository, T> work) {
            T res = delegate.readOnly(work);
            afterReadOnly.run();
            return res;
        }
    }

    private record WorkerNode(
            CaseSupport support,
            MerchantOnboardingCases merchants,
            ListingLifecycleCases listings,
            InventoryCases inventory,
            CheckoutCases checkout,
            PaymentCases payments,
            FulfillmentCases fulfillment,
            AfterSalesCases afterSales,
            EvidenceCases evidence,
            WechatShippingSyncCases wechatShipping,
            ReliabilityJobs jobs,
            WechatPaymentCases wechat,
            JobLeaseCoordinator coordinator) {}

    private static WorkerNode createNode(
            String nodeName,
            CatalogUnitOfWork db,
            AtomicClock clock,
            WechatPayPort wechatPayPort,
            WechatShippingPort shippingPort,
            Duration jobLeaseTtl,
            Consumer<OutboxEvent> beforeDelivery) {
        var codec = new RecordJsonCodec();
        var security = new SecurityAdapter("test-secret-only-not-a-production-credential-123456");
        var support = new CaseSupport(db, codec, security, clock, Settings.local());
        var authCases = new AuthorizationCases(support);
        new IdentityCases(support, code -> {
            throw new BusinessException("WECHAT_DISABLED_IN_TEST");
        }, authCases);
        var merchants = new MerchantOnboardingCases(support, authCases);
        var listings = new ListingLifecycleCases(support);
        var inventory = new InventoryCases(support);
        var checkout = new CheckoutCases(support, TransactionalCheckoutStockRepository::new);
        var payments = new PaymentCases(support, wechatPayPort, TransactionalPaymentReservationRepository::new);
        var fulfillment = new FulfillmentCases(support, TransactionalShipmentRecordingRepository::new);
        var afterSales = new AfterSalesCases(support, TransactionalPaymentReservationRepository::new);
        var blobs = new ConcurrentHashMap<String, byte[]>();
        var evidence = new EvidenceCases(support, new ObjectStorageAccessPort() {
            @Override
            public String putObject(
                    StorageVisibility visibility, String logicalKey, byte[] content, String contentType) {
                String key = (visibility.isPublic() ? "public/media/" : "private/sensitive/") + logicalKey;
                blobs.put(key, content.clone());
                return key;
            }

            @Override
            public byte[] getObject(StorageVisibility visibility, String key) {
                return blobs.getOrDefault(key, new byte[0]).clone();
            }

            @Override
            public void deleteObjectIfExists(StorageVisibility visibility, String key) {
                blobs.remove(key);
            }

            @Override
            public PresignedDownloadUrl presignDownload(
                    StorageVisibility visibility, String objectKey, Duration ttl) {
                throw new UnsupportedOperationException();
            }

            @Override
            public PublicMediaUrl buildPublicMediaUrl(StorageVisibility visibility, String objectKey, boolean webp) {
                throw new UnsupportedOperationException();
            }

            @Override
            public boolean supportsExternalUrlDelivery() {
                return false;
            }

            @Override
            public boolean healthy() {
                return true;
            }
        });
        var wechatShipping = new WechatShippingSyncCases(support, shippingPort);
        var jobs = new ReliabilityJobs(support, support, payments, beforeDelivery, jobLeaseTtl);
        jobs.attachWechatShipping(wechatShipping);
        var wechat = new WechatPaymentCases(support, payments, afterSales, wechatPayPort);
        var coordinator = new JobLeaseCoordinator(support, nodeName);
        return new WorkerNode(
                support, merchants, listings, inventory, checkout, payments,
                fulfillment, afterSales, evidence, wechatShipping, jobs, wechat, coordinator);
    }

    private static Merchant bootstrapActorsAndMerchant(CatalogUnitOfWork db, WorkerNode node) {
        var auth = new AuthorizationCases(node.support());
        db.transact(tx -> {
            for (Actor actor : List.of(SELLER, BUYER, REVIEWER, FINANCE, FINANCE_CHECKER)) {
                Set<String> roles = actor.equals(REVIEWER)
                        ? Set.of("REVIEWER")
                        : (actor.equals(FINANCE) || actor.equals(FINANCE_CHECKER))
                                ? Set.of("FINANCE")
                                : Set.of();
                String openId = actor.equals(BUYER) ? "openid-multi-buyer" : "";
                if (tx.find(UserAccount.class, actor.userId()).isEmpty()) {
                    tx.save(new UserAccount(actor.userId(), 0, actor.userId(), "", openId, roles, true), -1);
                }
                if (!roles.isEmpty()) {
                    auth.replacePresetRoles(tx, actor.userId(), "PLATFORM", "", roles);
                }
            }
            return null;
        });
        Evidence qualification = node.evidence().upload(
                SELLER,
                "k_" + UUID.randomUUID(),
                new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "QUALIFICATION"));
        Merchant applied = node.merchants().apply(
                SELLER,
                "k_" + UUID.randomUUID(),
                new MerchantApplyRequestDTO(
                        "多实例并发测试商行",
                        qualification.id(),
                        Set.of("GENERAL", "EQUIPMENT", "PACKAGING")));
        return node.merchants().reviewMerchant(
                REVIEWER,
                "k_" + UUID.randomUUID(),
                new Commands.MerchantReview(applied.id(), true, "审核通过", "payee-multi"));
    }

    private static WholesaleOffer publishOffer(WorkerNode node, Merchant merchant, int stock) {
        Evidence img = node.evidence().upload(
                SELLER,
                "k_" + UUID.randomUUID(),
                new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "PRODUCT"));
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        WholesaleOffer offer = node.listings().wholesale(
                SELLER,
                "k_" + UUID.randomUUID(),
                new Commands.WholesaleCreate(
                        merchant.id(),
                        "spu-" + suffix,
                        "sku-" + suffix,
                        "多实例测试商品-" + suffix,
                        "GENERAL",
                        "件",
                        1,
                        1,
                        List.of(new WholesaleOffer.Tier(1, 1000L)),
                        "",
                        Set.of(DeliveryMethod.SHIP),
                        0L,
                        "多实例并发压测商品",
                        List.of(img.id()),
                        stock));
        node.listings().reviewListing(
                REVIEWER,
                "k_" + UUID.randomUUID(),
                new ListingReviewRequestDTO(offer.id(), offer.version(), true, "审核通过"));
        return offer;
    }

    private static TradeOrder placeOrder(WorkerNode node, String offerId, int qty) {
        var quote = node.checkout().preview(
                BUYER,
                "k_" + UUID.randomUUID(),
                new Commands.Preview(
                        List.of(new Commands.Selection(offerId, qty, "")),
                        new Delivery("SHIP", "测试买家", "13800000000", "杭州市测试路100号")));
        return node.checkout().place(BUYER, "k_" + UUID.randomUUID(), Commands.PlaceOrder.fromQuote(quote));
    }

    private static WechatShippingPort noopConfiguredShippingPort(AtomicInteger uploadCounter) {
        return new WechatShippingPort() {
            @Override
            public boolean configured() {
                return true;
            }

            @Override
            public UploadResult upload(UploadCommand command) {
                int seq = uploadCounter.incrementAndGet();
                return new UploadResult(true, 0, "ok", "trace-" + seq);
            }
        };
    }

    private static WechatPayPort idleWechatPort() {
        return new FakeWechatPayPort();
    }

    @Test
    void leaseMutualExclusionRenewalFencedTakeoverAndFrozenClockSequentialRuns()
            throws Exception {
        var clock = new AtomicClock();
        try (var db = new MemoryUnitOfWork()) {
            var uploads = new AtomicInteger();
            var nodeA = createNode("instance-A", db, clock, idleWechatPort(),
                    noopConfiguredShippingPort(uploads), Duration.ofSeconds(20), ignored -> {
                    });
            var nodeB = createNode("instance-B", db, clock, idleWechatPort(),
                    noopConfiguredShippingPort(uploads), Duration.ofSeconds(20), ignored -> {
                    });
            Merchant merchant = bootstrapActorsAndMerchant(db, nodeA);
            WholesaleOffer offer = publishOffer(nodeA, merchant, 10);

            // 1. Frozen TestClock sequential executions MUST both run because finally releases leasedUntil=now
            TradeOrder expOrder1 = placeOrder(nodeA, offer.id(), 2);
            TradeOrder expOrder2 = placeOrder(nodeA, offer.id(), 2);
            clock.advanceSeconds(1801);
            assertEquals(2, nodeA.jobs().expire());
            TradeOrder expOrder3 = placeOrder(nodeA, offer.id(), 1);
            clock.advanceSeconds(1801);
            assertEquals(1, nodeA.jobs().expire());
            assertEquals(0, nodeA.jobs().expire());
            assertEquals("CANCELLED", db.readOnly(tx -> tx.get(TradeOrder.class, expOrder1.id()).state()));
            assertEquals("CANCELLED", db.readOnly(tx -> tx.get(TradeOrder.class, expOrder2.id()).state()));
            assertEquals("CANCELLED", db.readOnly(tx -> tx.get(TradeOrder.class, expOrder3.id()).state()));

            SchedulerLease releasedAfterExpire = db.readOnly(
                    tx -> tx.get(SchedulerLease.class, ReliabilityJobs.LEASE_EXPIRE));
            assertEquals("IDLE", releasedAfterExpire.state());
            assertFalse(releasedAfterExpire.isHeldAt(clock.instant()));

            // 2. Mutual exclusion + mid-run progress renewal + fenced expiry takeover
            String leaseName = "job:custom-fencing-verify";
            Duration ttl = Duration.ofSeconds(20);
            var aEntered = new CountDownLatch(1);
            var allowARenew = new CountDownLatch(1);
            var aRenewed = new CountDownLatch(1);
            var allowAFinishAfterStall = new CountDownLatch(1);
            var pool = Executors.newFixedThreadPool(2);
            try {
                Future<String> futureA = pool.submit(() -> nodeA.coordinator().tryRunWithLease(
                        leaseName,
                        "instance-A#run1",
                        ttl,
                        () -> {
                            aEntered.countDown();
                            awaitLatch(allowARenew);
                            JobProgress.call(() -> {
                                nodeA.jobs().dispatch();
                                return null;
                            }, null);
                            aRenewed.countDown();
                            awaitLatch(allowAFinishAfterStall);
                            return "A_RAN";
                        },
                        () -> "A_SKIPPED"));

                assertTrue(aEntered.await(8, TimeUnit.SECONDS));

                // While A holds the lease, B must skip cleanly
                String skippedWhileHeld = nodeB.coordinator().tryRunWithLease(
                        leaseName, "instance-B#attempt1", ttl, () -> "B_RAN", () -> "B_SKIPPED");
                assertEquals("B_SKIPPED", skippedWhileHeld);

                // Advance 12s (>= ttl/2 = 10s, < ttl = 20s) and let A trigger JobProgress renewal
                clock.advanceSeconds(12);
                allowARenew.countDown();
                assertTrue(aRenewed.await(8, TimeUnit.SECONDS));

                // Advance another 12s (total 24s > initial 20s TTL, but < renewed 12+20=32s!) -> B still skips!
                clock.advanceSeconds(12);
                String skippedAfterRenewal = nodeB.coordinator().tryRunWithLease(
                        leaseName, "instance-B#attempt2", ttl, () -> "B_RAN", () -> "B_SKIPPED");
                assertEquals("B_SKIPPED", skippedAfterRenewal);

                // Simulate A stalling past its renewed TTL (+25s -> past 32s!) while B takes over and holds lease
                clock.advanceSeconds(25);
                assertTrue(nodeB.coordinator().tryAcquire(leaseName, "instance-B#active", ttl));
                SchedulerLease heldByB = db.readOnly(tx -> tx.get(SchedulerLease.class, leaseName));
                assertEquals("instance-B#active", heldByB.holderId());
                assertEquals("LEASED", heldByB.state());
                long versionOwnedByB = heldByB.version();

                // Wake stalled A up -> A's fenced finally release MUST NOT clobber B's active lease!
                allowAFinishAfterStall.countDown();
                assertEquals("A_RAN", futureA.get(8, TimeUnit.SECONDS));

                SchedulerLease stillHeldByB = db.readOnly(tx -> tx.get(SchedulerLease.class, leaseName));
                assertEquals("instance-B#active", stillHeldByB.holderId());
                assertEquals("LEASED", stillHeldByB.state());
                assertEquals(versionOwnedByB, stillHeldByB.version());
                assertTrue(stillHeldByB.isHeldAt(clock.instant()));

                // Fenced release by B succeeds and flips state to IDLE
                assertTrue(nodeB.coordinator().releaseIfOwned(leaseName, "instance-B#active"));
                assertEquals("IDLE", db.readOnly(tx -> tx.get(SchedulerLease.class, leaseName)).state());
            } finally {
                allowARenew.countDown();
                allowAFinishAfterStall.countDown();
                pool.shutdownNow();
            }
        }
    }

    @Test
    void concurrentOutboxDispatchAndShippingSweepDeliverExactlyOnceUnderForcedLeaseOverlap() throws Exception {
        var clock = new AtomicClock();
        try (var db = new MemoryUnitOfWork()) {
            var uploadedShipments = ConcurrentHashMap.newKeySet();
            var totalUploadCalls = new AtomicInteger();
            WechatShippingPort shippingPort = new WechatShippingPort() {
                @Override
                public boolean configured() {
                    return true;
                }

                @Override
                public UploadResult upload(UploadCommand command) {
                    totalUploadCalls.incrementAndGet();
                    uploadedShipments.add(command.shipmentId());
                    return new UploadResult(true, 0, "ok", "wx-ship-trace-" + command.shipmentId());
                }
            };

            var pauseFirstScan = new AtomicBoolean(false);
            var firstWorkerPaused = new CountDownLatch(1);
            var releaseStalledWorker = new CountDownLatch(1);
            var hookedDbA = new ReadOnlyHookUnitOfWork(db, () -> {
                if (pauseFirstScan.compareAndSet(true, false)) {
                    firstWorkerPaused.countDown();
                    awaitLatch(releaseStalledWorker);
                }
            });

            var nodeA = createNode(
                    "outbox-A",
                    hookedDbA,
                    clock,
                    idleWechatPort(),
                    shippingPort,
                    Duration.ofSeconds(10),
                    ignored -> {
                    });
            var nodeB = createNode(
                    "outbox-B",
                    db,
                    clock,
                    idleWechatPort(),
                    shippingPort,
                    Duration.ofSeconds(10),
                    ignored -> {
                    });

            Merchant merchant = bootstrapActorsAndMerchant(db, nodeA);
            WholesaleOffer offer = publishOffer(nodeA, merchant, 40);

            TradeOrder order = placeOrder(nodeA, offer.id(), 6);
            db.transact(tx -> {
                TradeOrder currentOrder = tx.getForUpdate(TradeOrder.class, order.id());
                PaymentOrder paid = new PaymentOrder(
                        "pay_" + currentOrder.id(), 0, BUYER.userId(), currentOrder.merchantId(), currentOrder.id(),
                        "WECHAT", currentOrder.payeeRef(), currentOrder.totalCents(), "SUCCEEDED", "wx_tx_outbox_1",
                        clock.instant(), 0, null, null, null, "openid-multi-buyer");
                tx.save(paid, -1);
                tx.save(currentOrder.paid(), currentOrder.version());
                return null;
            });

            while (nodeA.jobs().dispatch() > 0) {
            }
            int baselineInboxCount = db.allInboxEntries().size();

            for (int idx = 0; idx < 3; idx++) {
                nodeA.fulfillment().ship(
                        SELLER,
                        "k_" + UUID.randomUUID(),
                        new ShipRequestDTO(
                                order.id(),
                                Map.of(order.lines().get(0).lineId(), 2),
                                "顺丰速运",
                                "SF-MULTI-" + idx,
                                "",
                                null,
                                "SF"));
            }
            int existingNew = db.readOnly(tx -> tx.query(
                    OutboxEvent.class, new Repository.Query(null, null, "NEW", null, 500)).size());
            int toSeed = 25 - existingNew;
            assertTrue(toSeed > 0);
            db.transact(tx -> {
                for (int idx = 0; idx < toSeed; idx++) {
                    String eventId = String.format("evt_overlap_%03d", idx);
                    tx.save(new OutboxEvent(
                            eventId,
                            0,
                            merchant.id(),
                            OutboxEventType.ORDER_PAID.eventCode(),
                            "TradeOrder",
                            order.id() + "_" + idx,
                            1,
                            SELLER.userId(),
                            clock.instant(),
                            Map.of("ownerId", BUYER.userId()),
                            "NEW",
                            0,
                            clock.instant()), -1);
                }
                return null;
            });
            int seededNewCount = db.readOnly(tx -> tx.query(
                    OutboxEvent.class, new Repository.Query(null, null, "NEW", null, 500)).size());
            assertEquals(25, seededNewCount);

            pauseFirstScan.set(true);
            var pool = Executors.newFixedThreadPool(2);
            try {
                Future<Integer> dispatchA = pool.submit(() -> nodeA.jobs().dispatch());
                assertTrue(firstWorkerPaused.await(8, TimeUnit.SECONDS));

                // Before lease expiry, Instance B skips cleanly
                assertEquals(0, nodeB.jobs().dispatch());

                // Advance clock past 10s lease TTL so Instance B takes over while Instance A wakes up concurrently
                clock.advanceSeconds(15);
                var overlapStart = new CyclicBarrier(2);
                Future<Integer> dispatchB = pool.submit(() -> {
                    overlapStart.await(8, TimeUnit.SECONDS);
                    return nodeB.jobs().dispatch();
                });
                overlapStart.await(8, TimeUnit.SECONDS);
                releaseStalledWorker.countDown();

                int deliveredByA = dispatchA.get(10, TimeUnit.SECONDS);
                int deliveredByB = dispatchB.get(10, TimeUnit.SECONDS);
                int deliveredCleanup = nodeA.jobs().dispatch();
                assertEquals(25, deliveredByA + deliveredByB + deliveredCleanup);

                List<OutboxEvent> allEvents = db.readOnly(
                        tx -> tx.query(OutboxEvent.class, Repository.Query.all()));
                long remainingNewOrDead = allEvents.stream()
                        .filter(OutboxEvent::isDeliverable)
                        .count();
                assertEquals(0L, remainingNewOrDead);

                int finalInboxCount = db.allInboxEntries().size();
                assertEquals(baselineInboxCount + 50, finalInboxCount);

                List<WechatShippingSync> syncs = db.readOnly(
                        tx -> tx.query(WechatShippingSync.class, Repository.Query.all()));
                assertEquals(3, syncs.size());

                var sweepBarrier = new CyclicBarrier(2);
                Future<Map<String, Integer>> shipSweepA = pool.submit(() -> {
                    sweepBarrier.await(8, TimeUnit.SECONDS);
                    return nodeA.wechatShipping().sweepScheduled();
                });
                Future<Map<String, Integer>> shipSweepB = pool.submit(() -> {
                    sweepBarrier.await(8, TimeUnit.SECONDS);
                    return nodeB.wechatShipping().sweepScheduled();
                });
                int syncedCount = shipSweepA.get(10, TimeUnit.SECONDS).get("synced")
                        + shipSweepB.get(10, TimeUnit.SECONDS).get("synced");
                assertEquals(3, syncedCount);
                assertEquals(3, totalUploadCalls.get());
                assertEquals(3, uploadedShipments.size());
            } finally {
                releaseStalledWorker.countDown();
                pool.shutdownNow();
            }
        }
    }

    @Test
    void concurrentExpireReleasesStockReservationsAndAfterSalesBudgetsExactlyOnce() throws Exception {
        var clock = new AtomicClock();
        try (var db = new MemoryUnitOfWork()) {
            var uploads = new AtomicInteger();
            var pauseFirstScan = new AtomicBoolean(false);
            var scanPaused = new CountDownLatch(1);
            var releaseStalledScan = new CountDownLatch(1);
            var hookedDbA = new ReadOnlyHookUnitOfWork(db, () -> {
                if (pauseFirstScan.compareAndSet(true, false)) {
                    scanPaused.countDown();
                    awaitLatch(releaseStalledScan);
                }
            });

            var nodeA = createNode("expire-A", hookedDbA, clock, idleWechatPort(),
                    noopConfiguredShippingPort(uploads), Duration.ofSeconds(10), ignored -> {
                    });
            var nodeB = createNode("expire-B", db, clock, idleWechatPort(),
                    noopConfiguredShippingPort(uploads), Duration.ofSeconds(10), ignored -> {
                    });

            Merchant merchant = bootstrapActorsAndMerchant(db, nodeB);
            WholesaleOffer offer = publishOffer(nodeB, merchant, 30);

            List<TradeOrder> unpaidOrders = new ArrayList<>();
            for (int idx = 0; idx < 4; idx++) {
                unpaidOrders.add(placeOrder(nodeB, offer.id(), 3));
            }
            int initialReserved = db.readOnly(tx -> tx.get(InventoryItem.class, offer.id()).reserved());
            assertEquals(12, initialReserved);

            TradeOrder fulfilledOrder = placeOrder(nodeB, offer.id(), 10);
            PaymentOrder testPay = nodeB.payments().create(
                    BUYER, "k_" + UUID.randomUUID(), new PaymentCreateRequestDTO(fulfilledOrder.id(), "TEST"));
            nodeB.payments().testConfirm(
                    FINANCE,
                    "k_" + UUID.randomUUID(),
                    new TestPaymentRequestDTO(
                            testPay.id(), testPay.amountCents(), testPay.payeeRef(), "tx-exp-1"));
            String lineId = fulfilledOrder.lines().get(0).lineId();
            Shipment parcel = nodeB.fulfillment().ship(
                    SELLER,
                    "k_" + UUID.randomUUID(),
                    new ShipRequestDTO(
                            fulfilledOrder.id(),
                            Map.of(lineId, 10),
                            "顺丰",
                            "SF-EXP-1",
                            "",
                            null,
                            "SF"));
            nodeB.fulfillment().receive(
                    BUYER,
                    "k_" + UUID.randomUUID(),
                    new ReceiveRequestDTO(parcel.id(), Map.of(lineId, 10)));

            Evidence buyerProof = nodeB.evidence().upload(
                    BUYER, "k_" + UUID.randomUUID(),
                    new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "AFTERSALES"));
            AfterSalesCase rejectedCase = nodeB.afterSales().open(
                    BUYER,
                    "k_" + UUID.randomUUID(),
                    new AfterSalesOpenRequestDTO(
                            fulfilledOrder.id(), "REFUND_ONLY", Map.of(lineId, 2), false, "包装破损",
                            List.of(buyerProof.id())));
            nodeB.afterSales().review(
                    SELLER,
                    "k_" + UUID.randomUUID(),
                    new AfterSalesReviewRequestDTO(rejectedCase.id(), false, "签收正常"));

            AfterSalesCase returnCase = nodeB.afterSales().open(
                    BUYER,
                    "k_" + UUID.randomUUID(),
                    new AfterSalesOpenRequestDTO(
                            fulfilledOrder.id(), "RETURN_REFUND", Map.of(lineId, 3), false, "退货退款",
                            List.of(buyerProof.id())));
            nodeB.afterSales().review(
                    SELLER,
                    "k_" + UUID.randomUUID(),
                    new AfterSalesReviewRequestDTO(returnCase.id(), true, "同意寄回"));

            Map<String, Long> heldBeforeExpire = db.readOnly(
                    tx -> tx.get(TradeOrder.class, fulfilledOrder.id()).refundBudget().heldCents());
            assertEquals(Map.of(lineId, 5000L), heldBeforeExpire);

            clock.advanceSeconds(Duration.ofDays(8).toSeconds());
            pauseFirstScan.set(true);

            var pool = Executors.newFixedThreadPool(2);
            try {
                // Worker A acquires job:expire, reads page of expired orders, and stalls past lease TTL!
                Future<Integer> futureA = pool.submit(() -> nodeA.jobs().expire());
                assertTrue(scanPaused.await(8, TimeUnit.SECONDS));

                // Before TTL expiry, Worker B skips cleanly
                assertEquals(0, nodeB.jobs().expire());

                // Force lease expiry (+15s > 10s) and race Worker A and Worker B head-to-head on the same orders & after-sales!
                clock.advanceSeconds(15);
                var overlapStart = new CyclicBarrier(2);
                Future<Integer> futureB = pool.submit(() -> {
                    overlapStart.await(8, TimeUnit.SECONDS);
                    return nodeB.jobs().expire();
                });
                overlapStart.await(8, TimeUnit.SECONDS);
                releaseStalledScan.countDown();

                int totalExpired = futureA.get(10, TimeUnit.SECONDS) + futureB.get(10, TimeUnit.SECONDS);
                assertEquals(4, totalExpired);
            } finally {
                releaseStalledScan.countDown();
                pool.shutdownNow();
            }

            // Conservation assertions: 30 initial - 10 sold = 20 onHand, 0 reserved!
            InventoryItem stockAfter = db.readOnly(tx -> tx.get(InventoryItem.class, offer.id()));
            assertEquals(20, stockAfter.onHand());
            assertEquals(0, stockAfter.reserved());
            assertEquals(10, stockAfter.sold());
            for (TradeOrder unpaid : unpaidOrders) {
                assertEquals("CANCELLED", db.readOnly(tx -> tx.get(TradeOrder.class, unpaid.id()).state()));
                assertEquals("RELEASED", db.readOnly(tx -> tx.get(StockReservation.class, unpaid.id()).state()));
            }
            assertEquals("CLOSED", db.readOnly(tx -> tx.get(AfterSalesCase.class, rejectedCase.id()).state()));
            assertEquals("CLOSED", db.readOnly(tx -> tx.get(AfterSalesCase.class, returnCase.id()).state()));
            TradeOrder orderAfterRelease = db.readOnly(tx -> tx.get(TradeOrder.class, fulfilledOrder.id()));
            assertEquals(0L, orderAfterRelease.refundBudget().heldCents().values().stream()
                    .mapToLong(Long::longValue).sum());
            assertEquals(0, orderAfterRelease.refundBudget().heldQty().values().stream()
                    .mapToInt(Integer::intValue).sum());
            assertEquals(0L, orderAfterRelease.refundBudget().paidCents().values().stream()
                    .mapToLong(Long::longValue).sum());
        }
    }

    @Test
    void concurrentWechatRefundSweepPreventsDuplicateChannelCallAndProtectsWebhookSucceededFromStaleTimeout()
            throws Exception {
        var clock = new AtomicClock();
        try (var db = new MemoryUnitOfWork()) {
            var refundGatewayCalls = new AtomicInteger();
            var refund1Entered = new CountDownLatch(1);
            var releaseRefund1 = new CountDownLatch(1);
            var refund2Entered = new CountDownLatch(1);
            var releaseRefund2WithTimeout = new CountDownLatch(1);
            var activeWebhookFact = new AtomicReference<WechatPayPort.RefundFact>();
            var targetStaleRefundNo = new AtomicReference<>("");

            WechatPayPort controlledPort = new WechatPayPort() {
                @Override
                public boolean configured(String merchantId, String payeeRef) {
                    return true;
                }

                @Override
                public Prepay prepay(PayRequest request) {
                    return new Prepay("1", "nonce", "prepay_id=wx", "RSA", "sig");
                }

                @Override
                public PaymentFact query(String merchantId, String payeeRef, String outTradeNo) {
                    throw new BusinessException("WECHAT_HTTP_404");
                }

                @Override
                public void close(String merchantId, String payeeRef, String outTradeNo) {
                }

                @Override
                public RefundFact refund(RefundRequest request) {
                    refundGatewayCalls.incrementAndGet();
                    if (request.outRefundNo().equals(targetStaleRefundNo.get())) {
                        refund2Entered.countDown();
                        awaitLatch(releaseRefund2WithTimeout);
                        throw new BusinessException(PaymentErrorCode.WECHAT_RESULT_UNKNOWN);
                    }
                    refund1Entered.countDown();
                    awaitLatch(releaseRefund1);
                    return new RefundFact(
                            request.merchantId(),
                            request.payeeRef(),
                            request.outTradeNo(),
                            request.outRefundNo(),
                            request.transactionId(),
                            "wx_refund_ok_1",
                            request.totalCents(),
                            request.refundCents(),
                            "CNY",
                            "SUCCESS",
                            clock.instant());
                }

                @Override
                public RefundFact queryRefund(String merchantId, String payeeRef, String outRefundNo) {
                    throw new BusinessException("WECHAT_HTTP_404");
                }

                @Override
                public Notification notification(String accountKey, Map<String, String> headers, String body) {
                    return new Notification("evt_wx_webhook", "REFUND.SUCCESS", null, activeWebhookFact.get());
                }
            };

            var uploads = new AtomicInteger();
            var nodeA = createNode("wx-A", db, clock, controlledPort,
                    noopConfiguredShippingPort(uploads), Duration.ofSeconds(10), ignored -> {
                    });
            var nodeB = createNode("wx-B", db, clock, controlledPort,
                    noopConfiguredShippingPort(uploads), Duration.ofSeconds(10), ignored -> {
                    });

            Merchant merchant = bootstrapActorsAndMerchant(db, nodeA);
            WholesaleOffer offer = publishOffer(nodeA, merchant, 20);

            TradeOrder order1 = placeOrder(nodeA, offer.id(), 4);
            PaymentOrder pay1 = seedSucceededWechatPayment(db, clock, order1, "wx_tx_pay_1");
            RefundOrder refund1 = createAuthorizedAfterSalesRefund(nodeA, db, clock, order1, 1, "ref-case-1");

            var pool = Executors.newFixedThreadPool(2);
            try {
                Future<Map<String, Integer>> sweepA = pool.submit(() -> nodeA.wechat().sweep());
                assertTrue(refund1Entered.await(8, TimeUnit.SECONDS));
                assertEquals(1, refundGatewayCalls.get());

                SchedulerLease inflightLease1 = db.readOnly(
                        tx -> tx.get(SchedulerLease.class, "wxRefundInflight:" + refund1.id()));
                assertEquals("LEASED", inflightLease1.state());

                db.transact(tx -> {
                    tx.findForUpdate(SchedulerLease.class, WechatPaymentCases.LEASE_WECHAT_SWEEP)
                            .ifPresent(lease -> tx.save(lease.release(clock.instant()), lease.version()));
                    return null;
                });
                Map<String, Integer> overlappingSweepB = nodeB.wechat().sweep();
                assertEquals(1, overlappingSweepB.get("checked"));
                assertEquals(0, overlappingSweepB.get("failures"));
                // Per-refund wxRefundInflight lease prevented duplicate external refund call!
                assertEquals(1, refundGatewayCalls.get());

                releaseRefund1.countDown();
                Map<String, Integer> resultA = sweepA.get(10, TimeUnit.SECONDS);
                assertEquals(0, resultA.get("failures"));
                assertEquals("SUCCEEDED", db.readOnly(tx -> tx.get(RefundOrder.class, refund1.id()).state()));
                assertEquals("IDLE", db.readOnly(
                        tx -> tx.get(SchedulerLease.class, "wxRefundInflight:" + refund1.id()).state()));

                // Sub-scenario B: Worker A hangs in port.refund(refund2), concurrent REFUND.SUCCESS webhook commits SUCCEEDED,
                // then Worker A wakes up with stale WECHAT_RESULT_UNKNOWN timeout -> MUST NOT overwrite SUCCEEDED!
                RefundOrder refund2 = createAuthorizedAfterSalesRefund(nodeA, db, clock, order1, 1, "ref-case-2");
                String outRefundNo2 = nodeA.support().security().hash(refund2.id()).substring(0, 32);
                String outTradeNo1 = nodeA.support().security().hash(pay1.id()).substring(0, 32);
                targetStaleRefundNo.set(outRefundNo2);

                Future<Map<String, Integer>> staleSweepA = pool.submit(() -> nodeA.wechat().sweep());
                assertTrue(refund2Entered.await(8, TimeUnit.SECONDS));
                assertEquals(2, refundGatewayCalls.get());

                activeWebhookFact.set(new WechatPayPort.RefundFact(
                        pay1.merchantId(),
                        pay1.payeeRef(),
                        outTradeNo1,
                        outRefundNo2,
                        pay1.providerTradeNo(),
                        "wx_refund_webhook_2",
                        pay1.amountCents(),
                        refund2.amountCents(),
                        "CNY",
                        "SUCCESS",
                        clock.instant()));
                nodeB.wechat().notification("acct-1", Map.of(), "{}");
                assertEquals("SUCCEEDED", db.readOnly(tx -> tx.get(RefundOrder.class, refund2.id()).state()));

                releaseRefund2WithTimeout.countDown();
                Map<String, Integer> staleResult = staleSweepA.get(10, TimeUnit.SECONDS);
                assertEquals(0, staleResult.get("failures"));
                assertEquals("SUCCEEDED", db.readOnly(tx -> tx.get(RefundOrder.class, refund2.id()).state()));
                long totalRefundedCents = db.readOnly(
                        tx -> tx.get(PaymentOrder.class, pay1.id()).refundedCents());
                assertEquals(2000L, totalRefundedCents);
                assertEquals("IDLE", db.readOnly(
                        tx -> tx.get(SchedulerLease.class, "wxRefundInflight:" + refund2.id()).state()));
            } finally {
                releaseRefund1.countDown();
                releaseRefund2WithTimeout.countDown();
                pool.shutdownNow();
            }
        }
    }

    private static PaymentOrder seedSucceededWechatPayment(
            CatalogUnitOfWork db, AtomicClock clock, TradeOrder order, String providerTxNo) {
        return db.transact(tx -> {
            TradeOrder current = tx.getForUpdate(TradeOrder.class, order.id());
            PaymentOrder paid = new PaymentOrder(
                    "pay_" + current.id(),
                    0,
                    BUYER.userId(),
                    current.merchantId(),
                    current.id(),
                    "WECHAT",
                    current.payeeRef(),
                    current.totalCents(),
                    "SUCCEEDED",
                    providerTxNo,
                    clock.instant(),
                    0,
                    null,
                    null,
                    null,
                    "openid-multi-buyer");
            tx.save(paid, -1);
            tx.claim(
                    "wxPayment",
                    new SecurityAdapter("test-secret-only-not-a-production-credential-123456")
                            .hash(paid.id()).substring(0, 32),
                    paid.id());
            tx.save(current.paid(), current.version());
            StockReservation hold = tx.getForUpdate(StockReservation.class, current.id());
            String stockId = current.lines().get(0).stockId();
            InventoryItem item = tx.getForUpdate(InventoryItem.class, stockId);
            tx.save(item.confirm(hold.quantities().get(stockId)), item.version());
            tx.save(hold.confirm(), hold.version());
            return paid;
        });
    }

    private static RefundOrder createAuthorizedAfterSalesRefund(
            WorkerNode node, CatalogUnitOfWork db, AtomicClock clock, TradeOrder order, int qty, String reason) {
        Evidence proof = node.evidence().upload(
                BUYER,
                "k_" + UUID.randomUUID(),
                new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "AFTERSALES"));
        AfterSalesCase opened = node.afterSales().open(
                BUYER,
                "k_" + UUID.randomUUID(),
                new AfterSalesOpenRequestDTO(
                        order.id(),
                        "REFUND_ONLY",
                        Map.of(order.lines().get(0).lineId(), qty),
                        false,
                        reason,
                        List.of(proof.id())));
        node.afterSales().review(
                SELLER,
                "k_" + UUID.randomUUID(),
                new AfterSalesReviewRequestDTO(opened.id(), true, "同意仅退款"));
        RefundOrder requested = node.afterSales().requestRefund(
                SELLER,
                "k_" + UUID.randomUUID(),
                new AfterSalesIdRequestDTO(opened.id()));
        return db.transact(tx -> {
            RefundOrder current = tx.getForUpdate(RefundOrder.class, requested.id());
            RefundOrder authorized = current.authorize(FINANCE.userId(), clock.instant());
            tx.save(authorized, current.version());
            String channelOutRefundNo = node.support().security().hash(authorized.id()).substring(0, 32);
            tx.claim("wxRefund", channelOutRefundNo, authorized.id());
            return authorized;
        });
    }

    private static void awaitLatch(CountDownLatch latch) {
        try {
            if (!latch.await(10, TimeUnit.SECONDS)) {
                throw new AssertionError("Timed out awaiting test synchronization latch");
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new AssertionError(interrupted);
        }
    }
}
