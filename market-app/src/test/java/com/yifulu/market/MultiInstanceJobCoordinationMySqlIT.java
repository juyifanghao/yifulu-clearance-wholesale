package com.yifulu.market;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.app.spring.RelationalEngineFactory;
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
import com.yifulu.market.cases.ListingLifecycleCases;
import com.yifulu.market.cases.MerchantOnboardingCases;
import com.yifulu.market.cases.PaymentCases;
import com.yifulu.market.cases.ReliabilityJobs;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.cases.WechatPaymentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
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
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.DriverManager;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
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
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 真实 MySQL 8 双独立连接池 / 双 {@link JdbcUnitOfWork} 多实例后台任务并发协调集成测试（{@code mvn -Pmysql-it clean verify}）。
 */
class MultiInstanceJobCoordinationMySqlIT {
    private static final Pattern JDBC_DB_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]+)(\\?.*)?$");
    private static final Actor SELLER = new Actor("seller");
    private static final Actor BUYER = new Actor("buyer");
    private static final Actor REVIEWER = new Actor("reviewer");
    private static final Actor FINANCE = new Actor("finance");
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

    @FunctionalInterface
    private interface EphemeralDbAction {
        void run(String ephemeralUrl, String user, String password) throws Exception;
    }

    private static final class SharedAtomicClock extends Clock {
        private final AtomicReference<Instant> current = new AtomicReference<>(
                Instant.parse("2026-11-15T08:00:00Z"));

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

    private record MySqlWorkerInstance(
            HikariDataSource pool,
            CatalogUnitOfWork uow,
            CaseSupport support,
            MerchantOnboardingCases merchants,
            ListingLifecycleCases listings,
            CheckoutCases checkout,
            PaymentCases payments,
            FulfillmentCases fulfillment,
            AfterSalesCases afterSales,
            EvidenceCases evidence,
            WechatShippingSyncCases wechatShipping,
            ReliabilityJobs jobs,
            WechatPaymentCases wechat,
            JobLeaseCoordinator coordinator) implements AutoCloseable {
        @Override
        public void close() {
            uow.close();
        }
    }

    @Test
    void twoJdbcUnitOfWorkInstancesCoordinateLeasesDispatchExpireAndWechatSweepWithoutDuplication() throws Exception {
        withEphemeralDatabase((url, user, password) -> {
            var clock = new SharedAtomicClock();
            var shippingUploads = new AtomicInteger();
            var refundGatewayCalls = new AtomicInteger();
            var refundEntered = new CountDownLatch(1);
            var releaseRefund = new CountDownLatch(1);
            var webhookFactRef = new AtomicReference<WechatPayPort.RefundFact>();
            var timeoutRefundNo = new AtomicReference<>("");

            WechatShippingPort shippingPort = new WechatShippingPort() {
                @Override
                public boolean configured() {
                    return true;
                }

                @Override
                public UploadResult upload(UploadCommand command) {
                    int seq = shippingUploads.incrementAndGet();
                    return new UploadResult(true, 0, "ok", "mysql-ship-" + seq);
                }
            };

            WechatPayPort wechatPort = new WechatPayPort() {
                @Override
                public boolean configured(String merchantId, String payeeRef) {
                    return true;
                }

                @Override
                public Prepay prepay(PayRequest request) {
                    return new Prepay("1", "nonce", "prepay_id=mysql", "RSA", "sig");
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
                    refundEntered.countDown();
                    awaitLatch(releaseRefund);
                    if (request.outRefundNo().equals(timeoutRefundNo.get())) {
                        throw new BusinessException(PaymentErrorCode.WECHAT_RESULT_UNKNOWN);
                    }
                    return new RefundFact(
                            request.merchantId(),
                            request.payeeRef(),
                            request.outTradeNo(),
                            request.outRefundNo(),
                            request.transactionId(),
                            "mysql_wx_refund_1",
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
                    return new Notification("evt_mysql_wx", "REFUND.SUCCESS", null, webhookFactRef.get());
                }
            };

            try (var instanceA = openWorker("mysql-node-A", url, user, password, clock, wechatPort, shippingPort);
                    var instanceB = openWorker("mysql-node-B", url, user, password, clock, wechatPort, shippingPort)) {
                Merchant merchant = bootstrapActorsAndMerchant(instanceA);
                WholesaleOffer offer = publishOffer(instanceA, merchant, 40);

                var executor = Executors.newFixedThreadPool(2);
                try {
                    // 1. Initial unique_claim + SELECT ... FOR UPDATE contention on brand-new MySQL lease row
                    var leaseBarrier = new CyclicBarrier(2);
                    var holdLatch = new CountDownLatch(1);
                    var acquiredLatch = new CountDownLatch(1);
                    Future<Integer> raceA = executor.submit(() -> {
                        leaseBarrier.await(8, TimeUnit.SECONDS);
                        return instanceA.coordinator().tryRunWithLease(
                                "job:mysql-contend",
                                "mysql-node-A#1",
                                Duration.ofSeconds(20),
                                () -> {
                                    acquiredLatch.countDown();
                                    awaitLatch(holdLatch);
                                    return 1;
                                },
                                () -> 0);
                    });
                    Future<Integer> raceB = executor.submit(() -> {
                        leaseBarrier.await(8, TimeUnit.SECONDS);
                        return instanceB.coordinator().tryRunWithLease(
                                "job:mysql-contend",
                                "mysql-node-B#1",
                                Duration.ofSeconds(20),
                                () -> {
                                    acquiredLatch.countDown();
                                    awaitLatch(holdLatch);
                                    return 1;
                                },
                                () -> 0);
                    });
                    assertTrue(acquiredLatch.await(8, TimeUnit.SECONDS));
                    Thread.sleep(80L);
                    holdLatch.countDown();
                    assertEquals(1, raceA.get(10, TimeUnit.SECONDS) + raceB.get(10, TimeUnit.SECONDS));
                    assertEquals("IDLE", instanceA.uow().readOnly(
                            tx -> tx.get(SchedulerLease.class, "job:mysql-contend").state()));

                    // 2. Concurrent expire() across 2 MySQL pools on expired orders + expired after-sales budget
                    TradeOrder unpaid1 = placeOrder(instanceA, offer.id(), 3);
                    TradeOrder unpaid2 = placeOrder(instanceB, offer.id(), 4);
                    TradeOrder paidOrder = placeOrder(instanceA, offer.id(), 6);
                    PaymentOrder paidWechat = seedSucceededWechatPayment(instanceA.uow(), clock, paidOrder,
                            "wx_mysql_1");
                    Evidence proof = instanceA.evidence().upload(
                            BUYER, "k_" + UUID.randomUUID(),
                            new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "AFTERSALES"));
                    AfterSalesCase rejectedCase = instanceA.afterSales().open(
                            BUYER, "k_" + UUID.randomUUID(),
                            new AfterSalesOpenRequestDTO(
                                    paidOrder.id(), "REFUND_ONLY",
                                    Map.of(paidOrder.lines().get(0).lineId(), 2), false, "超时申诉",
                                    List.of(proof.id())));
                    instanceA.afterSales().review(
                            SELLER, "k_" + UUID.randomUUID(),
                            new AfterSalesReviewRequestDTO(rejectedCase.id(), false, "不同意"));

                    clock.advanceSeconds(Duration.ofDays(8).toSeconds());
                    var expireBarrier = new CyclicBarrier(2);
                    Future<Integer> expA = executor.submit(() -> {
                        expireBarrier.await(8, TimeUnit.SECONDS);
                        return instanceA.jobs().expire();
                    });
                    Future<Integer> expB = executor.submit(() -> {
                        expireBarrier.await(8, TimeUnit.SECONDS);
                        return instanceB.jobs().expire();
                    });
                    assertEquals(2, expA.get(10, TimeUnit.SECONDS) + expB.get(10, TimeUnit.SECONDS));
                    assertEquals("CANCELLED",
                            instanceB.uow().readOnly(tx -> tx.get(TradeOrder.class, unpaid1.id()).state()));
                    assertEquals("CANCELLED",
                            instanceB.uow().readOnly(tx -> tx.get(TradeOrder.class, unpaid2.id()).state()));
                    assertEquals("CLOSED", instanceB.uow().readOnly(
                            tx -> tx.get(AfterSalesCase.class, rejectedCase.id()).state()));
                    Map<String, Long> heldAfterExpire = instanceB.uow().readOnly(
                            tx -> tx.get(TradeOrder.class, paidOrder.id()).refundBudget().heldCents());
                    assertEquals(0L, heldAfterExpire.values().stream().mapToLong(Long::longValue).sum());
                    InventoryItem stockAfterExpire = instanceB.uow().readOnly(
                            tx -> tx.get(InventoryItem.class, offer.id()));
                    assertEquals(34, stockAfterExpire.onHand());
                    assertEquals(0, stockAfterExpire.reserved());
                    assertEquals(6, stockAfterExpire.sold());

                    // 3. Concurrent Outbox dispatch() + WechatShippingSync sweepScheduled() across 2 MySQL pools
                    while (instanceA.jobs().dispatch() > 0) {
                    }
                    int baseInbox = countInboxEntries(url, user, password);
                    instanceA.fulfillment().ship(
                            SELLER, "k_" + UUID.randomUUID(),
                            new ShipRequestDTO(
                                    paidOrder.id(),
                                    Map.of(paidOrder.lines().get(0).lineId(), 2),
                                    "顺丰", "SF-MYSQL-001", "", null, "SF"));
                    instanceA.uow().transact(tx -> {
                        for (int idx = 0; idx < 19; idx++) {
                            tx.save(new OutboxEvent(
                                    String.format("evt_mysql_%03d", idx),
                                    0,
                                    merchant.id(),
                                    OutboxEventType.ORDER_PAID.eventCode(),
                                    "TradeOrder",
                                    paidOrder.id() + "_" + idx,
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
                    var dispatchBarrier = new CyclicBarrier(2);
                    Future<Integer> dispA = executor.submit(() -> {
                        dispatchBarrier.await(8, TimeUnit.SECONDS);
                        return instanceA.jobs().dispatch();
                    });
                    Future<Integer> dispB = executor.submit(() -> {
                        dispatchBarrier.await(8, TimeUnit.SECONDS);
                        return instanceB.jobs().dispatch();
                    });
                    assertEquals(20, dispA.get(10, TimeUnit.SECONDS) + dispB.get(10, TimeUnit.SECONDS));
                    int inboxAfterDispatch = countInboxEntries(url, user, password);
                    assertEquals(baseInbox + 40, inboxAfterDispatch);
                    int shippingSyncCount = instanceB.uow().readOnly(
                            tx -> tx.query(WechatShippingSync.class, Repository.Query.all()).size());
                    assertEquals(1, shippingSyncCount);

                    var shipBarrier = new CyclicBarrier(2);
                    Future<Map<String, Integer>> shipA = executor.submit(() -> {
                        shipBarrier.await(8, TimeUnit.SECONDS);
                        return instanceA.wechatShipping().sweepScheduled();
                    });
                    Future<Map<String, Integer>> shipB = executor.submit(() -> {
                        shipBarrier.await(8, TimeUnit.SECONDS);
                        return instanceB.wechatShipping().sweepScheduled();
                    });
                    assertEquals(1, shipA.get(10, TimeUnit.SECONDS).get("synced")
                            + shipB.get(10, TimeUnit.SECONDS).get("synced"));
                    assertEquals(1, shippingUploads.get());

                    // 4. Concurrent WeChat refund sweep + inflight single-flight + webhook SUCCESS vs stale timeout
                    AfterSalesCase refundCase = instanceA.afterSales().open(
                            BUYER, "k_" + UUID.randomUUID(),
                            new AfterSalesOpenRequestDTO(
                                    paidOrder.id(), "REFUND_ONLY",
                                    Map.of(paidOrder.lines().get(0).lineId(), 1), false, "少发1件",
                                    List.of(proof.id())));
                    instanceA.afterSales().review(
                            SELLER, "k_" + UUID.randomUUID(),
                            new AfterSalesReviewRequestDTO(refundCase.id(), true, "同意退1件"));
                    RefundOrder requestedRefund = instanceA.afterSales().requestRefund(
                            SELLER, "k_" + UUID.randomUUID(), new AfterSalesIdRequestDTO(refundCase.id()));
                    RefundOrder authorizedRefund = instanceA.uow().transact(tx -> {
                        RefundOrder cur = tx.getForUpdate(RefundOrder.class, requestedRefund.id());
                        RefundOrder auth = cur.authorize(FINANCE.userId(), clock.instant());
                        tx.save(auth, cur.version());
                        tx.claim("wxRefund",
                                instanceA.support().security().hash(auth.id()).substring(0, 32),
                                auth.id());
                        return auth;
                    });
                    String outRefundNo = instanceA.support().security().hash(authorizedRefund.id()).substring(0, 32);
                    String outTradeNo = instanceA.support().security().hash(paidWechat.id()).substring(0, 32);
                    timeoutRefundNo.set(outRefundNo);

                    Future<Map<String, Integer>> wxSweepA = executor.submit(() -> instanceA.wechat().sweep());
                    assertTrue(refundEntered.await(8, TimeUnit.SECONDS));
                    assertEquals(1, refundGatewayCalls.get());

                    // Release job-level sweep lease in DB to simulate lease expiry overlap while refund HTTP call is in flight
                    instanceB.uow().transact(tx -> {
                        tx.findForUpdate(SchedulerLease.class, WechatPaymentCases.LEASE_WECHAT_SWEEP)
                                .ifPresent(lease -> tx.save(lease.release(clock.instant()), lease.version()));
                        return null;
                    });
                    Map<String, Integer> overlapB = instanceB.wechat().sweep();
                    assertEquals(0, overlapB.get("failures"));
                    // Per-refund wxRefundInflight lease on MySQL prevented duplicate external refund submission!
                    assertEquals(1, refundGatewayCalls.get());

                    // Concurrent webhook commits SUCCEEDED on Instance B before Instance A's HTTP call times out
                    webhookFactRef.set(new WechatPayPort.RefundFact(
                            paidWechat.merchantId(),
                            paidWechat.payeeRef(),
                            outTradeNo,
                            outRefundNo,
                            paidWechat.providerTradeNo(),
                            "wx_mysql_webhook_ok",
                            paidWechat.amountCents(),
                            authorizedRefund.amountCents(),
                            "CNY",
                            "SUCCESS",
                            clock.instant()));
                    instanceB.wechat().notification("acct-1", Map.of(), "{}");
                    assertEquals("SUCCEEDED", instanceB.uow().readOnly(
                            tx -> tx.get(RefundOrder.class, authorizedRefund.id()).state()));

                    releaseRefund.countDown();
                    assertEquals(0, wxSweepA.get(10, TimeUnit.SECONDS).get("failures"));
                    assertEquals("SUCCEEDED", instanceA.uow().readOnly(
                            tx -> tx.get(RefundOrder.class, authorizedRefund.id()).state()));
                    long refundedCents = instanceA.uow().readOnly(
                            tx -> tx.get(PaymentOrder.class, paidWechat.id()).refundedCents());
                    assertEquals(1000L, refundedCents);
                } finally {
                    releaseRefund.countDown();
                    executor.shutdownNow();
                }
            }
        });
    }

    private static MySqlWorkerInstance openWorker(
            String nodeName,
            String jdbcUrl,
            String user,
            String password,
            SharedAtomicClock clock,
            WechatPayPort wechatPayPort,
            WechatShippingPort shippingPort) {
        var config = new HikariConfig();
        config.setJdbcUrl(RelationalEngineFactory.ensureUtcJdbcUrl(jdbcUrl));
        config.setUsername(user);
        config.setPassword(password);
        config.setMaximumPoolSize(4);
        var pool = new HikariDataSource(config);
        var codec = new RecordJsonCodec();
        var uow = RelationalEngineFactory.createUnitOfWork(pool, Map.of(
                "LIVE_MODE", "false",
                "STORE_BACKEND", RelationalEngineFactory.STORE_BACKEND_MYSQL_V2,
                "PICKUP_SECRET", "0123456789abcdef0123456789abcdef"));
        var security = new SecurityAdapter("test-secret-only-not-a-production-credential-123456");
        var support = new CaseSupport(uow, codec, security, clock, Settings.local());
        var auth = new AuthorizationCases(support);
        new IdentityCases(support, code -> {
            throw new BusinessException("WECHAT_DISABLED_IN_TEST");
        }, auth);
        var merchants = new MerchantOnboardingCases(support, auth);
        var listings = new ListingLifecycleCases(support);
        new InventoryCases(support);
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
        var jobs = new ReliabilityJobs(support, support, payments, ignored -> {
        }, Duration.ofSeconds(20));
        jobs.attachWechatShipping(wechatShipping);
        var wechat = new WechatPaymentCases(support, payments, afterSales, wechatPayPort);
        var coordinator = new JobLeaseCoordinator(support, nodeName);
        return new MySqlWorkerInstance(
                pool, uow, support, merchants, listings, checkout, payments,
                fulfillment, afterSales, evidence, wechatShipping, jobs, wechat, coordinator);
    }

    private static Merchant bootstrapActorsAndMerchant(MySqlWorkerInstance worker) {
        var auth = new AuthorizationCases(worker.support());
        worker.uow().transact(tx -> {
            for (Actor actor : List.of(SELLER, BUYER, REVIEWER, FINANCE)) {
                Set<String> roles = actor.equals(REVIEWER)
                        ? Set.of("REVIEWER")
                        : actor.equals(FINANCE) ? Set.of("FINANCE") : Set.of();
                String openId = actor.equals(BUYER) ? "openid-mysql-buyer" : "";
                if (tx.find(UserAccount.class, actor.userId()).isEmpty()) {
                    tx.save(new UserAccount(actor.userId(), 0, actor.userId(), "", openId, roles, true), -1);
                }
                if (!roles.isEmpty()) {
                    auth.replacePresetRoles(tx, actor.userId(), "PLATFORM", "", roles);
                }
            }
            return null;
        });
        Evidence qual = worker.evidence().upload(
                SELLER, "k_" + UUID.randomUUID(),
                new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "QUALIFICATION"));
        Merchant applied = worker.merchants().apply(
                SELLER, "k_" + UUID.randomUUID(),
                new MerchantApplyRequestDTO(
                        "MySQL双实例商行", qual.id(), Set.of("GENERAL", "EQUIPMENT", "PACKAGING")));
        return worker.merchants().reviewMerchant(
                REVIEWER, "k_" + UUID.randomUUID(),
                new Commands.MerchantReview(applied.id(), true, "通过", "payee-mysql"));
    }

    private static WholesaleOffer publishOffer(MySqlWorkerInstance worker, Merchant merchant, int stock) {
        Evidence img = worker.evidence().upload(
                SELLER, "k_" + UUID.randomUUID(),
                new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "PRODUCT"));
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        WholesaleOffer offer = worker.listings().wholesale(
                SELLER, "k_" + UUID.randomUUID(),
                new Commands.WholesaleCreate(
                        merchant.id(), "spu-" + suffix, "sku-" + suffix, "MySQL并发商品-" + suffix,
                        "GENERAL", "件", 1, 1, List.of(new WholesaleOffer.Tier(1, 1000L)),
                        "", Set.of(DeliveryMethod.SHIP), 0L, "MySQL多实例并发测试商品",
                        List.of(img.id()), stock));
        worker.listings().reviewListing(
                REVIEWER, "k_" + UUID.randomUUID(),
                new ListingReviewRequestDTO(offer.id(), offer.version(), true, "通过"));
        return offer;
    }

    private static TradeOrder placeOrder(MySqlWorkerInstance worker, String offerId, int qty) {
        var quote = worker.checkout().preview(
                BUYER, "k_" + UUID.randomUUID(),
                new Commands.Preview(
                        List.of(new Commands.Selection(offerId, qty, "")),
                        new Delivery("SHIP", "MySQL买家", "13800000000", "杭州市余杭区测试路")));
        return worker.checkout().place(BUYER, "k_" + UUID.randomUUID(), Commands.PlaceOrder.fromQuote(quote));
    }

    private static PaymentOrder seedSucceededWechatPayment(
            CatalogUnitOfWork db, SharedAtomicClock clock, TradeOrder order, String providerTxNo) {
        return db.transact(tx -> {
            TradeOrder current = tx.getForUpdate(TradeOrder.class, order.id());
            PaymentOrder paid = new PaymentOrder(
                    "pay_" + current.id(), 0, BUYER.userId(), current.merchantId(), current.id(),
                    "WECHAT", current.payeeRef(), current.totalCents(), "SUCCEEDED", providerTxNo,
                    clock.instant(), 0, null, null, null, "openid-mysql-buyer");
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

    private static void withEphemeralDatabase(EphemeralDbAction action) throws Exception {
        var env = System.getenv();
        String baseUrl = requireTestDatabaseUrl(env);
        Class.forName("com.mysql.cj.jdbc.Driver");
        Matcher matcher = JDBC_DB_PATTERN.matcher(baseUrl);
        assertTrue(matcher.matches(), "Unexpected JDBC URL shape: " + baseUrl);
        String prefixUrl = matcher.group(1);
        String querySuffix = matcher.group(3) == null ? "" : matcher.group(3);
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        String ephemeralDb = "yifulu_job_coord_" + suffix + "_test";
        String ephemeralUrl = prefixUrl + ephemeralDb + querySuffix;
        String user = env.get("MYSQL_TEST_USER");
        String password = env.get("MYSQL_TEST_PASSWORD");

        try (var admin = DriverManager.getConnection(baseUrl, user, password)) {
            try (var st = admin.createStatement()) {
                st.execute("DROP DATABASE IF EXISTS `" + ephemeralDb + "`");
                st.execute("CREATE DATABASE `" + ephemeralDb
                        + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci");
            }
            try {
                var initCfg = new HikariConfig();
                initCfg.setJdbcUrl(RelationalEngineFactory.ensureUtcJdbcUrl(ephemeralUrl));
                initCfg.setUsername(user);
                initCfg.setPassword(password);
                initCfg.setMaximumPoolSize(2);
                try (var initPool = new HikariDataSource(initCfg)) {
                    MarketFlywayMigrator.migrateRelationalV2(initPool, DiagnosticLogPort.NOOP,
                            "classpath:db/migration-v2");
                }
                action.run(ephemeralUrl, user, password);
            } finally {
                try (var st = admin.createStatement()) {
                    st.execute("DROP DATABASE IF EXISTS `" + ephemeralDb + "`");
                }
            }
        }
    }

    private static String requireTestDatabaseUrl(Map<String, String> env) {
        String url = env.get("MYSQL_TEST_URL");
        Assumptions.assumeTrue(
                "true".equals(env.get("ALLOW_TEST_DATABASE")) && url != null
                        && url.matches("jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?"),
                "Set ALLOW_TEST_DATABASE=true and MYSQL_TEST_URL to a dedicated *_test database");
        return url;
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

    private static int countInboxEntries(String url, String user, String password) throws Exception {
        try (var conn = DriverManager.getConnection(url, user, password);
                var st = conn.createStatement();
                var rs = st.executeQuery("SELECT COUNT(*) FROM inbox_entry")) {
            rs.next();
            return rs.getInt(1);
        }
    }
}
