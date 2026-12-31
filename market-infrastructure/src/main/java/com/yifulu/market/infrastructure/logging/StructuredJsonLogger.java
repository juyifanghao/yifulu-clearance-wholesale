package com.yifulu.market.infrastructure.logging;

import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.sql.SQLException;
import java.time.Clock;
import java.util.ArrayList;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/**
 * 纯 JDK 结构化单行 JSON 日志实现，供本地 JDK 宿主与无框架验收套件使用；
 * Spring Boot 正式宿主由 Slf4jDiagnosticLogAdapter 委托 SLF4J + MDC 输出，并复用本类的字段与异常栈脱敏器。
 */
public final class StructuredJsonLogger implements DiagnosticLogPort {
    private static final int MAX_STACK_CHARS = 16_384;
    private static final int MAX_NESTED_DEPTH = 8;
    private static final int MAX_SENSITIVE_KEY_CACHE_SIZE = 512;
    private static final ConcurrentHashMap<String, Boolean> SENSITIVE_KEY_CACHE = new ConcurrentHashMap<>();
    private static final Set<String> RESERVED_ENVELOPE_KEYS = Set.of(
            "timestamp", "level", "event", "exception", "errormessage", "sqlstate", "sqlerrorcode", "stacktrace");
    private static final Set<String> EXACT_REDACTED_KEYS = Set.of(
            "openid", "cookie", "setcookie",
            "receiver", "phone", "contactphone", "registerphone", "servicephone", "pickuppointphone",
            "address", "registeraddress", "pickupaddress", "pickuplocation",
            "taxid", "bankaccount", "email", "payernote", "bankreference");
    private static final List<String> SUBSTRING_REDACTED_TOKENS = List.of(
            "password", "secret", "token", "apikey", "privatekey", "authorization",
            "pickupcode", "pickuphash", "jdbcurl", "v3key", "authcode", "wechatcode", "verifycode", "oauthcode",
            "piikey", "encryptionkey", "backupkey", "bankaccount", "taxid");

    private static final Pattern PEM_BLOCK_PATTERN = Pattern.compile(
            "-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\\s\\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----");
    private static final Pattern URI_USERINFO_PATTERN = Pattern.compile(
            "((?:jdbc:)?[a-zA-Z][a-zA-Z0-9+.-]*://)([^\\s/@\"']+):([^\\s@\"']+)@");
    private static final Pattern JDBC_QUERY_PATTERN = Pattern.compile(
            "(jdbc:[a-zA-Z0-9]+://[^\\s?\"']+)\\?([^\\s\"')\\]]+)");
    private static final Pattern AUTH_SCHEME_PATTERN = Pattern.compile(
            "(?i)\\b(Bearer|Basic|WECHATPAY2-SHA256-RSA2048)\\s+([^\\s\"',;)\\]]+)");
    private static final Pattern JSON_SECRET_KV_PATTERN = Pattern.compile(
            "(?i)\"([a-z0-9_.-]*(?:password|passwd|pwd|secret|token|apikey|api_key|privatekey|private_key|"
                    + "v3key|v3_key|pickupcode|pickup_code|authcode|wechatcode|verifycode|oauthcode|openid|"
                    + "pii_keys|piikeys|backup_encryption_key|backupencryptionkey|tax_id|taxid|bank_account|bankaccount|"
                    + "authorization|cookie|x-supplier-key)[a-z0-9_.-]*)\"\\s*:\\s*\"([^\"]*)\"");
    private static final Pattern TEXT_SECRET_KV_PATTERN = Pattern.compile(
            "(?i)\\b([a-z0-9_.-]*(?:password|passwd|pwd|secret|token|apikey|api_key|privatekey|private_key|"
                    + "v3key|v3_key|pickupcode|pickup_code|authcode|wechatcode|verifycode|oauthcode|"
                    + "pii_keys|piikeys|backup_encryption_key|backupencryptionkey|"
                    + "x-supplier-key|authorization))[ \\t]*([=:])[ \\t]*([^\\s&,;\"')\\]]+)");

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
                root.put("errorMessage", redactSensitiveText(error.getMessage()));
            }
            SQLException sql = findSqlException(error);
            if (sql != null) {
                if (sql.getSQLState() != null) {
                    root.put("sqlState", sql.getSQLState());
                }
                root.put("sqlErrorCode", sql.getErrorCode());
            }
            root.put("stackTrace", formatStackTrace(sanitizeThrowable(error)));
        }
        sink.accept(encodeJsonObject(root));
    }

    public static String redactSensitiveText(String text) {
        if (text == null || text.isEmpty()) {
            return text;
        }
        boolean hasColon = false;
        boolean hasEquals = false;
        boolean hasQuote = false;
        boolean hasAt = false;
        boolean hasQuestion = false;
        boolean hasDash = false;
        boolean hasWhitespace = false;
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            switch (ch) {
                case ':' -> hasColon = true;
                case '=' -> hasEquals = true;
                case '"' -> hasQuote = true;
                case '@' -> hasAt = true;
                case '?' -> hasQuestion = true;
                case '-' -> hasDash = true;
                case ' ', '\t', '\n', '\r' -> hasWhitespace = true;
                default -> {
                    if (!hasWhitespace && Character.isWhitespace(ch)) {
                        hasWhitespace = true;
                    }
                }
            }
        }
        if (!hasColon && !hasEquals && !hasAt && !hasQuestion && !hasDash && !hasWhitespace) {
            return text;
        }
        String scrubbed = text;
        if (hasDash && scrubbed.contains("-----BEGIN ")) {
            scrubbed = PEM_BLOCK_PATTERN.matcher(scrubbed).replaceAll("[REDACTED_PRIVATE_KEY]");
        }
        if (hasAt && hasColon && scrubbed.contains("://")) {
            scrubbed = URI_USERINFO_PATTERN.matcher(scrubbed).replaceAll("$1[REDACTED]@");
        }
        if (hasQuestion && hasColon && scrubbed.contains("jdbc:")) {
            scrubbed = JDBC_QUERY_PATTERN.matcher(scrubbed).replaceAll("$1?[REDACTED_JDBC_PARAMS]");
        }
        if (hasWhitespace && mayContainAuthScheme(scrubbed)) {
            scrubbed = AUTH_SCHEME_PATTERN.matcher(scrubbed).replaceAll("$1 [REDACTED]");
        }
        if (hasQuote && hasColon) {
            scrubbed = JSON_SECRET_KV_PATTERN.matcher(scrubbed).replaceAll("\"$1\":\"[REDACTED]\"");
        }
        if (hasEquals || hasColon) {
            scrubbed = TEXT_SECRET_KV_PATTERN.matcher(scrubbed).replaceAll("$1$2[REDACTED]");
        }
        return scrubbed;
    }

    private static boolean mayContainAuthScheme(String text) {
        return containsIgnoreCase(text, "bearer")
                || containsIgnoreCase(text, "basic")
                || containsIgnoreCase(text, "wechatpay2");
    }

    private static boolean containsIgnoreCase(String text, String lowerNeedle) {
        int needleLen = lowerNeedle.length();
        int maxStart = text.length() - needleLen;
        if (maxStart < 0) {
            return false;
        }
        char firstLower = lowerNeedle.charAt(0);
        char firstUpper = Character.toUpperCase(firstLower);
        for (int i = 0; i <= maxStart; i++) {
            char ch = text.charAt(i);
            if ((ch == firstLower || ch == firstUpper)
                    && text.regionMatches(true, i, lowerNeedle, 0, needleLen)) {
                return true;
            }
        }
        return false;
    }

    /**
     * 克隆异常链（含 cause 与 suppressed，带环检测），保留原始异常类名与完整调用栈帧，
     * 同时对每一层异常消息执行敏感凭证脱敏，避免驱动/网关异常将口令或密钥写入日志。
     */
    public static Throwable sanitizeThrowable(Throwable error) {
        if (error == null) {
            return null;
        }
        return sanitizeThrowableRecursive(error, new IdentityHashMap<>(), 0);
    }

    private static Throwable sanitizeThrowableRecursive(Throwable error,
            IdentityHashMap<Throwable, Throwable> seen, int depth) {
        if (error == null || depth >= 16) {
            return null;
        }
        Throwable existing = seen.get(error);
        if (existing != null) {
            return existing;
        }
        String redactedMsg = redactSensitiveText(error.getMessage());
        var proxy = new SanitizedThrowable(error.getClass().getName(), redactedMsg, error.getStackTrace());
        seen.put(error, proxy);
        Throwable cause = error.getCause();
        if (cause != null && cause != error && !seen.containsKey(cause)) {
            Throwable cleanCause = sanitizeThrowableRecursive(cause, seen, depth + 1);
            if (cleanCause != null) {
                proxy.initCause(cleanCause);
            }
        }
        for (Throwable sup : error.getSuppressed()) {
            if (sup != null && !seen.containsKey(sup)) {
                Throwable cleanSup = sanitizeThrowableRecursive(sup, seen, depth + 1);
                if (cleanSup != null) {
                    proxy.addSuppressed(cleanSup);
                }
            }
        }
        return proxy;
    }

    private static final class SanitizedThrowable extends Throwable {
        private final String originalClassName;

        SanitizedThrowable(String originalClassName, String sanitizedMessage, StackTraceElement[] stack) {
            super(sanitizedMessage);
            this.originalClassName = originalClassName;
            setStackTrace(stack == null ? new StackTraceElement[0] : stack);
        }

        @Override
        public Throwable fillInStackTrace() {
            return this;
        }

        @Override
        public String toString() {
            String msg = getLocalizedMessage();
            return (msg == null || msg.isEmpty()) ? originalClassName : originalClassName + ": " + msg;
        }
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
        Boolean cached = SENSITIVE_KEY_CACHE.get(key);
        if (cached != null) {
            return cached;
        }
        boolean sensitive = computeSensitiveKey(key);
        if (SENSITIVE_KEY_CACHE.size() < MAX_SENSITIVE_KEY_CACHE_SIZE) {
            SENSITIVE_KEY_CACHE.putIfAbsent(key, sensitive);
        }
        return sensitive;
    }

    private static boolean computeSensitiveKey(String key) {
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
            map.forEach((k, entryValue) -> {
                if (k == null) {
                    return;
                }
                String keyStr = k.toString();
                if (isSensitiveKey(keyStr)) {
                    nested.put(keyStr, "[REDACTED]");
                } else {
                    nested.put(keyStr, sanitizeValue(entryValue, depth + 1));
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
        if (value instanceof CharSequence cs) {
            return redactSensitiveText(cs.toString());
        }
        return value;
    }

    public static String sanitizeSingleLine(Object value) {
        if (value == null) {
            return "";
        }
        Object clean = sanitizeValue(value, 0);
        String raw = clean instanceof Map<?, ?> map ? encodeJsonObject(castStringMap(map)) : clean.toString();
        return redactSensitiveText(raw).replace("\r", "\\r").replace("\n", "\\n");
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
