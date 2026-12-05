package com.yifulu.market.verification;

import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository.CatalogQuery;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.persistence.CatalogProjectionRebuild;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import java.sql.Connection;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class CatalogProjectionRebuildIT {
    @Test
    void populatedLegacyV1BecomesSearchableAndIndependentSourceKeysStayInSync() throws Exception {
        IsolatedFulfillmentDatabase.withSchema(pool -> {
            // Use the real V1 SQL and remove only the synthetic test's Flyway bookkeeping
            // to reproduce a manually installed schema before its first managed startup.
            org.flywaydb.core.Flyway.configure().dataSource(pool).target("1").load().migrate();
            try (var c = pool.getConnection(); var st = c.createStatement()) {
                st.execute("DROP TABLE flyway_schema_history");
            }
            try (var f = new CoreVerification.Fixture(); var connection = pool.getConnection()) {
                var offer = f.offer(1, 1, 10);
                var lot = f.lot("PIECE", 4);
                var stock = f.get(InventoryItem.class, offer.id());
                var lotStock = f.get(InventoryItem.class, lot.id());
                var merchant = f.merchant;
                String encodedMerchant = AggregateEnvelopeCipher.defaultDevCipher(f.json)
                        .encrypt("Merchant", merchant.id(), f.json.encode(merchant));
                insert(connection, merchant, encodedMerchant);
                for (var source : List.of(offer, lot, stock, lotStock))
                    insert(connection, source, f.json.encode(source));

                // A listing ID collides with the other scene's stock/target ID; old code updates the wrong row.
                var legacy = new Listing(lot.id(), 0, merchant.id(), "WHOLESALE", offer.id(), offer.version(),
                        "PUBLISHED", "", Instant.EPOCH);
                var oldPayload = f.json.encode(legacy).replace(",\"stockId\":\"" + offer.id() + "\"", "");
                assertFalse(oldPayload.contains("stockId"));
                insert(connection, legacy, oldPayload);
                var clearance = new Listing("clearance-alias", 0, merchant.id(), "CLEARANCE", lot.id(), lot.version(),
                        "PUBLISHED", "", Instant.EPOCH, lotStock.id());
                insert(connection, clearance, f.json.encode(clearance));
                // Force a second rebuild page. These suspended rows must stay absent from public search.
                for (int i = 0; i < 101; i++) {
                    var hidden = new Listing("hidden-" + i, 0, merchant.id(), "WHOLESALE", offer.id(), offer.version(),
                            "SUSPENDED", "", Instant.EPOCH);
                    insert(connection, hidden, f.json.encode(hidden));
                }

                var migrated = MarketFlywayMigrator.migrate(pool, DiagnosticLogPort.NOOP, "classpath:db/migration");
                assertEquals("9", migrated.targetSchemaVersion);
                assertEquals(0, MarketFlywayMigrator.migrate(pool, DiagnosticLogPort.NOOP,
                        "classpath:db/migration").migrationsExecuted);
                assertEquals(new CatalogProjectionRebuild.Report(103, 0, 0, 0),
                        CatalogProjectionRebuild.run(pool, false));
                assertEquals(4, number(connection, "available_qty", clearance.id()));
                assertEquals(10, number(connection, "available_qty", legacy.id()));

                try (var ps = connection.prepareStatement(
                        "SELECT payload FROM aggregate_snapshot WHERE aggregate_type='Listing' AND aggregate_id=?")) {
                    ps.setString(1, legacy.id());
                    try (var rs = ps.executeQuery()) {
                        assertTrue(rs.next());
                        assertEquals(oldPayload, rs.getString(1));
                    }
                }
                var db = new JdbcUnitOfWork(pool::getConnection, f.json);
                try (var live = new CoreVerification.Fixture(db)) {
                    assertEquals(List.of(legacy.id()), live.query.catalog("WHOLESALE", null, null, offer.spuId(),
                            offer.skuCode(), merchant.id(), null).items().stream()
                            .map(row -> ((com.yifulu.market.cases.CatalogItemView) row).id()).toList());
                    assertEquals(1, live.query.catalog("CLEARANCE", null, merchant.id(), null).items().size());
                    db.transact(tx -> {
                        tx.save(lotStock.reserve(1), lotStock.version());
                        tx.save(legacy.suspend("edit"), legacy.version());
                        tx.save(offer.reprice(1, 1, List.of(new WholesaleOffer.Tier(1, 4321))), offer.version());
                        return null;
                    });
                    assertEquals(3, number(connection, "available_qty", clearance.id()));
                    assertEquals(10, number(connection, "available_qty", legacy.id()));
                    assertEquals(4321, number(connection, "price_cents", legacy.id()));
                    assertEquals(lot.unitOrLotPriceCents(), number(connection, "price_cents", clearance.id()));
                    assertTrue(CatalogProjectionRebuild.run(pool, false).clean());
                    assertThrows(IllegalStateException.class, () -> db.transact(tx -> {
                        tx.save(stock.reserve(2), stock.version());
                        throw new IllegalStateException("abort");
                    }));
                    assertEquals(10, number(connection, "available_qty", legacy.id()));
                    var expired = new CatalogQuery("CLEARANCE", null, merchant.id(), null, null, null,
                            lot.expiresAt(), null, 100);
                    assertEquals(List.of(), db.readCatalog(tx -> tx.searchCatalogIds(expired)));
                    db.transact(tx -> {
                        tx.save(merchant.suspend("暂停经营"), merchant.version());
                        return null;
                    });
                    assertTrue(live.query.catalog(null, null, merchant.id(), null).items().isEmpty());
                    assertTrue(CatalogProjectionRebuild.run(pool, false).clean());
                }
                try (var st = connection.createStatement()) {
                    st.executeUpdate(
                            "UPDATE catalog_projection SET title='case drift',available_qty=0 WHERE listing_id='hidden-1'");
                    st.executeUpdate("UPDATE catalog_projection SET listing_id='orphan' WHERE listing_id='hidden-2'");
                }
                var drift = new CatalogProjectionRebuild.Report(103, 1, 1, 1);
                assertEquals(drift, CatalogProjectionRebuild.run(pool, false));
                // A broken reference on the final page must roll back earlier repairs.
                var broken = new Listing("zz-broken", 0, merchant.id(), "WHOLESALE", "missing", 0, "PUBLISHED", "",
                        Instant.EPOCH);
                insert(connection, broken, f.json.encode(broken));
                assertThrows(IllegalStateException.class, () -> CatalogProjectionRebuild.run(pool, true));
                try (var st = connection.createStatement()) {
                    st.executeUpdate(
                            "DELETE FROM aggregate_snapshot WHERE aggregate_type='Listing' AND aggregate_id='zz-broken'");
                }
                assertEquals(drift, CatalogProjectionRebuild.run(pool, true));
                assertTrue(CatalogProjectionRebuild.run(pool, true).clean());
                assertTrue(CatalogProjectionRebuild.run(pool, false).clean());
            }
        });
    }

    @Test
    void upgradeOfEmptyV4ProjectionRejectsCrossMerchantSourceAndCanResume() throws Exception {
        IsolatedFulfillmentDatabase.withSchema(pool -> {
            var flyway = org.flywaydb.core.Flyway.configure().dataSource(pool);
            flyway.target("4").load().migrate();
            try (var f = new CoreVerification.Fixture(); var conn = pool.getConnection()) {
                var offer = f.offer(1, 1, 7);
                var stock = new InventoryItem("separate-stock", 0, "other-merchant", 3, 0, 0, true);
                var listing = new Listing("old-listing", 0, f.merchant.id(), "WHOLESALE", offer.id(),
                        offer.version(), "PUBLISHED", "", Instant.EPOCH, stock.id());
                for (var source : List.of(f.merchant, offer, stock, listing))
                    insert(conn, source, f.json.encode(source));
                assertEquals(0, count(conn, "SELECT COUNT(*) FROM catalog_projection"));
                assertThrows(org.flywaydb.core.api.FlywayException.class,
                        () -> MarketFlywayMigrator.migrate(pool, DiagnosticLogPort.NOOP, "classpath:db/migration"));
                assertEquals(0, count(conn, "SELECT COUNT(*) FROM catalog_projection"));
                assertEquals(4, count(conn, "SELECT COUNT(*) FROM aggregate_snapshot"));
                assertEquals(0, count(conn, "SELECT ready FROM catalog_rebuild_state"));
                var pendingDb = new JdbcUnitOfWork(pool::getConnection, f.json);
                assertThrows(IllegalStateException.class, () -> pendingDb.transact(tx -> {
                    throw new AssertionError("Business write ran before pending backfill succeeded");
                }));
                assertEquals(0, count(conn, "SELECT ready FROM catalog_rebuild_state"));
                // Stand in for an operator restoring the verified stock snapshot from a backup.
                try (var ps = conn.prepareStatement(
                        "DELETE FROM aggregate_snapshot WHERE aggregate_type='InventoryItem' AND aggregate_id=?")) {
                    ps.setString(1, stock.id());
                    assertEquals(1, ps.executeUpdate());
                }
                var corrected = new InventoryItem(stock.id(), 0, f.merchant.id(), 3, 0, 0, true);
                insert(conn, corrected, f.json.encode(corrected));
                org.flywaydb.core.Flyway.configure().dataSource(pool).load().repair();
                MarketFlywayMigrator.migrate(pool, DiagnosticLogPort.NOOP, "classpath:db/migration");
                assertEquals(3, number(conn, "available_qty", listing.id()));
                var db = new JdbcUnitOfWork(pool::getConnection, f.json);
                db.transact(tx -> {
                    tx.save(corrected.reserve(2), corrected.version());
                    return null;
                });
                assertEquals(1, number(conn, "available_qty", listing.id()));
                assertTrue(CatalogProjectionRebuild.run(pool, false).clean());
            }
        });
    }

    @Test
    void sqlOnlyColdStartAndStandaloneRestoredCatalogUseTheSameBackfill(
            @org.junit.jupiter.api.io.TempDir java.nio.file.Path data) throws Exception {
        IsolatedFulfillmentDatabase.withSchema(pool -> {
            try (var conn = pool.getConnection(); var f = new CoreVerification.Fixture()) {
                applySql(conn, 1);
                applySql(conn, 2);
                applySql(conn, 3);
                applySql(conn, 4);
                applySql(conn, 5);
                var db = new JdbcUnitOfWork(pool.getJdbcUrl(), pool.getUsername(), pool.getPassword(), f.json);
                var query = new CatalogQuery("WHOLESALE", null, null, null, null, null, Instant.now(), null, 100);
                assertEquals(0, count(conn, "SELECT ready FROM catalog_rebuild_state"));
                assertEquals(List.of(), db.readCatalog(tx -> tx.searchCatalogIds(query)));
                assertEquals(1, count(conn, "SELECT ready FROM catalog_rebuild_state"));
                applySql(conn, 5);
                assertEquals(1, count(conn, "SELECT ready FROM catalog_rebuild_state"));
            }
        });
        IsolatedFulfillmentDatabase.withSchema(pool -> {
            try (var conn = pool.getConnection(); var f = new CoreVerification.Fixture()) {
                applySql(conn, 1);
                var offer = f.offer(1, 1, 8);
                var listing = new Listing("historical-listing", 0, f.merchant.id(), "WHOLESALE", offer.id(),
                        offer.version(), "PUBLISHED", "", Instant.EPOCH);
                for (var source : List.of(offer, listing, f.get(InventoryItem.class, offer.id()), f.merchant))
                    insert(conn, source, f.json.encode(source));
                for (int version = 2; version <= 5; version++)
                    applySql(conn, version);
                assertEquals(0, count(conn, "SELECT COUNT(*) FROM catalog_projection"));
                var db = new JdbcUnitOfWork(pool::getConnection, f.json);
                assertEquals(listing, db.readOnly(tx -> tx.get(Listing.class, listing.id())));
                assertEquals(0, count(conn, "SELECT ready FROM catalog_rebuild_state"));
                var env = Map.of("JDBC_URL", pool.getJdbcUrl(), "DB_USER", pool.getUsername(), "DB_PASSWORD",
                        pool.getPassword(),
                        "STORE_BACKEND", "mysql", "DATA_DIR", data.toString(), "PICKUP_SECRET",
                        "test-only-standalone-catalog-key-123456789",
                        "PII_ALLOW_PLAINTEXT_READ", "true");
                try (var app = new com.yifulu.market.app.RuntimeWiring(env)) {
                    assertEquals(1, count(conn, "SELECT ready FROM catalog_rebuild_state"));
                    assertEquals(8, number(conn, "available_qty", listing.id()));
                    var catalog = new com.yifulu.market.cases.CatalogQueryService(app.support,
                            (JdbcUnitOfWork) app.support.uow);
                    assertEquals(List.of(listing.id()), catalog.catalog("WHOLESALE", null, f.merchant.id(), null)
                            .items().stream().map(row -> ((com.yifulu.market.cases.CatalogItemView) row).id())
                            .toList());
                }
                assertEquals(0, count(conn,
                        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='flyway_schema_history'"));
                MarketFlywayMigrator.migrate(pool, DiagnosticLogPort.NOOP, "classpath:db/migration");
                assertTrue(CatalogProjectionRebuild.run(pool, false).clean());
            }
        });
    }

    @Test
    void springMigrationAndSqlOnlyJdbcUseTheirConfiguredKeyring() throws Exception {
        IsolatedFulfillmentDatabase.withSchema(pool -> {
            var env = Map.of("PII_KEYS", "archive:" + "3a".repeat(32), "PII_ACTIVE_KEY_ID", "archive",
                    "PII_ALLOW_PLAINTEXT_READ", "false");
            try (var conn = pool.getConnection(); var f = new CoreVerification.Fixture()) {
                var cipher = AggregateEnvelopeCipher.fromEnvironment(env, false, null, f.json);
                applySql(conn, 1);
                var offer = f.offer(1, 1, 8);
                var listing = f.get(Listing.class, offer.id());
                for (var source : List.of(offer, listing, f.get(InventoryItem.class, offer.id())))
                    insert(conn, source, f.json.encode(source));
                insert(conn, f.merchant, cipher.encrypt("Merchant", f.merchant.id(), f.json.encode(f.merchant)));
                MarketFlywayMigrator.migrateIfEnabled(pool, env, DiagnosticLogPort.NOOP);
                assertTrue(CatalogProjectionRebuild.run(conn, false, cipher).clean());
                try (var sql = conn.createStatement()) {
                    sql.executeUpdate("DELETE FROM catalog_projection");
                    sql.executeUpdate("UPDATE catalog_rebuild_state SET ready=FALSE");
                }
                assertThrows(IllegalStateException.class,
                        () -> new JdbcUnitOfWork(pool::getConnection, f.json).prepareCatalog());
                assertEquals(0, count(conn, "SELECT ready FROM catalog_rebuild_state"));
                new JdbcUnitOfWork(pool::getConnection, f.json, cipher, null).prepareCatalog();
                assertEquals(8, number(conn, "available_qty", listing.id()));
                assertTrue(CatalogProjectionRebuild.run(conn, false, cipher).clean());
            }
        });
    }

    private static void applySql(Connection conn, int version) throws Exception {
        var folder = java.nio.file.Path.of(
                CatalogProjectionRebuildIT.class.getResource("/db/migration/V1__market_aggregate_store.sql").toURI())
                .getParent();
        try (var files = java.nio.file.Files.newDirectoryStream(folder, "V" + version + "__*.sql");
                var statement = conn.createStatement()) {
            var path = files.iterator().next();
            var script = String.join("\n", java.nio.file.Files.readAllLines(path).stream()
                    .filter(line -> !line.stripLeading().startsWith("--")).toList());
            for (var sql : script.split(";")) {
                if (!sql.isBlank())
                    statement.execute(sql);
            }
        }
    }

    private static long count(Connection conn, String sql) throws Exception {
        try (var statement = conn.createStatement(); var rows = statement.executeQuery(sql)) {
            assertTrue(rows.next());
            return rows.getLong(1);
        }
    }

    private static void insert(Connection conn, Aggregate row, String payload) throws Exception {
        try (var ps = conn.prepareStatement("INSERT INTO aggregate_snapshot(aggregate_type,aggregate_id,owner_id,"
                + "merchant_id,aggregate_state,version,payload) VALUES(?,?,?,?,?,?,?)")) {
            ps.setString(1, Aggregate.typeCode(row.getClass()));
            ps.setString(2, row.id());
            ps.setString(3, row.ownerId());
            ps.setString(4, row.merchantId());
            ps.setString(5, row.state());
            ps.setLong(6, row.version());
            ps.setString(7, payload);
            ps.executeUpdate();
        }
    }

    private static long number(Connection conn, String column, String id) throws Exception {
        try (var ps = conn.prepareStatement("SELECT " + column + " FROM catalog_projection WHERE listing_id=?")) {
            ps.setString(1, id);
            try (var rows = ps.executeQuery()) {
                assertTrue(rows.next());
                return rows.getLong(1);
            }
        }
    }
}
