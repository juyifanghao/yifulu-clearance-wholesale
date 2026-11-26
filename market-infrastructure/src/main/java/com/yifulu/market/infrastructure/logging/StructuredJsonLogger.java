package com.yifulu.market.infrastructure.logging;

import com.yifulu.market.domain.shared.DiagnosticLogPort;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.sql.SQLException;
import java.time.Clock;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Consumer;

/**
 * 纯 JDK 结构化单行 JSON 日志实现，供本地 JDK 宿主与无框架验收套件使用；
 * Spring Boot 正式宿主由 Slf4jDiagnosticLogAdapter 委托 SLF4J + MDC 输出。
 */
public final class StructuredJsonLogger implements DiagnosticLogPort {
    private static final int MAX_STACK_CHARS = 16_384;
    private static final int MAX_NESTED_DEPTH = 8;
    private static final Set<String> RESERVED_ENVELOPE_KEYS = Set.of(
            "timestamp", "level", "event", "exception", "errormessage", "sqlstate", "sqlerrorcode", "stacktrace");
    private static final Set<String> EXACT_REDACTED_KEYS = Set.of("openid", "cookie", "setcookie");
    private static final List<String> SUBSTRING_REDACTED_TOKENS = List.of(
            "password", "secret", "token", "apikey", "privatekey", "authorization",
            "pickupcode", "pickuphash", "jdbcurl", "v3key", "authcode", "wechatcode", "verifycode", "oauthcode");

    private final Clock clock;
    private final Consumer<String> sink;

    public StructuredJsonLogger(Clock clock, Consumer<String> sink) {
        this.clock = Objects.requireNonNull(clock, "clock");
        this.sink = Objects.requireNonNull(sink, "sink");
    }

    @Override
    public void info(String event, Map<String, Object> fields) {
        emit("INFO", event, fields, null);
    }

    @Override
    public void warn(String event, Map<String, Object> fields, Throwable error) {
        emit("WARN", event, fields, error);
    }

    @Override
    public void error(String event, Map<String, Object> fields, Throwable error) {
        emit("ERROR", event, fields, error);
    }

    private void emit(String level, String event, Map<String, Object> fields, Throwable error) {
        var root = new LinkedHashMap<String, Object>();
        root.put("timestamp", clock.instant().toString());
        root.put("level", level);
        root.put("event", event == null ? "unknown" : event);
        if (fields != null && !fields.isEmpty()) {
            sanitizeFields(fields).forEach((k, v) -> {
                String outKey = RESERVED_ENVELOPE_KEYS.contains(k.toLowerCase(Locale.ROOT)) ? "field_" + k : k;
                root.put(outKey, v);
            });
        }
        if (error != null) {
            root.put("exception", error.getClass().getName());
            if (error.getMessage() != null && !error.getMessage().isBlank()) {
                root.put("errorMessage", error.getMessage());
            }
            SQLException sql = findSqlException(error);
            if (sql != null) {
                if (sql.getSQLState() != null) {
                    root.put("sqlState", sql.getSQLState());
                }
                root.put("sqlErrorCode", sql.getErrorCode());
            }
            root.put("stackTrace", formatStackTrace(error));
        }
        sink.accept(encodeJsonObject(root));
    }

    public static Map<String, Object> sanitizeFields(Map<String, Object> fields) {
        var sanitized = new LinkedHashMap<String, Object>();
        if (fields == null) {
            return sanitized;
        }
        fields.forEach((k, v) -> {
            if (k == null) {
                return;
            }
            if (isSensitiveKey(k)) {
                sanitized.put(k, "[REDACTED]");
            } else {
                sanitized.put(k, sanitizeValue(v, 0));
            }
        });
        return sanitized;
    }

    public static boolean isSensitiveKey(String key) {
        if (key == null) {
            return false;
        }
        String normalized = key.toLowerCase(Locale.ROOT).replace("_", "").replace("-", "");
        if (EXACT_REDACTED_KEYS.contains(normalized)) {
            return true;
        }
        for (String token : SUBSTRING_REDACTED_TOKENS) {
            if (normalized.contains(token)) {
                return true;
            }
        }
        return false;
    }

    public static Object sanitizeValue(Object value, int depth) {
        if (value == null) {
            return null;
        }
        if (depth >= MAX_NESTED_DEPTH) {
            return "[MAX_DEPTH]";
        }
        if (value instanceof Map<?, ?> map) {
            var nested = new LinkedHashMap<String, Object>();
            map.forEach((k, v) -> {
                if (k == null) {
                    return;
                }
                String keyStr = k.toString();
                if (isSensitiveKey(keyStr)) {
                    nested.put(keyStr, "[REDACTED]");
                } else {
                    nested.put(keyStr, sanitizeValue(v, depth + 1));
                }
            });
            return nested;
        }
        if (value instanceof Iterable<?> items) {
            var list = new ArrayList<Object>();
            for (Object item : items) {
                list.add(sanitizeValue(item, depth + 1));
            }
            return list;
        }
        return value;
    }

    public static String sanitizeSingleLine(Object value) {
        if (value == null) {
            return "";
        }
        Object clean = sanitizeValue(value, 0);
        String raw = clean instanceof Map<?, ?> map ? encodeJsonObject(castStringMap(map)) : clean.toString();
        return raw.replace("\r", "\\r").replace("\n", "\\n");
    }

    private static Map<String, Object> castStringMap(Map<?, ?> map) {
        var copy = new LinkedHashMap<String, Object>();
        map.forEach((k, v) -> {
            if (k != null) {
                copy.put(k.toString(), v);
            }
        });
        return copy;
    }

    public static SQLException findSqlException(Throwable error) {
        int depth = 0;
        for (Throwable cur = error; cur != null && depth < 16; cur = cur.getCause(), depth++) {
            if (cur instanceof SQLException sql) {
                return sql;
            }
        }
        return null;
    }

    private static String formatStackTrace(Throwable error) {
        var sw = new StringWriter(1024);
        try (var pw = new PrintWriter(sw)) {
            error.printStackTrace(pw);
        }
        String text = sw.toString();
        return text.length() <= MAX_STACK_CHARS ? text : text.substring(0, MAX_STACK_CHARS) + "\n...[truncated]";
    }

    private static String encodeJsonObject(Map<String, Object> map) {
        var sb = new StringBuilder(256);
        sb.append('{');
        boolean first = true;
        for (var entry : map.entrySet()) {
            if (!first) {
                sb.append(',');
            }
            first = false;
            appendJsonString(sb, entry.getKey());
            sb.append(':');
            appendJsonValue(sb, entry.getValue());
        }
        sb.append('}');
        return sb.toString();
    }

    private static void appendJsonValue(StringBuilder sb, Object value) {
        if (value == null) {
            sb.append("null");
        } else if (value instanceof Boolean || value instanceof Integer || value instanceof Long) {
            sb.append(value);
        } else if (value instanceof Number n) {
            double d = n.doubleValue();
            if (Double.isFinite(d)) {
                sb.append(n);
            } else {
                appendJsonString(sb, n.toString());
            }
        } else if (value instanceof Map<?, ?> nested) {
            sb.append(encodeJsonObject(castStringMap(nested)));
        } else if (value instanceof Iterable<?> items) {
            sb.append('[');
            boolean first = true;
            for (Object item : items) {
                if (!first) {
                    sb.append(',');
                }
                first = false;
                appendJsonValue(sb, item);
            }
            sb.append(']');
        } else {
            appendJsonString(sb, value.toString());
        }
    }

    private static void appendJsonString(StringBuilder sb, String s) {
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            switch (ch) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (ch < 0x20) {
                        sb.append(String.format("\\u%04x", (int) ch));
                    } else {
                        sb.append(ch);
                    }
                }
            }
        }
        sb.append('"');
    }
}
