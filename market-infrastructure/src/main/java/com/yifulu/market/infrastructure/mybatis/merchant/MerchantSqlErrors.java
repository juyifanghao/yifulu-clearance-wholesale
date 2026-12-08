package com.yifulu.market.infrastructure.mybatis.merchant;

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
 * 商家与供应商关系型仓储共用的参数校验、UTC 时间转换与 MySQL 异常受控翻译工具。
 *
 * <p>严格脱敏数据库异常诊断信息，禁止把可能含盲索引或业务值的 MySQL 原始报错文案透传到外层。
 */
final class MerchantSqlErrors {
    static final int MAX_PAGE_LIMIT = 200;
    private static final int MYSQL_DUPLICATE_KEY_CODE = 1062;
    private static final int MYSQL_DEADLOCK_CODE = 1213;
    private static final int MYSQL_LOCK_WAIT_TIMEOUT_CODE = 1205;

    private MerchantSqlErrors() {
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

    static void requireInitialVersion(long actualVersion) {
        BusinessException.require(actualVersion == 0L, PersistenceErrorCode.INVALID_AGGREGATE_VERSION);
    }

    static void requireNextVersion(long actualVersion, long expectedVersion) {
        BusinessException.require(
                expectedVersion >= 0L && actualVersion == expectedVersion + 1L,
                PersistenceErrorCode.INVALID_AGGREGATE_VERSION);
    }

    static LocalDateTime toUtcDateTime(Instant instant) {
        return LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    static Instant fromUtcDateTime(LocalDateTime dateTime) {
        return dateTime.toInstant(ZoneOffset.UTC);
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
        SQLException sqlEx = findSqlException(failure);
        if (sqlEx == null) {
            if (failure instanceof RuntimeException runtime) {
                return runtime;
            }
            return new IllegalStateException("数据库操作执行失败", failure);
        }
        int errorCode = sqlEx.getErrorCode();
        if (errorCode == MYSQL_DEADLOCK_CODE || errorCode == MYSQL_LOCK_WAIT_TIMEOUT_CODE) {
            return new DatabaseRetryableConflict(sqlEx);
        }
        if (errorCode == MYSQL_DUPLICATE_KEY_CODE && "23000".equals(sqlEx.getSQLState())) {
            ErrorCode mapped = matchesHint(sqlEx.getMessage(), uniqueClaimConstraintHints)
                    ? CommonErrorCode.UNIQUE_CLAIM_CONFLICT
                    : defaultDuplicateCode;
            return sanitizedConflict(mapped, sqlEx);
        }
        if (sqlEx.getSQLState() != null && sqlEx.getSQLState().startsWith("23")) {
            return sanitizedConflict(CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, sqlEx);
        }
        return new IllegalStateException(
                "关系型持久化失败，SQLState=" + sqlEx.getSQLState() + "，errorCode=" + errorCode,
                new SQLException("Database operation failed", sqlEx.getSQLState(), errorCode));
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
        conflict.initCause(
                new SQLException("Database constraint violation", sqlEx.getSQLState(), sqlEx.getErrorCode()));
        return conflict;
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
