package com.yifulu.market.infrastructure.logging;

import java.sql.SQLException;
import java.util.ArrayList;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/**
 * 纯 JDK 日志敏感字段与异常链脱敏工具（零框架、无手写 JSON 序列化）。
 */
public final class LogRedactor {
    private static final int MAX_NESTED_DEPTH = 8;
    private static final int MAX_THROWABLE_DEPTH = 16;
    private static final int MAX_SENSITIVE_KEY_CACHE_SIZE = 512;
    private static final ConcurrentHashMap<String, Boolean> SENSITIVE_KEY_CACHE = new ConcurrentHashMap<>();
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
    private static final String WECHAT_QUOTED_PARAM = "[a-zA-Z0-9_.-]++=\"[^\"\\r\\n]*+\"";
    private static final String WECHAT_CONT_SEGMENT = WECHAT_QUOTED_PARAM
            + "|(?:mchid|sp_mchid|sub_mchid|nonce_str|timestamp|serial_no|signature|sig)=[^\\s\",;)\\]}]++";
    private static final String WECHAT_FIRST_SEGMENT = WECHAT_QUOTED_PARAM
            + "|(?!\\[REDACTED\\](?:$|[\\s\",;)\\]}]))(?:\\[REDACTED\\])?[^\\s\",;)\\]}]++";
    private static final Pattern WECHATPAY_AUTH_PATTERN = Pattern.compile(
            "(?i)\\b(WECHATPAY2-SHA256-RSA2048)[ \\t]++"
                    + "(?:\\[REDACTED\\](?:,[ \\t]*+(?:" + WECHAT_CONT_SEGMENT + "))++"
                    + "|(?:" + WECHAT_FIRST_SEGMENT + ")(?:,[ \\t]*+(?:" + WECHAT_CONT_SEGMENT + "))*+)");
    private static final Pattern AUTH_SCHEME_PATTERN = Pattern.compile(
            "(?i)\\b(Bearer|Basic)\\s+(?!\\[REDACTED\\](?:$|[\\s\"',;)\\]}]))((?:\\[REDACTED\\])?[^\\s\"',;)\\]}]+)");
    private static final Pattern JSON_SECRET_KV_PATTERN = Pattern.compile(
            "(?i)\"([a-z0-9_.-]*(?:password|passwd|pwd|secret|token|apikey|api_key|privatekey|private_key|"
                    + "v3key|v3_key|pickupcode|pickup_code|authcode|wechatcode|verifycode|oauthcode|openid|"
                    + "pii_keys|piikeys|backup_encryption_key|backupencryptionkey|tax_id|taxid|bank_account|bankaccount|"
                    + "authorization|cookie|x-supplier-key)[a-z0-9_.-]*)\"\\s*:\\s*\"([^\"]*)\"");
    private static final Pattern TEXT_SECRET_KV_PATTERN = Pattern.compile(
            "(?i)\\b([a-z0-9_.-]*(?:password|passwd|pwd|secret|token|apikey|api_key|privatekey|private_key|"
                    + "v3key|v3_key|pickupcode|pickup_code|authcode|wechatcode|verifycode|oauthcode|"
                    + "pii_keys|piikeys|backup_encryption_key|backupencryptionkey|"
                    + "x-supplier-key|authorization))[ \\t]*([=:])[ \\t]*(?!\\[REDACTED\\](?:$|[\\s&,;\"')\\]}]))((?:\\[REDACTED\\])?[^\\s&,;\"')\\]}]+)");

    private LogRedactor() {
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
            if (containsIgnoreCase(scrubbed, "wechatpay2")) {
                scrubbed = WECHATPAY_AUTH_PATTERN.matcher(scrubbed).replaceAll("$1 [REDACTED]");
            }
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
        if (error == null || depth >= MAX_THROWABLE_DEPTH) {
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
        String raw = clean instanceof CharSequence ? clean.toString() : redactSensitiveText(clean.toString());
        return raw.replace("\r", "\\r").replace("\n", "\\n");
    }

    public static SQLException findSqlException(Throwable error) {
        int depth = 0;
        for (Throwable cur = error; cur != null && depth < MAX_THROWABLE_DEPTH; cur = cur.getCause(), depth++) {
            if (cur instanceof SQLException sql) {
                return sql;
            }
        }
        return null;
    }
}
