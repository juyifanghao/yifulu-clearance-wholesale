package com.yifulu.market.app;

import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.infrastructure.storage.LocalBlobStore;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

/** 纯 JDK 运行期配置校验与共享装配原语（供 Spring {@code @Configuration} 与独立测试装配共同复用）。 */
public final class MarketRuntimeConfig {
    public static final String STORE_BACKEND_MYSQL_V2 = "mysql-v2";
    public static final String ENV_ALLOW_PLAINTEXT_READ = "PII_ALLOW_PLAINTEXT_READ";
    public static final String PII_PLAINTEXT_FORBIDDEN_CODE = "PII_PLAINTEXT_FORBIDDEN";

    private MarketRuntimeConfig() {
    }

    public static boolean isLive(Map<String, String> env) {
        return Boolean.parseBoolean(env.getOrDefault("LIVE_MODE", "false"));
    }

    public static void validateCoreEnvironment(Map<String, String> env) {
        boolean live = isLive(env);
        String backend = env.getOrDefault("STORE_BACKEND", STORE_BACKEND_MYSQL_V2);
        if (!STORE_BACKEND_MYSQL_V2.equals(backend)) {
            throw new IllegalArgumentException(
                    "Unsupported STORE_BACKEND: " + backend + " (only mysql-v2 is supported)");
        }
        wechatPaySimulatorEnabled(env, live);
        String piiKeys = env.get("PII_KEYS");
        if (!live && (piiKeys == null || piiKeys.isBlank())) {
            requirePickupSecret(env);
        }
    }

    public static String optionalPickupSecret(Map<String, String> env) {
        String secret = env.get("PICKUP_SECRET");
        return secret == null ? "" : secret;
    }

    public static String requirePickupSecret(Map<String, String> env) {
        String secret = env.get("PICKUP_SECRET");
        if (secret == null || secret.length() < 32) {
            throw new IllegalArgumentException("Set PICKUP_SECRET (32+ random characters)");
        }
        return secret;
    }

    public static Path dataDir(Map<String, String> env) {
        return Path.of(env.getOrDefault("DATA_DIR", "./runtime-data"));
    }

    public static String required(Map<String, String> env, String key) {
        String v = env.get(key);
        if (v == null || v.isBlank()) {
            throw new IllegalArgumentException("Missing " + key);
        }
        return v;
    }

    public static Settings buildSettings(Map<String, String> env, boolean live) {
        var categories = new HashSet<>(
                Arrays.asList(env.getOrDefault("ALLOWED_CATEGORIES", "GENERAL,EQUIPMENT,PACKAGING").split(",")));
        var enabledScenes = Settings.parseScenes(env.getOrDefault("ENABLED_SCENES", "CLEARANCE,WHOLESALE"));
        var allowedSellerTypes = Settings.parseSellerTypes(
                env.getOrDefault("ALLOWED_SELLER_TYPES", "SELF_OPERATED,FACTORY,MERCHANT"));
        boolean pcStorefrontEnabled = Boolean.parseBoolean(env.getOrDefault("PC_STOREFRONT_ENABLED", "true"));
        return new Settings(
                live,
                categories,
                Boolean.parseBoolean(env.getOrDefault("BANK_TRANSFER_ENABLED", "false")),
                Boolean.parseBoolean(env.getOrDefault("TEST_PAYMENTS_ENABLED", live ? "false" : "true")),
                env.get("FUNDS_APPROVAL_REF"),
                env.get("CATEGORY_APPROVAL_REF"),
                Duration.ofMinutes(Long.parseLong(env.getOrDefault("RESERVATION_MINUTES", "30"))),
                Duration.ofMinutes(5),
                Duration.ofDays(7),
                Duration.ofMinutes(Long.parseLong(env.getOrDefault("BANK_RESERVATION_TTL_MINUTES", "4320"))),
                Duration.ofMinutes(Long.parseLong(env.getOrDefault("BANK_VOUCHER_UPLOAD_TTL_MINUTES", "1440"))),
                enabledScenes,
                allowedSellerTypes,
                pcStorefrontEnabled,
                env.get("BANK_ACCOUNT_NAME"),
                env.get("BANK_OPEN_BRANCH"),
                env.get("BANK_ACCOUNT_NO"),
                Long.parseLong(env.getOrDefault(
                        "BANK_DUAL_CHECK_THRESHOLD_CENTS",
                        String.valueOf(Settings.DEFAULT_BANK_DUAL_CHECK_THRESHOLD_CENTS))),
                env.getOrDefault("SITE_NOTICE", ""));
    }

    public static ObjectStorageAccessPort resolveObjectStorage(
            Map<String, String> env, Path dataDir, ObjectStorageAccessPort objectStorageOverride) {
        return resolveObjectStorage(env, dataDir, objectStorageOverride, DiagnosticLogPort.NOOP);
    }

    public static ObjectStorageAccessPort resolveObjectStorage(
            Map<String, String> env,
            Path dataDir,
            ObjectStorageAccessPort objectStorageOverride,
            DiagnosticLogPort diagnosticLog) {
        if (objectStorageOverride != null) {
            return objectStorageOverride;
        }
        long minDiskBytes = Long.parseLong(
                env.getOrDefault("DISK_MIN_FREE_BYTES", String.valueOf(LocalBlobStore.DEFAULT_MIN_FREE_BYTES)));
        return new LocalBlobStore(dataDir.resolve("private-evidence"), minDiskBytes, diagnosticLog);
    }

    public static boolean parseAllowPlaintextRead(Map<String, String> env, boolean liveMode) {
        Objects.requireNonNull(env, "env");
        String raw = env.get(ENV_ALLOW_PLAINTEXT_READ);
        if (raw == null || raw.isBlank()) {
            // Live mode is fail-closed: an unset flag must not silently allow plaintext sensitive reads.
            return !liveMode;
        }
        String normalized = raw.strip().toLowerCase(Locale.ROOT);
        if ("true".equals(normalized)) {
            return true;
        }
        if ("false".equals(normalized)) {
            return false;
        }
        throw new IllegalArgumentException(
                "Invalid PII_ALLOW_PLAINTEXT_READ (expected true or false): " + raw.strip());
    }

    public static void verifyPiiPlaintextGate(
            CatalogUnitOfWork uow, boolean allowPlaintextRead, DiagnosticLogPort log) {
        if (!allowPlaintextRead) {
            var piiStatus = uow.piiEncryptionStatus();
            if (piiStatus.unencryptedCount() > 0) {
                log.warn("security.pii.plaintext_cutover_blocked", Map.of(
                        "unencryptedCount", piiStatus.unencryptedCount(),
                        "staleKeyCount", piiStatus.staleKeyCount(),
                        "activeKeyId", piiStatus.activeKeyId()));
                throw new IllegalStateException(PII_PLAINTEXT_FORBIDDEN_CODE);
            }
        }
    }

    public static void bootstrapIdentityAndRoles(Map<String, String> env, IdentityCases identityCases) {
        String bootstrapLogin = env.get("BOOTSTRAP_ADMIN_LOGIN");
        if (bootstrapLogin != null && !bootstrapLogin.isBlank()) {
            identityCases.bootstrap(bootstrapLogin, required(env, "BOOTSTRAP_ADMIN_PASSWORD"));
        }
    }

    /** 演示模拟支付：只允许 LIVE_MODE=false 且未配置任何真实微信商户凭据；任一冲突直接拒绝启动。 */
    public static boolean wechatPaySimulatorEnabled(Map<String, String> env, boolean live) {
        if (!Boolean.parseBoolean(env.getOrDefault("WECHAT_PAY_SIMULATOR_ENABLED", "false"))) {
            return false;
        }
        if (live) {
            throw new IllegalArgumentException(
                    "WECHAT_PAY_SIMULATOR_ENABLED is a demo-only tool and cannot start with LIVE_MODE=true");
        }
        if (Boolean.parseBoolean(env.getOrDefault("WECHAT_PAY_ENABLED", "false"))) {
            throw new IllegalArgumentException(
                    "WECHAT_PAY_SIMULATOR_ENABLED cannot be combined with real WeChat merchant credentials (WECHAT_PAY_ENABLED)");
        }
        for (String key : List.of("WECHAT_PAY_ACCOUNTS_FILE", "WECHAT_MCH_ID", "WECHAT_MERCHANT_SERIAL",
                "WECHAT_PRIVATE_KEY_FILE", "WECHAT_API_V3_KEY", "WX_MERCHANT_API_V3_KEY", "FUNDS_APPROVAL_REF")) {
            String v = env.get(key);
            if (v != null && !v.isBlank()) {
                throw new IllegalArgumentException(
                        "WECHAT_PAY_SIMULATOR_ENABLED cannot be combined with real WeChat merchant credentials (" + key
                                + ")");
            }
        }
        return true;
    }
}
