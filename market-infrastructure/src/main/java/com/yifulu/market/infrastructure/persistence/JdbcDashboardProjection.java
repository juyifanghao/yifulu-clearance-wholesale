package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository.DailyPaidTotal;
import com.yifulu.market.domain.shared.ReadRepository.TradeDashboardSummary;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * 经营看板无 PII 财务与订单轻量事实投影（V7/V8 版本与快照水位线一致性守护）。
 *
 * <p>严格遵循四条护栏：
 * <ol>
 *   <li>单聚合自包含派生：写路径零额外 DB 回读，同事务同步写入权威 {@code aggregate_version} 与 {@code snapshot_updated_at_ms}；</li>
 *   <li>零 PII 明文列：仅落 ID、状态、金额（分）、版本号、时间戳与北京日历日；</li>
 *   <li>混跑水位线实时熔断：读前利用 V4/V8 覆盖索引比对 {@code COUNT(*)} 与 {@code MAX(updated_at_ms)}（零 LOB 读取），
 *       一旦发现旧版实例越过投影直写快照或存量 {@code aggregate_version < 0}，立即回退至权威快照扫描并触发后台增量自愈；</li>
 *   <li>旧库安全降级：若 V7/V8 投影表或版本列不存在，自动平滑降级，绝不中断快照读写。</li>
 * </ol>
 */
final class JdbcDashboardProjection {
    static final ZoneId REPORT_ZONE = ZoneId.of("Asia/Shanghai");
    private static final int ER_NO_SUCH_TABLE = 1146;
    private static final int ER_BAD_FIELD_ERROR = 1054;
    private static final int ER_KEY_DOES_NOT_EXIST = 1176;
    private static final Runnable NOOP = () -> {
    };

    static final String CONSISTENCY_WATERMARK_SQL = buildConsistencyWatermarkSql(true);
    private static final String CONSISTENCY_WATERMARK_LEGACY_SQL = buildConsistencyWatermarkSql(false);

    @FunctionalInterface
    private interface SqlSupplier<T> {
        T get() throws SQLException;
    }

    private static String buildConsistencyWatermarkSql(boolean forceIndexes) {
        String snapIdx = forceIndexes ? " FORCE INDEX (ix_type_updated)" : "";
        String ordFactIdx = forceIndexes ? " FORCE INDEX (ix_dash_order_watermark)" : "";
        String payFactIdx = forceIndexes ? " FORCE INDEX (ix_dash_pay_watermark)" : "";
        String refFactIdx = forceIndexes ? " FORCE INDEX (ix_dash_ref_watermark)" : "";
        return "SELECT"
                + " (SELECT ready FROM dashboard_rebuild_state WHERE generation=1),"
                + " s_ord.cnt, s_ord.max_ts, f_ord.cnt, f_ord.max_ts, f_ord.min_ver,"
                + " s_pay.cnt, s_pay.max_ts, f_pay.cnt, f_pay.max_ts, f_pay.min_ver,"
                + " s_ref.cnt, s_ref.max_ts, f_ref.cnt, f_ref.max_ts, f_ref.min_ver"
                + " FROM"
                + " (SELECT COUNT(*) AS cnt, COALESCE(MAX(updated_at_ms),-1) AS max_ts"
                + "  FROM aggregate_snapshot" + snapIdx + " WHERE aggregate_type='TradeOrder') s_ord,"
                + " (SELECT COUNT(*) AS cnt, COALESCE(MAX(snapshot_updated_at_ms),-1) AS max_ts,"
                + "         COALESCE(MIN(aggregate_version),0) AS min_ver"
                + "  FROM dashboard_order_fact" + ordFactIdx + ") f_ord,"
                + " (SELECT COUNT(*) AS cnt, COALESCE(MAX(updated_at_ms),-1) AS max_ts"
                + "  FROM aggregate_snapshot" + snapIdx + " WHERE aggregate_type='PaymentOrder') s_pay,"
                + " (SELECT COUNT(*) AS cnt, COALESCE(MAX(snapshot_updated_at_ms),-1) AS max_ts,"
                + "         COALESCE(MIN(aggregate_version),0) AS min_ver"
                + "  FROM dashboard_payment_fact" + payFactIdx + ") f_pay,"
                + " (SELECT COUNT(*) AS cnt, COALESCE(MAX(updated_at_ms),-1) AS max_ts"
                + "  FROM aggregate_snapshot" + snapIdx + " WHERE aggregate_type='RefundOrder') s_ref,"
                + " (SELECT COUNT(*) AS cnt, COALESCE(MAX(snapshot_updated_at_ms),-1) AS max_ts,"
                + "         COALESCE(MIN(aggregate_version),0) AS min_ver"
                + "  FROM dashboard_refund_fact" + refFactIdx + ") f_ref";
    }

    private JdbcDashboardProjection() {
    }

    static void sync(Connection connection, Aggregate aggregate) throws SQLException {
        sync(connection, aggregate, aggregate.version(), System.currentTimeMillis());
    }

    static void sync(Connection connection, Aggregate aggregate, long snapshotUpdatedAtMs) throws SQLException {
        sync(connection, aggregate, aggregate.version(), snapshotUpdatedAtMs);
    }

    static void sync(Connection connection, Aggregate aggregate, long aggregateVersion, long snapshotUpdatedAtMs)
            throws SQLException {
        try {
            if (aggregate instanceof TradeOrder order) {
                upsertOrder(connection, order, aggregateVersion, snapshotUpdatedAtMs);
            } else if (aggregate instanceof PaymentOrder payment) {
                upsertPayment(connection, payment, aggregateVersion, snapshotUpdatedAtMs);
            } else if (aggregate instanceof RefundOrder refund) {
                upsertRefund(connection, refund, aggregateVersion, snapshotUpdatedAtMs);
            }
        } catch (SQLException sqlException) {
            if (sqlException.getErrorCode() == 1146) {
                return;
            }
            // Allow synthetic V7-only fixtures without V8 columns to continue syncing legacy columns cleanly.
            if (sqlException.getErrorCode() == 1054) {
                syncLegacyV7(connection, aggregate);
                return;
            }
            throw sqlException;
        }
    }

    private static void syncLegacyV7(Connection connection, Aggregate aggregate) throws SQLException {
        try {
            if (aggregate instanceof TradeOrder order) {
                upsertOrderLegacyV7(connection, order);
            } else if (aggregate instanceof PaymentOrder payment) {
                upsertPaymentLegacyV7(connection, payment);
            } else if (aggregate instanceof RefundOrder refund) {
                upsertRefundLegacyV7(connection, refund);
            }
        } catch (SQLException sqlException) {
            if (sqlException.getErrorCode() == 1146) {
                return;
            }
            throw sqlException;
        }
    }

    static void upsertOrder(
            Connection connection,
            TradeOrder order,
            long aggregateVersion,
            long snapshotUpdatedAtMs)
            throws SQLException {
        boolean pendingShipment = isPendingShipment(order);
        String sql = "INSERT INTO dashboard_order_fact"
                + "(order_id,merchant_id,order_state,payment_state,created_at_ms,pending_shipment,"
                + "aggregate_version,snapshot_updated_at_ms)"
                + " VALUES(?,?,?,?,?,?,?,?)"
                + " ON DUPLICATE KEY UPDATE"
                + " merchant_id=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(merchant_id),merchant_id),"
                + " order_state=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(order_state),order_state),"
                + " payment_state=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(payment_state),payment_state),"
                + " created_at_ms=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(created_at_ms),created_at_ms),"
                + " pending_shipment=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(pending_shipment),pending_shipment),"
                + " snapshot_updated_at_ms=IF(VALUES(aggregate_version)>=aggregate_version,"
                + "VALUES(snapshot_updated_at_ms),snapshot_updated_at_ms),"
                + " aggregate_version=IF(VALUES(aggregate_version)>=aggregate_version,"
                + "VALUES(aggregate_version),aggregate_version)";
        try (var statement = connection.prepareStatement(sql)) {
            statement.setString(1, order.id());
            statement.setString(2, order.merchantId());
            statement.setString(3, order.state());
            statement.setString(4, order.paymentState());
            statement.setLong(5, order.createdAt().toEpochMilli());
            statement.setInt(6, pendingShipment ? 1 : 0);
            statement.setLong(7, aggregateVersion);
            statement.setLong(8, snapshotUpdatedAtMs);
            statement.executeUpdate();
        }
    }

    private static void upsertOrderLegacyV7(Connection connection, TradeOrder order) throws SQLException {
        boolean pendingShipment = isPendingShipment(order);
        String sql = "INSERT INTO dashboard_order_fact"
                + "(order_id,merchant_id,order_state,payment_state,created_at_ms,pending_shipment)"
                + " VALUES(?,?,?,?,?,?)"
                + " ON DUPLICATE KEY UPDATE merchant_id=VALUES(merchant_id),order_state=VALUES(order_state),"
                + "payment_state=VALUES(payment_state),created_at_ms=VALUES(created_at_ms),"
                + "pending_shipment=VALUES(pending_shipment)";
        try (var statement = connection.prepareStatement(sql)) {
            statement.setString(1, order.id());
            statement.setString(2, order.merchantId());
            statement.setString(3, order.state());
            statement.setString(4, order.paymentState());
            statement.setLong(5, order.createdAt().toEpochMilli());
            statement.setInt(6, pendingShipment ? 1 : 0);
            statement.executeUpdate();
        }
    }

    private static boolean isPendingShipment(TradeOrder order) {
        return "ACTIVE".equals(order.state())
                && order.refundBudget().held() == 0
                && order.lines().stream().anyMatch(line -> line.fulfillmentMode() == FulfillmentMode.COMPANY_WAREHOUSE
                        && order.shippableQuantity(line.lineId()) > 0);
    }

    static void upsertPayment(
            Connection connection,
            PaymentOrder payment,
            long aggregateVersion,
            long snapshotUpdatedAtMs)
            throws SQLException {
        Instant paidAt = payment.paidAt();
        String paidDay = paidAt == null ? "" : paidAt.atZone(REPORT_ZONE).toLocalDate().toString();
        String sql = "INSERT INTO dashboard_payment_fact"
                + "(payment_id,order_id,merchant_id,payment_state,amount_cents,paid_at_ms,paid_day,"
                + "aggregate_version,snapshot_updated_at_ms)"
                + " VALUES(?,?,?,?,?,?,?,?,?)"
                + " ON DUPLICATE KEY UPDATE"
                + " order_id=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(order_id),order_id),"
                + " merchant_id=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(merchant_id),merchant_id),"
                + " payment_state=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(payment_state),payment_state),"
                + " amount_cents=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(amount_cents),amount_cents),"
                + " paid_at_ms=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(paid_at_ms),paid_at_ms),"
                + " paid_day=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(paid_day),paid_day),"
                + " snapshot_updated_at_ms=IF(VALUES(aggregate_version)>=aggregate_version,"
                + "VALUES(snapshot_updated_at_ms),snapshot_updated_at_ms),"
                + " aggregate_version=IF(VALUES(aggregate_version)>=aggregate_version,"
                + "VALUES(aggregate_version),aggregate_version)";
        try (var statement = connection.prepareStatement(sql)) {
            statement.setString(1, payment.id());
            statement.setString(2, payment.orderId());
            statement.setString(3, payment.merchantId());
            statement.setString(4, payment.state());
            statement.setLong(5, payment.amountCents());
            if (paidAt == null) {
                statement.setNull(6, Types.BIGINT);
            } else {
                statement.setLong(6, paidAt.toEpochMilli());
            }
            statement.setString(7, paidDay);
            statement.setLong(8, aggregateVersion);
            statement.setLong(9, snapshotUpdatedAtMs);
            statement.executeUpdate();
        }
    }

    private static void upsertPaymentLegacyV7(Connection connection, PaymentOrder payment) throws SQLException {
        Instant paidAt = payment.paidAt();
        String paidDay = paidAt == null ? "" : paidAt.atZone(REPORT_ZONE).toLocalDate().toString();
        String sql = "INSERT INTO dashboard_payment_fact"
                + "(payment_id,order_id,merchant_id,payment_state,amount_cents,paid_at_ms,paid_day)"
                + " VALUES(?,?,?,?,?,?,?)"
                + " ON DUPLICATE KEY UPDATE order_id=VALUES(order_id),merchant_id=VALUES(merchant_id),"
                + "payment_state=VALUES(payment_state),amount_cents=VALUES(amount_cents),"
                + "paid_at_ms=VALUES(paid_at_ms),paid_day=VALUES(paid_day)";
        try (var statement = connection.prepareStatement(sql)) {
            statement.setString(1, payment.id());
            statement.setString(2, payment.orderId());
            statement.setString(3, payment.merchantId());
            statement.setString(4, payment.state());
            statement.setLong(5, payment.amountCents());
            if (paidAt == null) {
                statement.setNull(6, Types.BIGINT);
            } else {
                statement.setLong(6, paidAt.toEpochMilli());
            }
            statement.setString(7, paidDay);
            statement.executeUpdate();
        }
    }

    static void upsertRefund(
            Connection connection,
            RefundOrder refund,
            long aggregateVersion,
            long snapshotUpdatedAtMs)
            throws SQLException {
        Instant effective = refund.providerRefundedAt() != null
                ? refund.providerRefundedAt()
                : refund.confirmedAt();
        String sql = "INSERT INTO dashboard_refund_fact"
                + "(refund_id,order_id,merchant_id,refund_state,amount_cents,effective_at_ms,"
                + "aggregate_version,snapshot_updated_at_ms)"
                + " VALUES(?,?,?,?,?,?,?,?)"
                + " ON DUPLICATE KEY UPDATE"
                + " order_id=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(order_id),order_id),"
                + " merchant_id=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(merchant_id),merchant_id),"
                + " refund_state=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(refund_state),refund_state),"
                + " amount_cents=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(amount_cents),amount_cents),"
                + " effective_at_ms=IF(VALUES(aggregate_version)>=aggregate_version,VALUES(effective_at_ms),effective_at_ms),"
                + " snapshot_updated_at_ms=IF(VALUES(aggregate_version)>=aggregate_version,"
                + "VALUES(snapshot_updated_at_ms),snapshot_updated_at_ms),"
                + " aggregate_version=IF(VALUES(aggregate_version)>=aggregate_version,"
                + "VALUES(aggregate_version),aggregate_version)";
        try (var statement = connection.prepareStatement(sql)) {
            statement.setString(1, refund.id());
            statement.setString(2, refund.orderId());
            statement.setString(3, refund.merchantId());
            statement.setString(4, refund.state());
            statement.setLong(5, refund.amountCents());
            if (effective == null) {
                statement.setNull(6, Types.BIGINT);
            } else {
                statement.setLong(6, effective.toEpochMilli());
            }
            statement.setLong(7, aggregateVersion);
            statement.setLong(8, snapshotUpdatedAtMs);
            statement.executeUpdate();
        }
    }

    private static void upsertRefundLegacyV7(Connection connection, RefundOrder refund) throws SQLException {
        Instant effective = refund.providerRefundedAt() != null
                ? refund.providerRefundedAt()
                : refund.confirmedAt();
        String sql = "INSERT INTO dashboard_refund_fact"
                + "(refund_id,order_id,merchant_id,refund_state,amount_cents,effective_at_ms)"
                + " VALUES(?,?,?,?,?,?)"
                + " ON DUPLICATE KEY UPDATE order_id=VALUES(order_id),merchant_id=VALUES(merchant_id),"
                + "refund_state=VALUES(refund_state),amount_cents=VALUES(amount_cents),"
                + "effective_at_ms=VALUES(effective_at_ms)";
        try (var statement = connection.prepareStatement(sql)) {
            statement.setString(1, refund.id());
            statement.setString(2, refund.orderId());
            statement.setString(3, refund.merchantId());
            statement.setString(4, refund.state());
            statement.setLong(5, refund.amountCents());
            if (effective == null) {
                statement.setNull(6, Types.BIGINT);
            } else {
                statement.setLong(6, effective.toEpochMilli());
            }
            statement.executeUpdate();
        }
    }

    static Optional<TradeDashboardSummary> summarize(
            Connection connection,
            String merchantId,
            Instant windowStart,
            Instant windowEnd,
            boolean includeOrders,
            boolean includePendingShipments,
            boolean includeFinance)
            throws SQLException {
        return summarize(
                connection,
                merchantId,
                windowStart,
                windowEnd,
                includeOrders,
                includePendingShipments,
                includeFinance,
                NOOP);
    }

    static Optional<TradeDashboardSummary> summarize(
            Connection connection,
            String merchantId,
            Instant windowStart,
            Instant windowEnd,
            boolean includeOrders,
            boolean includePendingShipments,
            boolean includeFinance,
            Runnable onDriftWhenMarkedReady)
            throws SQLException {
        if (!isConsistentAndReady(connection, onDriftWhenMarkedReady)) {
            return Optional.empty();
        }
        long startMs = windowStart.toEpochMilli();
        long endMs = windowEnd.toEpochMilli();

        long ordersCreated = 0L;
        var ordersByState = new TreeMap<String, Long>();
        long pendingShipments = 0L;

        if (includeOrders) {
            ordersCreated = queryOrdersCreated(connection, merchantId, startMs, endMs);
            queryOrderStates(connection, merchantId, ordersByState);
        }
        if (includePendingShipments) {
            pendingShipments = queryPendingShipments(connection, merchantId);
        }

        long paidOrders = 0L;
        long paidGmvCents = 0L;
        long confirmedPaymentCents = 0L;
        var paidByDay = new TreeMap<String, DailyPaidTotal>();
        long refundedCents = 0L;
        long netPaidCents = 0L;

        if (includeFinance) {
            confirmedPaymentCents = queryConfirmedPayments(connection, merchantId, startMs, endMs);
            var paidTotals = queryAcceptedPaymentsByDay(connection, merchantId, startMs, endMs, paidByDay);
            paidOrders = paidTotals[0];
            paidGmvCents = paidTotals[1];
            var refundTotals = querySucceededRefunds(connection, merchantId, startMs, endMs);
            refundedCents = refundTotals[0];
            long acceptedRefundedCents = refundTotals[1];
            netPaidCents = Math.subtractExact(paidGmvCents, acceptedRefundedCents);
        }

        return Optional.of(new TradeDashboardSummary(
                ordersCreated,
                Map.copyOf(ordersByState),
                pendingShipments,
                paidOrders,
                paidGmvCents,
                confirmedPaymentCents,
                Map.copyOf(paidByDay),
                refundedCents,
                netPaidCents));
    }

    static boolean isConsistentAndReady(Connection connection) throws SQLException {
        return isConsistentAndReady(connection, NOOP);
    }

    static boolean isConsistentAndReady(Connection connection, Runnable onDriftWhenMarkedReady) throws SQLException {
        try {
            return withIndexFallback(
                    () -> evaluateWatermark(connection, CONSISTENCY_WATERMARK_SQL, onDriftWhenMarkedReady),
                    () -> evaluateWatermark(connection, CONSISTENCY_WATERMARK_LEGACY_SQL, onDriftWhenMarkedReady));
        } catch (SQLException sqlException) {
            if (sqlException.getErrorCode() == ER_NO_SUCH_TABLE
                    || sqlException.getErrorCode() == ER_BAD_FIELD_ERROR) {
                return false;
            }
            throw sqlException;
        }
    }

    private static boolean evaluateWatermark(
            Connection connection,
            String watermarkSql,
            Runnable onDriftWhenMarkedReady)
            throws SQLException {
        try (var statement = connection.createStatement();
                var rows = statement.executeQuery(watermarkSql)) {
            if (rows == null || !rows.next()) {
                return false;
            }
            boolean ready = rows.getBoolean(1);
            if (rows.wasNull() || !ready) {
                return false;
            }
            boolean ordersConsistent = watermarkMatches(rows, 2);
            boolean paymentsConsistent = watermarkMatches(rows, 7);
            boolean refundsConsistent = watermarkMatches(rows, 12);
            if (!ordersConsistent || !paymentsConsistent || !refundsConsistent) {
                onDriftWhenMarkedReady.run();
                return false;
            }
            return true;
        }
    }

    private static boolean watermarkMatches(ResultSet rows, int baseColumn) throws SQLException {
        long snapshotCount = rows.getLong(baseColumn);
        long snapshotMaxUpdatedAtMs = rows.getLong(baseColumn + 1);
        long factCount = rows.getLong(baseColumn + 2);
        long factMaxUpdatedAtMs = rows.getLong(baseColumn + 3);
        long factMinVersion = rows.getLong(baseColumn + 4);
        return snapshotCount == factCount
                && snapshotMaxUpdatedAtMs == factMaxUpdatedAtMs
                && factMinVersion >= 0L;
    }

    private static long queryOrdersCreated(Connection connection, String merchantId, long startMs, long endMs)
            throws SQLException {
        String sql = merchantId == null
                ? "SELECT COUNT(*) FROM dashboard_order_fact WHERE created_at_ms BETWEEN ? AND ?"
                : "SELECT COUNT(*) FROM dashboard_order_fact WHERE merchant_id=? AND created_at_ms BETWEEN ? AND ?";
        try (var statement = connection.prepareStatement(sql)) {
            int parameterIndex = 1;
            if (merchantId != null) {
                statement.setString(parameterIndex++, merchantId);
            }
            statement.setLong(parameterIndex++, startMs);
            statement.setLong(parameterIndex, endMs);
            try (var rows = statement.executeQuery()) {
                return rows.next() ? rows.getLong(1) : 0L;
            }
        }
    }

    private static void queryOrderStates(Connection connection, String merchantId, Map<String, Long> target)
            throws SQLException {
        withIndexFallback(
                () -> {
                    executeOrderStates(connection, merchantId, target, true);
                    return null;
                },
                () -> {
                    target.clear();
                    executeOrderStates(connection, merchantId, target, false);
                    return null;
                });
    }

    private static void executeOrderStates(
            Connection connection,
            String merchantId,
            Map<String, Long> target,
            boolean forceIndex)
            throws SQLException {
        String platformHint = forceIndex ? " FORCE INDEX (ix_dash_order_state_ship)" : "";
        String sql = merchantId == null
                ? "SELECT order_state,COUNT(*) FROM dashboard_order_fact" + platformHint + " GROUP BY order_state"
                : "SELECT order_state,COUNT(*) FROM dashboard_order_fact WHERE merchant_id=? GROUP BY order_state";
        try (var statement = connection.prepareStatement(sql)) {
            if (merchantId != null) {
                statement.setString(1, merchantId);
            }
            try (var rows = statement.executeQuery()) {
                while (rows.next()) {
                    target.put(rows.getString(1), rows.getLong(2));
                }
            }
        }
    }

    private static long queryPendingShipments(Connection connection, String merchantId) throws SQLException {
        String sql = merchantId == null
                ? "SELECT COUNT(*) FROM dashboard_order_fact WHERE order_state='ACTIVE' AND pending_shipment=1"
                : "SELECT COUNT(*) FROM dashboard_order_fact WHERE merchant_id=? AND order_state='ACTIVE' AND pending_shipment=1";
        try (var statement = connection.prepareStatement(sql)) {
            if (merchantId != null) {
                statement.setString(1, merchantId);
            }
            try (var rows = statement.executeQuery()) {
                return rows.next() ? rows.getLong(1) : 0L;
            }
        }
    }

    private static long queryConfirmedPayments(Connection connection, String merchantId, long startMs, long endMs)
            throws SQLException {
        return withIndexFallback(
                () -> executeConfirmedPayments(connection, merchantId, startMs, endMs, true),
                () -> executeConfirmedPayments(connection, merchantId, startMs, endMs, false));
    }

    private static long executeConfirmedPayments(
            Connection connection,
            String merchantId,
            long startMs,
            long endMs,
            boolean forceIndex)
            throws SQLException {
        String indexHint = forceIndex
                ? (merchantId == null
                        ? " FORCE INDEX (ix_dash_pay_state_paid_cov)"
                        : " FORCE INDEX (ix_dash_pay_merch_state_paid_cov)")
                : "";
        String sql = merchantId == null
                ? "SELECT COALESCE(SUM(amount_cents),0) FROM dashboard_payment_fact" + indexHint
                        + " WHERE payment_state='SUCCEEDED' AND paid_at_ms BETWEEN ? AND ?"
                : "SELECT COALESCE(SUM(amount_cents),0) FROM dashboard_payment_fact" + indexHint
                        + " WHERE merchant_id=? AND payment_state='SUCCEEDED' AND paid_at_ms BETWEEN ? AND ?";
        try (var statement = connection.prepareStatement(sql)) {
            int parameterIndex = 1;
            if (merchantId != null) {
                statement.setString(parameterIndex++, merchantId);
            }
            statement.setLong(parameterIndex++, startMs);
            statement.setLong(parameterIndex, endMs);
            try (var rows = statement.executeQuery()) {
                return rows.next() ? exactLong(rows.getBigDecimal(1)) : 0L;
            }
        }
    }

    private static long[] queryAcceptedPaymentsByDay(
            Connection connection,
            String merchantId,
            long startMs,
            long endMs,
            Map<String, DailyPaidTotal> paidByDay)
            throws SQLException {
        return withIndexFallback(
                () -> executeAcceptedPaymentsByDay(connection, merchantId, startMs, endMs, paidByDay, true),
                () -> {
                    paidByDay.clear();
                    return executeAcceptedPaymentsByDay(connection, merchantId, startMs, endMs, paidByDay, false);
                });
    }

    static String buildAcceptedPaymentsByDaySql(boolean byMerchant, boolean forceIndex) {
        String payHint = forceIndex
                ? (byMerchant
                        ? " FORCE INDEX (ix_dash_pay_merch_state_paid_cov)"
                        : " FORCE INDEX (ix_dash_pay_state_paid_cov)")
                : "";
        String orderJoinHint = forceIndex ? " FORCE INDEX (ix_dash_order_paid_join)" : "";
        // STRAIGHT_JOIN locks driving order p -> o so stale InnoDB stats cannot invert o -> p
        // against a forced payment index whose prefix lacks order_id (O(N*M) scan regression).
        return byMerchant
                ? "SELECT p.paid_day,COUNT(*),COALESCE(SUM(p.amount_cents),0)"
                        + " FROM dashboard_payment_fact p" + payHint
                        + " STRAIGHT_JOIN dashboard_order_fact o" + orderJoinHint
                        + " ON o.order_id=p.order_id AND o.merchant_id=p.merchant_id AND o.payment_state='PAID'"
                        + " WHERE p.merchant_id=? AND p.payment_state='SUCCEEDED' AND p.paid_at_ms BETWEEN ? AND ?"
                        + " GROUP BY p.paid_day ORDER BY p.paid_day"
                : "SELECT p.paid_day,COUNT(*),COALESCE(SUM(p.amount_cents),0)"
                        + " FROM dashboard_payment_fact p" + payHint
                        + " STRAIGHT_JOIN dashboard_order_fact o" + orderJoinHint
                        + " ON o.order_id=p.order_id AND o.merchant_id=p.merchant_id AND o.payment_state='PAID'"
                        + " WHERE p.payment_state='SUCCEEDED' AND p.paid_at_ms BETWEEN ? AND ?"
                        + " GROUP BY p.paid_day ORDER BY p.paid_day";
    }

    private static long[] executeAcceptedPaymentsByDay(
            Connection connection,
            String merchantId,
            long startMs,
            long endMs,
            Map<String, DailyPaidTotal> paidByDay,
            boolean forceIndex)
            throws SQLException {
        String sql = buildAcceptedPaymentsByDaySql(merchantId != null, forceIndex);
        long totalCount = 0L;
        long totalAmount = 0L;
        try (var statement = connection.prepareStatement(sql)) {
            int parameterIndex = 1;
            if (merchantId != null) {
                statement.setString(parameterIndex++, merchantId);
            }
            statement.setLong(parameterIndex++, startMs);
            statement.setLong(parameterIndex, endMs);
            try (var rows = statement.executeQuery()) {
                while (rows.next()) {
                    String day = rows.getString(1);
                    long dayCount = rows.getLong(2);
                    long dayAmount = exactLong(rows.getBigDecimal(3));
                    paidByDay.put(day, new DailyPaidTotal(dayCount, dayAmount));
                    totalCount = Math.addExact(totalCount, dayCount);
                    totalAmount = Math.addExact(totalAmount, dayAmount);
                }
            }
        }
        return new long[]{totalCount, totalAmount};
    }

    private static long[] querySucceededRefunds(Connection connection, String merchantId, long startMs, long endMs)
            throws SQLException {
        return withIndexFallback(
                () -> executeSucceededRefunds(connection, merchantId, startMs, endMs, true),
                () -> executeSucceededRefunds(connection, merchantId, startMs, endMs, false));
    }

    private static long[] executeSucceededRefunds(
            Connection connection,
            String merchantId,
            long startMs,
            long endMs,
            boolean forceIndex)
            throws SQLException {
        String refundHint = forceIndex
                ? (merchantId == null
                        ? " FORCE INDEX (ix_dash_ref_state_time_cov)"
                        : " FORCE INDEX (ix_dash_ref_merch_state_time_cov)")
                : "";
        String orderJoinHint = forceIndex ? " FORCE INDEX (ix_dash_order_paid_join)" : "";
        String sql = merchantId == null
                ? "SELECT COALESCE(SUM(r.amount_cents),0),"
                        + " COALESCE(SUM(CASE WHEN o.order_id IS NOT NULL THEN r.amount_cents ELSE 0 END),0)"
                        + " FROM dashboard_refund_fact r" + refundHint
                        + " LEFT JOIN dashboard_order_fact o" + orderJoinHint
                        + " ON o.order_id=r.order_id AND o.merchant_id=r.merchant_id AND o.payment_state='PAID'"
                        + " WHERE r.refund_state='SUCCEEDED' AND r.effective_at_ms BETWEEN ? AND ?"
                : "SELECT COALESCE(SUM(r.amount_cents),0),"
                        + " COALESCE(SUM(CASE WHEN o.order_id IS NOT NULL THEN r.amount_cents ELSE 0 END),0)"
                        + " FROM dashboard_refund_fact r" + refundHint
                        + " LEFT JOIN dashboard_order_fact o" + orderJoinHint
                        + " ON o.order_id=r.order_id AND o.merchant_id=r.merchant_id AND o.payment_state='PAID'"
                        + " WHERE r.merchant_id=? AND r.refund_state='SUCCEEDED' AND r.effective_at_ms BETWEEN ? AND ?";
        try (var statement = connection.prepareStatement(sql)) {
            int parameterIndex = 1;
            if (merchantId != null) {
                statement.setString(parameterIndex++, merchantId);
            }
            statement.setLong(parameterIndex++, startMs);
            statement.setLong(parameterIndex, endMs);
            try (var rows = statement.executeQuery()) {
                if (!rows.next()) {
                    return new long[]{0L, 0L};
                }
                return new long[]{exactLong(rows.getBigDecimal(1)), exactLong(rows.getBigDecimal(2))};
            }
        }
    }

    private static final String PAYMENT_RECONCILE_DRIFT_SQL = "SELECT"
            + " EXISTS(SELECT 1 FROM aggregate_snapshot s"
            + "        LEFT JOIN dashboard_payment_fact f ON f.payment_id=s.aggregate_id"
            + "        WHERE s.aggregate_type='PaymentOrder' AND s.merchant_id=?"
            + "          AND (f.payment_id IS NULL OR f.aggregate_version<>s.version"
            + "               OR f.snapshot_updated_at_ms<>s.updated_at_ms))"
            + " OR EXISTS(SELECT 1 FROM dashboard_payment_fact f"
            + "           LEFT JOIN aggregate_snapshot s"
            + "             ON s.aggregate_type='PaymentOrder' AND s.aggregate_id=f.payment_id"
            + "           WHERE f.merchant_id=? AND s.aggregate_id IS NULL)";

    private static final String REFUND_RECONCILE_DRIFT_SQL = "SELECT"
            + " EXISTS(SELECT 1 FROM aggregate_snapshot s"
            + "        LEFT JOIN dashboard_refund_fact f ON f.refund_id=s.aggregate_id"
            + "        WHERE s.aggregate_type='RefundOrder' AND s.merchant_id=?"
            + "          AND (f.refund_id IS NULL OR f.aggregate_version<>s.version"
            + "               OR f.snapshot_updated_at_ms<>s.updated_at_ms))"
            + " OR EXISTS(SELECT 1 FROM dashboard_refund_fact f"
            + "           LEFT JOIN aggregate_snapshot s"
            + "             ON s.aggregate_type='RefundOrder' AND s.aggregate_id=f.refund_id"
            + "           WHERE f.merchant_id=? AND s.aggregate_id IS NULL)";

    private static boolean isReconciliationProjectionComplete(
            Connection connection,
            String driftSql,
            String merchantId,
            Runnable onDriftWhenMarkedReady)
            throws SQLException {
        if (!isConsistentAndReady(connection, onDriftWhenMarkedReady)) {
            return false;
        }
        try (var statement = connection.prepareStatement(driftSql)) {
            statement.setString(1, merchantId);
            statement.setString(2, merchantId);
            try (var rows = statement.executeQuery()) {
                if (rows == null || !rows.next()) {
                    return false;
                }
                if (rows.getBoolean(1)) {
                    onDriftWhenMarkedReady.run();
                    return false;
                }
                return true;
            }
        } catch (SQLException sqlException) {
            if (sqlException.getErrorCode() == ER_NO_SUCH_TABLE
                    || sqlException.getErrorCode() == ER_BAD_FIELD_ERROR) {
                return false;
            }
            throw sqlException;
        }
    }

    static Optional<List<String>> findSucceededPaymentIdsInWindow(
            Connection connection,
            String merchantId,
            Instant periodStart,
            Instant periodEnd,
            Runnable onDriftWhenMarkedReady)
            throws SQLException {
        if (!isReconciliationProjectionComplete(
                connection, PAYMENT_RECONCILE_DRIFT_SQL, merchantId, onDriftWhenMarkedReady)) {
            return Optional.empty();
        }
        long startMs = periodStart.toEpochMilli();
        long endMs = periodEnd.toEpochMilli();
        List<String> paymentIds = withIndexFallback(
                () -> executeWindowPaymentIds(connection, merchantId, startMs, endMs, true),
                () -> executeWindowPaymentIds(connection, merchantId, startMs, endMs, false));
        return Optional.of(paymentIds);
    }

    private static List<String> executeWindowPaymentIds(
            Connection connection,
            String merchantId,
            long startMs,
            long endMs,
            boolean forceIndex)
            throws SQLException {
        String indexHint = forceIndex ? " FORCE INDEX (ix_dash_pay_merch_state_paid_cov)" : "";
        String sql = "SELECT payment_id FROM dashboard_payment_fact" + indexHint
                + " WHERE merchant_id=? AND payment_state='SUCCEEDED' AND paid_at_ms BETWEEN ? AND ?"
                + " ORDER BY payment_id";
        var ids = new ArrayList<String>();
        try (var statement = connection.prepareStatement(sql)) {
            statement.setString(1, merchantId);
            statement.setLong(2, startMs);
            statement.setLong(3, endMs);
            try (var rows = statement.executeQuery()) {
                while (rows.next()) {
                    ids.add(rows.getString(1));
                }
            }
        }
        return List.copyOf(ids);
    }

    static Optional<List<String>> findSucceededRefundIdsForReconciliation(
            Connection connection,
            String merchantId,
            Instant periodStart,
            Instant periodEnd,
            Set<String> exceptionOrderIds,
            Runnable onDriftWhenMarkedReady)
            throws SQLException {
        if (!isReconciliationProjectionComplete(
                connection, REFUND_RECONCILE_DRIFT_SQL, merchantId, onDriftWhenMarkedReady)) {
            return Optional.empty();
        }
        long startMs = periodStart.toEpochMilli();
        long endMs = periodEnd.toEpochMilli();
        var refundIds = new TreeSet<String>();
        refundIds.addAll(withIndexFallback(
                () -> executeWindowRefundIds(connection, merchantId, startMs, endMs, true),
                () -> executeWindowRefundIds(connection, merchantId, startMs, endMs, false)));
        if (exceptionOrderIds != null && !exceptionOrderIds.isEmpty()) {
            var orderList = List.copyOf(exceptionOrderIds);
            for (int start = 0; start < orderList.size(); start += 200) {
                List<String> chunk = orderList.subList(start, Math.min(start + 200, orderList.size()));
                refundIds.addAll(withIndexFallback(
                        () -> executeExceptionOrderRefundIds(connection, merchantId, endMs, chunk, true),
                        () -> executeExceptionOrderRefundIds(connection, merchantId, endMs, chunk, false)));
            }
        }
        return Optional.of(List.copyOf(refundIds));
    }

    private static List<String> executeWindowRefundIds(
            Connection connection,
            String merchantId,
            long startMs,
            long endMs,
            boolean forceIndex)
            throws SQLException {
        String indexHint = forceIndex ? " FORCE INDEX (ix_dash_ref_merch_state_time_cov)" : "";
        String sql = "SELECT refund_id FROM dashboard_refund_fact" + indexHint
                + " WHERE merchant_id=? AND refund_state='SUCCEEDED' AND effective_at_ms BETWEEN ? AND ?"
                + " ORDER BY refund_id";
        var ids = new ArrayList<String>();
        try (var statement = connection.prepareStatement(sql)) {
            statement.setString(1, merchantId);
            statement.setLong(2, startMs);
            statement.setLong(3, endMs);
            try (var rows = statement.executeQuery()) {
                while (rows.next()) {
                    ids.add(rows.getString(1));
                }
            }
        }
        return ids;
    }

    private static List<String> executeExceptionOrderRefundIds(
            Connection connection,
            String merchantId,
            long endMs,
            List<String> orderIds,
            boolean forceIndex)
            throws SQLException {
        String indexHint = forceIndex ? " FORCE INDEX (ix_dash_ref_merch_state_time_cov)" : "";
        String placeholders = String.join(",", Collections.nCopies(orderIds.size(), "?"));
        String sql = "SELECT refund_id FROM dashboard_refund_fact" + indexHint
                + " WHERE merchant_id=? AND refund_state='SUCCEEDED' AND effective_at_ms<=?"
                + " AND order_id IN (" + placeholders + ") ORDER BY refund_id";
        var ids = new ArrayList<String>();
        try (var statement = connection.prepareStatement(sql)) {
            statement.setString(1, merchantId);
            statement.setLong(2, endMs);
            for (int index = 0; index < orderIds.size(); index++) {
                statement.setString(index + 3, orderIds.get(index));
            }
            try (var rows = statement.executeQuery()) {
                while (rows.next()) {
                    ids.add(rows.getString(1));
                }
            }
        }
        return ids;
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

    private static long exactLong(BigDecimal value) {
        return value == null ? 0L : value.longValueExact();
    }
}
