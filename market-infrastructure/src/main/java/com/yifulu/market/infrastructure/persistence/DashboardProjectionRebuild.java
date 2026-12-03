package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.sql.Connection;
import java.sql.SQLException;

/**
 * 存量数据库升级至 V7 时的经营看板事实投影一次性回填器。
 *
 * <p>采用与 {@link CatalogProjectionRebuild} 一致的状态行加锁模式：
 * 仅当 {@code dashboard_rebuild_state(generation=1).ready=FALSE} 时在单一事务内补齐存量订单、支付单与退款单事实行。
 */
final class DashboardProjectionRebuild {
    private static final int PAGE_SIZE = 200;

    private DashboardProjectionRebuild() {
    }

    static boolean ensureReady(Connection connection, JdbcSnapshotMapper snapshots) throws SQLException {
        Boolean initial = queryReady(connection, false);
        if (initial == null) {
            return false;
        }
        if (initial) {
            return true;
        }
        int isolation = connection.getTransactionIsolation();
        boolean autoCommit = connection.getAutoCommit();
        boolean readOnly = connection.isReadOnly();
        connection.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
        connection.setReadOnly(false);
        connection.setAutoCommit(false);
        boolean completed = false;
        try {
            Boolean locked = queryReady(connection, true);
            if (locked == null) {
                connection.rollback();
                return false;
            }
            if (!locked) {
                var reader = new JdbcQueries(connection, snapshots);
                backfillType(connection, reader, TradeOrder.class);
                backfillType(connection, reader, PaymentOrder.class);
                backfillType(connection, reader, RefundOrder.class);
                try (var statement = connection.createStatement()) {
                    statement.executeUpdate("UPDATE dashboard_rebuild_state SET ready=TRUE WHERE generation=1");
                }
            }
            connection.commit();
            completed = true;
            return true;
        } catch (SQLException | RuntimeException | Error e) {
            try {
                connection.rollback();
            } catch (SQLException rollbackError) {
                e.addSuppressed(rollbackError);
            }
            throw e;
        } finally {
            try {
                if (!completed) {
                    connection.rollback();
                }
            } catch (SQLException ignored) {
            }
            try {
                connection.setAutoCommit(autoCommit);
                connection.setReadOnly(readOnly);
                connection.setTransactionIsolation(isolation);
            } catch (SQLException ignored) {
            }
        }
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
        } catch (SQLException e) {
            if (e.getErrorCode() == 1146) {
                return null;
            }
            throw e;
        }
    }

    private static <T extends Aggregate> void backfillType(
            Connection connection, JdbcQueries reader, Class<T> type) throws SQLException {
        String cursor = null;
        do {
            var page = reader.query(type, new Repository.Query(null, null, null, cursor, PAGE_SIZE));
            for (var item : page) {
                JdbcDashboardProjection.sync(connection, item);
            }
            cursor = page.size() == PAGE_SIZE ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
    }
}
