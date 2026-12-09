package com.yifulu.market.infrastructure.storage.s3;

import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.shared.adapter.port.BlobPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Objects;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.checksums.RequestChecksumCalculation;
import software.amazon.awssdk.core.checksums.ResponseChecksumValidation;
import software.amazon.awssdk.core.exception.SdkException;
import software.amazon.awssdk.core.interceptor.ExecutionAttributes;
import software.amazon.awssdk.core.signer.Presigner;
import software.amazon.awssdk.core.signer.Signer;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.http.SdkHttpClient;
import software.amazon.awssdk.http.SdkHttpFullRequest;
import software.amazon.awssdk.http.auth.aws.signer.AwsV4FamilyHttpSigner;
import software.amazon.awssdk.http.auth.aws.signer.AwsV4HttpSigner;
import software.amazon.awssdk.http.auth.spi.signer.HttpSigner;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.retries.DefaultRetryStrategy;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.GetUrlRequest;
import software.amazon.awssdk.services.s3.model.HeadBucketRequest;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.model.S3Exception;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.GetObjectPresignRequest;
import software.amazon.awssdk.services.s3.presigner.model.PresignedGetObjectRequest;

/**
 * 基于官方 AWS SDK v2（{@link S3Client} + {@link S3Presigner}）的云无关 S3 兼容对象存储适配器（兼容阿里云 OSS S3 协议端点与 MinIO）。
 *
 * <p>同时实现 {@link ObjectStorageAccessPort}（公私分桶物理隔离 + 60 秒预签名 URL + 公有 CDN/WebP URL）
 * 与存量 {@link BlobPort}（默认强制落入私有敏感桶，确保不破坏任何存量调用方且不泄漏敏感文件）。
 */
public final class S3ObjectStorageAdapter implements ObjectStorageAccessPort, BlobPort, AutoCloseable {

    private static final String DEFAULT_CONTENT_TYPE = "application/octet-stream";

    private final S3StorageConfig config;
    private final S3Client s3Client;
    private final S3Presigner s3Presigner;
    private final Clock clock;

    /** 使用官方 AWS SDK v2 客户端与系统 UTC 时钟构造适配器。 */
    public S3ObjectStorageAdapter(S3StorageConfig config) {
        this(config, Clock.systemUTC());
    }

    /** 使用官方 AWS SDK v2 客户端与自定义时钟构造适配器（便于确定性测试）。 */
    public S3ObjectStorageAdapter(S3StorageConfig config, Clock clock) {
        this(config, defaultS3Client(config), defaultS3Presigner(config), clock);
    }

    /** 完整依赖注入构造器。 */
    public S3ObjectStorageAdapter(
            S3StorageConfig config,
            S3Client s3Client,
            S3Presigner s3Presigner,
            Clock clock) {
        this.config = Objects.requireNonNull(config, "config");
        this.s3Client = Objects.requireNonNull(s3Client, "s3Client");
        this.s3Presigner = Objects.requireNonNull(s3Presigner, "s3Presigner");
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    private static StaticCredentialsProvider credentialsProvider(S3StorageConfig config) {
        return StaticCredentialsProvider.create(
                AwsBasicCredentials.create(config.accessKeyId(), config.secretAccessKey()));
    }

    private static S3Configuration serviceConfiguration(S3StorageConfig config) {
        return S3Configuration.builder()
                .pathStyleAccessEnabled(config.pathStyleAccess())
                .chunkedEncodingEnabled(false)
                .expectContinueEnabled(false)
                .build();
    }

    private static S3Client defaultS3Client(S3StorageConfig config) {
        Objects.requireNonNull(config, "config");
        SdkHttpClient httpClient = UrlConnectionHttpClient.builder()
                .connectionTimeout(config.connectTimeout())
                .socketTimeout(config.requestTimeout())
                .build();
        return S3Client.builder()
                .endpointOverride(config.endpoint())
                .region(Region.of(config.region()))
                .credentialsProvider(credentialsProvider(config))
                .serviceConfiguration(serviceConfiguration(config))
                .httpClient(httpClient)
                .requestChecksumCalculation(RequestChecksumCalculation.WHEN_REQUIRED)
                .responseChecksumValidation(ResponseChecksumValidation.WHEN_REQUIRED)
                .overrideConfiguration(c -> c
                        .apiCallTimeout(config.requestTimeout())
                        .apiCallAttemptTimeout(config.requestTimeout())
                        .retryStrategy(DefaultRetryStrategy.doNotRetry()))
                .build();
    }

    private static S3Presigner defaultS3Presigner(S3StorageConfig config) {
        Objects.requireNonNull(config, "config");
        return S3Presigner.builder()
                .endpointOverride(config.endpoint())
                .region(Region.of(config.region()))
                .credentialsProvider(credentialsProvider(config))
                .serviceConfiguration(serviceConfiguration(config))
                .build();
    }

    /** 返回当前脱敏配置对象。 */
    public S3StorageConfig config() {
        return config;
    }

    /**
     * 按存量业务凭证用途枚举 {@link EvidencePurpose} 强校验映射公私桶可见性。
     *
     * <p>仅商品公开图 {@link EvidencePurpose#PRODUCT} 允许归属 {@link StorageVisibility#PUBLIC_MEDIA}，
     * 其余敏感用途全部强制归属 {@link StorageVisibility#PRIVATE_SENSITIVE}。
     */
    public static StorageVisibility visibilityForEvidencePurpose(EvidencePurpose purpose) {
        if (purpose == null) {
            throw new BusinessException(OperationsErrorCode.INVALID_EVIDENCE_PURPOSE);
        }
        return switch (purpose) {
            case PRODUCT -> StorageVisibility.PUBLIC_MEDIA;
            case QUALIFICATION, PAYMENT, AFTERSALES, INVOICE, WAREHOUSE_RECEIPT -> StorageVisibility.PRIVATE_SENSITIVE;
        };
    }

    /** 按 {@link EvidencePurpose} 自动分流公私桶并写入对象。 */
    public String putEvidence(EvidencePurpose purpose, String logicalKey, byte[] bytes, String contentType) {
        return putObject(visibilityForEvidencePurpose(purpose), logicalKey, bytes, contentType);
    }

    /** 显式校验桶级别与 {@link EvidencePurpose} 一致后写入对象，严禁将敏感用途写入公有桶。 */
    public String putEvidence(
            StorageVisibility visibility,
            EvidencePurpose purpose,
            String logicalKey,
            byte[] bytes,
            String contentType) {
        Objects.requireNonNull(visibility, "visibility");
        StorageVisibility required = visibilityForEvidencePurpose(purpose);
        if (visibility == StorageVisibility.PUBLIC_MEDIA && required == StorageVisibility.PRIVATE_SENSITIVE) {
            throw new BusinessException(OperationsErrorCode.WRONG_EVIDENCE_PURPOSE);
        }
        return putObject(visibility, logicalKey, bytes, contentType);
    }

    /** 按 {@link EvidencePurpose} 自动定位所属桶并签发不超过 60 秒的预签名下载 URL。 */
    public PresignedDownloadUrl presignEvidenceDownload(
            EvidencePurpose purpose,
            String objectKey,
            Duration ttl) {
        return presignDownload(visibilityForEvidencePurpose(purpose), objectKey, ttl);
    }

    @Override
    public String putObject(StorageVisibility visibility, String logicalKey, byte[] bytes, String contentType) {
        Objects.requireNonNull(visibility, "visibility");
        Objects.requireNonNull(bytes, "bytes");
        BusinessException.require(bytes.length <= config.maxObjectBytes(), OperationsErrorCode.FILE_SIZE_LIMIT);
        String objectKey = S3ObjectKeyGuard.resolveWriteKey(visibility, logicalKey);
        String resolvedContentType = sanitizeContentType(contentType);

        PutObjectRequest request = PutObjectRequest.builder()
                .bucket(bucketFor(visibility))
                .key(objectKey)
                .contentType(resolvedContentType)
                .build();
        try {
            s3Client.putObject(request, RequestBody.fromBytes(bytes));
        } catch (S3Exception e) {
            throw new IllegalStateException("S3 PUT 对象失败，HTTP 状态码: " + e.statusCode(), e);
        } catch (SdkException e) {
            throw new IllegalStateException("S3 PUT 通信失败: " + e.getClass().getSimpleName(), e);
        }
        return objectKey;
    }

    @Override
    public byte[] getObject(StorageVisibility visibility, String objectKey) {
        Objects.requireNonNull(visibility, "visibility");
        String validatedKey = S3ObjectKeyGuard.resolveAccessKey(visibility, objectKey);
        GetObjectRequest request = GetObjectRequest.builder()
                .bucket(bucketFor(visibility))
                .key(validatedKey)
                .build();
        byte[] body;
        try {
            body = s3Client.getObjectAsBytes(request).asByteArray();
        } catch (NoSuchKeyException e) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        } catch (S3Exception e) {
            if (e.statusCode() == 404) {
                throw new BusinessException(CommonErrorCode.NOT_FOUND);
            }
            if (e.statusCode() == 403) {
                throw new BusinessException(CommonErrorCode.FORBIDDEN);
            }
            throw new IllegalStateException("S3 GET 对象失败，HTTP 状态码: " + e.statusCode(), e);
        } catch (SdkException e) {
            throw new IllegalStateException("S3 GET 通信失败: " + e.getClass().getSimpleName(), e);
        }
        BusinessException.require(body.length <= config.maxObjectBytes(), OperationsErrorCode.FILE_SIZE_LIMIT);
        return body;
    }

    @Override
    public void deleteObjectIfExists(StorageVisibility visibility, String objectKey) {
        Objects.requireNonNull(visibility, "visibility");
        String validatedKey = S3ObjectKeyGuard.resolveAccessKey(visibility, objectKey);
        DeleteObjectRequest request = DeleteObjectRequest.builder()
                .bucket(bucketFor(visibility))
                .key(validatedKey)
                .build();
        try {
            s3Client.deleteObject(request);
        } catch (NoSuchKeyException ignored) {
            // 幂等删除：目标不存在视为已删除。
        } catch (S3Exception e) {
            if (e.statusCode() == 404) {
                return;
            }
            throw new IllegalStateException("S3 DELETE 对象失败，HTTP 状态码: " + e.statusCode(), e);
        } catch (SdkException e) {
            throw new IllegalStateException("S3 DELETE 通信失败: " + e.getClass().getSimpleName(), e);
        }
    }

    @Override
    public PresignedDownloadUrl presignDownload(StorageVisibility visibility, String objectKey, Duration ttl) {
        Objects.requireNonNull(visibility, "visibility");
        ObjectStorageAccessPort.validatePresignTtl(ttl);
        Duration configuredMax = Duration.ofSeconds(config.maxPresignTtlSeconds());
        BusinessException.require(ttl.compareTo(configuredMax) <= 0, CommonErrorCode.INVALID_TIME_RANGE);

        String validatedKey = S3ObjectKeyGuard.resolveAccessKey(visibility, objectKey);
        Instant now = clock.instant();
        long expiresSeconds = ttl.getSeconds();
        Duration normalizedTtl = Duration.ofSeconds(expiresSeconds);

        GetObjectRequest.Builder getBuilder = GetObjectRequest.builder()
                .bucket(bucketFor(visibility))
                .key(validatedKey);
        if (!Clock.systemUTC().equals(clock)) {
            ClockAwarePresigner clockPresigner = new ClockAwarePresigner(
                    config.accessKeyId(), config.secretAccessKey(), config.region(), now, normalizedTtl);
            getBuilder.overrideConfiguration(o -> o.signer(clockPresigner));
        }
        PresignedGetObjectRequest presigned = s3Presigner.presignGetObject(
                GetObjectPresignRequest.builder()
                        .signatureDuration(normalizedTtl)
                        .getObjectRequest(getBuilder.build())
                        .build());
        return new PresignedDownloadUrl(
                presigned.url().toExternalForm(),
                now.plusSeconds(expiresSeconds),
                visibility,
                validatedKey);
    }

    @Override
    public PublicMediaUrl buildPublicMediaUrl(StorageVisibility visibility, String objectKey, boolean webp) {
        Objects.requireNonNull(visibility, "visibility");
        BusinessException.require(visibility == StorageVisibility.PUBLIC_MEDIA, CommonErrorCode.FORBIDDEN);
        String validatedKey = S3ObjectKeyGuard.resolveAccessKey(StorageVisibility.PUBLIC_MEDIA, objectKey);

        String baseObjectUrl = resolvePublicBaseObjectUrl(validatedKey);
        String webpQuery = config.webpTransformQuery();
        boolean applyWebp = webp && webpQuery != null && !webpQuery.isBlank();
        String finalUrl = applyWebp ? baseObjectUrl + "?" + webpQuery : baseObjectUrl;
        return new PublicMediaUrl(finalUrl, null, StorageVisibility.PUBLIC_MEDIA, validatedKey, applyWebp);
    }

    @Override
    public boolean healthy() {
        return probeBucket(StorageVisibility.PUBLIC_MEDIA) && probeBucket(StorageVisibility.PRIVATE_SENSITIVE);
    }

    @Override
    public String store(String id, byte[] bytes) {
        String key = S3ObjectKeyGuard.resolveLegacyBlobWriteKey(id);
        return putObject(StorageVisibility.PRIVATE_SENSITIVE, key, bytes, DEFAULT_CONTENT_TYPE);
    }

    @Override
    public byte[] read(String key) {
        String normalized = S3ObjectKeyGuard.resolveLegacyBlobAccessKey(key);
        return getObject(StorageVisibility.PRIVATE_SENSITIVE, normalized);
    }

    @Override
    public void deleteIfExists(String key) {
        String normalized = S3ObjectKeyGuard.resolveLegacyBlobAccessKey(key);
        deleteObjectIfExists(StorageVisibility.PRIVATE_SENSITIVE, normalized);
    }

    @Override
    public void close() {
        s3Presigner.close();
        s3Client.close();
    }

    private boolean probeBucket(StorageVisibility visibility) {
        try {
            s3Client.headBucket(HeadBucketRequest.builder().bucket(bucketFor(visibility)).build());
            return true;
        } catch (RuntimeException e) {
            return false;
        }
    }

    private String bucketFor(StorageVisibility visibility) {
        return visibility == StorageVisibility.PUBLIC_MEDIA
                ? config.publicBucket()
                : config.privateBucket();
    }

    private String resolvePublicBaseObjectUrl(String validatedKey) {
        if (config.publicCdnBaseUrl() != null) {
            String cdnBase = stripTrailingSlash(config.publicCdnBaseUrl().toString());
            return cdnBase + "/" + validatedKey;
        }
        return s3Client.utilities()
                .getUrl(GetUrlRequest.builder()
                        .bucket(config.publicBucket())
                        .key(validatedKey)
                        .build())
                .toExternalForm();
    }

    private static String sanitizeContentType(String contentType) {
        if (contentType == null || contentType.isBlank()) {
            return DEFAULT_CONTENT_TYPE;
        }
        String trimmed = contentType.strip();
        for (int i = 0; i < trimmed.length(); i++) {
            if (Character.isISOControl(trimmed.charAt(i))) {
                throw new IllegalArgumentException("contentType 包含非法控制字符");
            }
        }
        return trimmed;
    }

    private static String stripTrailingSlash(String value) {
        int end = value.length();
        while (end > 0 && value.charAt(end - 1) == '/') {
            end--;
        }
        return value.substring(0, end);
    }

    /**
     * 当注入确定性测试 {@link Clock} 时，将官方 {@link AwsV4HttpSigner} 绑定到同一时钟执行预签名。
     */
    private static final class ClockAwarePresigner implements Signer, Presigner {
        private static final AwsV4HttpSigner AWS_V4_SIGNER = AwsV4HttpSigner.create();

        private final AwsBasicCredentials credentials;
        private final String region;
        private final Clock fixedClock;
        private final Duration ttl;

        private ClockAwarePresigner(
                String accessKeyId,
                String secretAccessKey,
                String region,
                Instant signingInstant,
                Duration ttl) {
            this.credentials = AwsBasicCredentials.create(accessKeyId, secretAccessKey);
            this.region = region;
            this.fixedClock = Clock.fixed(signingInstant, ZoneOffset.UTC);
            this.ttl = ttl;
        }

        @Override
        public SdkHttpFullRequest presign(SdkHttpFullRequest request, ExecutionAttributes executionAttributes) {
            return (SdkHttpFullRequest) AWS_V4_SIGNER.sign(b -> b
                    .identity(credentials)
                    .request(request)
                    .putProperty(AwsV4HttpSigner.REGION_NAME, region)
                    .putProperty(AwsV4HttpSigner.SERVICE_SIGNING_NAME, "s3")
                    .putProperty(AwsV4HttpSigner.AUTH_LOCATION, AwsV4FamilyHttpSigner.AuthLocation.QUERY_STRING)
                    .putProperty(AwsV4HttpSigner.PAYLOAD_SIGNING_ENABLED, false)
                    .putProperty(AwsV4HttpSigner.DOUBLE_URL_ENCODE, false)
                    .putProperty(AwsV4HttpSigner.NORMALIZE_PATH, false)
                    .putProperty(AwsV4HttpSigner.EXPIRATION_DURATION, ttl)
                    .putProperty(HttpSigner.SIGNING_CLOCK, fixedClock))
                    .request();
        }

        @Override
        public SdkHttpFullRequest sign(SdkHttpFullRequest request, ExecutionAttributes executionAttributes) {
            return presign(request, executionAttributes);
        }
    }
}
