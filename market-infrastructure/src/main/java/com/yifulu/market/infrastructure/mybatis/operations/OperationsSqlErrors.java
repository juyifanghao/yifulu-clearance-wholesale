package com.yifulu.market.infrastructure.mybatis.operations;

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
import java.util.Objects;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 运维、对账、幂等、可靠事件、审计与调度租约关系型仓储共用的参数校验、UTC 时间转换与 MySQL 异常受控翻译工具。
 *
 * <p>严格脱敏底层数据库异常信息，杜绝向调用方泄漏原始 {@code SQLIntegrityConstraintViolationException}
 * 或可能包含密文/盲索引/业务主键的底层报错文本。
 */
final class OperationsSqlErrors {
    static final int MAX_PAGE_LIMIT = 200;
    static final int MAX_DELETE_BATCH_LIMIT = 10_000;
    static final LocalDateTime MAX_UTC_CURSOR_TIME = LocalDateTime.of(9999, 12, 31, 23, 59, 59, 999_000_000);
    private static final int MYSQL_DUPLICATE_KEY_CODE = 1062;
    private static final int MYSQL_DEADLOCK_CODE = 1213;
    private static final int MYSQL_LOCK_WAIT_TIMEOUT_CODE = 1205;

    private OperationsSqlErrors() {
    }

    static void requireWritableTransaction() {
        if (TransactionSynchronizationManager.isActualTransactionActive()
                && TransactionSynchronizationManager.isCurrentTransactionReadOnly()) {
            throw new IllegalStateException("只读快照事务内禁止执行数据库写操作");
        }
    }

    static int requirePageLimit(int limit) {
        if (limit < 1 || limit > MAX_PAGE_LIMIT) {
            throw new IllegalArgumentException("分页大小 limit 必须位于 [1, " + MAX_PAGE_LIMIT + "] 区间内");
        }
        return limit;
    }

    static int requireDeleteBatchLimit(int limit) {
        if (limit < 1 || limit > MAX_DELETE_BATCH_LIMIT) {
            throw new IllegalArgumentException("分批清理 limit 必须位于 [1, " + MAX_DELETE_BATCH_LIMIT + "] 区间内");
        }
        return limit;
    }

    static String requireNonBlank(String value, String label) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(label + " 不能为空白");
        }
        return value.strip();
    }

    static String requireNonBlankWithMaxLen(String value, String label, int maxLength) {
        String normalized = requireNonBlank(value, label);
        if (normalized.length() > maxLength) {
            throw new IllegalArgumentException(label + " 长度不能超过 " + maxLength + " 字符");
        }
        return normalized;
    }

    static String normalizeOptionalScope(String value, String label) {
        Objects.requireNonNull(value, label);
        return value.strip();
    }

    static String normalizeOptionalId(String value) {
        return value == null ? "" : value.strip();
    }

    static String safeEmpty(String value) {
        return value == null ? "" : value;
    }

    static void requireValidCursorPair(Instant cursorTime, String cursorId) {
        boolean hasTime = cursorTime != null;
        boolean hasId = cursorId != null && !cursorId.isBlank();
        if (hasTime != hasId) {
            throw new IllegalArgumentException("复合游标 cursorTime 与 cursorId 必须同时为空或同时非空");
        }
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
        Objects.requireNonNull(instant, "instant");
        return LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    static LocalDateTime toNullableUtcDateTime(Instant instant) {
        return instant == null ? null : toUtcDateTime(instant);
    }

    static Instant fromUtcDateTime(LocalDateTime dateTime) {
        Objects.requireNonNull(dateTime, "dateTime");
        return dateTime.toInstant(ZoneOffset.UTC);
    }

    static Instant fromNullableUtcDateTime(LocalDateTime dateTime) {
        return dateTime == null ? null : fromUtcDateTime(dateTime);
    }

    static boolean isDuplicateKey(Throwable failure) {
        SQLException sqlEx = findSqlException(failure);
        return sqlEx != null
                && sqlEx.getErrorCode() == MYSQL_DUPLICATE_KEY_CODE
                && "23000".equals(sqlEx.getSQLState());
    }

    static RuntimeException translate(
            Throwable failure,
            ErrorCode defaultDuplicateCode,
            List<String> uniqueConstraintHints) {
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
            ErrorCode mapped = matchesHint(sqlEx.getMessage(), uniqueConstraintHints)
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
