package com.yifulu.market.app.spring;

import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.engine.MyBatisRelationalUnitOfWork;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.infrastructure.security.BackupArchiveCipher;
import com.yifulu.market.infrastructure.storage.s3.S3ObjectStorageAdapter;
import com.yifulu.market.infrastructure.storage.s3.S3StorageConfig;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.transaction.PlatformTransactionManager;

/**
 * 阶段 2 关系型主引擎与云无关对象存储的 Spring 宿主装配工厂。
 *
 * <p>集中负责：
 * <ul>
 *   <li>从环境变量解析 {@link FieldCipher}、独立密钥 {@link BlindIndexHasher} 与 {@link FieldCryptoSupport}；</li>
 *   <li>构造通过 {@code MyBatisConfigurationGuard} 校验（全局 {@code LocalCacheScope.STATEMENT}）的
 *       {@link MyBatisRelationalUnitOfWork}；</li>
 *   <li>当 {@code STORAGE_BACKEND=s3} 时装配 P5-1 云无关 {@link S3ObjectStorageAdapter}；</li>
 *   <li>规范化 MySQL 8.0 JDBC 连接串追加 {@code serverTimezone=UTC}。</li>
 * </ul>
 */
public final class RelationalEngineFactory {
    public static final String STORE_BACKEND_MYSQL_V2 = "mysql-v2";
    public static final String STORAGE_BACKEND_LOCAL = "local";
    public static final String STORAGE_BACKEND_S3 = "s3";

    private static final String DEV_DERIVED_KEY_ID = "dev-derived";

    private RelationalEngineFactory() {
    }

    /** 构造关系型 V2 工作单元（内部自动校验 MyBatisConfigurationGuard）。 */
    public static MyBatisRelationalUnitOfWork createUnitOfWork(DataSource dataSource, Map<String, String> env) {
        Objects.requireNonNull(dataSource, "dataSource");
        Objects.requireNonNull(env, "env");
        boolean live = Boolean.parseBoolean(env.getOrDefault("LIVE_MODE", "false"));
        String pickupSecret = optionalPickupSecret(env);
        FieldCipher fieldCipher = resolveFieldCipher(env, live, pickupSecret);
        BlindIndexHasher blindIndexHasher = resolveBlindIndexHasher(env, live, fieldCipher, pickupSecret);
        FieldCryptoSupport cryptoSupport = new FieldCryptoSupport(fieldCipher, blindIndexHasher);
        boolean allowPlaintextRead = AggregateEnvelopeCipher.parseAllowPlaintextRead(env, live);
        return new MyBatisRelationalUnitOfWork(
                dataSource, cryptoSupport, fieldCipher, allowPlaintextRead, Clock.systemUTC());
    }

    /** 关系型字段加密与盲索引支持对（供 {@link MyBatisRelationalUnitOfWork} 与 {@code ReviewRecordDao} 共享）。 */
    public record CryptoComponents(FieldCipher fieldCipher, FieldCryptoSupport cryptoSupport) {}

    /** 按环境变量解析关系型字段加解密器与盲索引支持对象。 */
    public static CryptoComponents createCryptoComponents(Map<String, String> env) {
        Objects.requireNonNull(env, "env");
        boolean live = Boolean.parseBoolean(env.getOrDefault("LIVE_MODE", "false"));
        String pickupSecret = optionalPickupSecret(env);
        FieldCipher fieldCipher = resolveFieldCipher(env, live, pickupSecret);
        BlindIndexHasher blindIndexHasher = resolveBlindIndexHasher(env, live, fieldCipher, pickupSecret);
        return new CryptoComponents(fieldCipher, new FieldCryptoSupport(fieldCipher, blindIndexHasher));
    }

    /** 基于 Spring 托管 JDBC/MyBatis Bean 构造关系型 V2 工作单元（数据源生命周期由 Spring 容器管理）。 */
    public static MyBatisRelationalUnitOfWork createUnitOfWork(
            DataSource dataSource,
            PlatformTransactionManager transactionManager,
            SqlSessionFactory sessionFactory,
            SqlSessionTemplate sqlSessionTemplate,
            Map<String, String> env) {
        return createUnitOfWork(
                dataSource,
                transactionManager,
                sessionFactory,
                sqlSessionTemplate,
                createCryptoComponents(env),
                env);
    }

    /** 基于 Spring 托管 JDBC/MyBatis Bean 与共享加解密组件构造关系型 V2 工作单元。 */
    public static MyBatisRelationalUnitOfWork createUnitOfWork(
            DataSource dataSource,
            PlatformTransactionManager transactionManager,
            SqlSessionFactory sessionFactory,
            SqlSessionTemplate sqlSessionTemplate,
            CryptoComponents cryptoComponents,
            Map<String, String> env) {
        Objects.requireNonNull(dataSource, "dataSource");
        Objects.requireNonNull(transactionManager, "transactionManager");
        Objects.requireNonNull(sessionFactory, "sessionFactory");
        Objects.requireNonNull(sqlSessionTemplate, "sqlSessionTemplate");
        Objects.requireNonNull(cryptoComponents, "cryptoComponents");
        Objects.requireNonNull(env, "env");
        boolean live = Boolean.parseBoolean(env.getOrDefault("LIVE_MODE", "false"));
        boolean allowPlaintextRead = AggregateEnvelopeCipher.parseAllowPlaintextRead(env, live);
        return new MyBatisRelationalUnitOfWork(
                dataSource,
                transactionManager,
                sessionFactory,
                sqlSessionTemplate,
                cryptoComponents.cryptoSupport(),
                cryptoComponents.fieldCipher(),
                allowPlaintextRead,
                Clock.systemUTC(),
                null);
    }

    /**
     * 按 {@code STORAGE_BACKEND} 解析对象存储适配器；{@code local}（默认）返回 {@code null} 以沿用本地磁盘存储，
     * {@code s3} 返回 P5-1 云无关 {@link S3ObjectStorageAdapter}。
     */
    public static ObjectStorageAccessPort resolveObjectStorage(Map<String, String> env, boolean live) {
        Objects.requireNonNull(env, "env");
        String backend = env.getOrDefault("STORAGE_BACKEND", STORAGE_BACKEND_LOCAL).strip().toLowerCase(Locale.ROOT);
        if (STORAGE_BACKEND_LOCAL.equals(backend) || backend.isEmpty()) {
            return null;
        }
        if (!STORAGE_BACKEND_S3.equals(backend)) {
            throw new IllegalArgumentException("未知的 STORAGE_BACKEND 配置: " + backend);
        }
        S3StorageConfig.Builder builder = S3StorageConfig.builder()
                .endpoint(required(env, "S3_ENDPOINT"))
                .region(required(env, "S3_REGION"))
                .accessKeyId(required(env, "S3_ACCESS_KEY_ID"))
                .secretAccessKey(required(env, "S3_SECRET_ACCESS_KEY"))
                .publicBucket(required(env, "S3_PUBLIC_BUCKET"))
                .privateBucket(required(env, "S3_PRIVATE_BUCKET"))
                .pathStyleAccess(Boolean.parseBoolean(env.getOrDefault("S3_PATH_STYLE_ACCESS", "false")))
                .liveMode(live);
        String cdnBaseUrl = firstNonBlank(
                env.get("S3_PUBLIC_CDN_BASE_URL"),
                env.get("S3_PUBLIC_BASE_URL"),
                env.get("CDN_PUBLIC_ORIGIN"));
        if (cdnBaseUrl != null) {
            builder.publicCdnBaseUrl(cdnBaseUrl);
        }
        String webpQuery = env.get("S3_WEBP_TRANSFORM_QUERY");
        if (webpQuery != null && !webpQuery.isBlank()) {
            builder.webpTransformQuery(webpQuery.strip());
        }
        String maxPresign = env.get("S3_MAX_PRESIGN_TTL_SECONDS");
        if (maxPresign != null && !maxPresign.isBlank()) {
            builder.maxPresignTtlSeconds(Integer.parseInt(maxPresign.strip()));
        }
        String maxObjectBytes = env.get("S3_MAX_OBJECT_BYTES");
        if (maxObjectBytes != null && !maxObjectBytes.isBlank()) {
            builder.maxObjectBytes(Long.parseLong(maxObjectBytes.strip()));
        }
        return new S3ObjectStorageAdapter(builder.build());
    }

    private static String firstNonBlank(String... candidates) {
        for (String candidate : candidates) {
            if (candidate != null && !candidate.isBlank()) {
                return candidate.strip();
            }
        }
        return null;
    }

    /** 确保 MySQL JDBC URL 显式声明 {@code serverTimezone=UTC}，保障关系型 DATETIME(3) 全链路 UTC 一致。 */
    public static String ensureUtcJdbcUrl(String rawJdbcUrl) {
        if (rawJdbcUrl == null || rawJdbcUrl.isBlank()) {
            throw new IllegalArgumentException("Missing JDBC_URL");
        }
        String trimmed = rawJdbcUrl.strip();
        if (trimmed.toLowerCase(Locale.ROOT).contains("servertimezone=")) {
            return trimmed;
        }
        String separator = trimmed.contains("?") ? "&" : "?";
        return trimmed + separator + "serverTimezone=UTC";
    }

    static FieldCipher resolveFieldCipher(Map<String, String> env, boolean live, String pickupSecret) {
        String piiKeys = env.get("PII_KEYS");
        if (piiKeys != null && !piiKeys.isBlank()) {
            String activeKeyId = resolveActiveKeyId(piiKeys, env.get("PII_ACTIVE_KEY_ID"));
            return FieldCipher.fromKeyringSpec(piiKeys, activeKeyId);
        }
        if (live) {
            throw new IllegalArgumentException("LIVE_MODE=true 必须配置 PII_KEYS 关系型字段加密密钥环");
        }
        String devSecret = requireDevPickupSecret(pickupSecret);
        byte[] devKey = sha256("yfl-v2-field-aes:" + devSecret);
        return FieldCipher.fromKeyring(Map.of(DEV_DERIVED_KEY_ID, devKey), DEV_DERIVED_KEY_ID);
    }

    static BlindIndexHasher resolveBlindIndexHasher(
            Map<String, String> env, boolean live, FieldCipher fieldCipher, String pickupSecret) {
        byte[] backupKeyBytes = decodeOptionalBackupKey(env);
        byte[] devDerivedKey = (pickupSecret != null && !pickupSecret.isEmpty())
                ? sha256("yfl-v2-blind-index:" + pickupSecret)
                : null;
        String configuredKey = env.get("PII_BLIND_INDEX_KEY");
        byte[] hmacKey;
        if (configuredKey != null && !configuredKey.isBlank()) {
            hmacKey = FieldCipher.decodeKeyBytes(configuredKey, "PII_BLIND_INDEX_KEY");
            if (live && isConstantByteKey(hmacKey)) {
                throw new IllegalArgumentException("LIVE_MODE=true 拒绝全常量弱密钥 PII_BLIND_INDEX_KEY");
            }
            if (live && devDerivedKey != null && MessageDigest.isEqual(hmacKey, devDerivedKey)) {
                throw new IllegalArgumentException("LIVE_MODE=true 拒绝使用开发态派生密钥作为 PII_BLIND_INDEX_KEY");
            }
        } else {
            if (live) {
                throw new IllegalArgumentException("LIVE_MODE=true 必须配置独立的 PII_BLIND_INDEX_KEY");
            }
            String devSecret = (pickupSecret != null && pickupSecret.length() >= 32)
                    ? pickupSecret
                    : "dev-blind-index-fallback-material-000000";
            hmacKey = sha256("yfl-v2-blind-index:" + devSecret);
        }
        if (backupKeyBytes != null && MessageDigest.isEqual(hmacKey, backupKeyBytes)) {
            throw new IllegalArgumentException("PII_BLIND_INDEX_KEY 严禁与 BACKUP_ENCRYPTION_KEY 重合");
        }
        return BlindIndexHasher.create(hmacKey, fieldCipher);
    }

    private static byte[] decodeOptionalBackupKey(Map<String, String> env) {
        String rawBackupKey = env.get(BackupArchiveCipher.ENV_KEY_NAME);
        if (rawBackupKey == null || rawBackupKey.isBlank()) {
            return null;
        }
        return FieldCipher.decodeKeyBytes(rawBackupKey, BackupArchiveCipher.ENV_KEY_NAME);
    }

    private static boolean isConstantByteKey(byte[] keyBytes) {
        if (keyBytes.length == 0) {
            return true;
        }
        byte firstByte = keyBytes[0];
        for (int index = 1; index < keyBytes.length; index++) {
            if (keyBytes[index] != firstByte) {
                return false;
            }
        }
        return true;
    }

    private static String resolveActiveKeyId(String rawKeyringSpec, String configuredActiveId) {
        if (configuredActiveId != null && !configuredActiveId.isBlank()) {
            return configuredActiveId.strip();
        }
        String singleKeyId = null;
        int entryCount = 0;
        for (String entry : rawKeyringSpec.split(",")) {
            String trimmed = entry.strip();
            if (trimmed.isEmpty()) {
                continue;
            }
            int colonIndex = trimmed.indexOf(':');
            if (colonIndex > 0) {
                singleKeyId = trimmed.substring(0, colonIndex).strip();
                entryCount++;
            }
        }
        if (entryCount == 1 && singleKeyId != null && !singleKeyId.isBlank()) {
            return singleKeyId;
        }
        throw new IllegalArgumentException("配置多组 PII_KEYS 时必须显式指定 PII_ACTIVE_KEY_ID");
    }

    private static String optionalPickupSecret(Map<String, String> env) {
        String secret = env.get("PICKUP_SECRET");
        return secret == null ? "" : secret;
    }

    private static String requireDevPickupSecret(String secret) {
        if (secret == null || secret.length() < 32) {
            throw new IllegalArgumentException("Set PICKUP_SECRET (32+ random characters)");
        }
        return secret;
    }

    private static String required(Map<String, String> env, String key) {
        String value = env.get(key);
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("Missing " + key);
        }
        return value.strip();
    }

    private static byte[] sha256(String input) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("JVM 缺少 SHA-256 摘要实现", ex);
        }
    }
}
