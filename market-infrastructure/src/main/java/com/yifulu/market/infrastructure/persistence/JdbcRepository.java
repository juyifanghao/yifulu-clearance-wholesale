package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import java.sql.Connection;
import java.sql.SQLException;
import com.yifulu.market.types.BusinessException;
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

    JdbcRepository(
            Connection connection,
            JdbcSnapshotMapper snapshots,
            boolean locking,
            Runnable onDashboardDrift) {
        super(connection, snapshots, onDashboardDrift);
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
    public void save(Aggregate aggregate, long expected) {
        if (!locking)
            throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
        BusinessException.require(expected == -1 ? aggregate.version() == 0 : aggregate.version() > expected,
                PersistenceErrorCode.INVALID_AGGREGATE_VERSION);
        String sql = expected == -1
                ? "INSERT INTO aggregate_snapshot(owner_id,merchant_id,aggregate_state,version,payload,payload_schema_version,updated_at_ms,aggregate_type,aggregate_id) VALUES(?,?,?,?,?,?,?,?,?)"
                : "UPDATE aggregate_snapshot SET owner_id=?,merchant_id=?,aggregate_state=?,version=?,payload=?,payload_schema_version=?,updated_at_ms=? WHERE aggregate_type=? AND aggregate_id=? AND version=? AND payload_schema_version BETWEEN 1 AND ?";
        long updatedAtMs = nextUpdatedAtMillis();
        try (var snapshotWrite = connection.prepareStatement(sql)) {
            snapshotWrite.setString(1, aggregate.ownerId());
            snapshotWrite.setString(2, aggregate.merchantId());
            snapshotWrite.setString(3, aggregate.state());
            snapshotWrite.setLong(4, aggregate.version());
            snapshotWrite.setString(5, snapshots.encode(aggregate));
            snapshotWrite.setInt(6, AggregateTypes.PAYLOAD_SCHEMA_VERSION);
            snapshotWrite.setLong(7, updatedAtMs);
            snapshotWrite.setString(8, AggregateTypes.name(aggregate.getClass()));
            snapshotWrite.setString(9, aggregate.id());
            if (expected != -1) {
                snapshotWrite.setLong(10, expected);
                snapshotWrite.setInt(11, AggregateTypes.PAYLOAD_SCHEMA_VERSION);
            }
            BusinessException.require(snapshotWrite.executeUpdate() == 1, CommonErrorCode.VERSION_CONFLICT);
            JdbcCatalogProjection.sync(connection, this, aggregate);
            JdbcDashboardProjection.sync(connection, aggregate, aggregate.version(), updatedAtMs);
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
            BusinessException.require(old.get().equals(owner), CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
            return;
        }
        try (var p = connection
                .prepareStatement("INSERT INTO unique_claim(claim_namespace,claim_key,owner_id) VALUES(?,?,?)")) {
            p.setString(1, ns);
            p.setString(2, key);
            p.setString(3, owner);
            p.executeUpdate();
        } catch (SQLException e) {
            if (e.getErrorCode() == 1062 && "23000".equals(e.getSQLState())) {
                Optional<String> existing = claimOwner(ns, key);
                if (existing.isPresent() && existing.get().equals(owner))
                    return;
                throw JdbcUnitOfWork.constraintConflict(CommonErrorCode.UNIQUE_CLAIM_CONFLICT, e);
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
