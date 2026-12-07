package com.yifulu.market.infrastructure.mybatis.payment;

import com.yifulu.market.infrastructure.crypto.FieldCryptoException;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.DatabaseRetryableConflict;
import com.yifulu.market.types.ErrorCode;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Locale;

/**
 * 资金域关系型仓储共用参数校验、UTC 毫秒时间编解码、安全空值防拆箱与 MySQL 异常受控脱敏翻译工具。
 *
 * <p>严格脱敏底层 MySQL 异常文案，禁止将可能含盲索引或业务敏感信息的原始数据库错误透传到外层。
 */
final class PaymentSqlErrors {
    static final int MAX_PAGE_LIMIT = 200;
    private static final int MYSQL_DUPLICATE_KEY_CODE = 1062;
    private static final int MYSQL_DEADLOCK_CODE = 1213;
    private static final int MYSQL_LOCK_WAIT_TIMEOUT_CODE = 1205;
    private static final int MYSQL_CHECK_CONSTRAINT_CODE = 3819;

    private PaymentSqlErrors() {
    }

    static int requirePageLimit(int limit) {
        if (limit < 1 || limit > MAX_PAGE_LIMIT) {
            throw new IllegalArgumentException("分页大小 limit 必须位于 [1, " + MAX_PAGE_LIMIT + "] 区间内");
        }
        return limit;
    }

    static String requireNonBlank(String value, String label) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(label + " 不能为空白");
        }
        return value.strip();
    }

    static String normalizeNullable(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        return value.strip();
    }

    static void requireInitialVersion(long actualVersion) {
        BusinessException.require(actualVersion == 0L, PersistenceErrorCode.INVALID_AGGREGATE_VERSION);
    }

    static void requireNextVersion(long actualVersion, long expectedVersion) {
        BusinessException.require(
                expectedVersion >= 0L && actualVersion == expectedVersion + 1L,
                PersistenceErrorCode.INVALID_AGGREGATE_VERSION);
    }

    static void requireTimeWindow(Instant fromInclusive, Instant toExclusive) {
        BusinessException.require(
                fromInclusive != null && toExclusive != null && fromInclusive.isBefore(toExclusive),
                CommonErrorCode.INVALID_TIME_RANGE);
    }

    static LocalDateTime toUtcDateTime(Instant instant) {
        if (instant == null) {
            throw new IllegalArgumentException("UTC 时间戳不能为空");
        }
        return LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    static LocalDateTime toUtcDateTimeNullable(Instant instant) {
        return instant == null ? null : toUtcDateTime(instant);
    }

    static Instant fromUtcDateTime(LocalDateTime dateTime) {
        if (dateTime == null) {
            throw new IllegalStateException("数据库非空 UTC 时间列返回 null");
        }
        return dateTime.toInstant(ZoneOffset.UTC);
    }

    static Instant fromUtcDateTimeNullable(LocalDateTime dateTime) {
        return dateTime == null ? null : dateTime.toInstant(ZoneOffset.UTC);
    }

    static long safeLong(Long value) {
        return value == null ? 0L : value.longValue();
    }

    static boolean isDuplicateKey(Throwable failure) {
        SQLException sqlEx = findSqlException(failure);
        if (sqlEx == null) {
            return false;
        }
        return sqlEx.getErrorCode() == MYSQL_DUPLICATE_KEY_CODE && "23000".equals(sqlEx.getSQLState());
    }

    static RuntimeException translate(
            Throwable failure,
            ErrorCode defaultDuplicateCode,
            List<String> uniqueClaimConstraintHints) {
        if (failure instanceof BusinessException business) {
            return business;
        }
        if (failure instanceof FieldCryptoException crypto) {
            return crypto;
        }
        SQLException sqlEx = findSqlException(failure);
        if (sqlEx == null) {
            if (failure instanceof RuntimeException runtime) {
                return runtime;
            }
            return new IllegalStateException("资金域关系型数据库操作失败", failure);
        }
        int errorCode = sqlEx.getErrorCode();
        if (errorCode == MYSQL_DEADLOCK_CODE || errorCode == MYSQL_LOCK_WAIT_TIMEOUT_CODE) {
            return new DatabaseRetryableConflict(sanitizedSqlException("Database lock conflict", sqlEx));
        }
        if (errorCode == MYSQL_DUPLICATE_KEY_CODE && "23000".equals(sqlEx.getSQLState())) {
            ErrorCode mapped = matchesHint(sqlEx.getMessage(), uniqueClaimConstraintHints)
                    ? CommonErrorCode.UNIQUE_CLAIM_CONFLICT
                    : defaultDuplicateCode;
            return sanitizedConflict(mapped, sqlEx);
        }
        if (errorCode == MYSQL_CHECK_CONSTRAINT_CODE
                || (sqlEx.getSQLState() != null && sqlEx.getSQLState().startsWith("23"))) {
            return sanitizedConflict(CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, sqlEx);
        }
        return new IllegalStateException(
                "关系型持久化失败，SQLState=" + sqlEx.getSQLState() + "，errorCode=" + errorCode,
                sanitizedSqlException("Database operation failed", sqlEx));
    }

    private static boolean matchesHint(String rawMessage, List<String> hints) {
        if (rawMessage == null || hints == null || hints.isEmpty()) {
            return false;
        }
        String lower = rawMessage.toLowerCase(Locale.ROOT);
        for (String hint : hints) {
            if (lower.contains(hint.toLowerCase(Locale.ROOT))) {
                return true;
            }
        }
        return false;
    }

    private static BusinessException sanitizedConflict(ErrorCode code, SQLException sqlEx) {
        var conflict = new BusinessException(code);
        conflict.initCause(sanitizedSqlException("Database constraint violation", sqlEx));
        return conflict;
    }

    private static SQLException sanitizedSqlException(String summary, SQLException source) {
        return new SQLException(summary, source.getSQLState(), source.getErrorCode());
    }

    private static SQLException findSqlException(Throwable failure) {
        Throwable cursor = failure;
        while (cursor != null) {
            if (cursor instanceof SQLException sqlEx) {
                return sqlEx;
            }
            cursor = cursor.getCause();
        }
        return null;
    }
}
