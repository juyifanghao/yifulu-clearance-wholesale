package com.yifulu.market.app.storage;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.storage.LocalS3SimulatorServer.MutableClock;
import com.yifulu.market.app.storage.LocalS3SimulatorServer.StoredObject;
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort.PresignedDownloadUrl;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort.PublicMediaUrl;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort.StorageObjectPurpose;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort.StorageVisibility;
import com.yifulu.market.infrastructure.storage.s3.S3ObjectStorageAdapter;
import com.yifulu.market.infrastructure.storage.s3.S3StorageConfig;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * 端口 18105 本地真实 HTTP S3 协议仿真服务端端到端集成测试。
 *
 * <p>验证真实 {@link HttpClient} 与独立 SigV4 验签服务端之间的 PUT/GET/DELETE/HEAD 往返、
 * 公私分桶物理隔离、60 秒预签名 URL 真实下载与篡改/过期 403 拒绝、{@link ObjectStorageAccessPort} 按用途路由，
 * 以及公有 CDN + WebP 链接生成。
 */
class S3ObjectStorageIntegrationTest {

    private static final int TEST_PORT = 18105;
    private static final String ACCESS_KEY = "AKIA-YIFULUTEST-001";
    private static final String SECRET_KEY = "SecretKey-Yifulu-Oss-S3-Integration-Test-2026!";
    private static final String REGION = "oss-cn-hangzhou";
    private static final String PUBLIC_BUCKET = "yifulu-public-media";
    private static final String PRIVATE_BUCKET = "yifulu-private-sensitive";

    private MutableClock clock;
    private LocalS3SimulatorServer server;
    private S3ObjectStorageAdapter adapter;
    private HttpClient rawClient;

    @BeforeEach
    void setUp() throws Exception {
        clock = new MutableClock(Instant.parse("2026-12-07T02:00:00Z"));
        server = new LocalS3SimulatorServer(
                TEST_PORT, ACCESS_KEY, SECRET_KEY, REGION, PUBLIC_BUCKET, PRIVATE_BUCKET, clock);
        S3StorageConfig config = S3StorageConfig.builder()
                .endpoint("http://127.0.0.1:" + TEST_PORT)
                .region(REGION)
                .accessKeyId(ACCESS_KEY)
                .secretAccessKey(SECRET_KEY)
                .publicBucket(PUBLIC_BUCKET)
                .privateBucket(PRIVATE_BUCKET)
                .publicCdnBaseUrl("https://cdn.yifulu.example.com")
                .webpTransformQuery("x-oss-process=image/format,webp")
                .pathStyleAccess(true)
                .liveMode(false)
                .maxPresignTtlSeconds(60)
                .maxObjectBytes(1024 * 1024)
                .build();
        adapter = new S3ObjectStorageAdapter(config, clock);
        rawClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    }

    @AfterEach
    void tearDown() {
        if (adapter != null) {
            adapter.close();
        }
        if (server != null) {
            server.close();
        }
    }

    @Test
    void supportsFullPutGetDeleteHeadLifecycleWithPhysicalBucketIsolation() {
        assertTrue(adapter.healthy());

        byte[] productImage = "FAKE-JPEG-PRODUCT-BYTES".getBytes(StandardCharsets.UTF_8);
        String publicKey = adapter.putEvidence(
                EvidencePurpose.PRODUCT, "goods/sku-888.jpg", productImage, "image/jpeg");
        assertEquals("public/media/goods/sku-888.jpg", publicKey);
        assertTrue(server.containsObject(PUBLIC_BUCKET, publicKey));
        assertFalse(server.containsObject(PRIVATE_BUCKET, publicKey));
        StoredObject storedPublic = server.inspectObject(PUBLIC_BUCKET, publicKey);
        assertEquals("image/jpeg", storedPublic.contentType());
        assertArrayEquals(productImage, adapter.getObject(StorageVisibility.PUBLIC_MEDIA, publicKey));

        byte[] invoicePdf = "%PDF-1.7-SENSITIVE-INVOICE".getBytes(StandardCharsets.UTF_8);
        String privateKey = adapter.putEvidence(
                EvidencePurpose.INVOICE, "invoices/inv-2026-01.pdf", invoicePdf, "application/pdf");
        assertEquals("private/sensitive/invoices/inv-2026-01.pdf", privateKey);
        assertTrue(server.containsObject(PRIVATE_BUCKET, privateKey));
        assertFalse(server.containsObject(PUBLIC_BUCKET, privateKey));
        assertArrayEquals(invoicePdf, adapter.getObject(StorageVisibility.PRIVATE_SENSITIVE, privateKey));

        // 幂等删除两次均不报错，删除后 GET 映射为受控 NOT_FOUND
        adapter.deleteObjectIfExists(StorageVisibility.PRIVATE_SENSITIVE, privateKey);
        adapter.deleteObjectIfExists(StorageVisibility.PRIVATE_SENSITIVE, privateKey);
        BusinessException notFound = assertThrows(BusinessException.class,
                () -> adapter.getObject(StorageVisibility.PRIVATE_SENSITIVE, privateKey));
        assertEquals(CommonErrorCode.NOT_FOUND.code(), notFound.code());
    }

    @Test
    void presignedPrivateUrlDownloadsOriginalBytesAndRejectsTamperingOrExpiryWith403() throws Exception {
        byte[] bankVoucher = "BANK-TRANSFER-VOUCHER-SECRET-BYTES-001".getBytes(StandardCharsets.UTF_8);
        String key = adapter.putEvidence(
                EvidencePurpose.PAYMENT, "vouchers/order-1001.png", bankVoucher, "image/png");
        assertTrue(server.containsObject(PRIVATE_BUCKET, key));
        assertFalse(server.containsObject(PUBLIC_BUCKET, key));

        PresignedDownloadUrl presigned = adapter.presignEvidenceDownload(
                EvidencePurpose.PAYMENT, key, Duration.ofSeconds(60));
        assertEquals(StorageVisibility.PRIVATE_SENSITIVE, presigned.visibility());
        assertEquals(key, presigned.objectKey());
        assertEquals(clock.instant().plusSeconds(60), presigned.expiresAt());

        // 1. 有效期内通过真实 HttpClient 访问预签名 URL 成功取回原字节
        HttpResponse<byte[]> okResponse = rawClient.send(
                HttpRequest.newBuilder(URI.create(presigned.url())).GET().build(),
                HttpResponse.BodyHandlers.ofByteArray());
        assertEquals(200, okResponse.statusCode());
        assertArrayEquals(bankVoucher, okResponse.body());

        // 2. 篡改查询参数（企图把 60 秒改为 600 秒）被 S3 服务端以 403 拒绝
        String tamperedTtlUrl = presigned.url().replace("X-Amz-Expires=60", "X-Amz-Expires=600");
        HttpResponse<String> tamperedTtlResp = rawClient.send(
                HttpRequest.newBuilder(URI.create(tamperedTtlUrl)).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(403, tamperedTtlResp.statusCode());

        // 3. 篡改任意签名字符被 S3 服务端以 403 拒绝
        String originalUrl = presigned.url();
        char lastChar = originalUrl.charAt(originalUrl.length() - 1);
        char flippedChar = lastChar == '0' ? '1' : '0';
        String tamperedSigUrl = originalUrl.substring(0, originalUrl.length() - 1) + flippedChar;
        HttpResponse<String> tamperedSigResp = rawClient.send(
                HttpRequest.newBuilder(URI.create(tamperedSigUrl)).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(403, tamperedSigResp.statusCode());

        // 4. 附加未签名查询参数同样被 S3 服务端以 403 拒绝
        HttpResponse<String> extraParamResp = rawClient.send(
                HttpRequest.newBuilder(URI.create(originalUrl + "&response-content-disposition=inline")).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(403, extraParamResp.statusCode());

        // 5. 时钟推进 61 秒后再次访问原有效 URL，被 S3 服务端以 403 拒绝
        clock.advance(Duration.ofSeconds(61));
        HttpResponse<String> expiredResp = rawClient.send(
                HttpRequest.newBuilder(URI.create(originalUrl)).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(403, expiredResp.statusCode());
    }

    @Test
    void enforcesBucketIsolationGuardsAndRejectsOversizedObjects() {
        byte[] voucher = "PRIVATE-VOUCHER".getBytes(StandardCharsets.UTF_8);
        String privateKey = adapter.putEvidence(EvidencePurpose.PAYMENT, "pay-99.png", voucher, "image/png");

        // 严禁尝试用公有 CDN URL 暴露私有敏感对象
        BusinessException cdnExpose = assertThrows(BusinessException.class,
                () -> adapter.buildPublicMediaUrl(StorageVisibility.PRIVATE_SENSITIVE, privateKey, true));
        assertEquals(CommonErrorCode.FORBIDDEN.code(), cdnExpose.code());

        // 严禁把敏感用途写入公有桶
        BusinessException wrongPurpose = assertThrows(BusinessException.class,
                () -> adapter.putEvidence(StorageVisibility.PUBLIC_MEDIA, EvidencePurpose.QUALIFICATION,
                        "qual-1.png", voucher, "image/png"));
        assertEquals(OperationsErrorCode.WRONG_EVIDENCE_PURPOSE.code(), wrongPurpose.code());

        // 严禁签发超过 60 秒的预签名 URL
        BusinessException ttlExceeded = assertThrows(BusinessException.class,
                () -> adapter.presignDownload(StorageVisibility.PRIVATE_SENSITIVE, privateKey, Duration.ofSeconds(61)));
        assertEquals(CommonErrorCode.INVALID_TIME_RANGE.code(), ttlExceeded.code());

        // 严禁超出单对象大小上限
        byte[] oversized = new byte[1024 * 1024 + 1];
        BusinessException tooLarge = assertThrows(BusinessException.class,
                () -> adapter.putObject(StorageVisibility.PRIVATE_SENSITIVE, "huge.bin", oversized,
                        "application/octet-stream"));
        assertEquals(OperationsErrorCode.FILE_SIZE_LIMIT.code(), tooLarge.code());
    }

    @Test
    void objectStorageAccessPortRoutesByPurposeAndEnforcesPrefixGuards() {
        ObjectStorageAccessPort port = adapter;
        assertTrue(port.supportsExternalUrlDelivery());
        String blobId = "file_0123456789abcdef0123456789abcdef.png";
        byte[] payload = "SENSITIVE-EVIDENCE-BLOB-CONTENT".getBytes(StandardCharsets.UTF_8);

        String storedKey = port.putForPurpose(StorageObjectPurpose.PAYMENT, blobId, payload, "image/png");
        assertEquals("private/sensitive/" + blobId, storedKey);
        assertTrue(server.containsObject(PRIVATE_BUCKET, storedKey));
        assertFalse(server.containsObject(PUBLIC_BUCKET, storedKey));
        assertArrayEquals(payload, port.getObject(StorageVisibility.PRIVATE_SENSITIVE, storedKey));

        // 幂等删除与删后 404
        port.deleteObjectIfExists(StorageVisibility.PRIVATE_SENSITIVE, storedKey);
        port.deleteObjectIfExists(StorageVisibility.PRIVATE_SENSITIVE, storedKey);
        BusinessException afterDelete = assertThrows(
                BusinessException.class,
                () -> port.getObject(StorageVisibility.PRIVATE_SENSITIVE, storedKey));
        assertEquals(CommonErrorCode.NOT_FOUND.code(), afterDelete.code());

        // 拦截跨前缀越权与路径穿越
        assertThrows(
                BusinessException.class,
                () -> port.getObject(StorageVisibility.PRIVATE_SENSITIVE, "public/media/goods/sku-1.jpg"));
        assertThrows(
                IllegalArgumentException.class,
                () -> port.putForPurpose(StorageObjectPurpose.PAYMENT, "../escape.png", payload, "image/png"));
    }

    @Test
    void healthyProbeChecksBothPublicAndPrivateBuckets() {
        assertTrue(adapter.healthy());

        server.setBucketHeadStatus(PRIVATE_BUCKET, 403);
        assertFalse(adapter.healthy());

        server.setBucketHeadStatus(PRIVATE_BUCKET, 200);
        server.setBucketHeadStatus(PUBLIC_BUCKET, 503);
        assertFalse(adapter.healthy());

        server.setBucketHeadStatus(PUBLIC_BUCKET, 200);
        assertTrue(adapter.healthy());
    }

    @Test
    void buildsPublicCdnUrlsWithOptionalWebpAndSupportsVirtualHostedOssConfig() {
        String key = "public/media/goods/main-01.jpg";

        PublicMediaUrl withWebp = adapter.buildPublicMediaUrl(StorageVisibility.PUBLIC_MEDIA, key, true);
        assertEquals("https://cdn.yifulu.example.com/public/media/goods/main-01.jpg?x-oss-process=image/format,webp",
                withWebp.url());
        assertNull(withWebp.expiresAt());
        assertEquals(StorageVisibility.PUBLIC_MEDIA, withWebp.visibility());
        assertEquals(key, withWebp.objectKey());
        assertTrue(withWebp.webpApplied());

        PublicMediaUrl rawUrl = adapter.buildPublicMediaUrl(StorageVisibility.PUBLIC_MEDIA, key, false);
        assertEquals("https://cdn.yifulu.example.com/public/media/goods/main-01.jpg", rawUrl.url());
        assertFalse(rawUrl.webpApplied());

        // 验证阿里云 OSS 生产虚拟主机风格配置（无 CDN 回落直连公有桶域名 + 私有桶 60 秒预签名虚拟主机域名）
        S3StorageConfig aliyunOssConfig = S3StorageConfig.builder()
                .endpoint("https://oss-cn-hangzhou.aliyuncs.com")
                .region("oss-cn-hangzhou")
                .accessKeyId(ACCESS_KEY)
                .secretAccessKey(SECRET_KEY)
                .publicBucket("yifulu-prod-public")
                .privateBucket("yifulu-prod-private")
                .publicCdnBaseUrl((URI) null)
                .webpTransformQuery("x-oss-process=image/format,webp")
                .pathStyleAccess(false)
                .liveMode(true)
                .maxPresignTtlSeconds(60)
                .build();
        try (S3ObjectStorageAdapter ossAdapter = new S3ObjectStorageAdapter(aliyunOssConfig, clock)) {
            PublicMediaUrl ossPublic = ossAdapter.buildPublicMediaUrl(StorageVisibility.PUBLIC_MEDIA, key, true);
            assertEquals(
                    "https://yifulu-prod-public.oss-cn-hangzhou.aliyuncs.com/public/media/goods/main-01.jpg?x-oss-process=image/format,webp",
                    ossPublic.url());

            PresignedDownloadUrl ossPrivatePresigned = ossAdapter.presignDownload(
                    StorageVisibility.PRIVATE_SENSITIVE, "private/sensitive/vouchers/v1.png", Duration.ofSeconds(45));
            assertTrue(ossPrivatePresigned.url().startsWith(
                    "https://yifulu-prod-private.oss-cn-hangzhou.aliyuncs.com/private/sensitive/vouchers/v1.png?"));
            assertTrue(ossPrivatePresigned.url().contains("X-Amz-Expires=45"));
            assertEquals(clock.instant().plusSeconds(45), ossPrivatePresigned.expiresAt());
        }
    }
}
