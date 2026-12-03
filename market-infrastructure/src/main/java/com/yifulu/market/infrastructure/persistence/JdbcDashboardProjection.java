package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository.DailyPaidTotal;
import com.yifulu.market.domain.shared.ReadRepository.TradeDashboardSummary;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Types;
import java.time.Instant;
import java.time.ZoneId;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;

/**
 * 经营看板无 PII 财务与订单轻量事实投影。
 *
 * <p>严格遵循三条护栏：
 * <ol>
 *   <li>单聚合自包含派生：写路径零额外 DB 回读；</li>
 *   <li>零 PII 明文列：仅落 ID、状态、金额（分）、时间戳与北京日历日；</li>
 *   <li>旧库安全降级：若 V7 投影表不存在或未就绪，只读路径自动回退至快照扫描。</li>
 * </ol>
 */
final class JdbcDashboardProjection {
    static final ZoneId REPORT_ZONE = ZoneId.of("Asia/Shanghai");

    private JdbcDashboardProjection() {
    }

    static void sync(Connection connection, Aggregate aggregate) throws SQLException {
        try {
            if (aggregate instanceof TradeOrder order) {
                upsertOrder(connection, order);
            } else if (aggregate instanceof PaymentOrder payment) {
                upsertPayment(connection, payment);
            } else if (aggregate instanceof RefundOrder refund) {
                upsertRefund(connection, refund);
            }
        } catch (SQLException e) {
            // Allow older V4/V5 schema fixtures that have not applied V7 to keep writing snapshots.
            if (e.getErrorCode() == 1146) {
                return;
            }
            throw e;
        }
    }

    static void upsertOrder(Connection connection, TradeOrder order) throws SQLException {
        boolean pendingShipment = "ACTIVE".equals(order.state())
                && order.refundBudget().held() == 0
                && order.lines().stream().anyMatch(line -> order.shippableQuantity(line.lineId()) > 0);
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

    static void upsertPayment(Connection connection, PaymentOrder payment) throws SQLException {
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

    static void upsertRefund(Connection connection, RefundOrder refund) throws SQLException {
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
        if (!isReady(connection)) {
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

    private static boolean isReady(Connection connection) throws SQLException {
        try (var statement = connection.createStatement();
                var rows = statement.executeQuery("SELECT ready FROM dashboard_rebuild_state WHERE generation=1")) {
            return rows.next() && rows.getBoolean(1);
        } catch (SQLException e) {
            if (e.getErrorCode() == 1146) {
                return false;
            }
            throw e;
        }
    }

    private static long queryOrdersCreated(Connection connection, String merchantId, long startMs, long endMs)
            throws SQLException {
        String sql = merchantId == null
                ? "SELECT COUNT(*) FROM dashboard_order_fact WHERE created_at_ms BETWEEN ? AND ?"
                : "SELECT COUNT(*) FROM dashboard_order_fact WHERE merchant_id=? AND created_at_ms BETWEEN ? AND ?";
        try (var statement = connection.prepareStatement(sql)) {
            int idx = 1;
            if (merchantId != null) {
                statement.setString(idx++, merchantId);
            }
            statement.setLong(idx++, startMs);
            statement.setLong(idx, endMs);
            try (var rows = statement.executeQuery()) {
                return rows.next() ? rows.getLong(1) : 0L;
            }
        }
    }

    private static void queryOrderStates(Connection connection, String merchantId, Map<String, Long> target)
            throws SQLException {
        String sql = merchantId == null
                ? "SELECT order_state,COUNT(*) FROM dashboard_order_fact GROUP BY order_state"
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
        String sql = merchantId == null
                ? "SELECT COALESCE(SUM(amount_cents),0) FROM dashboard_payment_fact"
                        + " WHERE payment_state='SUCCEEDED' AND paid_at_ms BETWEEN ? AND ?"
                : "SELECT COALESCE(SUM(amount_cents),0) FROM dashboard_payment_fact"
                        + " WHERE merchant_id=? AND payment_state='SUCCEEDED' AND paid_at_ms BETWEEN ? AND ?";
        try (var statement = connection.prepareStatement(sql)) {
            int idx = 1;
            if (merchantId != null) {
                statement.setString(idx++, merchantId);
            }
            statement.setLong(idx++, startMs);
            statement.setLong(idx, endMs);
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
        String sql = merchantId == null
                ? "SELECT p.paid_day,COUNT(*),COALESCE(SUM(p.amount_cents),0)"
                        + " FROM dashboard_payment_fact p"
                        + " INNER JOIN dashboard_order_fact o"
                        + " ON o.order_id=p.order_id AND o.merchant_id=p.merchant_id AND o.payment_state='PAID'"
                        + " WHERE p.payment_state='SUCCEEDED' AND p.paid_at_ms BETWEEN ? AND ?"
                        + " GROUP BY p.paid_day ORDER BY p.paid_day"
                : "SELECT p.paid_day,COUNT(*),COALESCE(SUM(p.amount_cents),0)"
                        + " FROM dashboard_payment_fact p"
                        + " INNER JOIN dashboard_order_fact o"
                        + " ON o.order_id=p.order_id AND o.merchant_id=p.merchant_id AND o.payment_state='PAID'"
                        + " WHERE p.merchant_id=? AND p.payment_state='SUCCEEDED' AND p.paid_at_ms BETWEEN ? AND ?"
                        + " GROUP BY p.paid_day ORDER BY p.paid_day";
        long totalCount = 0L;
        long totalAmount = 0L;
        try (var statement = connection.prepareStatement(sql)) {
            int idx = 1;
            if (merchantId != null) {
                statement.setString(idx++, merchantId);
            }
            statement.setLong(idx++, startMs);
            statement.setLong(idx, endMs);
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
        String sql = merchantId == null
                ? "SELECT COALESCE(SUM(r.amount_cents),0),"
                        + " COALESCE(SUM(CASE WHEN o.order_id IS NOT NULL THEN r.amount_cents ELSE 0 END),0)"
                        + " FROM dashboard_refund_fact r"
                        + " LEFT JOIN dashboard_order_fact o"
                        + " ON o.order_id=r.order_id AND o.merchant_id=r.merchant_id AND o.payment_state='PAID'"
                        + " WHERE r.refund_state='SUCCEEDED' AND r.effective_at_ms BETWEEN ? AND ?"
                : "SELECT COALESCE(SUM(r.amount_cents),0),"
                        + " COALESCE(SUM(CASE WHEN o.order_id IS NOT NULL THEN r.amount_cents ELSE 0 END),0)"
                        + " FROM dashboard_refund_fact r"
                        + " LEFT JOIN dashboard_order_fact o"
                        + " ON o.order_id=r.order_id AND o.merchant_id=r.merchant_id AND o.payment_state='PAID'"
                        + " WHERE r.merchant_id=? AND r.refund_state='SUCCEEDED' AND r.effective_at_ms BETWEEN ? AND ?";
        try (var statement = connection.prepareStatement(sql)) {
            int idx = 1;
            if (merchantId != null) {
                statement.setString(idx++, merchantId);
            }
            statement.setLong(idx++, startMs);
            statement.setLong(idx, endMs);
            try (var rows = statement.executeQuery()) {
                if (!rows.next()) {
                    return new long[]{0L, 0L};
                }
                return new long[]{exactLong(rows.getBigDecimal(1)), exactLong(rows.getBigDecimal(2))};
            }
        }
    }

    private static long exactLong(BigDecimal value) {
        return value == null ? 0L : value.longValueExact();
    }
}
