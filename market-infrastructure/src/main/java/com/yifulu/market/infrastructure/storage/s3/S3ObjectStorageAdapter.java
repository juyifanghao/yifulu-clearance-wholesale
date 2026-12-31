package com.yifulu.market.infrastructure.storage.s3;

import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Objects;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.awscore.AwsRequestOverrideConfiguration;
import software.amazon.awssdk.core.ResponseInputStream;
import software.amazon.awssdk.core.checksums.RequestChecksumCalculation;
import software.amazon.awssdk.core.checksums.ResponseChecksumValidation;
import software.amazon.awssdk.core.exception.SdkException;
import software.amazon.awssdk.core.interceptor.ExecutionAttributes;
import software.amazon.awssdk.core.signer.Presigner;
import software.amazon.awssdk.core.signer.Signer;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.core.sync.ResponseTransformer;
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
import software.amazon.awssdk.services.s3.model.GetObjectResponse;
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
 * <p>实现 {@link ObjectStorageAccessPort}，提供公私分桶物理隔离、不超过 60 秒的私有预签名下载 URL 与公有 CDN/WebP URL。
 */
public final class S3ObjectStorageAdapter implements ObjectStorageAccessPort, AutoCloseable {

    private static final String DEFAULT_CONTENT_TYPE = "application/octet-stream";
    public static final Duration DEFAULT_HEALTH_CACHE_TTL = Duration.ofSeconds(3);
    private static final int STREAM_READ_BUFFER_BYTES = 16 * 1024;

    private record CachedHealth(boolean healthy, Instant expiresAt) {}

    private final S3StorageConfig config;
    private final S3Client s3Client;
    private final S3Client healthProbeClient;
    private final boolean ownsHealthProbeClient;
    private final S3Presigner s3Presigner;
    private final Clock clock;
    private final Duration healthCacheTtl;
    private final ExecutorService healthProbeExecutor;
    private final AtomicReference<CompletableFuture<Boolean>> inFlightHealthProbe = new AtomicReference<>();
    private volatile CachedHealth cachedHealth;
    private volatile boolean closed;

    /** 使用官方 AWS SDK v2 客户端与系统 UTC 时钟构造适配器。 */
    public S3ObjectStorageAdapter(S3StorageConfig config) {
        this(config, Clock.systemUTC());
    }

    /** 使用官方 AWS SDK v2 客户端与自定义时钟构造适配器（默认仅启用 Singleflight，适配器级 TTL 为 {@link Duration#ZERO}）。 */
    public S3ObjectStorageAdapter(S3StorageConfig config, Clock clock) {
        this(
                Objects.requireNonNull(config, "config"),
                defaultS3Client(config),
                defaultHealthProbeClient(config),
                true,
                defaultS3Presigner(config),
                Objects.requireNonNull(clock, "clock"),
                Duration.ZERO);
    }

    /** 完整依赖注入构造器（默认仅启用并发 Singleflight，适配器级 TTL 为 {@link Duration#ZERO}，由上层监控单点缓存）。 */
    public S3ObjectStorageAdapter(
            S3StorageConfig config,
            S3Client s3Client,
            S3Presigner s3Presigner,
            Clock clock) {
        this(config, s3Client, s3Client, false, s3Presigner, clock, Duration.ZERO);
    }

    /** 完整依赖注入构造器（允许自定义健康探测缓存 TTL，传 {@link Duration#ZERO} 可禁用缓存）。 */
    public S3ObjectStorageAdapter(
            S3StorageConfig config,
            S3Client s3Client,
            S3Presigner s3Presigner,
            Clock clock,
            Duration healthCacheTtl) {
        this(config, s3Client, s3Client, false, s3Presigner, clock, healthCacheTtl);
    }

    private S3ObjectStorageAdapter(
            S3StorageConfig config,
            S3Client s3Client,
            S3Client healthProbeClient,
            boolean ownsHealthProbeClient,
            S3Presigner s3Presigner,
            Clock clock,
            Duration healthCacheTtl) {
        this.config = Objects.requireNonNull(config, "config");
        this.s3Client = Objects.requireNonNull(s3Client, "s3Client");
        this.healthProbeClient = Objects.requireNonNull(healthProbeClient, "healthProbeClient");
        this.ownsHealthProbeClient = ownsHealthProbeClient;
        this.s3Presigner = Objects.requireNonNull(s3Presigner, "s3Presigner");
        this.clock = Objects.requireNonNull(clock, "clock");
        Objects.requireNonNull(healthCacheTtl, "healthCacheTtl");
        if (healthCacheTtl.isNegative()) {
            throw new IllegalArgumentException("healthCacheTtl must not be negative");
        }
        this.healthCacheTtl = healthCacheTtl;
        this.healthProbeExecutor = newHealthProbeExecutor();
    }

    private static ExecutorService newHealthProbeExecutor() {
        AtomicInteger threadSeq = new AtomicInteger(1);
        ThreadFactory daemonFactory = runnable -> {
            Thread thread = new Thread(runnable, "s3-health-probe-" + threadSeq.getAndIncrement());
            thread.setDaemon(true);
            return thread;
        };
        ThreadPoolExecutor executor = new ThreadPoolExecutor(
                4,
                4,
                30L,
                TimeUnit.SECONDS,
                new LinkedBlockingQueue<>(4),
                daemonFactory,
                new ThreadPoolExecutor.AbortPolicy());
        executor.allowCoreThreadTimeOut(true);
        return executor;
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
        return buildS3Client(config, config.connectTimeout(), config.requestTimeout());
    }

    /** 构造专用于健康探测的轻量 {@link S3Client}，将 TCP 建连与读超时严格收紧至 {@code healthProbeTimeout}。 */
    public static S3Client defaultHealthProbeClient(S3StorageConfig config) {
        Objects.requireNonNull(config, "config");
        return buildS3Client(config, config.healthProbeTimeout(), config.healthProbeTimeout());
    }

    private static S3Client buildS3Client(
            S3StorageConfig config,
            Duration connectionTimeout,
            Duration socketTimeout) {
        Objects.requireNonNull(config, "config");
        return S3Client.builder()
                .endpointOverride(config.endpoint())
                .region(Region.of(config.region()))
                .credentialsProvider(credentialsProvider(config))
                .serviceConfiguration(serviceConfiguration(config))
                .httpClientBuilder(UrlConnectionHttpClient.builder()
                        .connectionTimeout(connectionTimeout)
                        .socketTimeout(socketTimeout))
                .requestChecksumCalculation(RequestChecksumCalculation.WHEN_REQUIRED)
                .responseChecksumValidation(ResponseChecksumValidation.WHEN_REQUIRED)
                .overrideConfiguration(c -> c
                        .apiCallTimeout(socketTimeout)
                        .apiCallAttemptTimeout(socketTimeout)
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
        long maxBytes = config.maxObjectBytes();
        try (ResponseInputStream<GetObjectResponse> stream = s3Client.getObject(request,
                ResponseTransformer.toInputStream())) {
            GetObjectResponse metadata = stream.response();
            Long contentLength = metadata != null ? metadata.contentLength() : null;
            if (contentLength != null && contentLength > maxBytes) {
                stream.abort();
                throw new BusinessException(OperationsErrorCode.FILE_SIZE_LIMIT);
            }
            return readBoundedStream(stream, contentLength, maxBytes);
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
        } catch (IOException e) {
            throw new IllegalStateException("S3 GET 读取响应流失败", e);
        }
    }

    private static byte[] readBoundedStream(
            ResponseInputStream<GetObjectResponse> stream,
            Long contentLength,
            long maxBytes) throws IOException {
        int initialCapacity = contentLength != null && contentLength > 0
                ? (int) Math.min(contentLength, 64 * 1024L)
                : 1024;
        ByteArrayOutputStream out = new ByteArrayOutputStream(initialCapacity);
        byte[] buffer = new byte[STREAM_READ_BUFFER_BYTES];
        long totalRead = 0L;
        int read;
        while ((read = stream.read(buffer)) != -1) {
            totalRead += read;
            if (totalRead > maxBytes) {
                stream.abort();
                throw new BusinessException(OperationsErrorCode.FILE_SIZE_LIMIT);
            }
            out.write(buffer, 0, read);
        }
        return out.toByteArray();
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
        if (closed) {
            return false;
        }
        if (!healthCacheTtl.isZero()) {
            CachedHealth cached = cachedHealth;
            if (cached != null && clock.instant().isBefore(cached.expiresAt())) {
                return cached.healthy();
            }
        }
        CompletableFuture<Boolean> existing = inFlightHealthProbe.get();
        CompletableFuture<Boolean> future;
        boolean leader = false;
        if (existing != null) {
            future = existing;
        } else {
            CompletableFuture<Boolean> candidate = new CompletableFuture<>();
            if (inFlightHealthProbe.compareAndSet(null, candidate)) {
                future = candidate;
                leader = true;
            } else {
                future = inFlightHealthProbe.get();
            }
        }
        if (leader) {
            try {
                boolean result = executeHealthProbe();
                if (!healthCacheTtl.isZero() && !closed) {
                    cachedHealth = new CachedHealth(result, clock.instant().plus(healthCacheTtl));
                }
                future.complete(result);
                return result;
            } catch (Throwable ex) {
                future.complete(false);
                if (ex instanceof Error err) {
                    throw err;
                }
                return false;
            } finally {
                inFlightHealthProbe.compareAndSet(future, null);
            }
        }
        if (future == null) {
            CachedHealth refreshed = cachedHealth;
            if (!healthCacheTtl.isZero() && refreshed != null && clock.instant().isBefore(refreshed.expiresAt())) {
                return refreshed.healthy();
            }
            return executeHealthProbe();
        }
        long waitTimeoutMs = Math.max(1L, config.healthProbeTimeout().plusMillis(500).toMillis());
        try {
            return !closed && Boolean.TRUE.equals(future.get(waitTimeoutMs, TimeUnit.MILLISECONDS));
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return false;
        } catch (TimeoutException | ExecutionException | RuntimeException ex) {
            return false;
        }
    }

    private boolean executeHealthProbe() {
        if (closed) {
            return false;
        }
        if (config.publicBucket().equals(config.privateBucket())) {
            return probeBucket(StorageVisibility.PUBLIC_MEDIA);
        }
        long waitTimeoutMs = Math.max(1L, config.healthProbeTimeout().plusMillis(500).toMillis());
        CompletableFuture<Boolean> publicFuture = null;
        CompletableFuture<Boolean> privateFuture = null;
        try {
            publicFuture = CompletableFuture.supplyAsync(
                    () -> probeBucket(StorageVisibility.PUBLIC_MEDIA), healthProbeExecutor);
            privateFuture = CompletableFuture.supplyAsync(
                    () -> probeBucket(StorageVisibility.PRIVATE_SENSITIVE), healthProbeExecutor);
            CompletableFuture.allOf(publicFuture, privateFuture).get(waitTimeoutMs, TimeUnit.MILLISECONDS);
            return !closed && Boolean.TRUE.equals(publicFuture.join()) && Boolean.TRUE.equals(privateFuture.join());
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            cancelQuietly(publicFuture);
            cancelQuietly(privateFuture);
            return false;
        } catch (TimeoutException | ExecutionException | RuntimeException ex) {
            cancelQuietly(publicFuture);
            cancelQuietly(privateFuture);
            return false;
        }
    }

    private static void cancelQuietly(CompletableFuture<Boolean> future) {
        if (future != null) {
            future.cancel(true);
        }
    }

    @Override
    public void close() {
        closed = true;
        cachedHealth = null;
        healthProbeExecutor.shutdownNow();
        try {
            s3Presigner.close();
        } finally {
            try {
                if (ownsHealthProbeClient && healthProbeClient != s3Client) {
                    healthProbeClient.close();
                }
            } finally {
                s3Client.close();
            }
        }
    }

    private boolean probeBucket(StorageVisibility visibility) {
        if (closed) {
            return false;
        }
        try {
            AwsRequestOverrideConfiguration probeOverride = AwsRequestOverrideConfiguration.builder()
                    .apiCallTimeout(config.healthProbeTimeout())
                    .apiCallAttemptTimeout(config.healthProbeTimeout())
                    .build();
            healthProbeClient.headBucket(HeadBucketRequest.builder()
                    .bucket(bucketFor(visibility))
                    .overrideConfiguration(probeOverride)
                    .build());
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
