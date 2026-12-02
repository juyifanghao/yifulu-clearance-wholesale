package com.yifulu.market.verification;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.*;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.operations.model.aggregate.Records.*;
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
        check("non_duplicate_claim_constraint_rolls_back_without_owner_conflict", () -> {
            String marker = prefix + "_rollback_marker";
            try {
                db.transact(tx -> {
                    tx.claim("it", marker, "owner");
                    tx.claim("it", prefix + "_invalid_owner", null);
                    return null;
                });
                throw new AssertionError("NULL owner must fail");
            } catch (BusinessException error) {
                eq(error.code(), "DATABASE_CONSTRAINT_CONFLICT");
                yes(error.getCause() instanceof java.sql.SQLException);
                var diagnostic = (java.sql.SQLException) error.getCause();
                eq(diagnostic.getSQLState(), "23000");
                eq(diagnostic.getErrorCode(), 1048);
            }
            yes(db.readOnly(tx -> tx.claimOwner("it", marker)).isEmpty());
            yes(db.readOnly(tx -> tx.claimOwner("it", prefix + "_invalid_owner")).isEmpty());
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
                            var stock = tx.getForUpdate(InventoryItem.class, id);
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
                var order = f.checkout.place(BUYER, key, new ScalarRequests.PlaceOrder(quote.id()));
                eq(f.checkout.place(BUYER, key, new ScalarRequests.PlaceOrder(quote.id())).id(), order.id());
                eq(f.get(StockReservation.class, order.id()).state(), "RESERVED");
                f.paid(order);
                eq(f.get(TradeOrder.class, order.id()).paymentState(), "PAID");
            }
        });
        check("M019_checkout_second_stock_failure_rolls_back_first_stock_and_quote_claim", () -> {
            try (var fixture = new Fixture(db)) {
                var firstOffer = fixture.offer(1, 1, 10);
                var secondOffer = fixture.offer(1, 1, 10);
                var quote = fixture.checkout.preview(BUYER, fixture.key(), new Commands.Preview(List.of(
                        new Commands.Selection(firstOffer.id(), 2, ""),
                        new Commands.Selection(secondOffer.id(), 2, "")),
                        delivery("SHIP")));
                var stockIds = quote.lines().stream().map(OrderLine::stockId).sorted().toList();
                var firstStock = fixture.get(InventoryItem.class, stockIds.get(0));
                var secondStock = fixture.get(InventoryItem.class, stockIds.get(1));
                fixture.inventory.stock(SELLER, fixture.key(),
                        new ScalarRequests.StockAdjust(secondStock.id(), secondStock.version(), -10, "stock count"));
                var placeOrder = new ScalarRequests.PlaceOrder(quote.id());
                String idempotencyKey = fixture.key();
                long receiptsBefore = fixture.count(CommandReceipt.class);
                long eventsBefore = fixture.count(OutboxEvent.class);
                long ordersBefore = fixture.count(TradeOrder.class);
                reject("OUT_OF_STOCK", () -> fixture.checkout.place(BUYER, idempotencyKey, placeOrder));
                eq(fixture.get(InventoryItem.class, firstStock.id()), firstStock);
                yes(db.transact(tx -> tx.claimOwner("checkoutQuote", quote.id())).isEmpty());
                eq(fixture.count(CommandReceipt.class), receiptsBefore);
                eq(fixture.count(OutboxEvent.class), eventsBefore);
                eq(fixture.count(TradeOrder.class), ordersBefore);
                var depletedStock = fixture.get(InventoryItem.class, secondStock.id());
                fixture.inventory.stock(SELLER, fixture.key(),
                        new ScalarRequests.StockAdjust(secondStock.id(), depletedStock.version(), 2, "stock count"));
                var order = fixture.checkout.place(BUYER, idempotencyKey, placeOrder);
                eq(fixture.checkout.place(BUYER, idempotencyKey, placeOrder).id(), order.id());
                for (String stockId : stockIds)
                    eq(fixture.get(InventoryItem.class, stockId).reserved(), 2);
            }
        });
        check("supplier_shipment_late_failure_rolls_back_and_concurrent_callback_records_once", () -> {
            try (var f = new Fixture(db)) {
                var supplier = f.suppliers.create(SELLER, f.key(),
                        new ScalarRequests.SupplierCreate(f.merchant.id(), "ERP supplier", "Contact", "13933330001",
                                ""));
                String apiKey = (String) f.suppliers.rotateApiKey(SELLER, supplier.id()).get("apiKey");
                var image = f.proof(SELLER, "PRODUCT");
                var offer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                        f.merchant.id(), f.key(), f.key(), "Dropship item", "GENERAL", "box", 1, 1,
                        List.of(new WholesaleOffer.Tier(1, 1600)), "", Set.of(DeliveryMethod.SHIP), 0, "item",
                        List.of(image.id()), 5, Map.of(), "SUPPLIER_DROPSHIP", supplier.id(), "ERP-1", 1000L));
                f.listings.reviewListing(REVIEWER, f.key(),
                        new ScalarRequests.ListingReview(offer.id(), offer.version(), true, "ok"));
                var order = f.order(offer.id(), 1);
                f.paid(order);
                var paid = f.get(TradeOrder.class, order.id());
                String dispatchId = db.readOnly(tx -> tx.claimOwner("orderSupplierDispatch",
                        order.id() + ":" + supplier.id()).orElseThrow());
                var dispatch = f.get(FulfillmentDispatch.class, dispatchId);
                var quantities = Map.of(offer.id(), 1);
                var invalid = new ScalarRequests.SupplierApiShip(dispatchId, "parcel", quantities, "Carrier", "SF", "");
                reject("INVALID_TRACKING", () -> f.fulfill.supplierApiShip(supplier.id(), apiKey, invalid));
                eq(f.get(FulfillmentDispatch.class, dispatchId), dispatch);
                eq(f.get(TradeOrder.class, order.id()), paid);

                var valid = new ScalarRequests.SupplierApiShip(dispatchId, "parcel", quantities, "Carrier", "SF",
                        "SF-123");
                var start = new CyclicBarrier(2);
                var pool = Executors.newFixedThreadPool(2);
                try {
                    Callable<Shipment> callback = () -> {
                        start.await(10, TimeUnit.SECONDS);
                        return f.fulfill.supplierApiShip(supplier.id(), apiKey, valid);
                    };
                    var first = pool.submit(callback);
                    var second = pool.submit(callback);
                    var shipment = first.get(10, TimeUnit.SECONDS);
                    eq(second.get(10, TimeUnit.SECONDS), shipment);
                    eq(f.get(Shipment.class, shipment.id()).dispatchId(), dispatchId);
                } catch (Exception e) {
                    throw new AssertionError(e);
                } finally {
                    pool.shutdownNow();
                }
                var shippedOrder = f.get(TradeOrder.class, order.id());
                var shippedDispatch = f.get(FulfillmentDispatch.class, dispatchId);
                eq(shippedOrder.shipped(), quantities);
                eq(shippedDispatch.shipped(), quantities);
                eq(shippedOrder.version(), paid.version() + 1);
                eq(shippedDispatch.version(), dispatch.version() + 1);
            }
        });
        check("M020_payment_capture_second_line_failure_rolls_back", () -> {
            try (var f = new Fixture(db)) {
                PaymentReservationVerification.secondLineFailure(f);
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
                    var s = tx.getForUpdate(InventoryItem.class, lockId);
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
            var connections = new AtomicInteger();
            var catalogDb = new JdbcUnitOfWork(() -> {
                connections.incrementAndGet();
                return java.sql.DriverManager.getConnection(url, user, password);
            }, codec);
            try (var f = new Fixture(catalogDb)) {
                for (int i = 0; i < 102; i++)
                    f.lot("PIECE", 2);
                var img = f.proof(SELLER, "PRODUCT");
                String spu = "spu_mysql_" + prefix;
                var w1 = f.listings.wholesale(SELLER, f.key(),
                        new Commands.WholesaleCreate(f.merchant.id(), spu, "SKU_" + prefix + "_1", "高强缠绕膜MySQL验证",
                                "PACKAGING", "卷", 2, 2,
                                List.of(new com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer.Tier(1,
                                        1900)),
                                "",
                                Set.of(com.yifulu.market.domain.shared.model.valobj.DeliveryMethod.SHIP), 0, "说明",
                                List.of(img.id()),
                                30, Map.of("规格", "50cm")));
                var w2 = f.listings.wholesale(SELLER, f.key(),
                        new Commands.WholesaleCreate(f.merchant.id(), spu, "SKU_" + prefix + "_2", "高强缠绕膜MySQL验证",
                                "PACKAGING", "卷", 2, 2,
                                List.of(new com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer.Tier(1,
                                        2300)),
                                "",
                                Set.of(com.yifulu.market.domain.shared.model.valobj.DeliveryMethod.SHIP), 0, "说明",
                                List.of(img.id()),
                                25, Map.of("规格", "60cm")));
                f.listings.reviewListing(REVIEWER, f.key(),
                        new ScalarRequests.ListingReview(w1.id(), w1.version(), true, "MySQL投影通过1"));
                f.listings.reviewListing(REVIEWER, f.key(),
                        new ScalarRequests.ListingReview(w2.id(), w2.version(), true, "MySQL投影通过2"));
                connections.set(0);
                var page1 = f.query.catalog("WHOLESALE", "PACKAGING", null, spu, null, f.merchant.id(), null);
                eq(page1.items().size(), 2);
                eq(connections.get(), 1);
                connections.set(0);
                var detail = f.query.detail(w1.id());
                eq(((List<?>) detail.get("siblingSkus")).size(), 2);
                eq(connections.get(), 1);

                var listingIds = java.util.stream.Stream.of(w1.id(), w2.id()).sorted().toList();
                var resumed = f.query.catalog("WHOLESALE", "PACKAGING", null, spu, null, f.merchant.id(),
                        listingIds.get(0));
                eq(resumed.items().stream().map(row -> ((Map<?, ?>) row).get("id")).toList(),
                        List.of(listingIds.get(1)));
                eq(resumed.nextCursor(), null);

                // A second connection commits the suspension between the projection and aggregate reads.
                catalogDb.readCatalog(tx -> {
                    var query = new CatalogReadRepository.CatalogQuery("WHOLESALE", "PACKAGING", f.merchant.id(),
                            spu, null, null, f.time.instant(), null, 100);
                    var ids = tx.searchCatalogIds(query);
                    eq(ids, listingIds);
                    f.merchantCases.suspendMerchant(REVIEWER, f.key(),
                            new ScalarRequests.MerchantStatusReason(f.merchant.id(), "MySQL投影冻结联动"));
                    eq(tx.get(Merchant.class, f.merchant.id()).state(), "ACTIVE");
                    eq(tx.findAll(Listing.class, ids).size(), 2);
                    eq(tx.searchCatalogIds(query), ids);
                    return null;
                });
                eq(f.query.catalog("WHOLESALE", "PACKAGING", null, spu, null, f.merchant.id(), null).items().size(), 0);
                f.merchantCases.restoreMerchant(REVIEWER, f.key(),
                        new ScalarRequests.MerchantStatusReason(f.merchant.id(), "MySQL投影解封联动"));
                eq(f.query.catalog("WHOLESALE", "PACKAGING", null, spu, null, f.merchant.id(), null).items().size(), 2);
            }
        });
        check("M012_non_locking_merchant_reads_allow_concurrent_checkouts", () -> {
            try (var f = new Fixture(db)) {
                var offer = f.offer(1, 1, 10);
                var locked = new CountDownLatch(1);
                var release = new CountDownLatch(1);
                var exec = Executors.newSingleThreadExecutor();
                try {
                    Future<?> holder = exec.submit(() -> db.transact(tx -> {
                        tx.getForUpdate(com.yifulu.market.domain.merchant.model.aggregate.Merchant.class,
                                f.merchant.id());
                        locked.countDown();
                        try {
                            if (!release.await(5, TimeUnit.SECONDS))
                                throw new IllegalStateException("Release timed out");
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                            throw new RuntimeException(e);
                        }
                        return null;
                    }));
                    yes(locked.await(5, TimeUnit.SECONDS));
                    long startNs = System.nanoTime();
                    var quote = f.preview(BUYER, offer.id(), 2);
                    var placed = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(quote.id()));
                    long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNs);
                    eq(placed.state(), "PENDING_PAYMENT");
                    yes(elapsedMs < 2000);
                    release.countDown();
                    holder.get(5, TimeUnit.SECONDS);
                } catch (Exception e) {
                    throw new RuntimeException(e);
                } finally {
                    exec.shutdownNow();
                }
            }
        });
        check("M013_concurrent_identical_idempotency_key_replays_cleanly_not_409", () -> {
            try (var f = new Fixture(db)) {
                var offer = f.offer(1, 1, 2);
                var quote = f.preview(BUYER, offer.id(), 2);
                String sharedKey = f.key();
                var pool = Executors.newFixedThreadPool(8);
                var start = new CountDownLatch(1);
                var orderIds = Collections.synchronizedSet(new HashSet<String>());
                var errors = Collections.synchronizedList(new ArrayList<Throwable>());
                var jobs = new ArrayList<Future<?>>();
                try {
                    for (int i = 0; i < 8; i++) {
                        jobs.add(pool.submit(() -> {
                            try {
                                start.await(5, TimeUnit.SECONDS);
                                var o = f.checkout.place(BUYER, sharedKey, new ScalarRequests.PlaceOrder(quote.id()));
                                orderIds.add(o.id());
                            } catch (Throwable e) {
                                errors.add(e);
                            }
                        }));
                    }
                    start.countDown();
                    for (var future : jobs)
                        future.get(30, TimeUnit.SECONDS);
                } catch (Exception e) {
                    errors.add(e);
                } finally {
                    pool.shutdownNow();
                }
                yes(errors.isEmpty());
                eq(orderIds.size(), 1);
                eq(f.get(InventoryItem.class, offer.id()).available(), 0);
                var otherOffer = f.offer(1, 1, 5);
                var otherQuote = f.preview(BUYER, otherOffer.id(), 1);
                reject("IDEMPOTENCY_CONFLICT",
                        () -> f.checkout.place(BUYER, sharedKey, new ScalarRequests.PlaceOrder(otherQuote.id())));
            }
        });
        check("M014_catalog_projection_listing_update_never_overwrites_concurrent_stock", () -> {
            try (var f = new Fixture(db)) {
                var offer = f.offer(1, 1, 10);
                var stockUpdated = new CountDownLatch(1);
                var releaseStock = new CountDownLatch(1);
                var exec = Executors.newFixedThreadPool(2);
                try {
                    Future<?> stockTx = exec.submit(() -> db.transact(tx -> {
                        var inv = tx.getForUpdate(InventoryItem.class, offer.id());
                        tx.save(inv.reserve(3), inv.version());
                        stockUpdated.countDown();
                        try {
                            if (!releaseStock.await(5, TimeUnit.SECONDS))
                                throw new IllegalStateException("Release timed out");
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                            throw new RuntimeException(e);
                        }
                        return null;
                    }));
                    yes(stockUpdated.await(5, TimeUnit.SECONDS));
                    Future<?> listingTx = exec.submit(() -> f.listings.suspendListing(SELLER, f.key(),
                            new ScalarRequests.ListingSuspend(offer.id(), "并发下架投影校验")));
                    Thread.sleep(200);
                    releaseStock.countDown();
                    stockTx.get(10, TimeUnit.SECONDS);
                    listingTx.get(10, TimeUnit.SECONDS);
                    try (var conn = java.sql.DriverManager.getConnection(url, user, password);
                            var ps = conn.prepareStatement(
                                    "SELECT available_qty, listing_state FROM catalog_projection WHERE listing_id=?")) {
                        ps.setString(1, offer.id());
                        try (var rs = ps.executeQuery()) {
                            yes(rs.next());
                            eq(rs.getInt(1), 7);
                            eq(rs.getString(2), "SUSPENDED");
                        }
                    }
                    // Deterministic non-timing-dependent proof: ON DUPLICATE KEY UPDATE on Listing never clobbers
                    // available_qty or merchant_state even if the projection row carries distinct values.
                    try (var conn = java.sql.DriverManager.getConnection(url, user, password);
                            var up = conn.prepareStatement(
                                    "UPDATE catalog_projection SET available_qty=4, merchant_state='SUSPENDED' WHERE listing_id=?")) {
                        up.setString(1, offer.id());
                        eq(up.executeUpdate(), 1);
                    }
                    f.listings.resubmitListing(SELLER, f.key(), new ScalarRequests.ListingResubmit(offer.id()));
                    try (var conn = java.sql.DriverManager.getConnection(url, user, password);
                            var ps = conn.prepareStatement(
                                    "SELECT available_qty, listing_state, merchant_state FROM catalog_projection WHERE listing_id=?")) {
                        ps.setString(1, offer.id());
                        try (var rs = ps.executeQuery()) {
                            yes(rs.next());
                            eq(rs.getInt(1), 4);
                            eq(rs.getString(2), "PENDING_REVIEW");
                            eq(rs.getString(3), "SUSPENDED");
                        }
                    }
                } catch (Exception e) {
                    throw new RuntimeException(e);
                } finally {
                    exec.shutdownNow();
                }
            }
        });
        check("M015_concurrent_unique_claim_conflict_and_migrate_legacy_roles_non_blocking", () -> {
            String raceKey = prefix + "_claim_race";
            var pool = Executors.newFixedThreadPool(8);
            var start = new CountDownLatch(1);
            var winners = new AtomicInteger();
            var conflicts = new AtomicInteger();
            var errors = Collections.synchronizedList(new ArrayList<Throwable>());
            var jobs = new ArrayList<Future<?>>();
            try {
                for (int i = 0; i < 8; i++) {
                    final String owner = "owner_" + i;
                    jobs.add(pool.submit(() -> {
                        try {
                            start.await(5, TimeUnit.SECONDS);
                            db.transact(tx -> {
                                tx.claim("it_race", raceKey, owner);
                                return null;
                            });
                            winners.incrementAndGet();
                        } catch (BusinessException e) {
                            if (e.code().equals("UNIQUE_CLAIM_CONFLICT"))
                                conflicts.incrementAndGet();
                            else
                                errors.add(e);
                        } catch (Throwable e) {
                            errors.add(e);
                        }
                    }));
                }
                start.countDown();
                for (var future : jobs)
                    future.get(30, TimeUnit.SECONDS);
            } catch (Exception e) {
                errors.add(e);
            } finally {
                pool.shutdownNow();
            }
            yes(errors.isEmpty());
            eq(winners.get(), 1);
            eq(conflicts.get(), 7);
            try (var f = new Fixture(db)) {
                String legacyUid = "usr_legacy_" + prefix;
                db.transact(tx -> {
                    tx.save(new com.yifulu.market.domain.identity.model.aggregate.UserAccount(legacyUid, 0, legacyUid,
                            "", "",
                            Set.of("SUPPORT"), true), -1);
                    return null;
                });
                f.authorization.migrateLegacyRoles();
                yes(db.readOnly(tx -> f.s.platformRolesForUser(tx, legacyUid)).contains("SUPPORT"));
                var locked = new CountDownLatch(1);
                var release = new CountDownLatch(1);
                var exec = Executors.newSingleThreadExecutor();
                try {
                    Future<?> holder = exec.submit(() -> db.transact(tx -> {
                        tx.getForUpdate(com.yifulu.market.domain.merchant.model.aggregate.Merchant.class,
                                f.merchant.id());
                        locked.countDown();
                        try {
                            if (!release.await(5, TimeUnit.SECONDS))
                                throw new IllegalStateException("Release timed out");
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                            throw new RuntimeException(e);
                        }
                        return null;
                    }));
                    yes(locked.await(5, TimeUnit.SECONDS));
                    long startNs = System.nanoTime();
                    f.authorization.migrateLegacyRoles();
                    long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNs);
                    yes(elapsedMs < 2000);
                    release.countDown();
                    holder.get(5, TimeUnit.SECONDS);
                } catch (Exception e) {
                    throw new RuntimeException(e);
                } finally {
                    exec.shutdownNow();
                }
            }
        });
        check("M016_concurrent_last_admin_unbind_and_request_refund_serialization", () -> {
            try (var f = new Fixture(db)) {
                String admin2Id = "usr_admin2_" + prefix;
                db.transact(tx -> {
                    tx.save(new com.yifulu.market.domain.identity.model.aggregate.UserAccount(admin2Id, 0, admin2Id, "",
                            "", Set.of(),
                            true), -1);
                    return null;
                });
                String adminRoleId = db.readOnly(tx -> tx
                        .query(com.yifulu.market.domain.identity.model.aggregate.RoleDefinition.class,
                                new Repository.Query(null, "", "ACTIVE", null, 100))
                        .stream().filter(r -> r.code().equals("ADMIN")).findFirst().orElseThrow().id());
                f.authorization.bind(ADMIN, f.key(),
                        new ScalarRequests.RoleBindingChange(admin2Id, adminRoleId, "PLATFORM", "", true));
                Actor admin2 = new Actor(admin2Id);
                var adminReady = new CountDownLatch(2);
                var adminStart = new CountDownLatch(1);
                var adminPool = Executors.newFixedThreadPool(2);
                var unbound = new AtomicInteger();
                var lastAdminBlocked = new AtomicInteger();
                var adminErrors = Collections.synchronizedList(new ArrayList<Throwable>());
                try {
                    Future<?> a1 = adminPool.submit(() -> {
                        try {
                            adminReady.countDown();
                            adminStart.await(5, TimeUnit.SECONDS);
                            f.authorization.bind(ADMIN, f.key(),
                                    new ScalarRequests.RoleBindingChange(admin2Id, adminRoleId, "PLATFORM", "", false));
                            unbound.incrementAndGet();
                        } catch (BusinessException e) {
                            if (Set.of("LAST_ADMIN_CANNOT_BE_REMOVED", "FORBIDDEN").contains(e.code()))
                                lastAdminBlocked.incrementAndGet();
                            else
                                adminErrors.add(e);
                        } catch (Throwable e) {
                            adminErrors.add(e);
                        }
                    });
                    Future<?> a2 = adminPool.submit(() -> {
                        try {
                            adminReady.countDown();
                            adminStart.await(5, TimeUnit.SECONDS);
                            f.authorization.bind(admin2, f.key(),
                                    new ScalarRequests.RoleBindingChange(ADMIN.userId(), adminRoleId, "PLATFORM", "",
                                            false));
                            unbound.incrementAndGet();
                        } catch (BusinessException e) {
                            if (Set.of("LAST_ADMIN_CANNOT_BE_REMOVED", "FORBIDDEN").contains(e.code()))
                                lastAdminBlocked.incrementAndGet();
                            else
                                adminErrors.add(e);
                        } catch (Throwable e) {
                            adminErrors.add(e);
                        }
                    });
                    adminReady.await(5, TimeUnit.SECONDS);
                    adminStart.countDown();
                    a1.get(15, TimeUnit.SECONDS);
                    a2.get(15, TimeUnit.SECONDS);
                } catch (Exception e) {
                    adminErrors.add(e);
                } finally {
                    adminPool.shutdownNow();
                }
                if (!adminErrors.isEmpty())
                    throw new AssertionError("Unexpected M016 errors: " + adminErrors, adminErrors.get(0));
                eq(unbound.get(), 1);
                eq(lastAdminBlocked.get(), 1);
                // Restore ADMIN if admin2 won so subsequent checks stay clean
                boolean adminStillActive = db.readOnly(tx -> f.s.platformRolesForUser(tx, ADMIN.userId()))
                        .contains("ADMIN");
                if (!adminStillActive) {
                    f.authorization.bind(admin2, f.key(),
                            new ScalarRequests.RoleBindingChange(ADMIN.userId(), adminRoleId, "PLATFORM", "", true));
                    f.authorization.bind(ADMIN, f.key(),
                            new ScalarRequests.RoleBindingChange(admin2Id, adminRoleId, "PLATFORM", "", false));
                }
                // Concurrent AfterSalesCases.requestRefund with distinct keys must serialize and return same RefundOrder
                var offer = f.offer(1, 1, 5);
                var order = f.order(offer.id(), 2);
                f.paid(order);
                var proof = f.proof(BUYER, "AFTERSALES");
                var after = f.after.open(BUYER, f.key(),
                        new ScalarRequests.AfterSalesOpen(order.id(), "REFUND_ONLY",
                                Map.of(order.lines().get(0).lineId(), 1),
                                false, "并发退款申请测试", List.of(proof.id())));
                f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(after.id(), true, "同意退款"));
                var refundStart = new CountDownLatch(1);
                var refundPool = Executors.newFixedThreadPool(4);
                var refundIds = Collections.synchronizedSet(new HashSet<String>());
                var refundErrors = Collections.synchronizedList(new ArrayList<Throwable>());
                var refundJobs = new ArrayList<Future<?>>();
                try {
                    for (int i = 0; i < 4; i++) {
                        String k = f.key();
                        refundJobs.add(refundPool.submit(() -> {
                            try {
                                refundStart.await(5, TimeUnit.SECONDS);
                                var r = f.after.requestRefund(SELLER, k, new ScalarRequests.AfterSalesId(after.id()));
                                refundIds.add(r.id());
                            } catch (Throwable e) {
                                refundErrors.add(e);
                            }
                        }));
                    }
                    refundStart.countDown();
                    for (var job : refundJobs)
                        job.get(15, TimeUnit.SECONDS);
                } catch (Exception e) {
                    refundErrors.add(e);
                } finally {
                    refundPool.shutdownNow();
                }
                yes(refundErrors.isEmpty());
                eq(refundIds.size(), 1);

                // P0-01: Real MySQL row-locked dual-person maker-checker on platform-initiated refund & late-payment reversal
                var after2 = f.after.open(BUYER, f.key(),
                        new ScalarRequests.AfterSalesOpen(order.id(), "REFUND_ONLY",
                                Map.of(order.lines().get(0).lineId(), 1),
                                false, "平台财务发起退款双人复核验证", List.of(proof.id())));
                f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(after2.id(), true, "同意余量退款"));
                var finReq = f.after.requestRefund(FINANCE, f.key(), new ScalarRequests.AfterSalesId(after2.id()));
                eq(finReq.requestedBy(), FINANCE.userId());
                reject("MAKER_CHECKER_REQUIRED", () -> f.after.confirmRefund(FINANCE, f.key(),
                        new ScalarRequests.RefundConfirm(finReq.id(), "MYSQL-SELF-BLOCK", finReq.amountCents())));
                var finDone = f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                        new ScalarRequests.RefundConfirm(finReq.id(), "MYSQL-DUAL-OK", finReq.amountCents()));
                eq(finDone.state(), "SUCCEEDED");
                eq(finDone.requestedBy(), FINANCE.userId());
                eq(finDone.authorizedBy(), FINANCE_CHECKER.userId());
                yes(finDone.authorizedAt() != null);
                var reloadedRefund = db.readOnly(tx -> tx.get(RefundOrder.class, finReq.id()));
                eq(reloadedRefund.requestedBy(), FINANCE.userId());
                eq(reloadedRefund.authorizedBy(), FINANCE_CHECKER.userId());
                eq(reloadedRefund.authorizedAt(), finDone.authorizedAt());
            }
        });
        check("M017_period_reconciliation_mysql_repeatable_read_and_aggregate_state", () -> {
            try (var f = new CoreVerification.Fixture(db)) {
                var offer = f.offer(1, 1, 10);
                f.time.value = java.time.Instant.parse("2026-11-26T08:15:00Z");
                var ord = f.order(offer.id(), 2);
                var pend = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(ord.id(), "TEST"));
                var paid = f.pay.testConfirm(FINANCE, f.key(),
                        new ScalarRequests.TestPayment(pend.id(), pend.amountCents(), pend.payeeRef(),
                                "MY_TX_" + prefix));
                f.ship(ord, 2);

                f.time.value = java.time.Instant.parse("2026-11-27T13:45:00Z");
                var after = f.refund(ord, 1);
                f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(after.id(), true, "MySQL跨日退1件"));
                var rfReq = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(after.id()));
                var rfDone = f.after.confirmRefund(FINANCE, f.key(),
                        new ScalarRequests.RefundConfirm(rfReq.id(), "MY_RF_" + prefix, rfReq.amountCents()));

                var d1 = java.time.Instant.parse("2026-11-26T00:00:00Z");
                var d2 = java.time.Instant.parse("2026-11-27T00:00:00Z");
                var d3 = java.time.Instant.parse("2026-11-28T00:00:00Z");

                var recPay = f.reconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                        f.merchant.id(),
                        "MYSQL-D1-" + prefix,
                        List.of(new ScalarRequests.StatementRow("MY_TX_" + prefix, paid.amountCents(), 0, "PAYMENT",
                                "TEST",
                                paid.payeeRef(), null, d1.plusSeconds(3600))),
                        d1, d2, "TEST", paid.payeeRef()));
                yes(recPay.mismatches().isEmpty());
                eq(recPay.status(), "MATCHED");
                eq(recPay.comparedPayments(), 1);
                eq(recPay.comparedRefunds(), 0);

                var recRef = f.reconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                        f.merchant.id(),
                        "MYSQL-D2-" + prefix,
                        List.of(new ScalarRequests.StatementRow(null, 0, rfDone.amountCents(), "REFUND", "TEST",
                                paid.payeeRef(), "MY_RF_" + prefix, d2.plusSeconds(3600))),
                        d2, d3, "TEST", paid.payeeRef()));
                yes(recRef.mismatches().isEmpty());
                eq(recRef.status(), "MATCHED");
                eq(recRef.comparedPayments(), 0);
                eq(recRef.comparedRefunds(), 1);

                var matchedByState = db.readOnly(tx -> tx.query(Reconciliation.class,
                        new Repository.Query(null, f.merchant.id(), "MATCHED", null, 100)));
                yes(matchedByState.stream().anyMatch(r -> r.id().equals(recPay.id()))
                        && matchedByState.stream().anyMatch(r -> r.id().equals(recRef.id())));
            }
        });
        check("M018_pr56_bank_late_claim_and_5k_reconcile_mysql", () -> {
            try (var f = new CoreVerification.Fixture(db)) {
                f.makeSelfOperated();
                var offer = f.offer(1, 1, 10);
                f.time.value = java.time.Instant.parse("2026-11-25T09:00:00Z");

                // 1) Unvouchered BANK order expires in MySQL -> claimBank -> reverseLate -> confirmRefund (cross-day refundedAt)
                var lateOrd = f.order(offer.id(), 2);
                var bankPay = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(lateOrd.id(), "BANK"));
                eq(f.get(InventoryItem.class, offer.id()).available(), 8);
                eq(f.get(InventoryItem.class, offer.id()).reserved(), 2);

                f.time.value = bankPay.voucherDeadlineAt().plusSeconds(60);
                f.jobs.expire();
                eq(f.get(TradeOrder.class, lateOrd.id()).state(), "CANCELLED");
                eq(f.get(PaymentOrder.class, bankPay.id()).state(), "CLOSED");
                eq(f.get(StockReservation.class, lateOrd.id()).state(), "RELEASED");
                eq(f.get(InventoryItem.class, offer.id()).available(), 10);
                eq(f.get(InventoryItem.class, offer.id()).reserved(), 0);

                java.time.Instant wireArrivedAt = lateOrd.createdAt().plusSeconds(1800);
                var claimed = f.pay.claimBank(FINANCE, f.key(), new ScalarRequests.BankClaim(
                        lateOrd.id(), "MY_BANK_CLAIM_" + prefix, lateOrd.totalCents(), lateOrd.payeeRef(),
                        wireArrivedAt, "MySQL公户无水单实收到账"));
                eq(claimed.state(), "SUCCEEDED");
                eq(claimed.paidAt(), wireArrivedAt);
                var exOrd = f.get(TradeOrder.class, lateOrd.id());
                eq(exOrd.state(), "PAYMENT_EXCEPTION");
                eq(exOrd.paymentState(), "CAPTURED_EXCEPTION");
                // Stock MUST NOT be re-reserved
                eq(f.get(StockReservation.class, lateOrd.id()).state(), "RELEASED");
                eq(f.get(InventoryItem.class, offer.id()).available(), 10);
                eq(f.get(InventoryItem.class, offer.id()).reserved(), 0);

                var lateRef = f.after.resolveLatePayment(FINANCE, f.key(),
                        new ScalarRequests.LatePaymentRefund(lateOrd.id(), "MySQL逾期无水单公户到账原路冲正"));
                eq(lateRef.id(), "late_" + lateOrd.id());
                reject("MAKER_CHECKER_REQUIRED", () -> f.after.confirmRefund(FINANCE, f.key(),
                        new ScalarRequests.RefundConfirm(lateRef.id(), "MY_LATE_SELF_" + prefix, lateRef.amountCents(),
                                f.time.instant())));

                // Bank refunded at 2026-11-26T23:59:20+08:00 (15:59:20Z), confirmed at 2026-11-27T00:06:00+08:00 (16:06:00Z)
                java.time.Instant bankRefundedAt = java.time.OffsetDateTime.parse("2026-11-26T23:59:20+08:00")
                        .toInstant();
                f.time.value = java.time.OffsetDateTime.parse("2026-11-27T00:06:00+08:00").toInstant();
                var refConfirmed = f.after.confirmRefund(FINANCE_CHECKER, f.key(), new ScalarRequests.RefundConfirm(
                        lateRef.id(), "MY_BANK_REF_" + prefix, lateRef.amountCents(), bankRefundedAt));
                eq(refConfirmed.state(), "SUCCEEDED");
                eq(refConfirmed.providerRefundedAt(), bankRefundedAt);
                eq(refConfirmed.confirmedAt(), f.time.instant());
                var finalLateOrd = f.get(TradeOrder.class, lateOrd.id());
                eq(finalLateOrd.state(), "CANCELLED");
                eq(finalLateOrd.paymentState(), "REFUNDED_EXCEPTION");

                // 2) Real 5,000-row reconciliation against MySQL 8 (4,500 payments + 500 refunds across 50 cursor pages)
                var anchorOrd = f.order(offer.id(), 1);
                f.paid(anchorOrd);
                var activeAnchor = f.get(TradeOrder.class, anchorOrd.id());
                eq(activeAnchor.state(), "ACTIVE");

                java.time.Instant winStart = java.time.Instant.parse("2026-12-01T00:00:00Z");
                java.time.Instant winEnd = java.time.Instant.parse("2026-12-02T00:00:00Z");
                String reconPayee = "payee_mysql_5k_" + prefix;
                var rows5k = new ArrayList<ScalarRequests.StatementRow>(5_000);

                for (int batch = 0; batch < 9; batch++) {
                    final int b = batch;
                    db.transact(tx -> {
                        for (int j = 0; j < 500; j++) {
                            int idx = b * 500 + j;
                            String pid = String.format("pay_my5k_%s_%04d", prefix, idx);
                            String txNo = String.format("MY5K_TX_%s_%04d", prefix, idx);
                            long amt = 10_000L + idx;
                            java.time.Instant pAt = winStart.plusSeconds(60 + idx);
                            tx.save(new PaymentOrder(pid, 0, BUYER.userId(), f.merchant.id(), activeAnchor.id(),
                                    "BANK", reconPayee, amt, "SUCCEEDED", txNo, pAt, idx < 500 ? 2_000L : 0L,
                                    null, null, null), -1);
                            if (idx < 500) {
                                String rid = String.format("ref_my5k_%s_%04d", prefix, idx);
                                String rfNo = String.format("MY5K_RF_%s_%04d", prefix, idx);
                                java.time.Instant rAt = winStart.plusSeconds(40_000 + idx);
                                tx.save(new RefundOrder(rid, 0, BUYER.userId(), f.merchant.id(), activeAnchor.id(),
                                        pid, null, 2_000L, "SUCCEEDED", rfNo, winEnd.plusSeconds(300),
                                        FINANCE.userId(), FINANCE_CHECKER.userId(), rAt.minusSeconds(30), rAt), -1);
                            }
                        }
                        return null;
                    });
                }
                for (int idx = 0; idx < 4_500; idx++) {
                    String txNo = String.format("MY5K_TX_%s_%04d", prefix, idx);
                    rows5k.add(
                            new ScalarRequests.StatementRow(txNo, 10_000L + idx, 0, "PAYMENT", "BANK", reconPayee, null,
                                    winStart.plusSeconds(60 + idx)));
                }
                for (int idx = 0; idx < 500; idx++) {
                    String txNo = String.format("MY5K_TX_%s_%04d", prefix, idx);
                    String rfNo = String.format("MY5K_RF_%s_%04d", prefix, idx);
                    rows5k.add(new ScalarRequests.StatementRow(txNo, 0, 2_000L, "REFUND", "BANK", reconPayee, rfNo,
                            winStart.plusSeconds(40_000 + idx)));
                }
                eq(rows5k.size(), 5_000);

                var recon5k = f.reconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                        f.merchant.id(), "MYSQL-5K-" + prefix, rows5k, winStart, winEnd, "BANK", reconPayee));
                eq(recon5k.status(), "MATCHED");
                eq(recon5k.comparedPayments(), 4_500);
                eq(recon5k.comparedRefunds(), 500);
                eq(recon5k.comparedRows(), 5_000);
                yes(recon5k.mismatches().isEmpty());
            }
        });
        check("M014_mysql_query_newest_keyset_pagination_and_update_promotion", () -> {
            String ownerScope = "owner_newest_" + prefix;
            String id1 = prefix + "_nw_01";
            String id2 = prefix + "_nw_02";
            String id3 = prefix + "_nw_03";
            String id4 = prefix + "_nw_04";
            db.transact(tx -> {
                tx.save(new PaymentVoucher(id1, 0, ownerScope, "mer-nw", "pay-1", List.of("ev1"), "n1",
                        "SUBMITTED", null, null, java.time.Instant.now()), -1);
                tx.save(new PaymentVoucher(id2, 0, ownerScope, "mer-nw", "pay-2", List.of("ev2"), "n2",
                        "SUBMITTED", null, null, java.time.Instant.now()), -1);
                tx.save(new PaymentVoucher(id3, 0, ownerScope, "mer-nw", "pay-3", List.of("ev3"), "n3",
                        "SUBMITTED", null, null, java.time.Instant.now()), -1);
                tx.save(new PaymentVoucher(id4, 0, ownerScope, "mer-nw", "pay-4", List.of("ev4"), "n4",
                        "SUBMITTED", null, null, java.time.Instant.now()), -1);
                return null;
            });
            // Promote id1 via update so newest order becomes: id1, id4, id3, id2
            db.transact(tx -> {
                var v1 = tx.getForUpdate(PaymentVoucher.class, id1);
                tx.save(v1.review("fin-1", "BNK-NW-01", true), v1.version());
                return null;
            });
            var page1 = db.readOnly(tx -> tx.queryNewest(PaymentVoucher.class,
                    new Repository.Query(ownerScope, null, null, null, 2)));
            eq(page1.size(), 2);
            eq(page1.get(0).id(), id1);
            eq(page1.get(1).id(), id4);

            var page2 = db.readOnly(tx -> tx.queryNewest(PaymentVoucher.class,
                    new Repository.Query(ownerScope, null, null, page1.get(1).id(), 2)));
            eq(page2.size(), 2);
            eq(page2.get(0).id(), id3);
            eq(page2.get(1).id(), id2);

            var page3 = db.readOnly(tx -> tx.queryNewest(PaymentVoucher.class,
                    new Repository.Query(ownerScope, null, null, page2.get(1).id(), 2)));
            eq(page3.size(), 0);

            // Repository.query (id ASC) remains 100% unchanged
            var ascAll = db.readOnly(tx -> tx.query(PaymentVoucher.class,
                    new Repository.Query(ownerScope, null, null, null, 10)));
            eq(ascAll.stream().map(PaymentVoucher::id).toList(), List.of(id1, id2, id3, id4));

            var ascTail = db.readOnly(tx -> tx.query(PaymentVoucher.class,
                    new Repository.Query(ownerScope, null, null, id2, 10)));
            eq(ascTail.stream().map(PaymentVoucher::id).toList(), List.of(id3, id4));

            // Composite cursor (<updatedAtMs>:<id>): mutating page-1 anchor before page 2 never repeats page-1 items
            var np1 = db.readOnly(tx -> tx.queryNewestPage(PaymentVoucher.class,
                    new Repository.Query(ownerScope, null, null, null, 2)));
            eq(np1.items().stream().map(PaymentVoucher::id).toList(), List.of(id1, id4));
            yes(np1.nextCursor() != null && np1.nextCursor().endsWith(":" + id4));

            db.transact(tx -> {
                var v4 = tx.getForUpdate(PaymentVoucher.class, id4);
                tx.save(v4.review("fin-1", "BNK-NW-04", true), v4.version());
                return null;
            });
            var np2 = db.readOnly(tx -> tx.queryNewestPage(PaymentVoucher.class,
                    new Repository.Query(ownerScope, null, null, np1.nextCursor(), 2)));
            eq(np2.items().stream().map(PaymentVoucher::id).toList(), List.of(id3, id2));
            yes(np2.nextCursor() != null && np2.nextCursor().endsWith(":" + id2));

            var np3 = db.readOnly(tx -> tx.queryNewestPage(PaymentVoucher.class,
                    new Repository.Query(ownerScope, null, null, np2.nextCursor(), 2)));
            eq(np3.items().size(), 0);
            eq(np3.nextCursor(), null);

            // Cross-tenant plain cursor ID is isolated by owner_id/merchant_id/state filters
            String otherId = prefix + "_nw_other";
            db.transact(tx -> {
                tx.save(new PaymentVoucher(otherId, 0, "other-" + ownerScope, "mer-other", "pay-other",
                        List.of("ev-o"), "no", "SUBMITTED", null, null, java.time.Instant.now()), -1);
                return null;
            });
            var crossTenantPage = db.readOnly(tx -> tx.queryNewest(PaymentVoucher.class,
                    new Repository.Query(ownerScope, null, null, otherId, 2)));
            eq(crossTenantPage.size(), 0);
            for (String absentAnchor : List.of(prefix + "_missing", "invalid:" + prefix)) {
                var empty = db.readOnly(tx -> tx.queryNewestPage(PaymentVoucher.class,
                        new Repository.Query(ownerScope, null, null, absentAnchor, 2)));
                eq(empty.items(), List.of());
                eq(empty.nextCursor(), null);
            }
        });
        check("M015_tx00_dual_quote_from_cart_and_readonly_receipt_replay_conservation", () -> {
            try (var f = new Fixture(db)) {
                var buyerReg = f.identity.register("tx00_buyer_" + prefix, "Tx00Mysql#1234");
                var buyer = new Actor(buyerReg.userId());
                var offer = f.offer(1, 1, 5);
                f.cart.cart(buyer, f.key(), new ScalarRequests.CartChange(offer.id(), 1, -1));
                var quote1 = f.checkout.preview(buyer, f.key(), new Commands.Preview(
                        List.of(new Commands.Selection(offer.id(), 1, "")), delivery("SHIP"), null, true));
                var quote2 = f.checkout.preview(buyer, f.key(), new Commands.Preview(
                        List.of(new Commands.Selection(offer.id(), 1, "")), delivery("SHIP"), null, true));
                String key1 = "k-tx00-1-" + prefix;
                String key2 = "k-tx00-2-" + prefix;

                var barrier = new CyclicBarrier(2);
                var pool = Executors.newFixedThreadPool(2);
                try {
                    Future<Object> f1 = pool.submit(() -> {
                        barrier.await(5, TimeUnit.SECONDS);
                        try {
                            return f.checkout.place(buyer, key1, new ScalarRequests.PlaceOrder(quote1.id()));
                        } catch (BusinessException ex) {
                            return ex.code();
                        }
                    });
                    Future<Object> f2 = pool.submit(() -> {
                        barrier.await(5, TimeUnit.SECONDS);
                        try {
                            return f.checkout.place(buyer, key2, new ScalarRequests.PlaceOrder(quote2.id()));
                        } catch (BusinessException ex) {
                            return ex.code();
                        }
                    });
                    Object r1;
                    Object r2;
                    try {
                        r1 = f1.get(15, TimeUnit.SECONDS);
                        r2 = f2.get(15, TimeUnit.SECONDS);
                    } catch (Exception ex) {
                        throw new RuntimeException(ex);
                    }
                    boolean firstWon = r1 instanceof TradeOrder;
                    boolean secondWon = r2 instanceof TradeOrder;
                    yes(firstWon ^ secondWon);
                    TradeOrder winner = firstWon ? (TradeOrder) r1 : (TradeOrder) r2;
                    String loserCode = firstWon ? String.valueOf(r2) : String.valueOf(r1);
                    String winnerKey = firstWon ? key1 : key2;
                    String winnerQuoteId = firstWon ? quote1.id() : quote2.id();
                    String loserKey = firstWon ? key2 : key1;
                    String loserQuoteId = firstWon ? quote2.id() : quote1.id();
                    eq(loserCode, "CHECKOUT_CHANGED_REPREVIEW");

                    // Conservation in real MySQL: 1 order, 1 reserved, 4 available, cart empty
                    var buyerOrders = db.readOnly(tx -> tx.query(TradeOrder.class,
                            new Repository.Query(buyer.userId(), null, null, null, 20)));
                    eq(buyerOrders.size(), 1);
                    eq(buyerOrders.get(0).id(), winner.id());
                    var stock = db.readOnly(tx -> tx.get(InventoryItem.class, winner.lines().get(0).stockId()));
                    eq(stock.reserved(), 1);
                    eq(stock.available(), 4);
                    yes(f.query.cart(buyer).items().isEmpty());

                    // Read-only receipt lookup recovers committed order without extra writes/audits
                    var auditsBefore = db.readOnly(tx -> tx.query(AuditEntry.class,
                            new Repository.Query(buyer.userId(), null, null, null, 200))).size();
                    var committedReceipt = f.query.commandReceipt(buyer, "order.place", winnerKey, winnerQuoteId);
                    eq(committedReceipt.get("status"), "COMMITTED");
                    eq(committedReceipt.get("resultId"), winner.id());
                    eq(committedReceipt.get("resultType"), "TradeOrder");
                    var auditsAfter = db.readOnly(tx -> tx.query(AuditEntry.class,
                            new Repository.Query(buyer.userId(), null, null, null, 200))).size();
                    eq(auditsBefore, auditsAfter);

                    // Losing key reports NOT_FOUND + ACTIVE before expiry, EXPIRED_UNCLAIMED after expiry
                    var loserActive = f.query.commandReceipt(buyer, "order.place", loserKey, loserQuoteId);
                    eq(loserActive.get("status"), "NOT_FOUND");
                    eq(loserActive.get("quoteStatus"), "ACTIVE");
                    f.time.add(2_000);
                    var loserExpired = f.query.commandReceipt(buyer, "order.place", loserKey, loserQuoteId);
                    eq(loserExpired.get("status"), "NOT_FOUND");
                    eq(loserExpired.get("quoteStatus"), "EXPIRED_UNCLAIMED");
                } finally {
                    pool.shutdownNow();
                }
            }
        });
        System.out.println("RESULT passed=" + passed + " failed=" + failed + " storage=MySQL");
        if (failed > 0)
            throw new AssertionError(failures.toString());
    }
}
