package com.yifulu.market.infrastructure.mybatis.trade;

import com.yifulu.market.domain.quotation.model.valobj.QuotationErrorCode;
import com.yifulu.market.infrastructure.crypto.FieldCryptoException;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.DatabaseRetryableConflict;
import com.yifulu.market.types.ErrorCode;
import java.sql.SQLException;
import java.util.Locale;

/**
 * 交易域受控 SQL 异常翻译器。
 *
 * <p>将 MyBatis/JDBC 底层异常映射为受控业务错误码或可重试并发冲突，
 * 并严格剥离原始驱动消息，防止唯一索引冲突值、盲索引或密文泄露到调用方与日志。
 */
public final class TradeSqlExceptionTranslator {
    private static final int MYSQL_LOCK_WAIT_TIMEOUT = 1205;
    private static final int MYSQL_DEADLOCK = 1213;
    private static final int MYSQL_DUPLICATE_ENTRY = 1062;
    private static final int MYSQL_CHECK_VIOLATED = 3819;

    private TradeSqlExceptionTranslator() {
    }

    /** 将底层异常翻译为受控业务异常或脱敏后的运行时异常。 */
    public static RuntimeException translate(Throwable failure) {
        if (failure instanceof BusinessException businessException) {
            return businessException;
        }
        if (failure instanceof FieldCryptoException cryptoException) {
            return cryptoException;
        }
        SQLException sqlException = findSqlException(failure);
        if (sqlException != null) {
            return translateSqlException(sqlException);
        }
        if (failure instanceof RuntimeException runtimeException) {
            return runtimeException;
        }
        return new IllegalStateException("交易关系型仓储访问失败");
    }

    private static RuntimeException translateSqlException(SQLException sqlException) {
        int vendorCode = sqlException.getErrorCode();
        String sqlState = sanitizeSqlState(sqlException.getSQLState());
        if (vendorCode == MYSQL_DEADLOCK
                || vendorCode == MYSQL_LOCK_WAIT_TIMEOUT
                || "40001".equals(sqlState)) {
            return new DatabaseRetryableConflict(sanitizedSqlException(sqlState, vendorCode));
        }
        if (vendorCode == MYSQL_DUPLICATE_ENTRY || sqlState.startsWith("23")) {
            ErrorCode mapped = resolveConstraintErrorCode(sqlException);
            return sanitizedConstraintConflict(mapped, sqlState, vendorCode);
        }
        if (vendorCode == MYSQL_CHECK_VIOLATED) {
            return sanitizedConstraintConflict(CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, sqlState, vendorCode);
        }
        return new IllegalStateException(
                "数据库操作失败 [sqlState=" + sqlState + ", vendorCode=" + vendorCode + "]");
    }

    private static ErrorCode resolveConstraintErrorCode(SQLException sqlException) {
        String rawMessage = sqlException.getMessage();
        if (rawMessage == null) {
            return CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT;
        }
        String lower = rawMessage.toLowerCase(Locale.ROOT);
        if (lower.contains("uk_quotation_order_id")) {
            return QuotationErrorCode.QUOTE_ALREADY_USED;
        }
        return CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT;
    }

    private static BusinessException sanitizedConstraintConflict(
            ErrorCode code, String sqlState, int vendorCode) {
        var conflict = new BusinessException(code);
        conflict.initCause(sanitizedSqlException(sqlState, vendorCode));
        return conflict;
    }

    private static SQLException sanitizedSqlException(String sqlState, int vendorCode) {
        return new SQLException("Database constraint or contention error", sqlState, vendorCode);
    }

    private static String sanitizeSqlState(String rawState) {
        return rawState != null && rawState.matches("[A-Z0-9]{5}") ? rawState : "UNKNOWN";
    }

    private static SQLException findSqlException(Throwable failure) {
        Throwable cursor = failure;
        int depth = 0;
        while (cursor != null && depth < 16) {
            if (cursor instanceof SQLException sqlException) {
                return sqlException;
            }
            cursor = cursor.getCause();
            depth++;
        }
        return null;
    }
}
