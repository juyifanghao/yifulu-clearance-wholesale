package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Behavior-locking tests for {@link CatalogProjectionRebuild} and {@link DashboardProjectionRebuild}. */
class ProjectionRebuildTransactionTest {
    private final RecordJsonCodec codec = new RecordJsonCodec();
    private final AggregateEnvelopeCipher cipher = AggregateEnvelopeCipher.defaultDevCipher(codec);
    private final JdbcSnapshotMapper snapshots = new JdbcSnapshotMapper(codec, cipher);

    @Test
    void dashboardRebuildPreservesIsolationCommitRollbackAndConnectionRestoration() throws Exception {
        // 1) Dry-run: REPEATABLE_READ + readOnly=true + rollback + exact 7 queries + restore
        var dryJdbc = new DashboardStubJdbc(false, false, false);
        var dryReport = DashboardProjectionRebuild.verifyOrRepair(dryJdbc.connection(), snapshots, false);
        assertEquals(new DashboardProjectionRebuild.Report(2L, 1L, 0L, 3L), dryReport);
        assertEquals(7, dryJdbc.sqlLog.size());
        assertEquals(0, dryJdbc.commits);
        assertEquals(1, dryJdbc.rollbacks);
        assertEquals(Connection.TRANSACTION_REPEATABLE_READ, dryJdbc.seenIsolation);
        assertEquals(Boolean.TRUE, dryJdbc.seenReadOnly);
        assertEquals(Connection.TRANSACTION_SERIALIZABLE, dryJdbc.isolation);
        assertTrue(dryJdbc.autoCommit);
        assertEquals(false, dryJdbc.readOnly);

        // 2) Missing table (1146) under repair=true MUST rollback (never commit) and restore state
        var missingJdbc = new DashboardStubJdbc(true, false, false);
        assertEquals(new DashboardProjectionRebuild.Report(0L, 0L, 0L, 0L),
                DashboardProjectionRebuild.verifyOrRepair(missingJdbc.connection(), snapshots, true));
        assertEquals(Connection.TRANSACTION_READ_COMMITTED, missingJdbc.seenIsolation);
        assertEquals(Boolean.FALSE, missingJdbc.seenReadOnly);
        assertEquals(0, missingJdbc.commits);
        assertEquals(1, missingJdbc.rollbacks);
        assertEquals(Connection.TRANSACTION_SERIALIZABLE, missingJdbc.isolation);
        assertTrue(missingJdbc.autoCommit);

        // 3) ensureReady re-check clean under lock commits WITHOUT running UPDATE ready=TRUE
        var skipCleanJdbc = new DashboardStubJdbc(false, true, false);
        assertTrue(DashboardProjectionRebuild.ensureReady(skipCleanJdbc.connection(), snapshots));
        assertEquals(1, skipCleanJdbc.commits);
        assertEquals(0, skipCleanJdbc.rollbacks);
        assertTrue(skipCleanJdbc.sqlLog.stream().noneMatch(s -> s.startsWith("UPDATE dashboard_rebuild_state")));
        assertEquals(Connection.TRANSACTION_SERIALIZABLE, skipCleanJdbc.isolation);

        // 4) Non-1054 SQLException mid-repair rolls back, propagates, and restores connection state
        var failJdbc = new DashboardStubJdbc(false, false, true);
        SQLException ex = assertThrows(SQLException.class,
                () -> DashboardProjectionRebuild.verifyOrRepair(failJdbc.connection(), snapshots, true));
        assertEquals(1213, ex.getErrorCode());
        assertEquals(0, failJdbc.commits);
        assertEquals(1, failJdbc.rollbacks);
        assertEquals(Connection.TRANSACTION_SERIALIZABLE, failJdbc.isolation);
        assertTrue(failJdbc.autoCommit);
    }

    @Test
    void catalogRebuildPreservesLockOrderDeleteBeforeUpsertAndRollbackOnMissingSource() throws Exception {
        var merchant = new Merchant("m-1", 0, "u-1", "测试商行", "LIC", Set.of("GEN"),
                Map.of("u-1", Set.of("OWNER")), "ACTIVE", "", "payee-1", false, SellerType.MERCHANT);
        var offer = new WholesaleOffer("off-1", 0, "m-1", "spu-1", "sku-1", "标准螺丝", "GEN", "箱", 1, 1,
                List.of(new WholesaleOffer.Tier(1, 5000L)), "", Set.of(DeliveryMethod.SHIP), 0, "标准件说明",
                List.of("img-1"), Map.of(), FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
        var stock = new InventoryItem("stk-1", 0, "m-1", 10, 2, 0, true);
        var clean = new Listing("lst-1", 0, "m-1", "WHOLESALE", "off-1", 0, "PUBLISHED", "", Instant.EPOCH, "stk-1");
        var missing = new Listing("lst-2", 0, "m-1", "WHOLESALE", "off-1", 0, "PUBLISHED", "", Instant.EPOCH, "stk-1");
        var drifted = new Listing("lst-3", 0, "m-1", "WHOLESALE", "off-1", 0, "PUBLISHED", "", Instant.EPOCH, "stk-1");

        var dryJdbc = new CatalogStubJdbc(codec, cipher, merchant, offer, stock, List.of(clean, missing, drifted),
                false);
        var dryReport = CatalogProjectionRebuild.run(dryJdbc.connection(), false, cipher);
        assertEquals(new CatalogProjectionRebuild.Report(3L, 1L, 1L, 2L), dryReport);
        assertEquals(List.of(), dryJdbc.lockedTypes);
        assertEquals(List.of(), dryJdbc.deletedIds);
        assertEquals(0, dryJdbc.upserts);
        assertEquals(1, dryJdbc.commits);
        assertEquals(Connection.TRANSACTION_SERIALIZABLE, dryJdbc.isolation);

        var repairJdbc = new CatalogStubJdbc(codec, cipher, merchant, offer, stock, List.of(clean, missing, drifted),
                false);
        var repairReport = CatalogProjectionRebuild.run(repairJdbc.connection(), true, cipher);
        assertEquals(new CatalogProjectionRebuild.Report(3L, 1L, 1L, 2L), repairReport);
        assertEquals(List.of("ClearanceLot", "InventoryItem", "Listing", "Merchant", "WholesaleOffer"),
                repairJdbc.lockedTypes);
        assertEquals(List.of("lst-3"), repairJdbc.deletedIds, "Only drifted row should be deleted before upsert");
        assertEquals(2, repairJdbc.upserts, "Missing + drifted rows must be upserted");
        assertTrue(repairJdbc.orphanDeleted);
        assertEquals(1, repairJdbc.commits);
        assertEquals(0, repairJdbc.rollbacks);
        assertEquals(Connection.TRANSACTION_SERIALIZABLE, repairJdbc.isolation);

        var brokenJdbc = new CatalogStubJdbc(codec, cipher, merchant, offer, stock, List.of(clean), true);
        assertThrows(IllegalStateException.class,
                () -> CatalogProjectionRebuild.run(brokenJdbc.connection(), true, cipher));
        assertEquals(0, brokenJdbc.commits);
        assertEquals(1, brokenJdbc.rollbacks);
        assertEquals(Connection.TRANSACTION_SERIALIZABLE, brokenJdbc.isolation);
    }

    private static final class DashboardStubJdbc {
        final List<String> sqlLog = new ArrayList<>();
        final boolean missingTable;
        final boolean cleanUnderLock;
        final boolean failRepair;
        int isolation = Connection.TRANSACTION_SERIALIZABLE;
        int seenIsolation;
        boolean autoCommit = true;
        boolean readOnly = false;
        Boolean seenReadOnly;
        int commits;
        int rollbacks;
        int driftProbeCalls;

        DashboardStubJdbc(boolean missingTable, boolean cleanUnderLock, boolean failRepair) {
            this.missingTable = missingTable;
            this.cleanUnderLock = cleanUnderLock;
            this.failRepair = failRepair;
        }

        Connection connection() {
            return proxy(Connection.class, (p, m, a) -> switch (m.getName()) {
                case "getTransactionIsolation" -> isolation;
                case "setTransactionIsolation" -> {
                    isolation = (Integer) a[0];
                    if (seenIsolation == 0)
                        seenIsolation = isolation;
                    yield null;
                }
                case "getAutoCommit" -> autoCommit;
                case "setAutoCommit" -> {
                    autoCommit = (Boolean) a[0];
                    yield null;
                }
                case "isReadOnly" -> readOnly;
                case "setReadOnly" -> {
                    readOnly = (Boolean) a[0];
                    if (seenReadOnly == null)
                        seenReadOnly = readOnly;
                    yield null;
                }
                case "commit" -> {
                    commits++;
                    yield null;
                }
                case "rollback" -> {
                    rollbacks++;
                    yield null;
                }
                case "createStatement" -> statement();
                case "prepareStatement" -> preparedStatement((String) a[0]);
                case "close" -> null;
                default -> throw new UnsupportedOperationException(m.getName());
            });
        }

        private Statement statement() {
            return proxy(Statement.class, (p, m, a) -> switch (m.getName()) {
                case "executeQuery" -> {
                    String sql = (String) a[0];
                    sqlLog.add(sql);
                    if (sql.contains("dashboard_rebuild_state")) {
                        if (missingTable)
                            throw new SQLException("missing", "42S02", 1146);
                        yield rs(List.<Object[]>of(new Object[]{Boolean.TRUE}));
                    }
                    if (sql.startsWith("SELECT EXISTS(")) {
                        boolean drifted = cleanUnderLock ? (++driftProbeCalls == 1) : true;
                        yield rs(List.<Object[]>of(new Object[]{drifted}));
                    }
                    if (sql.contains("dashboard_order_fact"))
                        yield rs(List.<Object[]>of(new Object[]{1L}));
                    if (sql.contains("dashboard_payment_fact"))
                        yield rs(List.<Object[]>of(new Object[]{2L}));
                    yield rs(List.<Object[]>of(new Object[]{0L}));
                }
                case "executeUpdate" -> {
                    sqlLog.add((String) a[0]);
                    yield 1;
                }
                case "close" -> null;
                default -> throw new UnsupportedOperationException(m.getName());
            });
        }

        private PreparedStatement preparedStatement(String sql) {
            String[] arg1 = {null};
            return proxy(PreparedStatement.class, (p, m, a) -> switch (m.getName()) {
                case "setString" -> {
                    if ((Integer) a[0] == 1)
                        arg1[0] = (String) a[1];
                    yield null;
                }
                case "executeQuery" -> {
                    sqlLog.add(sql);
                    if (failRepair)
                        throw new SQLException("deadlock", "40001", 1213);
                    long count = "TradeOrder".equals(arg1[0]) ? 2L : ("PaymentOrder".equals(arg1[0]) ? 1L : 0L);
                    yield rs(List.<Object[]>of(new Object[]{count}));
                }
                case "close" -> null;
                default -> throw new UnsupportedOperationException(m.getName());
            });
        }
    }

    private static final class CatalogStubJdbc {
        final RecordJsonCodec codec;
        final AggregateEnvelopeCipher cipher;
        final Merchant merchant;
        final WholesaleOffer offer;
        final InventoryItem stock;
        final List<Listing> listings;
        final boolean omitMerchant;
        int isolation = Connection.TRANSACTION_SERIALIZABLE;
        boolean autoCommit = true;
        boolean readOnly = false;
        int commits;
        int rollbacks;
        final List<String> lockedTypes = new ArrayList<>();
        final List<String> deletedIds = new ArrayList<>();
        int upserts;
        boolean orphanDeleted;

        CatalogStubJdbc(RecordJsonCodec codec, AggregateEnvelopeCipher cipher, Merchant merchant, WholesaleOffer offer,
                InventoryItem stock, List<Listing> listings, boolean omitMerchant) {
            this.codec = codec;
            this.cipher = cipher;
            this.merchant = merchant;
            this.offer = offer;
            this.stock = stock;
            this.listings = listings;
            this.omitMerchant = omitMerchant;
        }

        Connection connection() {
            return proxy(Connection.class, (p, m, a) -> switch (m.getName()) {
                case "getTransactionIsolation" -> isolation;
                case "setTransactionIsolation" -> {
                    isolation = (Integer) a[0];
                    yield null;
                }
                case "getAutoCommit" -> autoCommit;
                case "setAutoCommit" -> {
                    autoCommit = (Boolean) a[0];
                    yield null;
                }
                case "isReadOnly" -> readOnly;
                case "setReadOnly" -> {
                    readOnly = (Boolean) a[0];
                    yield null;
                }
                case "commit" -> {
                    commits++;
                    yield null;
                }
                case "rollback" -> {
                    rollbacks++;
                    yield null;
                }
                case "createStatement" -> statement();
                case "prepareStatement" -> preparedStatement((String) a[0]);
                case "close" -> null;
                default -> throw new UnsupportedOperationException(m.getName());
            });
        }

        private Statement statement() {
            return proxy(Statement.class, (p, m, a) -> switch (m.getName()) {
                case "executeQuery" -> {
                    String sql = (String) a[0];
                    if (sql.contains("catalog_rebuild_state"))
                        yield rs(List.<Object[]>of(new Object[]{Boolean.FALSE}));
                    yield rs(List.<Object[]>of(new Object[]{2L}));
                }
                case "executeLargeUpdate" -> {
                    orphanDeleted = true;
                    yield 2L;
                }
                case "executeUpdate" -> 1;
                case "close" -> null;
                default -> throw new UnsupportedOperationException(m.getName());
            });
        }

        private PreparedStatement preparedStatement(String sql) {
            var bound = new TreeMap<Integer, Object>();
            return proxy(PreparedStatement.class, (p, m, a) -> switch (m.getName()) {
                case "setFetchSize" -> null;
                case "setString", "setLong", "setInt", "setObject", "setNull" -> {
                    bound.put((Integer) a[0], a.length > 1 ? a[1] : null);
                    yield null;
                }
                case "executeQuery" -> {
                    if (sql.contains("FOR SHARE")) {
                        lockedTypes.add((String) bound.get(1));
                        yield rs(List.of());
                    }
                    if (sql.contains("aggregate_type='Listing'") && sql.contains("ORDER BY aggregate_id")) {
                        yield bound.containsKey(1)
                                ? rs(List.of())
                                : snapshotRs(listings.stream().map(l -> snapRow(l.id(), l.ownerId(), l.merchantId(),
                                        l.version(), l.state(), codec.encode(l))).toList());
                    }
                    if (sql.contains("aggregate_type='InventoryItem'"))
                        yield snapshotRs(List.<Map<String, Object>>of(snapRow(stock.id(), stock.ownerId(),
                                stock.merchantId(), stock.version(), stock.state(), codec.encode(stock))));
                    if (sql.contains("aggregate_type='WholesaleOffer'"))
                        yield snapshotRs(List.<Map<String, Object>>of(snapRow(offer.id(), offer.ownerId(),
                                offer.merchantId(), offer.version(), offer.state(), codec.encode(offer))));
                    if (sql.contains("aggregate_type='Merchant'")) {
                        if (omitMerchant)
                            yield snapshotRs(List.of());
                        String enc = cipher.encrypt("Merchant", merchant.id(), codec.encode(merchant));
                        yield snapshotRs(List.<Map<String, Object>>of(snapRow(merchant.id(), merchant.ownerId(),
                                merchant.merchantId(), merchant.version(), merchant.state(), enc)));
                    }
                    if (sql.contains("FROM catalog_projection")) {
                        yield rs(List.of(
                                new Object[]{"lst-1", "WHOLESALE", "m-1", "GEN", "spu-1", "sku-1", "", 5000L, 8,
                                        "PUBLISHED", "ACTIVE", null, "标准螺丝", "stk-1", "off-1"},
                                new Object[]{"lst-3", "WHOLESALE", "m-1", "GEN", "spu-1", "sku-1", "", 5000L, 0,
                                        "PUBLISHED", "ACTIVE", null, "DRIFTED", "stk-1", "off-1"}));
                    }
                    yield rs(List.of());
                }
                case "executeUpdate" -> {
                    if (sql.startsWith("DELETE FROM catalog_projection"))
                        deletedIds.add((String) bound.get(1));
                    else if (sql.startsWith("INSERT INTO catalog_projection"))
                        upserts++;
                    yield 1;
                }
                case "close" -> null;
                default -> throw new UnsupportedOperationException(m.getName());
            });
        }

        private static Map<String, Object> snapRow(String id, String owner, String merchant, long ver, String state,
                String payload) {
            return Map.of("aggregate_id", id, "payload_schema_version", 2, "owner_id", owner, "merchant_id", merchant,
                    "version", ver, "aggregate_state", state, "payload", payload);
        }
    }

    private static ResultSet rs(List<Object[]> rows) {
        int[] idx = {-1};
        return proxy(ResultSet.class, (p, m, a) -> switch (m.getName()) {
            case "next" -> ++idx[0] < rows.size();
            case "getString" -> (String) rows.get(idx[0])[(Integer) a[0] - 1];
            case "getLong" -> ((Number) rows.get(idx[0])[(Integer) a[0] - 1]).longValue();
            case "getInt" -> ((Number) rows.get(idx[0])[(Integer) a[0] - 1]).intValue();
            case "getBoolean" -> (Boolean) rows.get(idx[0])[(Integer) a[0] - 1];
            case "getObject" -> rows.get(idx[0])[(Integer) a[0] - 1];
            case "close" -> null;
            default -> throw new UnsupportedOperationException(m.getName());
        });
    }

    private static ResultSet snapshotRs(List<Map<String, Object>> rows) {
        int[] idx = {-1};
        return proxy(ResultSet.class, (p, m, a) -> switch (m.getName()) {
            case "next" -> ++idx[0] < rows.size();
            case "getString" -> (String) rows.get(idx[0]).get(a[0]);
            case "getLong" -> ((Number) rows.get(idx[0]).get(a[0])).longValue();
            case "getInt" -> ((Number) rows.get(idx[0]).get(a[0])).intValue();
            case "close" -> null;
            default -> throw new UnsupportedOperationException(m.getName());
        });
    }

    @SuppressWarnings("unchecked")
    private static <T> T proxy(Class<T> iface, java.lang.reflect.InvocationHandler handler) {
        return (T) Proxy.newProxyInstance(iface.getClassLoader(), new Class<?>[]{iface}, handler);
    }
}
