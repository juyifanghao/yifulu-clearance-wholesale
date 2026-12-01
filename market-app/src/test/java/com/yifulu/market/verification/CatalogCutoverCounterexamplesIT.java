package com.yifulu.market.verification;

import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.CatalogProjectionRebuild;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.types.BusinessException;
import java.lang.reflect.*;
import java.sql.*;
import java.util.List;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class CatalogCutoverCounterexamplesIT {
    @Test
    void serverPreparedCheckRequiresOnlySelect() throws Exception {
        IsolatedFulfillmentDatabase.withSchema(pool -> {
            MarketFlywayMigrator.migrate(pool, DiagnosticLogPort.NOOP, "classpath:db/migration");
            try (var f = new Fixture(new JdbcUnitOfWork(pool::getConnection, new RecordJsonCodec()));
                    var c = pool.getConnection();
                    var sql = c.createStatement()) {
                f.offer(1, 1, 10);
                var user = "cat_" + java.util.UUID.randomUUID().toString().replace("-", "").substring(0, 20);
                var secret = java.util.UUID.randomUUID().toString();
                sql.execute("CREATE USER '" + user + "'@'%' IDENTIFIED BY '" + secret + "'");
                try {
                    sql.execute("GRANT SELECT ON `" + c.getCatalog() + "`.* TO '" + user + "'@'%'");
                    var url = pool.getJdbcUrl() + (pool.getJdbcUrl().contains("?") ? "&" : "?")
                            + "useServerPrepStmts=true&emulateUnsupportedPstmts=false";
                    try (var reader = DriverManager.getConnection(url, user, secret)) {
                        assertEquals(1142, assertThrows(SQLException.class,
                                () -> reader.prepareStatement("DELETE FROM catalog_projection WHERE listing_id=?"))
                                .getErrorCode());
                        assertEquals(new CatalogProjectionRebuild.Report(1, 0, 0, 0),
                                CatalogProjectionRebuild.run(reader, false));
                    }
                } finally {
                    sql.execute("DROP USER '" + user + "'@'%'");
                }
            }
        });
    }

    @Test
    void publishedAliasAfterRealReprice() throws Exception {
        IsolatedFulfillmentDatabase.withSchema(pool -> {
            MarketFlywayMigrator.migrate(pool, DiagnosticLogPort.NOOP, "classpath:db/migration");
            try (var f = new Fixture(new JdbcUnitOfWork(pool::getConnection, new RecordJsonCodec()));
                    var c = pool.getConnection();
                    var sql = c.createStatement()) {
                var offer = f.offer(1, 1, 10);
                var alias = new Listing("review-alias", 0, f.merchant.id(), "WHOLESALE", offer.id(),
                        offer.version(), "PUBLISHED", "", f.time.instant());
                f.db.transact(tx -> {
                    tx.save(alias, -1);
                    return null;
                });
                sql.executeUpdate("DELETE FROM catalog_projection WHERE listing_id='review-alias'");
                var command = new Commands.Reprice(offer.id(), offer.version(), 1, 1,
                        List.of(new WholesaleOffer.Tier(1, 4321)));
                var denied = assertThrows(BusinessException.class, () -> f.listings.reprice(SELLER, f.key(), command));
                assertEquals("SUSPEND_BEFORE_REVISION", denied.code());
                assertEquals(offer, f.get(WholesaleOffer.class, offer.id()));
                assertEquals("PUBLISHED", f.get(Listing.class, offer.id()).state());

                // A normal suspension resolves the multi-reference command. No version is auto-approved.
                f.db.transact(tx -> {
                    tx.save(alias.suspend("content edit"), alias.version());
                    return null;
                });
                f.listings.reprice(SELLER, f.key(), command);
                assertTrue(f.query.catalog("WHOLESALE", null, f.merchant.id(), null).items().isEmpty());
                assertEquals("PENDING_REVIEW", f.get(Listing.class, offer.id()).state());
                assertTrue(CatalogProjectionRebuild.run(pool, false).clean());

                // Restore the exact old approved payload, as if imported from a historical backup.
                try (var ps = c.prepareStatement("UPDATE aggregate_snapshot SET aggregate_state='PUBLISHED',"
                        + "version=?,payload=? WHERE aggregate_type='Listing' AND aggregate_id=?")) {
                    ps.setLong(1, alias.version());
                    ps.setString(2, new RecordJsonCodec().encode(alias));
                    ps.setString(3, alias.id());
                    assertEquals(1, ps.executeUpdate());
                }
                sql.executeUpdate(
                        "UPDATE catalog_projection SET listing_state='PUBLISHED' WHERE listing_id='review-alias'");
                assertTrue(f.query.catalog("WHOLESALE", null, f.merchant.id(), null).items().isEmpty());
                assertEquals("NOT_FOUND",
                        assertThrows(BusinessException.class, () -> f.query.detail(alias.id())).code());
                sql.executeUpdate("DELETE FROM catalog_projection WHERE listing_id='review-alias'");
                for (boolean repair : List.of(false, true)) {
                    assertTrue(
                            assertThrows(IllegalStateException.class, () -> CatalogProjectionRebuild.run(pool, repair))
                                    .getMessage().contains("Published catalog content version mismatch"));
                }
                assertEquals(alias, f.get(Listing.class, alias.id()));
                assertEquals("CONTENT_VERSION_CONFLICT", assertThrows(BusinessException.class,
                        () -> f.preview(BUYER, alias.id(), 1)).code());
                try (var rs = sql
                        .executeQuery("SELECT COUNT(*) FROM catalog_projection WHERE listing_id='review-alias'")) {
                    assertTrue(rs.next());
                    assertEquals(0, rs.getInt(1));
                }
            }
        });
    }
    @Test
    void rollbackFailurePreservesOrphanAndOriginalError() throws Exception {
        IsolatedFulfillmentDatabase.withSchema(pool -> {
            MarketFlywayMigrator.migrate(pool, DiagnosticLogPort.NOOP, "classpath:db/migration");
            try (var c = pool.getConnection(); var sql = c.createStatement()) {
                sql.executeUpdate(
                        "INSERT INTO catalog_projection(listing_id,scene,merchant_id,category,listing_state,merchant_state,title) VALUES('orphan','WHOLESALE','m','','PUBLISHED','ACTIVE','')");
                sql.execute(
                        "CREATE TRIGGER reject_ready BEFORE UPDATE ON catalog_rebuild_state FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected marker failure'");
                Connection proxy = (Connection) Proxy.newProxyInstance(Connection.class.getClassLoader(),
                        new Class[]{Connection.class},
                        (p, method, args) -> {
                            if (method.getName().equals("rollback"))
                                throw new SQLException("injected rollback failure");
                            try {
                                return method.invoke(c, args);
                            } catch (InvocationTargetException e) {
                                throw e.getCause();
                            }
                        });
                var failure = assertThrows(SQLException.class, () -> CatalogProjectionRebuild.run(proxy, true));
                assertTrue(failure.getMessage().contains("injected marker failure"), failure::getMessage);
                assertEquals("injected rollback failure", failure.getSuppressed()[0].getMessage());
                assertFalse(c.isValid(2));
                try (var observer = pool.getConnection();
                        var st = observer.createStatement();
                        var result = st
                                .executeQuery("SELECT COUNT(*) FROM catalog_projection WHERE listing_id='orphan'")) {
                    assertTrue(result.next());
                    assertEquals(1, result.getInt(1));
                }
            }
        });
    }
    @Test
    void encryptedStateMismatchBlocksReconciliation() throws Exception {
        IsolatedFulfillmentDatabase.withSchema(pool -> {
            MarketFlywayMigrator.migrate(pool, DiagnosticLogPort.NOOP, "classpath:db/migration");
            try (var f = new Fixture(new JdbcUnitOfWork(pool::getConnection, new RecordJsonCodec()));
                    var c = pool.getConnection();
                    var sql = c.createStatement()) {
                f.offer(1, 1, 10);
                var merchant = f.merchant;
                f.db.transact(tx -> {
                    tx.save(merchant.suspend("review"), merchant.version());
                    return null;
                });
                assertTrue(f.query.catalog("WHOLESALE", null, merchant.id(), null).items().isEmpty());
                assertEquals(1, sql.executeUpdate(
                        "UPDATE aggregate_snapshot SET aggregate_state='ACTIVE' WHERE aggregate_type='Merchant' AND aggregate_state='SUSPENDED' AND JSON_CONTAINS_PATH(payload,'one','$._enc')"));
                for (boolean repair : List.of(false, true)) {
                    assertTrue(
                            assertThrows(IllegalStateException.class, () -> CatalogProjectionRebuild.run(pool, repair))
                                    .getMessage().contains("metadata mismatch"));
                }
                assertEquals("SUSPENDED",
                        f.get(com.yifulu.market.domain.merchant.model.aggregate.Merchant.class, merchant.id()).state());
                assertTrue(f.query.catalog("WHOLESALE", null, merchant.id(), null).items().isEmpty());
                sql.executeUpdate("UPDATE catalog_projection SET merchant_state='ACTIVE'");
                assertTrue(f.query.catalog("WHOLESALE", null, merchant.id(), null).items().isEmpty());
                assertEquals(1, sql.executeUpdate("UPDATE aggregate_snapshot SET aggregate_state='SUSPENDED',"
                        + "payload=JSON_SET(payload,'$.kid','unknown-key') WHERE aggregate_type='Merchant' AND aggregate_state='ACTIVE'"));
                assertThrows(IllegalStateException.class, () -> CatalogProjectionRebuild.run(pool, true));
            }
        });
    }
    @Test
    void legacyWriterRoundTripOnSameKeyRequiresOfflineCutover() throws Exception {
        IsolatedFulfillmentDatabase.withSchema(pool -> {
            MarketFlywayMigrator.migrate(pool, DiagnosticLogPort.NOOP, "classpath:db/migration");
            try (var f = new Fixture(new JdbcUnitOfWork(pool::getConnection, new RecordJsonCodec()));
                    var c = pool.getConnection();
                    var sql = c.createStatement()) {
                var offer = f.offer(1, 1, 10);
                // Replay the 13-column INSERT used by the V4 writer. All three business IDs coincide.
                String columns = "listing_id,scene,merchant_id,category,spu_id,sku_code,sale_mode,price_cents,available_qty,listing_state,merchant_state,expires_at_ms,title";
                sql.execute("CREATE TEMPORARY TABLE legacy_row AS SELECT " + columns + " FROM catalog_projection");
                assertEquals(1, sql.executeUpdate("DELETE FROM catalog_projection"));
                assertEquals(1, sql.executeUpdate(
                        "INSERT INTO catalog_projection(" + columns + ") SELECT " + columns + " FROM legacy_row"));
                assertEquals(0, MarketFlywayMigrator.migrate(pool, DiagnosticLogPort.NOOP,
                        "classpath:db/migration").migrationsExecuted);
                var next = new JdbcUnitOfWork(pool::getConnection, new RecordJsonCodec());
                assertThrows(IllegalStateException.class, next::prepareCatalog);
                assertThrows(IllegalStateException.class, () -> next.transact(tx -> {
                    throw new AssertionError("writer ran before cutover");
                }));
                assertEquals(1, CatalogProjectionRebuild.run(pool, false).different());
                com.yifulu.market.app.spring.CatalogDatabaseMigration.migrate(pool);
                assertTrue(CatalogProjectionRebuild.run(pool, false).clean());
                next.prepareCatalog();
                next.transact(tx -> {
                    var stock = tx.getForUpdate(com.yifulu.market.domain.inventory.model.aggregate.InventoryItem.class,
                            offer.id());
                    tx.save(stock.reserve(1), stock.version());
                    return null;
                });
                try (var rs = sql.executeQuery("SELECT stock_id,target_id,available_qty FROM catalog_projection")) {
                    assertTrue(rs.next());
                    assertEquals(offer.id(), rs.getString(1));
                    assertEquals(offer.id(), rs.getString(2));
                    assertEquals(9, rs.getInt(3));
                }
                assertEquals(9,
                        f.get(com.yifulu.market.domain.inventory.model.aggregate.InventoryItem.class, offer.id())
                                .available());
                assertTrue(CatalogProjectionRebuild.run(pool, false).clean());
            }
        });
    }
}
