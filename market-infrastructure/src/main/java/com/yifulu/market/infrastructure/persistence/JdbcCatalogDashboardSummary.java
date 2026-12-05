package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.shared.ReadRepository.CatalogDashboardSummary;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;

/**
 * 经营看板商品目录与商家低库存无 PII 覆盖索引投影汇总（严格比对快照状态计数与库存基数，失配自动回退）。
 */
final class JdbcCatalogDashboardSummary {
    private static final int ER_NO_SUCH_TABLE = 1146;
    private static final int ER_BAD_FIELD_ERROR = 1054;
    private static final int ER_KEY_DOES_NOT_EXIST = 1176;
    private static final String LISTING_TYPE = "Listing";
    private static final String INVENTORY_TYPE = "InventoryItem";

    @FunctionalInterface
    private interface SqlSupplier<T> {
        T get() throws SQLException;
    }

    private record ProjectedListingCounts(
            Map<String, Long> states,
            long pendingClearance,
            long publishedClearance,
            long suspendedClearance,
            long pendingWholesale,
            long publishedWholesale,
            long suspendedWholesale,
            boolean validScenes) {}

    private JdbcCatalogDashboardSummary() {
    }

    static Optional<CatalogDashboardSummary> summarize(
            Connection connection,
            String merchantId,
            Instant activeAt)
            throws SQLException {
        try {
            if (!isCatalogProjectionReady(connection)) {
                return Optional.empty();
            }
            var snapshotStates = querySnapshotListingStates(connection, merchantId);
            if (snapshotStates.isEmpty()) {
                if (hasAnyProjectedListing(connection, merchantId)) {
                    return Optional.empty();
                }
                Long lowStockItems = merchantId == null ? null : queryMerchantLowStockItems(connection, merchantId);
                return Optional.of(new CatalogDashboardSummary(0L, 0L, 0L, 0L, 0L, 0L, lowStockItems));
            }
            var projected = queryProjectedListingCounts(connection, merchantId, activeAt.toEpochMilli());
            if (!projected.validScenes() || !snapshotStates.equals(projected.states())) {
                return Optional.empty();
            }
            Long lowStockItems = merchantId == null ? null : queryMerchantLowStockItems(connection, merchantId);
            return Optional.of(new CatalogDashboardSummary(
                    projected.pendingClearance(),
                    projected.publishedClearance(),
                    projected.suspendedClearance(),
                    projected.pendingWholesale(),
                    projected.publishedWholesale(),
                    projected.suspendedWholesale(),
                    lowStockItems));
        } catch (SQLException sqlException) {
            if (isMissingProjectionSchema(sqlException)) {
                return Optional.empty();
            }
            throw sqlException;
        }
    }

    private static boolean isCatalogProjectionReady(Connection connection) throws SQLException {
        try (var statement = connection.createStatement();
                var rows = statement.executeQuery("SELECT ready FROM catalog_rebuild_state WHERE generation=1")) {
            if (rows == null || !rows.next()) {
                return false;
            }
            boolean ready = rows.getBoolean(1);
            if (rows.wasNull() || !ready) {
                return false;
            }
        }
        try (var statement = connection.createStatement();
                var rows = statement.executeQuery(
                        "SELECT EXISTS(SELECT 1 FROM catalog_projection WHERE stock_id='')"
                                + " OR EXISTS(SELECT 1 FROM catalog_projection WHERE target_id='')")) {
            return rows != null && rows.next() && !rows.getBoolean(1);
        }
    }

    private static Map<String, Long> querySnapshotListingStates(Connection connection, String merchantId)
            throws SQLException {
        return withIndexFallback(
                () -> executeSnapshotListingStates(connection, merchantId, true),
                () -> executeSnapshotListingStates(connection, merchantId, false));
    }

    private static Map<String, Long> executeSnapshotListingStates(
            Connection connection,
            String merchantId,
            boolean forceIndex)
            throws SQLException {
        String indexHint = forceIndex
                ? (merchantId == null ? " FORCE INDEX (ix_state)" : " FORCE INDEX (ix_merchant_state)")
                : "";
        String sql = merchantId == null
                ? "SELECT aggregate_state,COUNT(*) FROM aggregate_snapshot" + indexHint
                        + " WHERE aggregate_type=? GROUP BY aggregate_state"
                : "SELECT aggregate_state,COUNT(*) FROM aggregate_snapshot" + indexHint
                        + " WHERE aggregate_type=? AND merchant_id=? GROUP BY aggregate_state";
        var counts = new HashMap<String, Long>();
        try (var statement = connection.prepareStatement(sql)) {
            statement.setString(1, LISTING_TYPE);
            if (merchantId != null) {
                statement.setString(2, merchantId);
            }
            try (var rows = statement.executeQuery()) {
                while (rows.next()) {
                    counts.put(rows.getString(1), rows.getLong(2));
                }
            }
        }
        return counts;
    }

    private static boolean hasAnyProjectedListing(Connection connection, String merchantId) throws SQLException {
        String sql = merchantId == null
                ? "SELECT listing_id FROM catalog_projection LIMIT 1"
                : "SELECT listing_id FROM catalog_projection WHERE merchant_id=? LIMIT 1";
        try (var statement = connection.prepareStatement(sql)) {
            if (merchantId != null) {
                statement.setString(1, merchantId);
            }
            try (var rows = statement.executeQuery()) {
                return rows.next();
            }
        }
    }

    private static ProjectedListingCounts queryProjectedListingCounts(
            Connection connection,
            String merchantId,
            long activeAtMs)
            throws SQLException {
        return withIndexFallback(
                () -> executeProjectedListingCounts(connection, merchantId, activeAtMs, true),
                () -> executeProjectedListingCounts(connection, merchantId, activeAtMs, false));
    }

    private static ProjectedListingCounts executeProjectedListingCounts(
            Connection connection,
            String merchantId,
            long activeAtMs,
            boolean forceIndex)
            throws SQLException {
        String indexHint = forceIndex
                ? (merchantId == null
                        ? " FORCE INDEX (ix_catalog_platform_metrics)"
                        : " FORCE INDEX (ix_catalog_merchant_metrics)")
                : "";
        String sql = merchantId == null
                ? "SELECT scene,listing_state,COUNT(*),"
                        + "COALESCE(SUM(CASE WHEN expires_at_ms IS NULL OR expires_at_ms>? THEN 1 ELSE 0 END),0)"
                        + " FROM catalog_projection" + indexHint + " GROUP BY scene,listing_state"
                : "SELECT scene,listing_state,COUNT(*),"
                        + "COALESCE(SUM(CASE WHEN expires_at_ms IS NULL OR expires_at_ms>? THEN 1 ELSE 0 END),0)"
                        + " FROM catalog_projection" + indexHint + " WHERE merchant_id=? GROUP BY scene,listing_state";
        try (var statement = connection.prepareStatement(sql)) {
            statement.setLong(1, activeAtMs);
            if (merchantId != null) {
                statement.setString(2, merchantId);
            }
            return readProjectedListingRows(statement);
        }
    }

    private static ProjectedListingCounts readProjectedListingRows(java.sql.PreparedStatement statement)
            throws SQLException {
        var states = new HashMap<String, Long>();
        long pendingClearance = 0L;
        long publishedClearance = 0L;
        long suspendedClearance = 0L;
        long pendingWholesale = 0L;
        long publishedWholesale = 0L;
        long suspendedWholesale = 0L;
        try (var rows = statement.executeQuery()) {
            while (rows.next()) {
                String scene = rows.getString(1);
                String state = rows.getString(2);
                long total = rows.getLong(3);
                long unexpired = rows.getLong(4);
                states.merge(state, total, Math::addExact);
                if (MarketScene.CLEARANCE.name().equals(scene)) {
                    pendingClearance = addIfState(pendingClearance, state, ListingState.PENDING_REVIEW, total);
                    publishedClearance = addIfState(publishedClearance, state, ListingState.PUBLISHED, unexpired);
                    suspendedClearance = addIfState(suspendedClearance, state, ListingState.SUSPENDED, total);
                } else if (MarketScene.WHOLESALE.name().equals(scene)) {
                    pendingWholesale = addIfState(pendingWholesale, state, ListingState.PENDING_REVIEW, total);
                    publishedWholesale = addIfState(publishedWholesale, state, ListingState.PUBLISHED, total);
                    suspendedWholesale = addIfState(suspendedWholesale, state, ListingState.SUSPENDED, total);
                } else {
                    return new ProjectedListingCounts(states, 0L, 0L, 0L, 0L, 0L, 0L, false);
                }
            }
        }
        return new ProjectedListingCounts(
                states,
                pendingClearance,
                publishedClearance,
                suspendedClearance,
                pendingWholesale,
                publishedWholesale,
                suspendedWholesale,
                true);
    }

    private static long addIfState(long current, String actualState, ListingState expected, long delta) {
        return expected.name().equals(actualState) ? Math.addExact(current, delta) : current;
    }

    private static Long queryMerchantLowStockItems(Connection connection, String merchantId) throws SQLException {
        long snapshotStocks = withIndexFallback(
                () -> countMerchantSnapshotStocks(connection, merchantId, true),
                () -> countMerchantSnapshotStocks(connection, merchantId, false));
        if (snapshotStocks == 0L) {
            return 0L;
        }
        long[] projectedStocks = withIndexFallback(
                () -> countMerchantProjectedStocks(connection, merchantId, true),
                () -> countMerchantProjectedStocks(connection, merchantId, false));
        return projectedStocks[0] == snapshotStocks ? projectedStocks[1] : null;
    }

    private static long countMerchantSnapshotStocks(
            Connection connection,
            String merchantId,
            boolean forceIndex)
            throws SQLException {
        String indexHint = forceIndex ? " FORCE INDEX (ix_merchant_state)" : "";
        String sql = "SELECT aggregate_state,COUNT(*) FROM aggregate_snapshot" + indexHint
                + " WHERE aggregate_type=? AND merchant_id=? GROUP BY aggregate_state";
        long total = 0L;
        try (var statement = connection.prepareStatement(sql)) {
            statement.setString(1, INVENTORY_TYPE);
            statement.setString(2, merchantId);
            try (var rows = statement.executeQuery()) {
                while (rows.next()) {
                    total = Math.addExact(total, rows.getLong(2));
                }
            }
        }
        return total;
    }

    private static long[] countMerchantProjectedStocks(
            Connection connection,
            String merchantId,
            boolean forceIndex)
            throws SQLException {
        String indexHint = forceIndex ? " FORCE INDEX (ix_catalog_merchant_metrics)" : "";
        String sql = "SELECT COUNT(DISTINCT CASE WHEN stock_id<>'' THEN stock_id END),"
                + "COUNT(DISTINCT CASE WHEN stock_id<>'' AND available_qty<=5 THEN stock_id END)"
                + " FROM catalog_projection" + indexHint + " WHERE merchant_id=?";
        try (var statement = connection.prepareStatement(sql)) {
            statement.setString(1, merchantId);
            try (var rows = statement.executeQuery()) {
                if (!rows.next()) {
                    return new long[]{0L, 0L};
                }
                return new long[]{rows.getLong(1), rows.getLong(2)};
            }
        }
    }

    private static <T> T withIndexFallback(SqlSupplier<T> hinted, SqlSupplier<T> unhinted) throws SQLException {
        try {
            return hinted.get();
        } catch (SQLException sqlException) {
            if (sqlException.getErrorCode() == ER_KEY_DOES_NOT_EXIST) {
                return unhinted.get();
            }
            throw sqlException;
        }
    }

    private static boolean isMissingProjectionSchema(SQLException sqlException) {
        int code = sqlException.getErrorCode();
        return code == ER_NO_SUCH_TABLE || code == ER_BAD_FIELD_ERROR;
    }
}
