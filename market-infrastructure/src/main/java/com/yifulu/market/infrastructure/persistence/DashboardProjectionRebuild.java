package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.types.Codec;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import javax.sql.DataSource;

/**
 * 经营看板事实投影增量校验与漂移自愈器（V7/V8 升级、回滚与再升级恢复协议）。
 *
 * <p>生产发布与回滚恢复协议：
 * <ol>
 *   <li>生产 SOP 严禁将 V7/前序旧版实例与 V8 实例双写混跑；标准升级顺序为先执行幂等迁移 V8，再统一切流至 V8 实例；</li>
 *   <li>若发生应急回退至前序旧二进制（仅写 {@code aggregate_snapshot} 而跳过 {@code dashboard_*_fact}），
 *       旧版自身不受影响；随后再次升级回 V8 时，即便 {@code dashboard_rebuild_state(generation=1).ready=TRUE}，
 *       {@link #ensureReady(Connection, JdbcSnapshotMapper)} 仍会核验 {@code aggregate_version} 与
 *       {@code snapshot_updated_at_ms} 对齐性（含时钟回拨下的 {@code version} 递增检测），并在 {@code FOR UPDATE}
 *       锁保护下仅对缺失/陈旧行执行增量解码回填与孤儿行清理，零重写干净存量行；</li>
 *   <li>若运维误操作导致短暂新旧混跑，{@link JdbcDashboardProjection} 读前水位线守卫会实时熔断回退至权威快照计算，
 *       并令 {@link JdbcUnitOfWork} 失效本地就绪标记，于下一次就绪检查自动增量追平。</li>
 * </ol>
 */
public final class DashboardProjectionRebuild {
    public record Report(long repairedOrders, long repairedPayments, long repairedRefunds, long deletedOrphans) {
        public boolean clean() {
            return repairedOrders == 0 && repairedPayments == 0 && repairedRefunds == 0 && deletedOrphans == 0;
        }

        public long totalChanges() {
            return Math.addExact(
                    Math.addExact(repairedOrders, repairedPayments),
                    Math.addExact(repairedRefunds, deletedOrphans));
        }
    }

    private record DriftedSnapshotRow(
            String aggregateId,
            long version,
            long updatedAtMs,
            int schemaVersion,
            String payload) {}

    private static final int PAGE_SIZE = 200;

    static final String DRIFT_PROBE_SQL = "SELECT"
            + " EXISTS(SELECT 1 FROM aggregate_snapshot s"
            + "        LEFT JOIN dashboard_order_fact f ON f.order_id=s.aggregate_id"
            + "        WHERE s.aggregate_type='TradeOrder'"
            + "          AND (f.order_id IS NULL OR f.aggregate_version<>s.version"
            + "               OR f.snapshot_updated_at_ms<>s.updated_at_ms))"
            + " OR EXISTS(SELECT 1 FROM dashboard_order_fact f"
            + "           LEFT JOIN aggregate_snapshot s"
            + "             ON s.aggregate_type='TradeOrder' AND s.aggregate_id=f.order_id"
            + "           WHERE s.aggregate_id IS NULL)"
            + " OR EXISTS(SELECT 1 FROM aggregate_snapshot s"
            + "           LEFT JOIN dashboard_payment_fact f ON f.payment_id=s.aggregate_id"
            + "           WHERE s.aggregate_type='PaymentOrder'"
            + "             AND (f.payment_id IS NULL OR f.aggregate_version<>s.version"
            + "                  OR f.snapshot_updated_at_ms<>s.updated_at_ms))"
            + " OR EXISTS(SELECT 1 FROM dashboard_payment_fact f"
            + "           LEFT JOIN aggregate_snapshot s"
            + "             ON s.aggregate_type='PaymentOrder' AND s.aggregate_id=f.payment_id"
            + "           WHERE s.aggregate_id IS NULL)"
            + " OR EXISTS(SELECT 1 FROM aggregate_snapshot s"
            + "           LEFT JOIN dashboard_refund_fact f ON f.refund_id=s.aggregate_id"
            + "           WHERE s.aggregate_type='RefundOrder'"
            + "             AND (f.refund_id IS NULL OR f.aggregate_version<>s.version"
            + "                  OR f.snapshot_updated_at_ms<>s.updated_at_ms))"
            + " OR EXISTS(SELECT 1 FROM dashboard_refund_fact f"
            + "           LEFT JOIN aggregate_snapshot s"
            + "             ON s.aggregate_type='RefundOrder' AND s.aggregate_id=f.refund_id"
            + "           WHERE s.aggregate_id IS NULL)";

    private DashboardProjectionRebuild() {
    }

    public static Report verifyOrRepair(DataSource dataSource, boolean repair) throws SQLException {
        var codec = new RecordJsonCodec();
        return verifyOrRepair(dataSource, repair, codec, CatalogProjectionRebuild.migrationCipher(System.getenv()));
    }

    public static Report verifyOrRepair(
            DataSource dataSource,
            boolean repair,
            Codec codec,
            AggregateEnvelopeCipher cipher)
            throws SQLException {
        Objects.requireNonNull(dataSource, "dataSource");
        try (var connection = dataSource.getConnection()) {
            return verifyOrRepair(connection, repair, codec, cipher);
        }
    }

    public static Report verifyOrRepair(
            Connection connection,
            boolean repair,
            Codec codec,
            AggregateEnvelopeCipher cipher)
            throws SQLException {
        Objects.requireNonNull(connection, "connection");
        Objects.requireNonNull(codec, "codec");
        Objects.requireNonNull(cipher, "cipher");
        return verifyOrRepair(connection, new JdbcSnapshotMapper(codec, cipher), repair);
    }

    static Report verifyOrRepair(Connection connection, JdbcSnapshotMapper snapshots, boolean repair)
            throws SQLException {
        Report report = runRebuildTransaction(connection, snapshots, repair, false);
        return report == null ? new Report(0, 0, 0, 0) : report;
    }

    static boolean ensureReady(Connection connection, JdbcSnapshotMapper snapshots) throws SQLException {
        Boolean initialReady = queryReady(connection, false);
        if (initialReady == null) {
            return false;
        }
        if (initialReady) {
            Boolean drifted = hasAnyDrift(connection);
            if (drifted == null || !drifted) {
                return true;
            }
        }
        return runRebuildTransaction(connection, snapshots, true, true) != null;
    }

    private static Report runRebuildTransaction(
            Connection connection,
            JdbcSnapshotMapper snapshots,
            boolean repair,
            boolean skipIfCleanUnderLock)
            throws SQLException {
        int previousIsolation = connection.getTransactionIsolation();
        boolean previousAutoCommit = connection.getAutoCommit();
        boolean previousReadOnly = connection.isReadOnly();
        connection.setTransactionIsolation(
                repair ? Connection.TRANSACTION_READ_COMMITTED : Connection.TRANSACTION_REPEATABLE_READ);
        connection.setReadOnly(!repair);
        connection.setAutoCommit(false);
        boolean completed = false;
        try {
            Report report = repair
                    ? repairDriftedUnderLock(connection, snapshots, skipIfCleanUnderLock)
                    : measureAllDrift(connection);
            if (!repair || report == null) {
                connection.rollback();
            } else {
                connection.commit();
            }
            completed = true;
            return report;
        } catch (SQLException | RuntimeException | Error failure) {
            try {
                connection.rollback();
                completed = true;
            } catch (SQLException rollbackError) {
                failure.addSuppressed(rollbackError);
            }
            throw failure;
        } finally {
            if (!completed) {
                try {
                    connection.rollback();
                } catch (SQLException ignored) {
                }
            }
            try {
                connection.setAutoCommit(previousAutoCommit);
                connection.setReadOnly(previousReadOnly);
                connection.setTransactionIsolation(previousIsolation);
            } catch (SQLException ignored) {
            }
        }
    }

    private static Report measureAllDrift(Connection connection) throws SQLException {
        Boolean ready = queryReady(connection, false);
        if (ready == null) {
            return null;
        }
        long driftedOrders = countDriftedRows(connection, "TradeOrder", "dashboard_order_fact", "order_id");
        long driftedPayments = countDriftedRows(connection, "PaymentOrder", "dashboard_payment_fact", "payment_id");
        long driftedRefunds = countDriftedRows(connection, "RefundOrder", "dashboard_refund_fact", "refund_id");
        long orphanCount = countOrDeleteOrphans(connection, false);
        return new Report(driftedOrders, driftedPayments, driftedRefunds, orphanCount);
    }

    private static Report repairDriftedUnderLock(
            Connection connection,
            JdbcSnapshotMapper snapshots,
            boolean skipIfCleanUnderLock)
            throws SQLException {
        Boolean lockedReady = lockReadyRow(connection);
        if (lockedReady == null) {
            return null;
        }
        if (skipIfCleanUnderLock && lockedReady) {
            Boolean stillDrifted = hasAnyDrift(connection);
            if (stillDrifted == null || !stillDrifted) {
                return new Report(0, 0, 0, 0);
            }
        }
        Report report;
        try {
            long repairedOrders = repairDriftedType(
                    connection, snapshots, TradeOrder.class, "dashboard_order_fact", "order_id");
            long repairedPayments = repairDriftedType(
                    connection, snapshots, PaymentOrder.class, "dashboard_payment_fact", "payment_id");
            long repairedRefunds = repairDriftedType(
                    connection, snapshots, RefundOrder.class, "dashboard_refund_fact", "refund_id");
            long deletedOrphans = countOrDeleteOrphans(connection, true);
            report = new Report(repairedOrders, repairedPayments, repairedRefunds, deletedOrphans);
        } catch (SQLException sqlException) {
            if (sqlException.getErrorCode() != 1054) {
                throw sqlException;
            }
            // Pre-V8 synthetic test schema fallback when V8 columns do not exist.
            report = backfillLegacyV7IfPending(connection, snapshots, lockedReady);
        }
        try (var statement = connection.createStatement()) {
            statement.executeUpdate("UPDATE dashboard_rebuild_state SET ready=TRUE WHERE generation=1");
        }
        return report;
    }

    private static Boolean queryReady(Connection connection, boolean forUpdate) throws SQLException {
        try (var statement = connection.createStatement();
                var rows = statement.executeQuery("SELECT ready FROM dashboard_rebuild_state WHERE generation=1"
                        + (forUpdate ? " FOR UPDATE" : ""))) {
            if (rows == null) {
                return null;
            }
            if (!rows.next()) {
                return Boolean.FALSE;
            }
            return rows.getBoolean(1);
        } catch (SQLException sqlException) {
            if (sqlException.getErrorCode() == 1146) {
                return null;
            }
            throw sqlException;
        }
    }

    private static Boolean lockReadyRow(Connection connection) throws SQLException {
        try (var statement = connection.createStatement();
                var rows = statement.executeQuery(
                        "SELECT ready FROM dashboard_rebuild_state WHERE generation=1 FOR UPDATE")) {
            if (rows == null) {
                return null;
            }
            if (rows.next()) {
                return rows.getBoolean(1);
            }
        } catch (SQLException sqlException) {
            if (sqlException.getErrorCode() == 1146) {
                return null;
            }
            throw sqlException;
        }
        try (var statement = connection.createStatement()) {
            statement.executeUpdate(
                    "INSERT INTO dashboard_rebuild_state(generation,ready) VALUES(1,FALSE)"
                            + " ON DUPLICATE KEY UPDATE generation=1");
        }
        return queryReady(connection, true);
    }

    private static Boolean hasAnyDrift(Connection connection) throws SQLException {
        try (var statement = connection.createStatement();
                var rows = statement.executeQuery(DRIFT_PROBE_SQL)) {
            if (rows == null || !rows.next()) {
                return null;
            }
            return rows.getBoolean(1);
        } catch (SQLException sqlException) {
            if (sqlException.getErrorCode() == 1054 || sqlException.getErrorCode() == 1146) {
                return null;
            }
            throw sqlException;
        }
    }

    private static long countDriftedRows(
            Connection connection,
            String aggregateType,
            String factTable,
            String factIdColumn)
            throws SQLException {
        String sql = "SELECT COUNT(*) FROM aggregate_snapshot s"
                + " LEFT JOIN " + factTable + " f ON f." + factIdColumn + "=s.aggregate_id"
                + " WHERE s.aggregate_type=?"
                + " AND (f." + factIdColumn + " IS NULL OR f.aggregate_version<>s.version"
                + "      OR f.snapshot_updated_at_ms<>s.updated_at_ms)";
        try (var statement = connection.prepareStatement(sql)) {
            statement.setString(1, aggregateType);
            try (var rows = statement.executeQuery()) {
                return rows != null && rows.next() ? rows.getLong(1) : 0L;
            }
        }
    }

    private static <T extends Aggregate> long repairDriftedType(
            Connection connection,
            JdbcSnapshotMapper snapshots,
            Class<T> type,
            String factTable,
            String factIdColumn)
            throws SQLException {
        String typeName = AggregateTypes.name(type);
        String afterId = null;
        long repaired = 0L;
        while (true) {
            List<DriftedSnapshotRow> batch = loadDriftedBatch(
                    connection, typeName, factTable, factIdColumn, afterId);
            if (batch.isEmpty()) {
                break;
            }
            for (DriftedSnapshotRow row : batch) {
                JdbcSnapshotMapper.verifySchemaVersion(row.schemaVersion());
                T aggregate = snapshots.decode(type, typeName, row.aggregateId(), row.payload());
                JdbcDashboardProjection.sync(connection, aggregate, row.version(), row.updatedAtMs());
                repaired++;
            }
            if (batch.size() < PAGE_SIZE) {
                break;
            }
            afterId = batch.get(batch.size() - 1).aggregateId();
        }
        return repaired;
    }

    private static List<DriftedSnapshotRow> loadDriftedBatch(
            Connection connection,
            String aggregateType,
            String factTable,
            String factIdColumn,
            String afterId)
            throws SQLException {
        String sql = "SELECT s.aggregate_id,s.version,s.updated_at_ms,s.payload_schema_version,s.payload"
                + " FROM aggregate_snapshot s"
                + " LEFT JOIN " + factTable + " f ON f." + factIdColumn + "=s.aggregate_id"
                + " WHERE s.aggregate_type=?"
                + (afterId == null ? "" : " AND s.aggregate_id>?")
                + " AND (f." + factIdColumn + " IS NULL OR f.aggregate_version<>s.version"
                + "      OR f.snapshot_updated_at_ms<>s.updated_at_ms)"
                + " ORDER BY s.aggregate_id ASC LIMIT " + PAGE_SIZE;
        try (var statement = connection.prepareStatement(sql)) {
            int parameterIndex = 1;
            statement.setString(parameterIndex++, aggregateType);
            if (afterId != null) {
                statement.setString(parameterIndex, afterId);
            }
            try (var rows = statement.executeQuery()) {
                var batch = new ArrayList<DriftedSnapshotRow>();
                if (rows == null) {
                    return batch;
                }
                while (rows.next()) {
                    batch.add(new DriftedSnapshotRow(
                            rows.getString(1),
                            rows.getLong(2),
                            rows.getLong(3),
                            rows.getInt(4),
                            rows.getString(5)));
                }
                return batch;
            }
        }
    }

    private static long countOrDeleteOrphans(Connection connection, boolean delete) throws SQLException {
        long total = 0L;
        total = Math.addExact(total, orphanAction(
                connection, "TradeOrder", "dashboard_order_fact", "order_id", delete));
        total = Math.addExact(total, orphanAction(
                connection, "PaymentOrder", "dashboard_payment_fact", "payment_id", delete));
        total = Math.addExact(total, orphanAction(
                connection, "RefundOrder", "dashboard_refund_fact", "refund_id", delete));
        return total;
    }

    private static long orphanAction(
            Connection connection,
            String aggregateType,
            String factTable,
            String factIdColumn,
            boolean delete)
            throws SQLException {
        String joinClause = " FROM " + factTable + " f LEFT JOIN aggregate_snapshot s"
                + " ON s.aggregate_type='" + aggregateType + "' AND s.aggregate_id=f." + factIdColumn
                + " WHERE s.aggregate_id IS NULL";
        if (!delete) {
            try (var statement = connection.createStatement();
                    var rows = statement.executeQuery("SELECT COUNT(*)" + joinClause)) {
                return rows != null && rows.next() ? rows.getLong(1) : 0L;
            }
        }
        try (var statement = connection.createStatement()) {
            return statement.executeUpdate("DELETE f" + joinClause);
        }
    }

    private static Report backfillLegacyV7IfPending(
            Connection connection,
            JdbcSnapshotMapper snapshots,
            boolean alreadyReady)
            throws SQLException {
        if (alreadyReady) {
            return new Report(0, 0, 0, 0);
        }
        var reader = new JdbcQueries(connection, snapshots);
        long orders = backfillTypeLegacyV7(connection, reader, TradeOrder.class);
        long payments = backfillTypeLegacyV7(connection, reader, PaymentOrder.class);
        long refunds = backfillTypeLegacyV7(connection, reader, RefundOrder.class);
        return new Report(orders, payments, refunds, 0L);
    }

    private static <T extends Aggregate> long backfillTypeLegacyV7(
            Connection connection,
            JdbcQueries reader,
            Class<T> type)
            throws SQLException {
        String cursor = null;
        long synced = 0L;
        do {
            var page = reader.query(type, new Repository.Query(null, null, null, cursor, PAGE_SIZE));
            for (var item : page) {
                JdbcDashboardProjection.sync(connection, item);
                synced++;
            }
            cursor = page.size() == PAGE_SIZE ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return synced;
    }
}
