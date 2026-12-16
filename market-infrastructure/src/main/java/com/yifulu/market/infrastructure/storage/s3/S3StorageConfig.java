package com.yifulu.market.infrastructure.storage.s3;

import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import java.net.URI;
import java.time.Duration;
import java.util.Locale;
import java.util.Objects;
import java.util.regex.Pattern;

/**
 * S3 兼容对象存储强校验不可变配置（兼容阿里云 OSS S3 协议端点与 MinIO）。
 *
 * <p>安全边界：
 * <ul>
 *   <li>生产模式（{@code liveMode=true}）强制拒绝明文 {@code http://} 端点与 CDN 地址；</li>
 *   <li>严禁公有桶与私有桶同名，防止误配导致敏感水单、资质、发票公网暴露；</li>
 *   <li>预签名有效期硬上限 {@code <= 60} 秒；</li>
 *   <li>{@link #toString()} 彻底脱敏，严禁泄漏 {@code secretAccessKey} 或原始访问凭证。</li>
 * </ul>
 */
public record S3StorageConfig(
        URI endpoint,
        String region,
        String accessKeyId,
        String secretAccessKey,
        String publicBucket,
        String privateBucket,
        URI publicCdnBaseUrl,
        String webpTransformQuery,
        boolean pathStyleAccess,
        boolean liveMode,
        int maxPresignTtlSeconds,
        Duration connectTimeout,
        Duration requestTimeout,
        Duration healthProbeTimeout,
        long maxObjectBytes) {

    /** 默认连接超时（5 秒）。 */
    public static final Duration DEFAULT_CONNECT_TIMEOUT = Duration.ofSeconds(5);

    /** 默认单次请求超时（15 秒）。 */
    public static final Duration DEFAULT_REQUEST_TIMEOUT = Duration.ofSeconds(15);

    /** 默认健康探测超时（2 秒，双桶串行探测总上限 4 秒以严格低于容器 5 秒 HEALTHCHECK 超时）。 */
    public static final Duration DEFAULT_HEALTH_PROBE_TIMEOUT = Duration.ofSeconds(2);

    /** 默认单对象最大字节数（10 MiB）。 */
    public static final long DEFAULT_MAX_OBJECT_BYTES = 10L * 1024 * 1024;

    /** 默认阿里云 OSS WebP 图片处理参数。 */
    public static final String DEFAULT_WEBP_TRANSFORM_QUERY = "x-oss-process=image/format,webp";

    private static final Pattern REGION_PATTERN = Pattern.compile("^[a-z0-9][a-z0-9-]{0,62}$");
    private static final Pattern BUCKET_PATTERN = Pattern.compile("^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$");

    public S3StorageConfig {
        endpoint = validateEndpoint(endpoint, liveMode, "endpoint");
        region = validateRegion(region);
        accessKeyId = validateCredential(accessKeyId, "accessKeyId", true);
        secretAccessKey = validateCredential(secretAccessKey, "secretAccessKey", false);
        publicBucket = validateBucketName(publicBucket, "publicBucket");
        privateBucket = validateBucketName(privateBucket, "privateBucket");
        if (publicBucket.equalsIgnoreCase(privateBucket)) {
            throw new IllegalArgumentException("公有桶与私有桶名称禁止相同，防止敏感凭证公网暴露");
        }
        publicCdnBaseUrl = publicCdnBaseUrl == null
                ? null
                : validateEndpoint(publicCdnBaseUrl, liveMode, "publicCdnBaseUrl");
        webpTransformQuery = normalizeWebpQuery(webpTransformQuery);
        if (maxPresignTtlSeconds < 1
                || maxPresignTtlSeconds > ObjectStorageAccessPort.MAX_PRESIGN_TTL_SECONDS) {
            throw new IllegalArgumentException(
                    "预签名最大有效期必须在 1 到 "
                            + ObjectStorageAccessPort.MAX_PRESIGN_TTL_SECONDS
                            + " 秒之间");
        }
        validatePositiveDuration(connectTimeout, "connectTimeout");
        validatePositiveDuration(requestTimeout, "requestTimeout");
        validatePositiveDuration(healthProbeTimeout, "healthProbeTimeout");
        if (healthProbeTimeout.compareTo(requestTimeout) > 0) {
            throw new IllegalArgumentException("healthProbeTimeout 不得超过 requestTimeout");
        }
        if (maxObjectBytes <= 0L) {
            throw new IllegalArgumentException("maxObjectBytes 必须大于 0");
        }
    }

    /** 兼容历史 14 参数构造签名，默认采用 2 秒健康探测超时（若 {@code requestTimeout} 更短则同步收紧）。 */
    public S3StorageConfig(
            URI endpoint,
            String region,
            String accessKeyId,
            String secretAccessKey,
            String publicBucket,
            String privateBucket,
            URI publicCdnBaseUrl,
            String webpTransformQuery,
            boolean pathStyleAccess,
            boolean liveMode,
            int maxPresignTtlSeconds,
            Duration connectTimeout,
            Duration requestTimeout,
            long maxObjectBytes) {
        this(
                endpoint,
                region,
                accessKeyId,
                secretAccessKey,
                publicBucket,
                privateBucket,
                publicCdnBaseUrl,
                webpTransformQuery,
                pathStyleAccess,
                liveMode,
                maxPresignTtlSeconds,
                connectTimeout,
                requestTimeout,
                defaultHealthProbeTimeoutFor(requestTimeout),
                maxObjectBytes);
    }

    private static Duration defaultHealthProbeTimeoutFor(Duration requestTimeout) {
        if (requestTimeout != null && requestTimeout.compareTo(DEFAULT_HEALTH_PROBE_TIMEOUT) < 0) {
            return requestTimeout;
        }
        return DEFAULT_HEALTH_PROBE_TIMEOUT;
    }

    /** 创建强类型配置构建器（默认开启生产 HTTPS 强校验与 60 秒预签名上限）。 */
    public static Builder builder() {
        return new Builder();
    }

    /** 返回脱敏后的配置摘要，绝不输出任何访问密钥明文。 */
    @Override
    public String toString() {
        return "S3StorageConfig{"
                + "endpoint=" + endpoint
                + ", region='" + region + '\''
                + ", accessKeyId='***'"
                + ", secretAccessKey='***'"
                + ", publicBucket='" + publicBucket + '\''
                + ", privateBucket='" + privateBucket + '\''
                + ", publicCdnBaseUrl=" + publicCdnBaseUrl
                + ", webpTransformQuery='" + webpTransformQuery + '\''
                + ", pathStyleAccess=" + pathStyleAccess
                + ", liveMode=" + liveMode
                + ", maxPresignTtlSeconds=" + maxPresignTtlSeconds
                + ", connectTimeout=" + connectTimeout
                + ", requestTimeout=" + requestTimeout
                + ", healthProbeTimeout=" + healthProbeTimeout
                + ", maxObjectBytes=" + maxObjectBytes
                + '}';
    }

    private static URI validateEndpoint(URI uri, boolean liveMode, String fieldName) {
        Objects.requireNonNull(uri, fieldName);
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!"https".equals(scheme) && !"http".equals(scheme)) {
            throw new IllegalArgumentException(fieldName + " 仅支持 http/https 协议");
        }
        if (liveMode && !"https".equals(scheme)) {
            throw new IllegalArgumentException("生产模式（liveMode=true）禁止明文 http 协议: " + fieldName);
        }
        if (uri.getHost() == null || uri.getHost().isBlank()) {
            throw new IllegalArgumentException(fieldName + " 缺少合法主机名");
        }
        if (uri.getRawQuery() != null || uri.getRawFragment() != null || uri.getRawUserInfo() != null) {
            throw new IllegalArgumentException(fieldName + " 不允许携带查询参数、片段或内嵌凭据");
        }
        return uri;
    }

    private static String validateRegion(String rawRegion) {
        if (rawRegion == null || rawRegion.isBlank()) {
            throw new IllegalArgumentException("region 不能为空");
        }
        String normalized = rawRegion.strip();
        if (!REGION_PATTERN.matcher(normalized).matches()) {
            throw new IllegalArgumentException("region 格式非法: " + normalized);
        }
        return normalized;
    }

    private static String validateCredential(String value, String fieldName, boolean forbidWhitespace) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(fieldName + " 不能为空");
        }
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            if (Character.isISOControl(ch) || (forbidWhitespace && Character.isWhitespace(ch))) {
                throw new IllegalArgumentException(fieldName + " 包含非法控制或空白字符");
            }
        }
        return value;
    }

    private static String validateBucketName(String rawBucket, String fieldName) {
        if (rawBucket == null || rawBucket.isBlank()) {
            throw new IllegalArgumentException(fieldName + " 不能为空");
        }
        String normalized = rawBucket.strip();
        if (!BUCKET_PATTERN.matcher(normalized).matches() || normalized.contains("..")) {
            throw new IllegalArgumentException(fieldName + " 不符合 S3 桶命名规范: " + normalized);
        }
        return normalized;
    }

    private static String normalizeWebpQuery(String rawQuery) {
        if (rawQuery == null || rawQuery.isBlank()) {
            return null;
        }
        String trimmed = rawQuery.strip();
        if (trimmed.startsWith("?") || trimmed.startsWith("#")) {
            throw new IllegalArgumentException("webpTransformQuery 不得携带前导 '?' 或 '#'");
        }
        for (int i = 0; i < trimmed.length(); i++) {
            char ch = trimmed.charAt(i);
            if (Character.isISOControl(ch) || Character.isWhitespace(ch)) {
                throw new IllegalArgumentException("webpTransformQuery 包含非法空白或控制字符");
            }
        }
        return trimmed;
    }

    private static void validatePositiveDuration(Duration duration, String fieldName) {
        Objects.requireNonNull(duration, fieldName);
        if (duration.isZero() || duration.isNegative()) {
            throw new IllegalArgumentException(fieldName + " 必须大于 0");
        }
    }

    /** {@link S3StorageConfig} 流式构建器。 */
    public static final class Builder {
        private URI endpoint;
        private String region;
        private String accessKeyId;
        private String secretAccessKey;
        private String publicBucket;
        private String privateBucket;
        private URI publicCdnBaseUrl;
        private String webpTransformQuery = DEFAULT_WEBP_TRANSFORM_QUERY;
        private boolean pathStyleAccess;
        private boolean liveMode = true;
        private int maxPresignTtlSeconds = (int) ObjectStorageAccessPort.MAX_PRESIGN_TTL_SECONDS;
        private Duration connectTimeout = DEFAULT_CONNECT_TIMEOUT;
        private Duration requestTimeout = DEFAULT_REQUEST_TIMEOUT;
        private Duration healthProbeTimeout = DEFAULT_HEALTH_PROBE_TIMEOUT;
        private boolean healthProbeTimeoutSet;
        private long maxObjectBytes = DEFAULT_MAX_OBJECT_BYTES;

        private Builder() {
        }

        public Builder endpoint(URI endpoint) {
            this.endpoint = endpoint;
            return this;
        }

        public Builder endpoint(String endpoint) {
            this.endpoint = URI.create(Objects.requireNonNull(endpoint, "endpoint"));
            return this;
        }

        public Builder region(String region) {
            this.region = region;
            return this;
        }

        public Builder accessKeyId(String accessKeyId) {
            this.accessKeyId = accessKeyId;
            return this;
        }

        public Builder secretAccessKey(String secretAccessKey) {
            this.secretAccessKey = secretAccessKey;
            return this;
        }

        public Builder publicBucket(String publicBucket) {
            this.publicBucket = publicBucket;
            return this;
        }

        public Builder privateBucket(String privateBucket) {
            this.privateBucket = privateBucket;
            return this;
        }

        public Builder publicCdnBaseUrl(URI publicCdnBaseUrl) {
            this.publicCdnBaseUrl = publicCdnBaseUrl;
            return this;
        }

        public Builder publicCdnBaseUrl(String publicCdnBaseUrl) {
            this.publicCdnBaseUrl = publicCdnBaseUrl == null ? null : URI.create(publicCdnBaseUrl);
            return this;
        }

        public Builder webpTransformQuery(String webpTransformQuery) {
            this.webpTransformQuery = webpTransformQuery;
            return this;
        }

        public Builder pathStyleAccess(boolean pathStyleAccess) {
            this.pathStyleAccess = pathStyleAccess;
            return this;
        }

        public Builder liveMode(boolean liveMode) {
            this.liveMode = liveMode;
            return this;
        }

        public Builder maxPresignTtlSeconds(int maxPresignTtlSeconds) {
            this.maxPresignTtlSeconds = maxPresignTtlSeconds;
            return this;
        }

        public Builder connectTimeout(Duration connectTimeout) {
            this.connectTimeout = connectTimeout;
            return this;
        }

        public Builder requestTimeout(Duration requestTimeout) {
            this.requestTimeout = requestTimeout;
            return this;
        }

        public Builder healthProbeTimeout(Duration healthProbeTimeout) {
            this.healthProbeTimeout = healthProbeTimeout;
            this.healthProbeTimeoutSet = true;
            return this;
        }

        public Builder maxObjectBytes(long maxObjectBytes) {
            this.maxObjectBytes = maxObjectBytes;
            return this;
        }

        public S3StorageConfig build() {
            Duration resolvedHealthProbeTimeout = healthProbeTimeoutSet
                    ? healthProbeTimeout
                    : defaultHealthProbeTimeoutFor(requestTimeout);
            return new S3StorageConfig(
                    endpoint,
                    region,
                    accessKeyId,
                    secretAccessKey,
                    publicBucket,
                    privateBucket,
                    publicCdnBaseUrl,
                    webpTransformQuery,
                    pathStyleAccess,
                    liveMode,
                    maxPresignTtlSeconds,
                    connectTimeout,
                    requestTimeout,
                    resolvedHealthProbeTimeout,
                    maxObjectBytes);
        }
    }
}
