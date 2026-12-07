package com.yifulu.market.infrastructure.cloud;

import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import java.net.URI;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 生产环境（{@code profile=prod}）启动期 Fail-Fast 安全配置强校验守卫。
 *
 * <p>核心安全原则：
 * <ul>
 *   <li>启动时一次性收集全部 8 类安全违规项并拒绝启动，禁止带病上线；</li>
 *   <li>异常消息与报告仅列出违规配置键名、规则码与固定安全说明，<strong>严禁打印任何配置值明文</strong>；</li>
 *   <li>纯 JDK 17，零 Spring 依赖，可在应用启动最早期执行。</li>
 * </ul>
 */
public final class ProdConfigFailFastGuard {

    /** 生产数据库密码最小长度要求。 */
    public static final int MIN_DB_PASSWORD_LENGTH = 16;

    /** 字段级加密主密钥与盲索引胡椒解码后最小字节长度（256 bit）。 */
    public static final int MIN_ENCRYPTION_KEY_BYTES = 32;

    /** 阿里云 OSS 私有凭证预签名 URL 最大有效期上限（60 秒）。 */
    public static final int MAX_OSS_PRESIGN_TTL_SECONDS = (int) ObjectStorageAccessPort.MAX_PRESIGN_TTL_SECONDS;

    private static final Set<String> WEAK_PASSWORD_TOKENS = Set.of(
            "1234", "123456", "12345678", "root", "password", "passwd", "admin",
            "changeme", "default", "qwerty", "secret", "test", "yifulu123");

    private static final Set<String> PLACEHOLDER_KEY_TOKENS = Set.of(
            "dev", "test", "default", "changeme", "placeholder", "example", "sample", "dummy");

    private static final Set<String> FORBIDDEN_PROD_STORAGE_MODES = Set.of("memory", "h2", "file", "local");

    private static final Set<String> FORBIDDEN_PROD_PAYMENT_CHANNELS = Set.of("test", "mock", "simulated", "fake");

    private static final List<String> PROFILE_KEYS = List.of("APP_PROFILE", "SPRING_PROFILES_ACTIVE", "YIFULU_PROFILE");
    private static final List<String> DEV_MODE_KEYS = List.of("DEV_MODE", "YIFULU_DEV_MODE");
    private static final List<String> TEST_PAY_KEYS = List.of("ALLOW_TEST_PAY", "YIFULU_ALLOW_TEST_PAY",
            "allowTestPay");
    private static final List<String> PAYMENT_CHANNEL_KEYS = List.of("PAYMENT_CHANNEL", "YIFULU_PAYMENT_CHANNEL");
    private static final List<String> STORAGE_MODE_KEYS = List.of("STORAGE_MODE", "YIFULU_STORAGE_MODE");
    private static final List<String> DB_URL_KEYS = List.of("DB_JDBC_URL", "SPRING_DATASOURCE_URL");
    private static final List<String> DB_PASSWORD_KEYS = List.of("DB_PASSWORD", "SPRING_DATASOURCE_PASSWORD");
    private static final List<String> CORS_ORIGIN_KEYS = List.of("CORS_ALLOWED_ORIGINS", "YIFULU_CORS_ALLOWED_ORIGINS");

    private ProdConfigFailFastGuard() {
    }

    /** 生产安全违规分类码。 */
    public enum ViolationCode {
        TEST_OR_DEV_MODE_ENABLED, DB_URL_MISSING_UTC_TIMEZONE, DB_PASSWORD_WEAK_OR_MISSING, PII_KEY_WEAK_OR_SHORT, OSS_SECURITY_CONFIG_INVALID, CORS_WILDCARD_FORBIDDEN, SESSION_COOKIE_INSECURE, ICP_FILING_NO_MISSING
    }

    /** 单项配置安全违规条目（绝不保存配置值明文）。 */
    public record ConfigViolation(String configKey, ViolationCode code, String reason) {
        public ConfigViolation {
            Objects.requireNonNull(configKey, "configKey");
            Objects.requireNonNull(code, "code");
            Objects.requireNonNull(reason, "reason");
        }
    }

    /** 启动核查报告。 */
    public record ValidationReport(boolean prodActive, List<ConfigViolation> violations) {
        public ValidationReport {
            violations = violations == null ? List.of() : List.copyOf(violations);
        }

        public boolean passed() {
            return violations.isEmpty();
        }
    }

    /** 生产配置启动 Fail-Fast 阻断异常（仅含违规键名与固定规则说明，零敏感值回显）。 */
    public static final class ProdConfigViolationException extends IllegalStateException {
        private final List<ConfigViolation> violations;

        public ProdConfigViolationException(List<ConfigViolation> violations) {
            super(formatMessage(violations));
            this.violations = List.copyOf(violations);
        }

        public List<ConfigViolation> violations() {
            return violations;
        }

        private static String formatMessage(List<ConfigViolation> violations) {
            String keys = violations.stream()
                    .map(ConfigViolation::configKey)
                    .distinct()
                    .collect(Collectors.joining(", "));
            String details = violations.stream()
                    .map(v -> v.configKey() + "[" + v.code() + "]: " + v.reason())
                    .collect(Collectors.joining("; "));
            return "生产环境配置安全核查未通过，已拒绝启动。违规键名=[" + keys + "]；详情: " + details;
        }
    }

    /**
     * 对环境变量映射执行生产配置核查；若处于 {@code prod} 且存在任一违规，立即抛出 {@link ProdConfigViolationException}。
     */
    public static ValidationReport verifyOrThrow(Map<String, String> env) {
        ValidationReport report = evaluate(env);
        if (!report.passed()) {
            throw new ProdConfigViolationException(report.violations());
        }
        return report;
    }

    /** 评估环境变量映射并返回全量违规清单（不抛异常，便于诊断与测试断言）。 */
    public static ValidationReport evaluate(Map<String, String> env) {
        Map<String, String> safeEnv = env == null ? Collections.emptyMap() : env;
        if (!isProdProfile(safeEnv)) {
            return new ValidationReport(false, List.of());
        }
        List<ConfigViolation> violations = new ArrayList<>();
        checkRuntimeAndPaymentMode(safeEnv, violations);
        checkDatabaseUrl(safeEnv, violations);
        checkDatabasePassword(safeEnv, violations);
        checkEncryptionKeys(safeEnv, violations);
        checkOssIsolationAndTls(safeEnv, violations);
        checkCorsOrigins(safeEnv, violations);
        checkSessionCookieFlags(safeEnv, violations);
        checkIcpFilingNumber(safeEnv, violations);
        return new ValidationReport(true, violations);
    }

    /** 判断当前是否启用了生产环境配置（遍历全部别名键，任一包含 prod/production 即激活）。 */
    public static boolean isProdProfile(Map<String, String> env) {
        if (env == null || env.isEmpty()) {
            return false;
        }
        for (String key : PROFILE_KEYS) {
            if (containsProdProfileToken(env.get(key))) {
                return true;
            }
        }
        return false;
    }

    private static boolean containsProdProfileToken(String raw) {
        if (raw == null || raw.isBlank()) {
            return false;
        }
        for (String token : raw.split(",")) {
            String normalized = token.strip().toLowerCase(Locale.ROOT);
            if ("prod".equals(normalized) || "production".equals(normalized)) {
                return true;
            }
        }
        return false;
    }

    private static void checkRuntimeAndPaymentMode(Map<String, String> env, List<ConfigViolation> violations) {
        for (String key : DEV_MODE_KEYS) {
            if (isTrueFlag(env.get(key))) {
                violations.add(new ConfigViolation(
                        key, ViolationCode.TEST_OR_DEV_MODE_ENABLED, "生产环境严禁开启开发模式"));
            }
        }
        for (String key : TEST_PAY_KEYS) {
            if (isTrueFlag(env.get(key))) {
                violations.add(new ConfigViolation(
                        key, ViolationCode.TEST_OR_DEV_MODE_ENABLED, "生产环境严禁启用测试支付开关"));
            }
        }
        for (String key : PAYMENT_CHANNEL_KEYS) {
            String payChannel = env.get(key);
            if (payChannel != null && containsForbiddenToken(payChannel, FORBIDDEN_PROD_PAYMENT_CHANNELS)) {
                violations.add(new ConfigViolation(
                        key, ViolationCode.TEST_OR_DEV_MODE_ENABLED, "生产环境严禁启用测试/模拟支付通道"));
            }
        }
        for (String key : STORAGE_MODE_KEYS) {
            String storageMode = env.get(key);
            if (storageMode != null
                    && FORBIDDEN_PROD_STORAGE_MODES.contains(storageMode.strip().toLowerCase(Locale.ROOT))) {
                violations.add(new ConfigViolation(
                        key, ViolationCode.TEST_OR_DEV_MODE_ENABLED, "生产环境严禁使用内存/H2/本地文件存储模式"));
            }
        }
    }

    private static void checkDatabaseUrl(Map<String, String> env, List<ConfigViolation> violations) {
        List<String> presentKeys = collectPresentKeys(env, DB_URL_KEYS);
        if (presentKeys.isEmpty()) {
            violations.add(new ConfigViolation(
                    "DB_JDBC_URL", ViolationCode.DB_URL_MISSING_UTC_TIMEZONE, "生产 MySQL JDBC URL 缺失"));
            return;
        }
        for (String key : presentKeys) {
            validateSingleDatabaseUrl(key, env.get(key), violations);
        }
    }

    private static void validateSingleDatabaseUrl(String reportedKey, String url, List<ConfigViolation> violations) {
        if (url == null || url.isBlank()) {
            violations.add(new ConfigViolation(
                    reportedKey, ViolationCode.DB_URL_MISSING_UTC_TIMEZONE, "生产 MySQL JDBC URL 缺失"));
            return;
        }
        String trimmed = url.strip();
        String lower = trimmed.toLowerCase(Locale.ROOT);
        if (lower.startsWith("jdbc:h2:")) {
            violations.add(new ConfigViolation(
                    reportedKey, ViolationCode.TEST_OR_DEV_MODE_ENABLED, "生产环境严禁使用 H2 数据库"));
            return;
        }
        if (!lower.startsWith("jdbc:mysql:") || !hasUtcServerTimezoneParam(trimmed)) {
            violations.add(new ConfigViolation(
                    reportedKey,
                    ViolationCode.DB_URL_MISSING_UTC_TIMEZONE,
                    "生产数据库必须为 MySQL 且 JDBC URL 必须显式配置 serverTimezone=UTC"));
        }
    }

    private static void checkDatabasePassword(Map<String, String> env, List<ConfigViolation> violations) {
        List<String> presentKeys = collectPresentKeys(env, DB_PASSWORD_KEYS);
        if (presentKeys.isEmpty()) {
            violations.add(new ConfigViolation(
                    "DB_PASSWORD", ViolationCode.DB_PASSWORD_WEAK_OR_MISSING, "生产数据库密码不能为空"));
            return;
        }
        for (String key : presentKeys) {
            validateSingleDatabasePassword(key, env.get(key), violations);
        }
    }

    private static void validateSingleDatabasePassword(
            String reportedKey,
            String password,
            List<ConfigViolation> violations) {
        if (password == null || password.isBlank()) {
            violations.add(new ConfigViolation(
                    reportedKey, ViolationCode.DB_PASSWORD_WEAK_OR_MISSING, "生产数据库密码不能为空"));
            return;
        }
        if (password.length() < MIN_DB_PASSWORD_LENGTH || isWeakPassword(password)) {
            violations.add(new ConfigViolation(
                    reportedKey,
                    ViolationCode.DB_PASSWORD_WEAK_OR_MISSING,
                    "生产数据库密码长度不足 16 位或命中弱口令黑名单"));
        }
    }

    private static void checkEncryptionKeys(Map<String, String> env, List<ConfigViolation> violations) {
        String masterKey = env.get("PII_MASTER_KEY");
        String blindPepper = env.get("BLIND_INDEX_PEPPER");
        byte[] decodedMaster = validateSingleEncryptionKey("PII_MASTER_KEY", masterKey, violations);
        byte[] decodedPepper = validateSingleEncryptionKey("BLIND_INDEX_PEPPER", blindPepper, violations);
        boolean sameDecodedBytes = decodedMaster != null && decodedPepper != null
                && Arrays.equals(decodedMaster, decodedPepper);
        boolean sameNormalizedText = masterKey != null
                && blindPepper != null
                && !masterKey.isBlank()
                && masterKey.strip().equals(blindPepper.strip());
        if (sameDecodedBytes || sameNormalizedText) {
            violations.add(new ConfigViolation(
                    "BLIND_INDEX_PEPPER",
                    ViolationCode.PII_KEY_WEAK_OR_SHORT,
                    "盲索引胡椒密钥禁止与字段加密主密钥相同"));
        }
    }

    private static byte[] validateSingleEncryptionKey(
            String keyName,
            String rawValue,
            List<ConfigViolation> violations) {
        if (rawValue == null || rawValue.isBlank()) {
            violations.add(new ConfigViolation(keyName, ViolationCode.PII_KEY_WEAK_OR_SHORT, "字段加密密钥缺失"));
            return null;
        }
        String trimmed = rawValue.strip();
        if (containsForbiddenToken(trimmed, PLACEHOLDER_KEY_TOKENS)) {
            violations.add(new ConfigViolation(
                    keyName, ViolationCode.PII_KEY_WEAK_OR_SHORT, "字段加密密钥包含 dev/test/default 等占位字样"));
            return null;
        }
        byte[] decoded = decodeKeyBytes(trimmed);
        if (decoded == null || decoded.length < MIN_ENCRYPTION_KEY_BYTES || isAllIdenticalBytes(decoded)) {
            violations.add(new ConfigViolation(
                    keyName,
                    ViolationCode.PII_KEY_WEAK_OR_SHORT,
                    "字段加密密钥解码后不足 32 字节（256 bit）或熵值退化"));
            return null;
        }
        return decoded;
    }

    private static void checkOssIsolationAndTls(Map<String, String> env, List<ConfigViolation> violations) {
        String endpoint = env.get("OSS_ENDPOINT");
        if (!isValidHttpsUrl(endpoint)) {
            violations.add(new ConfigViolation(
                    "OSS_ENDPOINT", ViolationCode.OSS_SECURITY_CONFIG_INVALID, "生产 OSS 端点缺失或未启用 HTTPS"));
        }
        String cdnBase = env.get("OSS_PUBLIC_CDN_BASE_URL");
        if (cdnBase != null && !cdnBase.isBlank() && !isValidHttpsUrl(cdnBase)) {
            violations.add(new ConfigViolation(
                    "OSS_PUBLIC_CDN_BASE_URL",
                    ViolationCode.OSS_SECURITY_CONFIG_INVALID,
                    "生产 OSS 公有 CDN 地址必须启用 HTTPS"));
        }
        String publicBucket = env.get("OSS_PUBLIC_BUCKET");
        String privateBucket = env.get("OSS_PRIVATE_BUCKET");
        if (publicBucket == null || publicBucket.isBlank() || privateBucket == null || privateBucket.isBlank()) {
            violations.add(new ConfigViolation(
                    "OSS_PUBLIC_BUCKET/OSS_PRIVATE_BUCKET",
                    ViolationCode.OSS_SECURITY_CONFIG_INVALID,
                    "生产 OSS 必须同时配置公有桶与私有桶"));
        } else if (publicBucket.strip().equalsIgnoreCase(privateBucket.strip())) {
            violations.add(new ConfigViolation(
                    "OSS_PUBLIC_BUCKET/OSS_PRIVATE_BUCKET",
                    ViolationCode.OSS_SECURITY_CONFIG_INVALID,
                    "生产 OSS 必须启用公私分桶隔离，严禁两桶同名"));
        }
        checkOssPresignTtl(env.get("OSS_PRESIGN_MAX_TTL_SECONDS"), violations);
    }

    private static void checkOssPresignTtl(String rawTtl, List<ConfigViolation> violations) {
        if (rawTtl == null || rawTtl.isBlank()) {
            violations.add(new ConfigViolation(
                    "OSS_PRESIGN_MAX_TTL_SECONDS",
                    ViolationCode.OSS_SECURITY_CONFIG_INVALID,
                    "生产 OSS 必须显式配置预签名有效期上限且不超过 60 秒"));
            return;
        }
        try {
            int ttlSeconds = Integer.parseInt(rawTtl.strip());
            if (ttlSeconds < 1 || ttlSeconds > MAX_OSS_PRESIGN_TTL_SECONDS) {
                violations.add(new ConfigViolation(
                        "OSS_PRESIGN_MAX_TTL_SECONDS",
                        ViolationCode.OSS_SECURITY_CONFIG_INVALID,
                        "生产 OSS 预签名有效期上限必须在 1 到 60 秒之间"));
            }
        } catch (NumberFormatException e) {
            violations.add(new ConfigViolation(
                    "OSS_PRESIGN_MAX_TTL_SECONDS",
                    ViolationCode.OSS_SECURITY_CONFIG_INVALID,
                    "生产 OSS 预签名有效期上限格式非法"));
        }
    }

    private static void checkCorsOrigins(Map<String, String> env, List<ConfigViolation> violations) {
        List<String> presentKeys = collectPresentKeys(env, CORS_ORIGIN_KEYS);
        if (presentKeys.isEmpty()) {
            violations.add(new ConfigViolation(
                    "CORS_ALLOWED_ORIGINS", ViolationCode.CORS_WILDCARD_FORBIDDEN, "生产跨域白名单不能为空"));
            return;
        }
        for (String key : presentKeys) {
            validateSingleCorsOrigins(key, env.get(key), violations);
        }
    }

    private static void validateSingleCorsOrigins(
            String reportedKey,
            String rawOrigins,
            List<ConfigViolation> violations) {
        if (rawOrigins == null || rawOrigins.isBlank()) {
            violations.add(new ConfigViolation(
                    reportedKey, ViolationCode.CORS_WILDCARD_FORBIDDEN, "生产跨域白名单不能为空"));
            return;
        }
        for (String origin : rawOrigins.split(",")) {
            String trimmed = origin.strip();
            if (trimmed.isEmpty() || trimmed.contains("*") || !isValidHttpsUrl(trimmed)) {
                violations.add(new ConfigViolation(
                        reportedKey,
                        ViolationCode.CORS_WILDCARD_FORBIDDEN,
                        "生产跨域白名单严禁包含通配符 '*' 且每项必须为合法 HTTPS 源"));
                return;
            }
        }
    }

    private static void checkSessionCookieFlags(Map<String, String> env, List<ConfigViolation> violations) {
        if (!isTrueFlag(env.get("SESSION_COOKIE_SECURE"))) {
            violations.add(new ConfigViolation(
                    "SESSION_COOKIE_SECURE",
                    ViolationCode.SESSION_COOKIE_INSECURE,
                    "生产会话 Cookie 必须开启 Secure=true"));
        }
        if (!isTrueFlag(env.get("SESSION_COOKIE_HTTP_ONLY"))) {
            violations.add(new ConfigViolation(
                    "SESSION_COOKIE_HTTP_ONLY",
                    ViolationCode.SESSION_COOKIE_INSECURE,
                    "生产会话 Cookie 必须开启 HttpOnly=true"));
        }
    }

    private static void checkIcpFilingNumber(Map<String, String> env, List<ConfigViolation> violations) {
        String icp = env.get("YIFULU_ICP_FILING_NO");
        if (icp == null || icp.isBlank()) {
            violations.add(new ConfigViolation(
                    "YIFULU_ICP_FILING_NO", ViolationCode.ICP_FILING_NO_MISSING, "缺失阿里云 ICP 备案号环境变量"));
            return;
        }
        String trimmed = icp.strip();
        if (trimmed.length() < 8
                || !trimmed.contains("备")
                || containsForbiddenToken(trimmed, PLACEHOLDER_KEY_TOKENS)) {
            violations.add(new ConfigViolation(
                    "YIFULU_ICP_FILING_NO", ViolationCode.ICP_FILING_NO_MISSING, "阿里云 ICP 备案号格式非法或为占位文本"));
        }
    }

    private static boolean hasUtcServerTimezoneParam(String jdbcUrl) {
        int queryIdx = jdbcUrl.indexOf('?');
        if (queryIdx < 0 || queryIdx + 1 >= jdbcUrl.length()) {
            return false;
        }
        String query = jdbcUrl.substring(queryIdx + 1);
        int fragmentIdx = query.indexOf('#');
        if (fragmentIdx >= 0) {
            query = query.substring(0, fragmentIdx);
        }
        boolean seenUtc = false;
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            if (eq <= 0) {
                continue;
            }
            String k = pair.substring(0, eq).strip();
            if (!"serverTimezone".equals(k)) {
                continue;
            }
            String v = pair.substring(eq + 1).strip();
            if (!"UTC".equals(v)) {
                return false;
            }
            seenUtc = true;
        }
        return seenUtc;
    }

    private static boolean isWeakPassword(String password) {
        String lower = password.toLowerCase(Locale.ROOT);
        for (String weak : WEAK_PASSWORD_TOKENS) {
            if (lower.equals(weak) || lower.contains(weak)) {
                return true;
            }
        }
        return false;
    }

    private static boolean containsForbiddenToken(String value, Set<String> forbiddenTokens) {
        String lower = value.toLowerCase(Locale.ROOT);
        for (String token : forbiddenTokens) {
            if (lower.contains(token)) {
                return true;
            }
        }
        return false;
    }

    private static byte[] decodeKeyBytes(String encoded) {
        if (encoded.matches("^[0-9a-fA-F]{64,}$") && encoded.length() % 2 == 0) {
            return decodeHex(encoded);
        }
        try {
            return Base64.getDecoder().decode(encoded);
        } catch (IllegalArgumentException ignored) {
            try {
                return Base64.getUrlDecoder().decode(encoded);
            } catch (IllegalArgumentException ignoredUrl) {
                return null;
            }
        }
    }

    private static byte[] decodeHex(String hex) {
        byte[] bytes = new byte[hex.length() / 2];
        for (int i = 0; i < bytes.length; i++) {
            int hi = Character.digit(hex.charAt(i * 2), 16);
            int lo = Character.digit(hex.charAt(i * 2 + 1), 16);
            bytes[i] = (byte) ((hi << 4) | lo);
        }
        return bytes;
    }

    private static boolean isAllIdenticalBytes(byte[] bytes) {
        byte first = bytes[0];
        for (int i = 1; i < bytes.length; i++) {
            if (bytes[i] != first) {
                return false;
            }
        }
        return true;
    }

    private static boolean isValidHttpsUrl(String raw) {
        if (raw == null || raw.isBlank()) {
            return false;
        }
        try {
            URI uri = URI.create(raw.strip());
            return "https".equalsIgnoreCase(uri.getScheme())
                    && uri.getHost() != null
                    && !uri.getHost().isBlank();
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private static boolean isTrueFlag(String raw) {
        return raw != null && "true".equalsIgnoreCase(raw.strip());
    }

    private static List<String> collectPresentKeys(Map<String, String> env, List<String> keys) {
        List<String> present = new ArrayList<>();
        for (String key : keys) {
            if (env.containsKey(key)) {
                present.add(key);
            }
        }
        return present;
    }
}
