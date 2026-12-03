package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.shared.Aggregate;
import java.sql.Connection;
import java.sql.SQLException;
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
        for (int start = 0; start < ids.size(); start += 200) {
            var page = ids.subList(start, Math.min(start + 200, ids.size()));
            String placeholders = String.join(",", Collections.nCopies(page.size(), "?"));
            String sql = "SELECT merchant_id,COUNT(*) FROM aggregate_snapshot WHERE aggregate_type=?"
                    + " AND aggregate_state=? AND merchant_id IN (" + placeholders + ") GROUP BY merchant_id";
            try (var statement = connection.prepareStatement(sql)) {
                statement.setString(1, AggregateTypes.name(type));
                statement.setString(2, state);
                for (int i = 0; i < page.size(); i++)
                    statement.setString(i + 3, page.get(i));
                try (var rows = statement.executeQuery()) {
                    while (rows.next())
                        counts.put(rows.getString(1), rows.getLong(2));
                }
            } catch (SQLException e) {
                throw sqlError(e);
            }
        }
        return Map.copyOf(counts);
    }
    @Override
    public <T extends Aggregate> Map<String, Long> countByState(Class<T> type, String merchantId) {
        String sql = merchantId == null
                ? "SELECT aggregate_state,COUNT(*) FROM aggregate_snapshot WHERE aggregate_type=? GROUP BY aggregate_state"
                : "SELECT aggregate_state,COUNT(*) FROM aggregate_snapshot WHERE aggregate_type=? AND merchant_id=? GROUP BY aggregate_state";
        var counts = new HashMap<String, Long>();
        try (var statement = connection.prepareStatement(sql)) {
            statement.setString(1, AggregateTypes.name(type));
            if (merchantId != null)
                statement.setString(2, merchantId);
            try (var rows = statement.executeQuery()) {
                while (rows.next())
                    counts.put(rows.getString(1), rows.getLong(2));
            }
        } catch (SQLException e) {
            throw sqlError(e);
        }
        return Map.copyOf(counts);
    }
    @Override
    public Optional<TradeDashboardSummary> summarizeTradeDashboard(
            String merchantId,
            java.time.Instant windowStart,
            java.time.Instant windowEnd,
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
        } catch (SQLException e) {
            throw sqlError(e);
        }
    }
    @Override
    public <T extends Aggregate> List<T> query(Class<T> type, Query aggregateQuery) {
        String typeName = AggregateTypes.name(type);
        StringBuilder sql = new StringBuilder(
                "SELECT aggregate_id, payload, payload_schema_version FROM aggregate_snapshot WHERE aggregate_type=?");
        var args = new ArrayList<String>();
        args.add(typeName);
        if (aggregateQuery.ownerId() != null) {
            sql.append(" AND owner_id=?");
            args.add(aggregateQuery.ownerId());
        }
        if (aggregateQuery.merchantId() != null) {
            sql.append(" AND merchant_id=?");
            args.add(aggregateQuery.merchantId());
        }
        if (aggregateQuery.state() != null) {
            sql.append(" AND aggregate_state=?");
            args.add(aggregateQuery.state());
        }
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
        Long cursorUpdatedAtMs = null;
        String cursorId = null;
        if (pageQuery.afterId() != null) {
            var composite = CompositeCursor.tryParse(pageQuery.afterId());
            if (composite.isPresent()) {
                cursorUpdatedAtMs = composite.get().updatedAtMs();
                cursorId = composite.get().aggregateId();
            } else {
                StringBuilder cSql = new StringBuilder(
                        "SELECT updated_at_ms FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id=?");
                var cArgs = new ArrayList<Object>();
                cArgs.add(typeName);
                cArgs.add(pageQuery.afterId());
                if (pageQuery.ownerId() != null) {
                    cSql.append(" AND owner_id=?");
                    cArgs.add(pageQuery.ownerId());
                }
                if (pageQuery.merchantId() != null) {
                    cSql.append(" AND merchant_id=?");
                    cArgs.add(pageQuery.merchantId());
                }
                if (pageQuery.state() != null) {
                    cSql.append(" AND aggregate_state=?");
                    cArgs.add(pageQuery.state());
                }
                try (var cp = connection.prepareStatement(cSql.toString())) {
                    for (int i = 0; i < cArgs.size(); i++)
                        cp.setObject(i + 1, cArgs.get(i));
                    try (var cr = cp.executeQuery()) {
                        if (!cr.next())
                            return new NewestPage<>(List.of(), null);
                        cursorUpdatedAtMs = cr.getLong(1);
                        cursorId = pageQuery.afterId();
                    }
                } catch (SQLException e) {
                    throw sqlError(e);
                }
            }
        }
        StringBuilder sql = new StringBuilder(
                "SELECT aggregate_id, payload, updated_at_ms, payload_schema_version FROM aggregate_snapshot WHERE aggregate_type=?");
        var args = new ArrayList<Object>();
        args.add(typeName);
        if (pageQuery.ownerId() != null) {
            sql.append(" AND owner_id=?");
            args.add(pageQuery.ownerId());
        }
        if (pageQuery.merchantId() != null) {
            sql.append(" AND merchant_id=?");
            args.add(pageQuery.merchantId());
        }
        if (pageQuery.state() != null) {
            sql.append(" AND aggregate_state=?");
            args.add(pageQuery.state());
        }
        if (cursorUpdatedAtMs != null) {
            sql.append(" AND updated_at_ms<=? AND (updated_at_ms<? OR aggregate_id>?)");
            args.add(cursorUpdatedAtMs);
            args.add(cursorUpdatedAtMs);
            args.add(cursorId);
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
    @Override
    public List<String> searchCatalogIds(CatalogQuery catalogQuery) {
        StringBuilder sql = new StringBuilder(
                "SELECT listing_id FROM catalog_projection WHERE listing_state='PUBLISHED' AND merchant_state='ACTIVE' AND (expires_at_ms IS NULL OR expires_at_ms>?)");
        var args = new ArrayList<Object>();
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
        sql.append(" ORDER BY listing_id LIMIT ?");
        args.add(catalogQuery.limit());
        try (var p = connection.prepareStatement(sql.toString())) {
            for (int i = 0; i < args.size(); i++)
                p.setObject(i + 1, args.get(i));
            try (var r = p.executeQuery()) {
                var out = new ArrayList<String>();
                while (r.next())
                    out.add(r.getString(1));
                return out;
            }
        } catch (SQLException e) {
            throw sqlError(e);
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
