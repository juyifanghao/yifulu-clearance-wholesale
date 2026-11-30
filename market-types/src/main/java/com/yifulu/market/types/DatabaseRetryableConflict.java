package com.yifulu.market.types;

import java.sql.SQLException;

/** Only driver classifications and transaction counters may reach the request log. */
public final class DatabaseRetryableConflict extends BusinessException {
    private final String sqlState;
    private final int vendorCode;
    private int attempts = 1;
    private int cleanupFailures;

    public DatabaseRetryableConflict(SQLException cause) {
        super("DATABASE_RETRYABLE_CONFLICT");
        initCause(cause);
        String state = cause.getSQLState();
        sqlState = state != null && state.matches("[A-Z0-9]{5}") ? state : "UNKNOWN";
        vendorCode = cause.getErrorCode();
    }

    public void recordTransactionExit(int attempts) {
        this.attempts = attempts;
        // JDBC resources can suppress close failures on the driver error. Rollback and lease
        // return can suppress on this wrapper. A later receipt lookup is a separate transaction.
        this.cleanupFailures = getSuppressed().length + getCause().getSuppressed().length;
    }

    public String sqlState() {
        return sqlState;
    }
    public int vendorCode() {
        return vendorCode;
    }
    public int attempts() {
        return attempts;
    }
    public int cleanupFailures() {
        return cleanupFailures;
    }
}
