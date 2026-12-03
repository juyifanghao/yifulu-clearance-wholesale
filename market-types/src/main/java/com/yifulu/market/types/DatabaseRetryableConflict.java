package com.yifulu.market.types;

import java.sql.SQLException;

/** Only driver classifications and transaction counters may reach the request log. */
public final class DatabaseRetryableConflict extends BusinessException {
    private final String sqlState;
    private final int vendorCode;
    private int attempts = 1;
    private int cleanupFailures;

    public DatabaseRetryableConflict(SQLException cause) {
        super(CommonErrorCode.DATABASE_RETRYABLE_CONFLICT);
        initCause(cause);
        String state = cause.getSQLState();
        sqlState = state != null && state.matches("[A-Z0-9]{5}") ? state : "UNKNOWN";
        vendorCode = cause.getErrorCode();
    }

    public void recordTransactionExit(int attempts, int cleanupFailures) {
        this.attempts = attempts;
        this.cleanupFailures = cleanupFailures;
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
