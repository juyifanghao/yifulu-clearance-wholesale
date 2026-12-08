package com.yifulu.market.infrastructure.storage.s3;

import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.shared.adapter.port.BlobPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.infrastructure.storage.s3.S3SigV4Signer.PresignedUrlResult;
import com.yifulu.market.infrastructure.storage.s3.S3SigV4Signer.SignedHeaderResult;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

/**
 * 纯 JDK 17 云无关 S3 兼容对象存储适配器（兼容阿里云 OSS S3 协议端点与 MinIO）。
 *
 * <p>同时实现 {@link ObjectStorageAccessPort}（公私分桶物理隔离 + 60 秒预签名 URL + 公有 CDN/WebP URL）
 * 与存量 {@link BlobPort}（默认强制落入私有敏感桶，确保不破坏任何存量调用方且不泄漏敏感文件）。
 */
public final class S3ObjectStorageAdapter implements ObjectStorageAccessPort, BlobPort {

    private static final String DEFAULT_CONTENT_TYPE = "application/octet-stream";

    private final S3StorageConfig config;
    private final HttpClient httpClient;
    private final Clock clock;

    /** 使用默认 JDK {@link HttpClient} 与系统 UTC 时钟构造适配器。 */
    public S3ObjectStorageAdapter(S3StorageConfig config) {
        this(config, defaultHttpClient(config), Clock.systemUTC());
    }

    /** 使用默认 JDK {@link HttpClient} 与自定义时钟构造适配器（便于确定性测试）。 */
    public S3ObjectStorageAdapter(S3StorageConfig config, Clock clock) {
        this(config, defaultHttpClient(config), clock);
    }

    /** 完整依赖注入构造器。 */
    public S3ObjectStorageAdapter(S3StorageConfig config, HttpClient httpClient, Clock clock) {
        this.config = Objects.requireNonNull(config, "config");
        this.httpClient = Objects.requireNonNull(httpClient, "httpClient");
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    private static HttpClient defaultHttpClient(S3StorageConfig config) {
        Objects.requireNonNull(config, "config");
        return HttpClient.newBuilder()
                .connectTimeout(config.connectTimeout())
                .followRedirects(HttpClient.Redirect.NEVER)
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

        S3Target target = resolveTarget(visibility, objectKey);
        String payloadSha256 = S3SigV4Signer.sha256Hex(bytes);
        Map<String, String> headersToSign = new LinkedHashMap<>();
        headersToSign.put("host", target.hostHeader());
        headersToSign.put("content-type", resolvedContentType);

        SignedHeaderResult signed = signRequest("PUT", target, headersToSign, payloadSha256);
        HttpRequest request = buildHttpRequest("PUT", target, signed, HttpRequest.BodyPublishers.ofByteArray(bytes));
        HttpResponse<String> response = send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        int status = response.statusCode();
        if (status != 200 && status != 201 && status != 204) {
            throw new IllegalStateException("S3 PUT 对象失败，HTTP 状态码: " + status);
        }
        return objectKey;
    }

    @Override
    public byte[] getObject(StorageVisibility visibility, String objectKey) {
        Objects.requireNonNull(visibility, "visibility");
        String validatedKey = S3ObjectKeyGuard.resolveAccessKey(visibility, objectKey);
        S3Target target = resolveTarget(visibility, validatedKey);

        Map<String, String> headersToSign = Map.of("host", target.hostHeader());
        SignedHeaderResult signed = signRequest("GET", target, headersToSign, S3SigV4Signer.EMPTY_SHA256);
        HttpRequest request = buildHttpRequest("GET", target, signed, HttpRequest.BodyPublishers.noBody());
        HttpResponse<byte[]> response = send(request, HttpResponse.BodyHandlers.ofByteArray());

        int status = response.statusCode();
        if (status == 404) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        if (status == 403) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
        if (status != 200) {
            throw new IllegalStateException("S3 GET 对象失败，HTTP 状态码: " + status);
        }
        byte[] body = response.body();
        BusinessException.require(body.length <= config.maxObjectBytes(), OperationsErrorCode.FILE_SIZE_LIMIT);
        return body;
    }

    @Override
    public void deleteObjectIfExists(StorageVisibility visibility, String objectKey) {
        Objects.requireNonNull(visibility, "visibility");
        String validatedKey = S3ObjectKeyGuard.resolveAccessKey(visibility, objectKey);
        S3Target target = resolveTarget(visibility, validatedKey);

        Map<String, String> headersToSign = Map.of("host", target.hostHeader());
        SignedHeaderResult signed = signRequest("DELETE", target, headersToSign, S3SigV4Signer.EMPTY_SHA256);
        HttpRequest request = buildHttpRequest("DELETE", target, signed, HttpRequest.BodyPublishers.noBody());
        HttpResponse<Void> response = send(request, HttpResponse.BodyHandlers.discarding());

        int status = response.statusCode();
        if (status != 204 && status != 200 && status != 404) {
            throw new IllegalStateException("S3 DELETE 对象失败，HTTP 状态码: " + status);
        }
    }

    @Override
    public PresignedDownloadUrl presignDownload(StorageVisibility visibility, String objectKey, Duration ttl) {
        Objects.requireNonNull(visibility, "visibility");
        ObjectStorageAccessPort.validatePresignTtl(ttl);
        Duration configuredMax = Duration.ofSeconds(config.maxPresignTtlSeconds());
        BusinessException.require(ttl.compareTo(configuredMax) <= 0, CommonErrorCode.INVALID_TIME_RANGE);

        String validatedKey = S3ObjectKeyGuard.resolveAccessKey(visibility, objectKey);
        S3Target target = resolveTarget(visibility, validatedKey);
        Instant now = clock.instant();
        long expiresSeconds = ttl.getSeconds();

        PresignedUrlResult presigned = S3SigV4Signer.presignUrl(
                "GET",
                target.schemeAndAuthority(),
                target.hostHeader(),
                target.rawPath(),
                List.of(),
                config.accessKeyId(),
                config.secretAccessKey(),
                config.region(),
                now,
                expiresSeconds);
        return new PresignedDownloadUrl(
                presigned.url(),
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

    private boolean probeBucket(StorageVisibility visibility) {
        try {
            S3Target target = resolveTarget(visibility, null);
            Map<String, String> headersToSign = Map.of("host", target.hostHeader());
            SignedHeaderResult signed = signRequest("HEAD", target, headersToSign, S3SigV4Signer.EMPTY_SHA256);
            HttpRequest request = buildHttpRequest("HEAD", target, signed, HttpRequest.BodyPublishers.noBody());
            HttpResponse<Void> response = httpClient.send(request, HttpResponse.BodyHandlers.discarding());
            int status = response.statusCode();
            return status == 200 || status == 204;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        } catch (IOException | RuntimeException e) {
            return false;
        }
    }

    private String resolvePublicBaseObjectUrl(String validatedKey) {
        if (config.publicCdnBaseUrl() != null) {
            String cdnBase = stripTrailingSlash(config.publicCdnBaseUrl().toString());
            return cdnBase + S3SigV4Signer.encodeUriPath("/" + validatedKey);
        }
        return resolveTarget(StorageVisibility.PUBLIC_MEDIA, validatedKey).requestUri().toString();
    }

    private SignedHeaderResult signRequest(
            String method,
            S3Target target,
            Map<String, String> headersToSign,
            String payloadSha256) {
        return S3SigV4Signer.signHeaders(
                method,
                target.rawPath(),
                List.of(),
                headersToSign,
                payloadSha256,
                config.accessKeyId(),
                config.secretAccessKey(),
                config.region(),
                clock.instant());
    }

    private HttpRequest buildHttpRequest(
            String method,
            S3Target target,
            SignedHeaderResult signed,
            HttpRequest.BodyPublisher bodyPublisher) {
        HttpRequest.Builder builder = HttpRequest.newBuilder(target.requestUri())
                .timeout(config.requestTimeout())
                .method(method, bodyPublisher);
        for (Map.Entry<String, String> entry : signed.signedHeaderMap().entrySet()) {
            // JDK HttpClient 会自动按请求 URI 发送 Host 头，禁止手动覆写受限 Host 头。
            if ("host".equalsIgnoreCase(entry.getKey())) {
                continue;
            }
            builder.header(entry.getKey(), entry.getValue());
        }
        return builder.build();
    }

    private <T> HttpResponse<T> send(HttpRequest request, HttpResponse.BodyHandler<T> handler) {
        try {
            return httpClient.send(request, handler);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("S3 HTTP 请求被中断", e);
        } catch (IOException e) {
            throw new IllegalStateException("S3 HTTP 通信失败: " + e.getClass().getSimpleName(), e);
        }
    }

    private S3Target resolveTarget(StorageVisibility visibility, String validatedKey) {
        String bucket = visibility == StorageVisibility.PUBLIC_MEDIA
                ? config.publicBucket()
                : config.privateBucket();
        URI endpoint = config.endpoint();
        String scheme = endpoint.getScheme().toLowerCase(Locale.ROOT);
        int port = endpoint.getPort();
        boolean nonDefaultPort = isNonDefaultPort(scheme, port);

        String host;
        String rawPath;
        if (config.pathStyleAccess()) {
            host = endpoint.getHost();
            rawPath = validatedKey == null ? "/" + bucket : "/" + bucket + "/" + validatedKey;
        } else {
            host = bucket + "." + endpoint.getHost();
            rawPath = validatedKey == null ? "/" : "/" + validatedKey;
        }
        String hostHeader = nonDefaultPort ? host + ":" + port : host;
        String schemeAndAuthority = scheme + "://" + hostHeader;
        String encodedPath = S3SigV4Signer.encodeUriPath(rawPath);
        return new S3Target(schemeAndAuthority, hostHeader, rawPath, URI.create(schemeAndAuthority + encodedPath));
    }

    private static boolean isNonDefaultPort(String scheme, int port) {
        if (port < 0) {
            return false;
        }
        return !("http".equals(scheme) && port == 80) && !("https".equals(scheme) && port == 443);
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

    private record S3Target(String schemeAndAuthority, String hostHeader, String rawPath, URI requestUri) {}
}
