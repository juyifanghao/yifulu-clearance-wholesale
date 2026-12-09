package com.yifulu.market.infrastructure.mybatis.fulfillment;

import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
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
import java.util.Locale;
import java.util.Map;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.apache.ibatis.session.SqlSession;

/**
 * 履约、售后与发票关系型仓储共用的参数校验、游标规范、UTC 时间转换与 MySQL 异常受控翻译工具。
 *
 * <p>严格脱敏底层 SQL 异常文案，禁止把含明文/密文/盲索引片段的原始 MySQL 错误信息透传至业务外层。
 */
final class FulfillmentSqlErrors {
    static final int MAX_PAGE_LIMIT = 200;
    private static final int MYSQL_DUPLICATE_KEY_CODE = 1062;
    private static final int MYSQL_DEADLOCK_CODE = 1213;
    private static final int MYSQL_LOCK_WAIT_TIMEOUT_CODE = 1205;
    private static final Pattern SHA256_HEX_PATTERN = Pattern.compile("[0-9a-f]{64}");
    private static final Pattern DUPLICATE_KEY_NAME_PATTERN = Pattern.compile("for key ['`]?([^'`\\s]+)['`]?",
            Pattern.CASE_INSENSITIVE);

    private FulfillmentSqlErrors() {
    }

    static <T> T writeInTransaction(
            SpringMyBatisTx tx,
            Function<SqlSession, T> writer,
            Function<RuntimeException, RuntimeException> errorTranslator) {
        try {
            return tx.inRepeatableReadTransaction(writer);
        } catch (RuntimeException ex) {
            throw errorTranslator.apply(ex);
        }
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

    static String nullIfBlank(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        return value.strip();
    }

    static String emptyIfNull(String value) {
        return value == null ? "" : value;
    }

    static String normalizeNullableSha256(String value) {
        String normalized = nullIfBlank(value);
        if (normalized == null) {
            return null;
        }
        String lower = normalized.toLowerCase(Locale.ROOT);
        if (!SHA256_HEX_PATTERN.matcher(lower).matches()) {
            throw new IllegalArgumentException("fileSha256 必须为 64 位十六进制 SHA-256 字符串");
        }
        return lower;
    }

    static void validateKeysetCursor(Instant cursorTime, String cursorId) {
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
        return LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    static LocalDateTime toNullableUtcDateTime(Instant instant) {
        return instant == null ? null : toUtcDateTime(instant);
    }

    static Instant fromUtcDateTime(LocalDateTime dateTime) {
        return dateTime.toInstant(ZoneOffset.UTC);
    }

    static Instant fromNullableUtcDateTime(LocalDateTime dateTime) {
        return dateTime == null ? null : fromUtcDateTime(dateTime);
    }

    static RuntimeException translate(
            Throwable failure,
            ErrorCode defaultDuplicateCode,
            Map<String, ErrorCode> constraintErrorMap) {
        if (failure instanceof BusinessException business) {
            return business;
        }
        SQLException sqlEx = findSqlException(failure);
        if (sqlEx == null) {
            return failure instanceof RuntimeException runtime
                    ? runtime
                    : new IllegalStateException("数据库操作执行失败", failure);
        }
        int errorCode = sqlEx.getErrorCode();
        if (errorCode == MYSQL_DEADLOCK_CODE || errorCode == MYSQL_LOCK_WAIT_TIMEOUT_CODE) {
            return new DatabaseRetryableConflict(sqlEx);
        }
        if (errorCode == MYSQL_DUPLICATE_KEY_CODE && "23000".equals(sqlEx.getSQLState())) {
            ErrorCode mapped = resolveMappedError(sqlEx.getMessage(), constraintErrorMap, defaultDuplicateCode);
            return sanitizedConflict(mapped, sqlEx);
        }
        if (sqlEx.getSQLState() != null && sqlEx.getSQLState().startsWith("23")) {
            return sanitizedConflict(CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, sqlEx);
        }
        return new IllegalStateException(
                "关系型持久化失败，SQLState=" + sqlEx.getSQLState() + "，errorCode=" + errorCode,
                new SQLException("Database operation failed", sqlEx.getSQLState(), errorCode));
    }

    static boolean isDuplicateKeyOnConstraint(Throwable failure, String constraintName) {
        if (constraintName == null || constraintName.isBlank()) {
            return false;
        }
        SQLException sqlEx = findSqlException(failure);
        if (sqlEx == null
                || sqlEx.getErrorCode() != MYSQL_DUPLICATE_KEY_CODE
                || !"23000".equals(sqlEx.getSQLState())) {
            return false;
        }
        String target = constraintName.strip().toLowerCase(Locale.ROOT);
        String extracted = extractDuplicateKeyName(sqlEx.getMessage());
        if (extracted != null) {
            return extracted.equals(target);
        }
        String raw = sqlEx.getMessage();
        return raw != null && raw.toLowerCase(Locale.ROOT).contains(target);
    }

    private static ErrorCode resolveMappedError(
            String rawMessage, Map<String, ErrorCode> constraintErrorMap, ErrorCode fallback) {
        if (rawMessage == null || constraintErrorMap == null || constraintErrorMap.isEmpty()) {
            return fallback;
        }
        String extractedKey = extractDuplicateKeyName(rawMessage);
        if (extractedKey != null) {
            for (var entry : constraintErrorMap.entrySet()) {
                if (extractedKey.equals(entry.getKey().toLowerCase(Locale.ROOT))) {
                    return entry.getValue();
                }
            }
            return fallback;
        }
        String lower = rawMessage.toLowerCase(Locale.ROOT);
        for (var entry : constraintErrorMap.entrySet()) {
            if (lower.contains(entry.getKey().toLowerCase(Locale.ROOT))) {
                return entry.getValue();
            }
        }
        return fallback;
    }

    private static String extractDuplicateKeyName(String rawMessage) {
        if (rawMessage == null) {
            return null;
        }
        Matcher matcher = DUPLICATE_KEY_NAME_PATTERN.matcher(rawMessage);
        if (!matcher.find()) {
            return null;
        }
        String keyToken = matcher.group(1);
        int lastDot = keyToken.lastIndexOf('.');
        String simpleName = lastDot >= 0 && lastDot + 1 < keyToken.length()
                ? keyToken.substring(lastDot + 1)
                : keyToken;
        return simpleName.toLowerCase(Locale.ROOT);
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
