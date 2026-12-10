package com.yifulu.market.infrastructure.mybatis.catalog;

import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import java.sql.SQLException;
import java.sql.SQLIntegrityConstraintViolationException;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.EnumSet;
import java.util.Locale;
import java.util.Set;

/** 关系型仓储包内通用编解码辅助（UTC 毫秒时间、交付方式布尔位与完整性约束异常识别）。 */
final class UtcDateTimeCodec {
    private static final int MYSQL_DUPLICATE_KEY = 1062;

    private UtcDateTimeCodec() {
    }

    static Instant truncateToMillis(Instant instant) {
        return instant == null ? null : instant.truncatedTo(ChronoUnit.MILLIS);
    }

    static LocalDateTime toUtcDateTime(Instant instant) {
        if (instant == null) {
            return null;
        }
        return LocalDateTime.ofInstant(truncateToMillis(instant), ZoneOffset.UTC);
    }

    static Instant toUtcInstant(LocalDateTime dateTime) {
        if (dateTime == null) {
            return null;
        }
        return dateTime.toInstant(ZoneOffset.UTC);
    }

    static Set<DeliveryMethod> decodeDeliveryMethods(boolean supportsShip, boolean supportsPickup) {
        var methods = EnumSet.noneOf(DeliveryMethod.class);
        if (supportsShip) {
            methods.add(DeliveryMethod.SHIP);
        }
        if (supportsPickup) {
            methods.add(DeliveryMethod.PICKUP);
        }
        return Set.copyOf(methods);
    }

    static String nullableForeignKey(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        return value.strip();
    }

    static String nonNullString(String value) {
        return value == null ? "" : value;
    }

    static int toTinyInt(boolean flag) {
        return flag ? 1 : 0;
    }

    static boolean isIntegrityConstraintViolation(Throwable throwable) {
        Throwable cursor = throwable;
        while (cursor != null) {
            if (cursor instanceof SQLIntegrityConstraintViolationException) {
                return true;
            }
            cursor = cursor.getCause();
        }
        return false;
    }

    static boolean isDuplicateKeyMatching(Throwable throwable, String... hints) {
        Throwable cursor = throwable;
        while (cursor != null) {
            if (cursor instanceof SQLException sqlEx
                    && sqlEx.getErrorCode() == MYSQL_DUPLICATE_KEY
                    && "23000".equals(sqlEx.getSQLState())) {
                String msg = sqlEx.getMessage() == null ? "" : sqlEx.getMessage().toLowerCase(Locale.ROOT);
                for (String hint : hints) {
                    if (msg.contains(hint.toLowerCase(Locale.ROOT))) {
                        return true;
                    }
                }
            }
            cursor = cursor.getCause();
        }
        return false;
    }
}
