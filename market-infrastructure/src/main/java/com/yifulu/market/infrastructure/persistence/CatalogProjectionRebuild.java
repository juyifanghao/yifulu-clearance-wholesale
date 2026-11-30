package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.dao.CatalogProjectionDao;
import com.yifulu.market.infrastructure.dao.po.CatalogProjectionPO;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import java.sql.*;
import java.util.*;
import javax.sql.DataSource;

/** Compares one consistent snapshot and repairs only derived rows in maintenance mode. */
public final class CatalogProjectionRebuild {
    public record Report(long listings, long missing, long different, long orphan) {
        public boolean clean() {
            return missing == 0 && different == 0 && orphan == 0;
        }
    }

    private static final int PAGE = 100;
    private static final String ORPHAN = " FROM catalog_projection p LEFT JOIN aggregate_snapshot l"
            + " ON l.aggregate_type='Listing' AND l.aggregate_id=p.listing_id WHERE l.aggregate_id IS NULL";
    private final Connection connection;
    private final RecordJsonCodec codec = new RecordJsonCodec();

    private CatalogProjectionRebuild(Connection connection) {
        this.connection = connection;
    }

    public static Report run(DataSource source, boolean repair) throws SQLException {
        try (var connection = source.getConnection()) {
            return run(connection, repair);
        }
    }

    /** Requires a dedicated connection. Owns its transaction and restores connection settings on return. */
    public static Report run(Connection connection, boolean repair) throws SQLException {
        return run(connection, repair, false);
    }

    static void ensureReady(Connection connection) throws SQLException {
        if (!ready(connection, false))
            run(connection, true, true);
    }

    private static boolean ready(Connection connection, boolean lock) throws SQLException {
        try (var statement = connection.createStatement();
                var rows = statement.executeQuery("SELECT ready FROM catalog_rebuild_state WHERE generation=1"
                        + (lock ? " FOR UPDATE" : ""))) {
            if (!rows.next())
                throw new IllegalStateException("Catalog migration state missing; run the database migrator");
            return rows.getBoolean(1);
        } catch (SQLException e) {
            if (e.getErrorCode() == 1146)
                throw new IllegalStateException(
                        "Catalog V5 schema missing; run CatalogDatabaseMigration before startup", e);
            throw e;
        }
    }

    private static Report run(Connection connection, boolean repair, boolean pendingOnly) throws SQLException {
        int isolation = connection.getTransactionIsolation();
        boolean autoCommit = connection.getAutoCommit();
        boolean readOnly = connection.isReadOnly();
        connection.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
        connection.setReadOnly(!repair);
        connection.setAutoCommit(false);
        try {
            var job = new CatalogProjectionRebuild(connection);
            if (repair) {
                boolean completed = ready(connection, true);
                if (pendingOnly && completed) {
                    connection.commit();
                    return new Report(0, 0, 0, 0);
                }
                job.lockSources();
            }
            var result = job.compare(repair);
            if (repair) {
                try (var statement = connection.createStatement()) {
                    statement.executeUpdate("UPDATE catalog_rebuild_state SET ready=TRUE WHERE generation=1");
                }
            }
            connection.commit();
            return result;
        } catch (SQLException | RuntimeException | Error e) {
            connection.rollback();
            throw e;
        } finally {
            connection.setAutoCommit(autoCommit);
            connection.setReadOnly(readOnly);
            connection.setTransactionIsolation(isolation);
        }
    }

    private void lockSources() throws SQLException {
        // Next-key locks also cover insertions for types with no current rows.
        try (var ps = connection.prepareStatement("SELECT aggregate_id FROM aggregate_snapshot FORCE INDEX(PRIMARY)"
                + " WHERE aggregate_type=? ORDER BY aggregate_id FOR SHARE")) {
            ps.setFetchSize(Integer.MIN_VALUE);
            for (var type : List.of("ClearanceLot", "InventoryItem", "Listing", "Merchant", "WholesaleOffer")) {
                ps.setString(1, type);
                try (var rows = ps.executeQuery()) {
                    while (rows.next()) {
                        // Drain the locking read without retaining identifiers.
                    }
                }
            }
        }
    }

    private Report compare(boolean repair) throws SQLException {
        long listings = 0, missing = 0, different = 0;
        String cursor = null;
        var dao = new CatalogProjectionDao(connection);
        try (var delete = connection.prepareStatement("DELETE FROM catalog_projection WHERE listing_id=?")) {
            while (true) {
                var page = listingPage(cursor);
                if (page.isEmpty())
                    break;
                var ids = new LinkedHashSet<String>();
                var stockIds = new HashSet<String>();
                var lots = new HashSet<String>();
                var offers = new HashSet<String>();
                var merchants = new HashSet<String>();
                for (var listing : page) {
                    ids.add(listing.id());
                    merchants.add(listing.merchantId());
                    stockIds.add(listing.stockId());
                    (listing.scene().equals("CLEARANCE") ? lots : offers).add(listing.targetId());
                }
                var stockRows = sources(InventoryItem.class, stockIds);
                var lotRows = sources(ClearanceLot.class, lots);
                var offerRows = sources(WholesaleOffer.class, offers);
                var states = merchantStates(merchants);
                var projected = projectionRows(ids);
                for (var listing : page) {
                    var stock = stockRows.get(listing.stockId());
                    boolean clearance = listing.scene().equals("CLEARANCE");
                    var lot = clearance ? lotRows.get(listing.targetId()) : null;
                    var offer = clearance ? null : offerRows.get(listing.targetId());
                    var state = states.get(listing.merchantId());
                    if (state == null || stock == null || (clearance ? lot == null : offer == null))
                        throw new IllegalStateException("Missing catalog source for Listing " + listing.id());
                    var expected = JdbcCatalogProjection.listingRow(listing, state, stock, lot, offer);
                    var actual = projected.get(listing.id());
                    if (expected.equals(actual))
                        continue;
                    if (actual == null)
                        missing++;
                    else
                        different++;
                    if (repair) {
                        if (actual != null) {
                            delete.setString(1, listing.id());
                            delete.executeUpdate();
                        }
                        dao.upsert(expected);
                    }
                }
                listings += page.size();
                cursor = page.get(page.size() - 1).id();
            }
        }
        long orphan;
        try (var statement = connection.createStatement();
                var rows = statement.executeQuery("SELECT COUNT(*)" + ORPHAN)) {
            rows.next();
            orphan = rows.getLong(1);
        }
        if (repair && orphan != 0) {
            try (var statement = connection.createStatement()) {
                statement.executeLargeUpdate("DELETE p" + ORPHAN);
            }
        }
        return new Report(listings, missing, different, orphan);
    }

    private static final String SNAPSHOT_COLUMNS = "aggregate_id,payload_schema_version,merchant_id,version,aggregate_state,payload";

    private List<Listing> listingPage(String cursor) throws SQLException {
        String sql = "SELECT " + SNAPSHOT_COLUMNS + " FROM aggregate_snapshot WHERE aggregate_type='Listing'"
                + (cursor == null ? "" : " AND aggregate_id>?") + " ORDER BY aggregate_id LIMIT " + PAGE;
        try (var ps = connection.prepareStatement(sql)) {
            if (cursor != null)
                ps.setString(1, cursor);
            try (var rows = ps.executeQuery()) {
                var result = new ArrayList<Listing>();
                while (rows.next())
                    result.add(decode(Listing.class, rows));
                return result;
            }
        }
    }

    private static void checkSchema(ResultSet rows) throws SQLException {
        int version = rows.getInt("payload_schema_version");
        if (version < 1 || version > AggregateTypes.PAYLOAD_SCHEMA_VERSION)
            throw new IllegalStateException("Unsupported catalog source schema for " + rows.getString("aggregate_id"));
    }

    private <T extends Aggregate> T decode(Class<T> type, ResultSet rows) throws SQLException {
        checkSchema(rows);
        var value = codec.decodeSnapshot(rows.getString("payload"), type);
        String id = rows.getString("aggregate_id");
        if (!id.equals(value.id()) || value.version() != rows.getLong("version")
                || !value.merchantId().equals(rows.getString("merchant_id"))
                || !value.state().equals(rows.getString("aggregate_state")))
            throw new IllegalStateException("Catalog source metadata mismatch for " + type.getSimpleName() + " " + id);
        return value;
    }

    private PreparedStatement byIds(String select, Set<String> ids) throws SQLException {
        var ps = connection
                .prepareStatement(select + " IN (" + String.join(",", Collections.nCopies(ids.size(), "?")) + ")");
        int position = 1;
        for (var id : ids)
            ps.setString(position++, id);
        return ps;
    }

    private <T extends Aggregate> Map<String, T> sources(Class<T> type, Set<String> ids) throws SQLException {
        var result = new HashMap<String, T>();
        if (!ids.isEmpty()) {
            try (var ps = byIds("SELECT " + SNAPSHOT_COLUMNS + " FROM aggregate_snapshot WHERE aggregate_type='"
                    + AggregateTypes.name(type) + "' AND aggregate_id", ids); var rows = ps.executeQuery()) {
                while (rows.next()) {
                    var value = decode(type, rows);
                    result.put(value.id(), value);
                }
            }
        }
        return result;
    }

    private Map<String, String> merchantStates(Set<String> ids) throws SQLException {
        var result = new HashMap<String, String>();
        try (var ps = byIds("SELECT aggregate_id,payload_schema_version,aggregate_state FROM aggregate_snapshot"
                + " WHERE aggregate_type='Merchant' AND aggregate_id", ids); var rows = ps.executeQuery()) {
            while (rows.next()) {
                checkSchema(rows);
                result.put(rows.getString(1), rows.getString(3));
            }
        }
        return result;
    }

    private Map<String, CatalogProjectionPO> projectionRows(Set<String> ids) throws SQLException {
        var result = new HashMap<String, CatalogProjectionPO>();
        try (var ps = byIds("SELECT listing_id,scene,merchant_id,category,spu_id,sku_code,sale_mode,"
                + "price_cents,available_qty,listing_state,merchant_state,expires_at_ms,title,stock_id,target_id"
                + " FROM catalog_projection WHERE listing_id", ids); var rows = ps.executeQuery()) {
            while (rows.next()) {
                var row = new CatalogProjectionPO(rows.getString(1), rows.getString(2), rows.getString(3),
                        rows.getString(4), rows.getString(5), rows.getString(6), rows.getString(7), rows.getLong(8),
                        rows.getInt(9), rows.getString(10), rows.getString(11), rows.getObject(12, Long.class),
                        rows.getString(13), rows.getString(14), rows.getString(15));
                result.put(row.listingId(), row);
            }
        }
        return result;
    }

    public static void main(String[] args) throws SQLException {
        if (args.length != 1 || !Set.of("check", "rebuild").contains(args[0]))
            throw new IllegalArgumentException("Expected check or rebuild");
        boolean repair = args[0].equals("rebuild");
        try (var connection = DriverManager.getConnection(System.getenv("JDBC_URL"), System.getenv("DB_USER"),
                System.getenv("DB_PASSWORD"))) {
            var report = run(connection, repair);
            System.out.println(report);
            if (!repair && !report.clean())
                throw new IllegalStateException("Catalog projection differs from source");
        }
    }
}
