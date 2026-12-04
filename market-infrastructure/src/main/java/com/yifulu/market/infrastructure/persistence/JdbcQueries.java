package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.shared.Aggregate;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.shared.Repository.Query;
import static com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork.sqlError;

class JdbcQueries implements CatalogReadRepository {
    private static final int ER_KEY_DOES_NOT_EXIST = 1176;
    private static final Runnable NOOP_DRIFT_LISTENER = () -> {
    };
    final Connection connection;
    final JdbcSnapshotMapper snapshots;
    final Runnable onDashboardDrift;

    JdbcQueries(Connection connection, JdbcSnapshotMapper snapshots) {
        this(connection, snapshots, NOOP_DRIFT_LISTENER);
    }

    JdbcQueries(Connection connection, JdbcSnapshotMapper snapshots, Runnable onDashboardDrift) {
        this.connection = connection;
        this.snapshots = snapshots;
        this.onDashboardDrift = Objects.requireNonNull(onDashboardDrift, "onDashboardDrift");
    }

    @Override
    public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
        return selectById(type, id, false);
    }
    final <T extends Aggregate> Optional<T> selectById(Class<T> type, String id, boolean forUpdate) {
        String typeName = AggregateTypes.name(type);
        String sql = "SELECT payload,payload_schema_version FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id=?"
                + (forUpdate ? " FOR UPDATE" : "");
        try (var p = connection.prepareStatement(sql)) {
            p.setString(1, typeName);
            p.setString(2, id);
            try (var r = p.executeQuery()) {
                if (!r.next())
                    return Optional.empty();
                JdbcSnapshotMapper.verifySchemaVersion(r.getInt(2));
                return Optional.of(snapshots.decode(type, typeName, id, r.getString(1)));
            }
        } catch (SQLException e) {
            throw sqlError(e);
        }
    }
    @Override
    public <T extends Aggregate> Map<String, T> findAll(Class<T> type, Collection<String> ids) {
        String typeName = AggregateTypes.name(type);
        if (ids == null || ids.isEmpty())
            return Map.of();
        var uniqueIds = new ArrayList<String>();
        var seen = new HashSet<String>();
        for (String id : ids) {
            if (id != null && !id.isBlank() && seen.add(id))
                uniqueIds.add(id);
        }
        if (uniqueIds.isEmpty())
            return Map.of();
        var fetched = new HashMap<String, T>(uniqueIds.size());
        for (int start = 0; start < uniqueIds.size(); start += 200) {
            List<String> chunk = uniqueIds.subList(start, Math.min(start + 200, uniqueIds.size()));
            String placeholders = String.join(",", Collections.nCopies(chunk.size(), "?"));
            String sql = "SELECT aggregate_id, payload, payload_schema_version FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id IN ("
                    + placeholders + ")";
            try (var p = connection.prepareStatement(sql)) {
                p.setString(1, typeName);
                for (int i = 0; i < chunk.size(); i++)
                    p.setString(i + 2, chunk.get(i));
                try (var r = p.executeQuery()) {
                    while (r.next()) {
                        JdbcSnapshotMapper.verifySchemaVersion(r.getInt(3));
                        String rowId = r.getString(1);
                        fetched.put(rowId, snapshots.decode(type, typeName, rowId, r.getString(2)));
                    }
                }
            } catch (SQLException e) {
                throw sqlError(e);
            }
        }
        var ordered = new LinkedHashMap<String, T>(fetched.size());
        for (String id : uniqueIds) {
            T val = fetched.get(id);
            if (val != null)
                ordered.put(id, val);
        }
        return Collections.unmodifiableMap(ordered);
    }
    @Override
    public <T extends Aggregate> Map<String, Long> countByMerchant(Class<T> type, Set<String> merchantIds,
            String state) {
        Objects.requireNonNull(state);
        var ids = List.copyOf(merchantIds);
        var counts = new HashMap<String, Long>();
        String typeName = AggregateTypes.name(type);
        for (int start = 0; start < ids.size(); start += 200) {
            var page = ids.subList(start, Math.min(start + 200, ids.size()));
            queryMerchantCountsPage(typeName, state, page, counts);
        }
        return Map.copyOf(counts);
    }

    private void queryMerchantCountsPage(
            String typeName,
            String state,
            List<String> page,
            Map<String, Long> counts) {
        try {
            executeMerchantCountsPage(typeName, state, page, counts, true);
        } catch (SQLException sqlException) {
            if (sqlException.getErrorCode() != ER_KEY_DOES_NOT_EXIST) {
                throw sqlError(sqlException);
            }
            try {
                executeMerchantCountsPage(typeName, state, page, counts, false);
            } catch (SQLException fallbackException) {
                throw sqlError(fallbackException);
            }
        }
    }

    private void executeMerchantCountsPage(
            String typeName,
            String state,
            List<String> page,
            Map<String, Long> counts,
            boolean forceIndex)
            throws SQLException {
        String indexHint = forceIndex ? " FORCE INDEX (ix_merchant_state)" : "";
        String placeholders = String.join(",", Collections.nCopies(page.size(), "?"));
        String sql = "SELECT merchant_id,COUNT(*) FROM aggregate_snapshot" + indexHint
                + " WHERE aggregate_type=? AND aggregate_state=? AND merchant_id IN (" + placeholders
                + ") GROUP BY merchant_id";
        try (var statement = connection.prepareStatement(sql)) {
            statement.setString(1, typeName);
            statement.setString(2, state);
            for (int index = 0; index < page.size(); index++) {
                statement.setString(index + 3, page.get(index));
            }
            try (var rows = statement.executeQuery()) {
                while (rows.next()) {
                    counts.put(rows.getString(1), rows.getLong(2));
                }
            }
        }
    }

    @Override
    public <T extends Aggregate> Map<String, Long> countByState(Class<T> type, String merchantId) {
        String typeName = AggregateTypes.name(type);
        try {
            return executeCountByState(typeName, merchantId, true);
        } catch (SQLException sqlException) {
            if (sqlException.getErrorCode() != ER_KEY_DOES_NOT_EXIST) {
                throw sqlError(sqlException);
            }
            try {
                return executeCountByState(typeName, merchantId, false);
            } catch (SQLException fallbackException) {
                throw sqlError(fallbackException);
            }
        }
    }

    private Map<String, Long> executeCountByState(String typeName, String merchantId, boolean forceIndex)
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
            statement.setString(1, typeName);
            if (merchantId != null) {
                statement.setString(2, merchantId);
            }
            try (var rows = statement.executeQuery()) {
                while (rows.next()) {
                    counts.put(rows.getString(1), rows.getLong(2));
                }
            }
        }
        return Map.copyOf(counts);
    }

    @Override
    public Optional<TradeDashboardSummary> summarizeTradeDashboard(
            String merchantId,
            Instant windowStart,
            Instant windowEnd,
            boolean includeOrders,
            boolean includePendingShipments,
            boolean includeFinance) {
        try {
            return JdbcDashboardProjection.summarize(
                    connection,
                    merchantId,
                    windowStart,
                    windowEnd,
                    includeOrders,
                    includePendingShipments,
                    includeFinance,
                    onDashboardDrift);
        } catch (SQLException sqlException) {
            throw sqlError(sqlException);
        }
    }

    @Override
    public Optional<CatalogDashboardSummary> summarizeCatalogDashboard(String merchantId, Instant activeAt) {
        try {
            return JdbcCatalogDashboardSummary.summarize(connection, merchantId, activeAt);
        } catch (SQLException sqlException) {
            throw sqlError(sqlException);
        }
    }

    @Override
    public Optional<List<String>> findSucceededPaymentIdsInWindow(
            String merchantId,
            Instant periodStart,
            Instant periodEnd) {
        try {
            return JdbcDashboardProjection.findSucceededPaymentIdsInWindow(
                    connection,
                    merchantId,
                    periodStart,
                    periodEnd,
                    onDashboardDrift);
        } catch (SQLException sqlException) {
            throw sqlError(sqlException);
        }
    }

    @Override
    public Optional<List<String>> findSucceededRefundIdsForReconciliation(
            String merchantId,
            Instant periodStart,
            Instant periodEnd,
            Set<String> exceptionOrderIds) {
        try {
            return JdbcDashboardProjection.findSucceededRefundIdsForReconciliation(
                    connection,
                    merchantId,
                    periodStart,
                    periodEnd,
                    exceptionOrderIds,
                    onDashboardDrift);
        } catch (SQLException sqlException) {
            throw sqlError(sqlException);
        }
    }
    @Override
    public <T extends Aggregate> List<T> query(Class<T> type, Query aggregateQuery) {
        String typeName = AggregateTypes.name(type);
        StringBuilder sql = new StringBuilder(
                "SELECT aggregate_id, payload, payload_schema_version FROM aggregate_snapshot WHERE aggregate_type=?");
        var args = new ArrayList<String>();
        args.add(typeName);
        appendScopeFilters(sql, args, aggregateQuery);
        if (aggregateQuery.afterId() != null) {
            sql.append(" AND aggregate_id>?");
            args.add(aggregateQuery.afterId());
        }
        sql.append(" ORDER BY aggregate_id LIMIT ?");
        try (var p = connection.prepareStatement(sql.toString())) {
            for (int i = 0; i < args.size(); i++)
                p.setString(i + 1, args.get(i));
            p.setInt(args.size() + 1, aggregateQuery.limit());
            try (var r = p.executeQuery()) {
                var out = new ArrayList<T>();
                while (r.next()) {
                    JdbcSnapshotMapper.verifySchemaVersion(r.getInt(3));
                    out.add(snapshots.decode(type, typeName, r.getString(1), r.getString(2)));
                }
                return out;
            }
        } catch (SQLException e) {
            throw sqlError(e);
        }
    }
    @Override
    public <T extends Aggregate> List<T> queryNewest(Class<T> type, Query q) {
        return queryNewestPage(type, q).items();
    }
    @Override
    public <T extends Aggregate> NewestPage<T> queryNewestPage(Class<T> type, Query pageQuery) {
        String typeName = AggregateTypes.name(type);
        CompositeCursor cursor = null;
        if (pageQuery.afterId() != null) {
            cursor = resolveNewestCursor(typeName, pageQuery.afterId(), pageQuery).orElse(null);
            if (cursor == null)
                return new NewestPage<>(List.of(), null);
        }
        StringBuilder sql = new StringBuilder(
                "SELECT aggregate_id, payload, updated_at_ms, payload_schema_version FROM aggregate_snapshot WHERE aggregate_type=?");
        var args = new ArrayList<Object>();
        args.add(typeName);
        appendScopeFilters(sql, args, pageQuery);
        if (cursor != null) {
            sql.append(" AND updated_at_ms<=? AND (updated_at_ms<? OR aggregate_id>?)");
            args.add(cursor.updatedAtMs());
            args.add(cursor.updatedAtMs());
            args.add(cursor.aggregateId());
        }
        sql.append(" ORDER BY updated_at_ms DESC, aggregate_id ASC LIMIT ?");
        args.add(pageQuery.limit());
        try (var p = connection.prepareStatement(sql.toString())) {
            for (int i = 0; i < args.size(); i++)
                p.setObject(i + 1, args.get(i));
            try (var r = p.executeQuery()) {
                var entries = new ArrayList<NewestEntry<T>>();
                while (r.next()) {
                    JdbcSnapshotMapper.verifySchemaVersion(r.getInt(4));
                    T decoded = snapshots.decode(type, typeName, r.getString(1), r.getString(2));
                    entries.add(new NewestEntry<>(decoded, r.getLong(3)));
                }
                String nextCursor = entries.size() < pageQuery.limit() || entries.isEmpty()
                        ? null
                        : entries.get(entries.size() - 1).cursor();
                return new NewestPage<>(List.copyOf(entries), nextCursor);
            }
        } catch (SQLException e) {
            throw sqlError(e);
        }
    }
    private Optional<CompositeCursor> resolveNewestCursor(String typeName, String afterId, Query pageQuery) {
        var composite = CompositeCursor.tryParse(afterId);
        if (composite.isPresent())
            return composite;
        StringBuilder cSql = new StringBuilder(
                "SELECT updated_at_ms FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id=?");
        var cArgs = new ArrayList<Object>();
        cArgs.add(typeName);
        cArgs.add(afterId);
        appendScopeFilters(cSql, cArgs, pageQuery);
        try (var cp = connection.prepareStatement(cSql.toString())) {
            for (int i = 0; i < cArgs.size(); i++)
                cp.setObject(i + 1, cArgs.get(i));
            try (var cr = cp.executeQuery()) {
                if (!cr.next())
                    return Optional.empty();
                return Optional.of(new CompositeCursor(cr.getLong(1), afterId));
            }
        } catch (SQLException e) {
            throw sqlError(e);
        }
    }
    private static void appendScopeFilters(StringBuilder sql, List<? super String> args, Query query) {
        if (query.ownerId() != null) {
            sql.append(" AND owner_id=?");
            args.add(query.ownerId());
        }
        if (query.merchantId() != null) {
            sql.append(" AND merchant_id=?");
            args.add(query.merchantId());
        }
        if (query.state() != null) {
            sql.append(" AND aggregate_state=?");
            args.add(query.state());
        }
    }
    @Override
    public List<String> searchCatalogIds(CatalogQuery catalogQuery) {
        String indexHint = resolveCatalogBrowseIndexHint(catalogQuery);
        try {
            return executeSearchCatalogIds(catalogQuery, indexHint);
        } catch (SQLException sqlException) {
            if (indexHint.isEmpty() || sqlException.getErrorCode() != ER_KEY_DOES_NOT_EXIST) {
                throw sqlError(sqlException);
            }
            try {
                return executeSearchCatalogIds(catalogQuery, "");
            } catch (SQLException fallbackException) {
                throw sqlError(fallbackException);
            }
        }
    }

    private static String resolveCatalogBrowseIndexHint(CatalogQuery catalogQuery) {
        if (catalogQuery.merchantId() != null
                || catalogQuery.spuId() != null
                || catalogQuery.saleMode() != null
                || catalogQuery.category() != null) {
            return "";
        }
        String indexName = catalogQuery.scene() == null ? "ix_catalog_public_browse" : "ix_catalog_public_scene";
        return catalogQuery.keyword() == null
                ? " FORCE INDEX (" + indexName + ")"
                : " USE INDEX (" + indexName + ")";
    }

    private List<String> executeSearchCatalogIds(CatalogQuery catalogQuery, String indexHint) throws SQLException {
        StringBuilder sql = new StringBuilder(
                "SELECT listing_id FROM catalog_projection" + indexHint
                        + " WHERE listing_state='PUBLISHED' AND merchant_state='ACTIVE'"
                        + " AND (expires_at_ms IS NULL OR expires_at_ms>?)");
        var args = new ArrayList<Object>();
        appendCatalogFilters(sql, args, catalogQuery);
        sql.append(" ORDER BY listing_id LIMIT ?");
        args.add(catalogQuery.limit());
        try (var statement = connection.prepareStatement(sql.toString())) {
            for (int index = 0; index < args.size(); index++) {
                statement.setObject(index + 1, args.get(index));
            }
            try (var rows = statement.executeQuery()) {
                var out = new ArrayList<String>();
                while (rows.next()) {
                    out.add(rows.getString(1));
                }
                return out;
            }
        }
    }

    private static void appendCatalogFilters(StringBuilder sql, List<Object> args, CatalogQuery catalogQuery) {
        args.add(catalogQuery.activeAt().toEpochMilli());
        if (catalogQuery.scene() != null) {
            sql.append(" AND scene=?");
            args.add(catalogQuery.scene());
        }
        if (catalogQuery.category() != null) {
            sql.append(" AND category=?");
            args.add(catalogQuery.category());
        }
        if (catalogQuery.merchantId() != null) {
            sql.append(" AND merchant_id=?");
            args.add(catalogQuery.merchantId());
        }
        if (catalogQuery.spuId() != null) {
            sql.append(" AND spu_id=?");
            args.add(catalogQuery.spuId());
        }
        if (catalogQuery.saleMode() != null) {
            sql.append(" AND sale_mode=?");
            args.add(catalogQuery.saleMode());
        }
        if (catalogQuery.keyword() != null) {
            String escaped = "%" + catalogQuery.keyword().replace("!", "!!").replace("%", "!%").replace("_", "!_")
                    + "%";
            sql.append(" AND (title LIKE ? ESCAPE '!' OR sku_code LIKE ? ESCAPE '!')");
            args.add(escaped);
            args.add(escaped);
        }
        if (catalogQuery.afterId() != null) {
            sql.append(" AND listing_id>?");
            args.add(catalogQuery.afterId());
        }
    }
    @Override
    public Optional<String> claimOwner(String ns, String key) {
        String sql = "SELECT owner_id FROM unique_claim WHERE claim_namespace=? AND claim_key=?";
        try (var p = connection.prepareStatement(sql)) {
            p.setString(1, ns);
            p.setString(2, key);
            try (var r = p.executeQuery()) {
                return r.next() ? Optional.of(r.getString(1)) : Optional.empty();
            }
        } catch (SQLException e) {
            throw sqlError(e);
        }
    }
}
