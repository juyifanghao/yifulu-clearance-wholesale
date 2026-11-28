package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.BusinessException;
import java.sql.*;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicLong;
import static com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork.sqlError;

final class JdbcRepository extends JdbcQueries implements Repository {
    private static final AtomicLong LAST_UPDATED_AT_MS = new AtomicLong();
    private final boolean locking;

    JdbcRepository(Connection connection, JdbcSnapshotMapper snapshots, boolean locking) {
        super(connection, snapshots);
        this.locking = locking;
    }

    private static long nextUpdatedAtMillis() {
        long now = System.currentTimeMillis();
        return LAST_UPDATED_AT_MS.updateAndGet(prev -> Math.max(now, prev + 1L));
    }
    @Override
    public <T extends Aggregate> Optional<T> findForUpdate(Class<T> type, String id) {
        if (!locking)
            throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
        return selectById(type, id, true);
    }
    @Override
    public void save(Aggregate a, long expected) {
        if (!locking)
            throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
        BusinessException.require(expected == -1 ? a.version() == 0 : a.version() > expected,
                "INVALID_AGGREGATE_VERSION");
        String sql = expected == -1
                ? "INSERT INTO aggregate_snapshot(owner_id,merchant_id,aggregate_state,version,payload,payload_schema_version,updated_at_ms,aggregate_type,aggregate_id) VALUES(?,?,?,?,?,?,?,?,?)"
                : "UPDATE aggregate_snapshot SET owner_id=?,merchant_id=?,aggregate_state=?,version=?,payload=?,payload_schema_version=?,updated_at_ms=? WHERE aggregate_type=? AND aggregate_id=? AND version=?";
        try (var p = connection.prepareStatement(sql)) {
            p.setString(1, a.ownerId());
            p.setString(2, a.merchantId());
            p.setString(3, a.state());
            p.setLong(4, a.version());
            p.setString(5, snapshots.encode(a));
            p.setInt(6, AggregateTypes.PAYLOAD_SCHEMA_VERSION);
            p.setLong(7, nextUpdatedAtMillis());
            p.setString(8, AggregateTypes.name(a.getClass()));
            p.setString(9, a.id());
            if (expected != -1)
                p.setLong(10, expected);
            BusinessException.require(p.executeUpdate() == 1, "VERSION_CONFLICT");
            JdbcCatalogProjection.sync(connection, this, a);
        } catch (SQLException e) {
            throw sqlError(e);
        }
    }
    @Override
    public void claim(String ns, String key, String owner) {
        if (!locking)
            throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
        Optional<String> old = claimOwner(ns, key);
        if (old.isPresent()) {
            BusinessException.require(old.get().equals(owner), "UNIQUE_CLAIM_CONFLICT");
            return;
        }
        try (var p = connection
                .prepareStatement("INSERT INTO unique_claim(claim_namespace,claim_key,owner_id) VALUES(?,?,?)")) {
            p.setString(1, ns);
            p.setString(2, key);
            p.setString(3, owner);
            p.executeUpdate();
        } catch (SQLException e) {
            if (e.getSQLState() != null && e.getSQLState().startsWith("23")) {
                Optional<String> existing = claimOwner(ns, key);
                if (existing.isPresent() && existing.get().equals(owner))
                    return;
                throw new BusinessException("UNIQUE_CLAIM_CONFLICT");
            }
            throw sqlError(e);
        }
    }
    @Override
    public void releaseClaim(String ns, String key, String owner) {
        if (!locking)
            throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
        try (var p = connection.prepareStatement(
                "DELETE FROM unique_claim WHERE claim_namespace=? AND claim_key=? AND owner_id=?")) {
            p.setString(1, ns);
            p.setString(2, key);
            p.setString(3, owner);
            p.executeUpdate();
        } catch (SQLException e) {
            throw sqlError(e);
        }
    }
}
