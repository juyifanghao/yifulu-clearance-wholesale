package com.yifulu.market.app.spring;

import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.infrastructure.logging.StructuredJsonLogger;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;

/**
 * Spring 正式宿主诊断日志适配器：将递归脱敏后的结构化字段注入 SLF4J MDC，
 * 并通过 sanitizeThrowable 对异常链消息脱敏后再交由 Logback 输出完整栈帧与 SQLState。
 */
public final class Slf4jDiagnosticLogAdapter implements DiagnosticLogPort {
    private static final Logger LOGGER = LoggerFactory.getLogger("com.yifulu.market.diagnostic");
    private static final Set<String> RESERVED_MDC_KEYS = Set.of("event", "sqlstate", "sqlerrorcode");

    @Override
    public void info(String event, Map<String, Object> fields) {
        if (!LOGGER.isInfoEnabled()) {
            return;
        }
        withMdc(event, fields, null, () -> LOGGER.info(StructuredJsonLogger.sanitizeSingleLine(
                event == null ? "diagnostic.info" : event)));
    }

    @Override
    public void warn(String event, Map<String, Object> fields, Throwable error) {
        if (!LOGGER.isWarnEnabled()) {
            return;
        }
        Throwable safeError = StructuredJsonLogger.sanitizeThrowable(error);
        withMdc(event, fields, error, () -> {
            String msg = StructuredJsonLogger.sanitizeSingleLine(event == null ? "diagnostic.warn" : event);
            if (safeError != null) {
                LOGGER.warn(msg, safeError);
            } else {
                LOGGER.warn(msg);
            }
        });
    }

    @Override
    public void error(String event, Map<String, Object> fields, Throwable error) {
        if (!LOGGER.isErrorEnabled()) {
            return;
        }
        Throwable safeError = StructuredJsonLogger.sanitizeThrowable(error);
        withMdc(event, fields, error, () -> {
            String msg = StructuredJsonLogger.sanitizeSingleLine(event == null ? "diagnostic.error" : event);
            if (safeError != null) {
                LOGGER.error(msg, safeError);
            } else {
                LOGGER.error(msg);
            }
        });
    }

    private static void withMdc(String event, Map<String, Object> fields, Throwable rawErrorForSql, Runnable action) {
        Map<String, String> previous = MDC.getCopyOfContextMap();
        var addedKeys = new ArrayList<String>();
        try {
            if (fields != null) {
                StructuredJsonLogger.sanitizeFields(fields).forEach((k, v) -> {
                    if (k == null || v == null)
                        return;
                    String outKey = RESERVED_MDC_KEYS.contains(k.toLowerCase(Locale.ROOT)) ? "field_" + k : k;
                    putMdc(addedKeys, outKey, StructuredJsonLogger.sanitizeSingleLine(v));
                });
            }
            putMdc(addedKeys, "event", StructuredJsonLogger.sanitizeSingleLine(event == null ? "unknown" : event));
            if (rawErrorForSql != null) {
                SQLException sql = StructuredJsonLogger.findSqlException(rawErrorForSql);
                if (sql != null) {
                    if (sql.getSQLState() != null) {
                        putMdc(addedKeys, "sqlState", StructuredJsonLogger.sanitizeSingleLine(sql.getSQLState()));
                    }
                    putMdc(addedKeys, "sqlErrorCode", String.valueOf(sql.getErrorCode()));
                }
            }
            action.run();
        } finally {
            if (previous == null) {
                for (String key : addedKeys) {
                    MDC.remove(key);
                }
            } else {
                MDC.setContextMap(previous);
            }
        }
    }

    private static void putMdc(ArrayList<String> addedKeys, String key, String value) {
        MDC.put(key, value);
        addedKeys.add(key);
    }
}
