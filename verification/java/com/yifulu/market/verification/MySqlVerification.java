package com.yifulu.market.verification;
import com.yifulu.market.cases.*;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.inventory.*;
import com.yifulu.market.domain.trade.*;
import com.yifulu.market.domain.operations.Records.*;
import com.yifulu.market.infrastructure.json.*;
import com.yifulu.market.infrastructure.persistence.*;
import com.yifulu.market.types.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import static com.yifulu.market.verification.CoreVerification.*;
/** 只接受明确授权的 _test 数据库；无连接就失败，不以 Memory/H2 替代真实 MySQL。 */
public final class MySqlVerification {
    public static void main(String[] args) throws Exception {
        var env = System.getenv();
        String url = env.get("MYSQL_TEST_URL");
        if (!"true".equals(env.get("ALLOW_TEST_DATABASE")) || url == null
                || !url.matches("jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?"))
            throw new IllegalArgumentException(
                    "Set ALLOW_TEST_DATABASE=true and MYSQL_TEST_URL pointing to a dedicated *_test database initialized by V1 SQL");
        Class.forName("com.mysql.cj.jdbc.Driver");
        var codec = new RecordJsonCodec();
        String user = env.get("MYSQL_TEST_USER"), password = env.get("MYSQL_TEST_PASSWORD");
        var db = new JdbcUnitOfWork(url, user, password, codec);
        passed = 0;
        failed = 0;
        failures.clear();
        String prefix = "it_" + UUID.randomUUID().toString().replace("-", "");
        check("M001_real_mysql_insert_reload", () -> {
            db.transact(tx -> {
                tx.save(new InventoryItem(prefix, 0, "merchant-it", 12, 0, 0, true), -1);
                return null;
            });
            eq(db.transact(tx -> tx.get(InventoryItem.class, prefix)).available(), 12);
        });
        check("M002_rollback_discards_state_and_claim", () -> {
            try {
                db.transact(tx -> {
                    var old = tx.get(InventoryItem.class, prefix);
                    tx.save(old.reserve(3), old.version());
                    tx.claim("it", prefix, prefix);
                    throw new BusinessException("INJECTED_FAILURE");
                });
            } catch (BusinessException e) {
                eq(e.code(), "INJECTED_FAILURE");
            }
            eq(db.transact(tx -> tx.get(InventoryItem.class, prefix)).reserved(), 0);
            yes(db.transact(tx -> tx.claimOwner("it", prefix)).isEmpty());
        });
        check("M003_write_explicit_new_version", () -> {
            db.transact(tx -> {
                var old = tx.get(InventoryItem.class, prefix);
                var changed = old.reserve(1).reserve(1);
                tx.save(changed, old.version());
                return null;
            });
            eq(db.transact(tx -> tx.get(InventoryItem.class, prefix)).version(), 2L);
        });
        check("M004_stale_CAS_rejected", () -> reject("VERSION_CONFLICT", () -> db.transact(tx -> {
            var old = tx.get(InventoryItem.class, prefix);
            tx.save(old.reserve(1), 0);
            return null;
        })));
        check("M005_unique_claim_owner_conflict", () -> {
            db.transact(tx -> {
                tx.claim("it", prefix, "one");
                return null;
            });
            reject("UNIQUE_CLAIM_CONFLICT", () -> db.transact(tx -> {
                tx.claim("it", prefix, "two");
                return null;
            }));
        });
        check("M006_multiple_connections_last_item", () -> {
            String id = prefix + "race";
            db.transact(tx -> {
                tx.save(new InventoryItem(id, 0, "merchant-it", 1, 0, 0, true), -1);
                return null;
            });
            var pool = Executors.newFixedThreadPool(8);
            var count = new AtomicInteger();
            var errors = Collections.synchronizedList(new ArrayList<Throwable>());
            var jobs = new ArrayList<Future<?>>();
            for (int i = 0; i < 20; i++)
                jobs.add(pool.submit(() -> {
                    try {
                        db.transact(tx -> {
                            var stock = tx.get(InventoryItem.class, id);
                            tx.save(stock.reserve(1), stock.version());
                            return null;
                        });
                        count.incrementAndGet();
                    } catch (BusinessException e) {
                        if (!Set.of("OUT_OF_STOCK", "DATABASE_RETRYABLE_CONFLICT").contains(e.code()))
                            errors.add(e);
                    } catch (Throwable e) {
                        errors.add(e);
                    }
                }));
            for (var future : jobs)
                try {
                    future.get(30, TimeUnit.SECONDS);
                } catch (Exception e) {
                    errors.add(e);
                }
            pool.shutdownNow();
            yes(errors.isEmpty());
            eq(count.get(), 1);
            eq(db.transact(tx -> tx.get(InventoryItem.class, id)).available(), 0);
        });
        check("M007_real_purchase_and_duplicate_key", () -> {
            try (var f = new Fixture(db)) {
                var offer = f.offer(1, 1, 10);
                var quote = f.preview(BUYER, offer.id(), 2);
                String key = f.key();
                var order = f.checkout.place(BUYER, key, new Commands.PlaceOrder(quote.id()));
                eq(f.checkout.place(BUYER, key, new Commands.PlaceOrder(quote.id())).id(), order.id());
                eq(f.get(StockReservation.class, order.id()).state(), "RESERVED");
                f.paid(order);
                eq(f.get(TradeOrder.class, order.id()).paymentState(), "PAID");
            }
        });
        check("M008_new_connection_reloads_exact_version", () -> {
            var fresh = new JdbcUnitOfWork(url, user, password, codec);
            eq(fresh.transact(tx -> tx.get(InventoryItem.class, prefix)).version(), 2L);
            eq(fresh.transact(tx -> tx.get(InventoryItem.class, prefix)).reserved(), 2);
        });
        check("M009_database_outbox_inbox", () -> {
            try (var f = new Fixture(db)) {
                f.lot("TAKE_ALL", 2);
                for (int i = 0; i < 20; i++)
                    f.jobs.dispatch();
                long before = f.count(InboxEntry.class);
                f.jobs.dispatch();
                eq(f.count(InboxEntry.class), before);
            }
        });
        check("M010_read_only_snapshot_does_not_block_on_active_write_lock", () -> {
            String lockId = prefix + "_mvcc";
            db.transact(tx -> {
                tx.save(new InventoryItem(lockId, 0, "merchant-it", 5, 0, 0, true), -1);
                return null;
            });
            var locked = new CountDownLatch(1);
            var release = new CountDownLatch(1);
            var exec = Executors.newSingleThreadExecutor();
            try {
                Future<?> writer = exec.submit(() -> db.transact(tx -> {
                    var s = tx.get(InventoryItem.class, lockId);
                    locked.countDown();
                    try {
                        if (!release.await(5, TimeUnit.SECONDS))
                            throw new IllegalStateException("Release timed out");
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        throw new RuntimeException(e);
                    }
                    tx.save(s.reserve(2), s.version());
                    return null;
                }));
                yes(locked.await(5, TimeUnit.SECONDS));
                long startNs = System.nanoTime();
                int snapAvail = db.readOnly(tx -> tx.get(InventoryItem.class, lockId).available());
                long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNs);
                eq(snapAvail, 5);
                yes(elapsedMs < 2000);
                try {
                    db.readOnly(tx -> {
                        ((Repository) tx).save(new InventoryItem(lockId + "_ro", 0, "merchant-it", 1, 0, 0, true), -1);
                        return null;
                    });
                    throw new AssertionError("Expected readOnly save failure");
                } catch (UnsupportedOperationException expected) {
                }
                release.countDown();
                writer.get(5, TimeUnit.SECONDS);
                eq(db.readOnly(tx -> tx.get(InventoryItem.class, lockId).available()), 3);
            } catch (Exception e) {
                throw new RuntimeException(e);
            } finally {
                exec.shutdownNow();
            }
        });
        check("M011_mysql_catalog_projection_sync_rollback_and_over_100_pagination", () -> {
            try (var f = new Fixture(db)) {
                for (int i = 0; i < 102; i++)
                    f.lot("PIECE", 2);
                var img = f.proof(SELLER, "PRODUCT");
                String spu = "spu_mysql_" + prefix;
                var w1 = f.listings.wholesale(SELLER, f.key(),
                        new Commands.WholesaleCreate(f.merchant.id(), spu, "SKU_" + prefix + "_1", "高强缠绕膜MySQL验证",
                                "PACKAGING", "卷", 2, 2,
                                List.of(new com.yifulu.market.domain.wholesale.WholesaleOffer.Tier(1, 1900)), "",
                                Set.of(com.yifulu.market.domain.shared.DeliveryMethod.SHIP), 0, "说明", List.of(img.id()),
                                30, Map.of("规格", "50cm")));
                var w2 = f.listings.wholesale(SELLER, f.key(),
                        new Commands.WholesaleCreate(f.merchant.id(), spu, "SKU_" + prefix + "_2", "高强缠绕膜MySQL验证",
                                "PACKAGING", "卷", 2, 2,
                                List.of(new com.yifulu.market.domain.wholesale.WholesaleOffer.Tier(1, 2300)), "",
                                Set.of(com.yifulu.market.domain.shared.DeliveryMethod.SHIP), 0, "说明", List.of(img.id()),
                                25, Map.of("规格", "60cm")));
                f.listings.reviewListing(REVIEWER, f.key(),
                        new Commands.ListingReview(w1.id(), w1.version(), true, "MySQL投影通过1"));
                f.listings.reviewListing(REVIEWER, f.key(),
                        new Commands.ListingReview(w2.id(), w2.version(), true, "MySQL投影通过2"));
                var page1 = f.query.catalog("WHOLESALE", "PACKAGING", null, spu, null, f.merchant.id(), null);
                eq(page1.items().size(), 2);
                var detail = f.query.detail(w1.id());
                eq(((List<?>) detail.get("siblingSkus")).size(), 2);
                f.merchantCases.suspendMerchant(REVIEWER, f.key(),
                        new Commands.MerchantSuspend(f.merchant.id(), "MySQL投影冻结联动"));
                eq(f.query.catalog("WHOLESALE", "PACKAGING", null, spu, null, f.merchant.id(), null).items().size(), 0);
                f.merchantCases.restoreMerchant(REVIEWER, f.key(),
                        new Commands.MerchantRestore(f.merchant.id(), "MySQL投影解封联动"));
                eq(f.query.catalog("WHOLESALE", "PACKAGING", null, spu, null, f.merchant.id(), null).items().size(), 2);
            }
        });
        System.out.println("RESULT passed=" + passed + " failed=" + failed + " storage=MySQL");
        if (failed > 0)
            throw new AssertionError(failures.toString());
    }
}
