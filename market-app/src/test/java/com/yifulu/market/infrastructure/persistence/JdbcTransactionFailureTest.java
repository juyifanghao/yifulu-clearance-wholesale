package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.DatabaseRetryableConflict;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.SQLTransientConnectionException;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class JdbcTransactionFailureTest {
    @Test
    void duplicateInsertRereadsOwnerAndOnlyTheWinningOwnerCanReplay() throws SQLException {
        var connection = mock(Connection.class);
        var lookup = mock(PreparedStatement.class);
        var insert = mock(PreparedStatement.class);
        var rows = mock(ResultSet.class);
        when(connection.prepareStatement(startsWith("SELECT"))).thenReturn(lookup);
        when(connection.prepareStatement(startsWith("INSERT"))).thenReturn(insert);
        when(lookup.executeQuery()).thenReturn(rows);
        when(rows.next()).thenReturn(false, true, false, true);
        when(rows.getString(1)).thenReturn("winner");
        when(insert.executeUpdate()).thenThrow(new SQLException("private claim value", "23000", 1062));
        var repo = new JdbcRepository(connection, null, true);
        repo.claim("ns", "key", "winner");
        var conflict = assertThrows(BusinessException.class, () -> repo.claim("ns", "key", "other"));
        assertEquals("UNIQUE_CLAIM_CONFLICT", conflict.code());
        var diagnostic = assertInstanceOf(SQLException.class, conflict.getCause());
        assertEquals(1062, diagnostic.getErrorCode());
        assertFalse(diagnostic.getMessage().contains("private claim value"));
        verify(lookup, times(4)).executeQuery();
    }

    private static Connection catalogReadyConnection() throws SQLException {
        var connection = mock(Connection.class);
        var statement = mock(Statement.class);
        var row = mock(ResultSet.class);
        // The integrated catalog migration checks its ready marker on the first lease.
        when(connection.createStatement()).thenReturn(statement);
        when(statement.executeQuery("SELECT ready FROM catalog_rebuild_state WHERE generation=1")).thenReturn(row);
        when(row.next()).thenReturn(true, false);
        when(row.getBoolean(1)).thenReturn(true);
        var dashRow = mock(ResultSet.class);
        when(statement.executeQuery("SELECT ready FROM dashboard_rebuild_state WHERE generation=1"))
                .thenReturn(dashRow);
        when(dashRow.next()).thenReturn(true);
        when(dashRow.getBoolean(1)).thenReturn(true);
        var legacyRows = mock(ResultSet.class);
        when(statement.executeQuery(startsWith("SELECT EXISTS(SELECT 1 FROM catalog_projection")))
                .thenReturn(legacyRows);
        when(legacyRows.next()).thenReturn(true);
        when(legacyRows.getBoolean(1)).thenReturn(false);
        return connection;
    }

    @Test
    void deadlockRetryReturnsLeaseBeforeReacquisitionAndStopsAfterThreeAttempts() throws SQLException {
        var first = catalogReadyConnection();
        var second = catalogReadyConnection();
        var third = catalogReadyConnection();
        JdbcUnitOfWork.ConnectionFactory factory = mock(JdbcUnitOfWork.ConnectionFactory.class);
        when(factory.open()).thenReturn(first, second, third);
        var db = new JdbcUnitOfWork(factory, new RecordJsonCodec());
        var error = assertThrows(BusinessException.class, () -> db.transact(tx -> {
            throw JdbcUnitOfWork.sqlError(new SQLException("victim", "40001", 1213));
        }));
        assertEquals("DATABASE_RETRYABLE_CONFLICT", error.code());
        var order = inOrder(factory, first, second, third);
        for (var connection : new Connection[]{first, second, third}) {
            order.verify(factory).open();
            order.verify(connection).rollback();
            order.verify(connection).close();
            verify(connection, never()).commit();
        }
        verify(factory, times(3)).open();
    }

    @Test
    void deadlockedQueryWithStatementCloseFailureNeverReplaysOrCommits() throws SQLException {
        var connection = catalogReadyConnection();
        var lookup = mock(PreparedStatement.class);
        when(connection.prepareStatement("SELECT owner_id FROM unique_claim WHERE claim_namespace=? AND claim_key=?"))
                .thenReturn(lookup);
        var deadlock = new SQLException("private query", "40001", 1213);
        var closeFailure = new SQLException("private statement cleanup", "08006");
        when(lookup.executeQuery()).thenThrow(deadlock);
        doThrow(closeFailure).when(lookup).close();
        var calls = new AtomicInteger();
        var db = new JdbcUnitOfWork(() -> connection, new RecordJsonCodec());
        var error = assertThrows(DatabaseRetryableConflict.class, () -> db.transact(tx -> {
            if (calls.incrementAndGet() == 1)
                tx.claimOwner("ns", "key");
            return true;
        }));
        assertEquals(1, calls.get());
        assertEquals(1, error.attempts());
        assertEquals(1, error.cleanupFailures());
        assertSame(deadlock, error.getCause());
        assertArrayEquals(new Throwable[]{closeFailure}, deadlock.getSuppressed());
        verify(connection).rollback();
        verify(connection).close();
        verify(connection, never()).commit();
    }

    @Test
    void failedRollbackRetainsBothErrorsAndDoesNotRerunWork() throws SQLException {
        var connection = catalogReadyConnection();
        var cleanup = new SQLException("lost connection", "08006");
        doThrow(cleanup).when(connection).rollback();
        var db = new JdbcUnitOfWork(() -> connection, new RecordJsonCodec());
        var calls = new AtomicInteger();
        var error = assertThrows(BusinessException.class, () -> db.transact(tx -> {
            calls.incrementAndGet();
            throw JdbcUnitOfWork.sqlError(new SQLException("victim", "40001", 1213));
        }));
        assertEquals(1, calls.get());
        assertEquals(1213, assertInstanceOf(SQLException.class, error.getCause()).getErrorCode());
        assertArrayEquals(new Throwable[]{cleanup}, error.getSuppressed());
        verify(connection).close();
    }

    @Test
    void acquisitionFailureRunsNoWork() throws SQLException {
        var timeout = new SQLTransientConnectionException("pool unavailable");
        var db = new JdbcUnitOfWork(() -> {
            throw timeout;
        }, new RecordJsonCodec());
        var error = assertThrows(IllegalStateException.class, () -> db.transact(tx -> fail("unexpected callback")));
        assertEquals("Database write connection acquisition failed", error.getMessage());
        assertSame(timeout, error.getCause());
    }

    @Test
    void lostCommitReplyAndPostCommitCloseHaveDifferentOutcomesAndNeverReplay() throws SQLException {
        var connection = catalogReadyConnection();
        var calls = new AtomicInteger();
        var db = new JdbcUnitOfWork(() -> connection, new RecordJsonCodec());
        var lost = new SQLException("reply lost", "08006");
        doThrow(lost).doNothing().when(connection).commit();
        var close = new SQLException("cleanup failed", "40001", 1213);
        doNothing().doThrow(close).when(connection).close();
        var unknown = assertThrows(IllegalStateException.class, () -> db.transact(tx -> calls.incrementAndGet()));
        assertEquals("Database commit outcome unknown", unknown.getMessage());
        assertSame(lost, unknown.getCause());
        assertEquals(1, calls.get());
        var committed = assertThrows(IllegalStateException.class, () -> db.transact(tx -> calls.incrementAndGet()));
        assertEquals("Database committed; connection close failed", committed.getMessage());
        assertSame(close, committed.getCause());
        assertEquals(2, calls.get());
        verify(connection, times(2)).close();
    }
}
