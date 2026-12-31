package com.yifulu.market.app.storage;

import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.StorefrontSaveRequestDTO;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.yifulu.market.app.spring.BrowserSecurityFilter;
import com.yifulu.market.app.spring.MarketApplication;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.merchant.MerchantOnboardingCases;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort.StorageVisibility;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.storage.s3.S3ObjectKeyGuard;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/**
 * P1-6 根治回归测试：
 * <ol>
 *   <li>标准 {@code POST /api/evidence/upload}（{@code multipart/form-data}）原始二进制上传、魔数校验与 2MB 上限拦截；</li>
 *   <li>公开商品实拍图（{@code PRODUCT}）落 {@code PUBLIC_MEDIA} 公有桶并直返公有 CDN URL（零 JVM 堆字节读取）；</li>
 *   <li>敏感凭证（{@code PAYMENT}/{@code INVOICE}）落 {@code PRIVATE_SENSITIVE} 私有桶，鉴权失败拒绝、鉴权通过返 {@code 302}
 *       且 {@code Location} 携带 {@code <= 60s} 预签名 URL + {@code Cache-Control: no-store}，零 JVM 堆字节读取；</li>
 *   <li>{@link BrowserSecurityFilter} 配置公开 CDN 域名后精准放行 {@code img-src} 且严锁 {@code script-src 'self'}。</li>
 * </ol>
 */
@SpringBootTest(classes = {MarketApplication.class, P1OssPublicPrivateAndMultipartTest.TestConfig.class})
@AutoConfigureMockMvc
class P1OssPublicPrivateAndMultipartTest {
    private static final String CDN_ORIGIN = "https://cdn.yifulu.example.com";
    private static final String PRIVATE_OSS_ORIGIN = "https://oss-private.yifulu.example.com";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final byte[] VALID_PNG = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII=");
    private static final byte[] VALID_PDF = "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
            .getBytes(StandardCharsets.US_ASCII);
    private static final Path TEST_ROOT = initTestRoot();

    private static Path initTestRoot() {
        try {
            return Files.createTempDirectory("market-p1-oss-multipart-test-");
        } catch (IOException ex) {
            throw new IllegalStateException(ex);
        }
    }

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        registry.add("LIVE_MODE", () -> "false");
        registry.add("STORE_BACKEND", () -> "mysql-v2");
        registry.add("DATA_DIR", () -> TEST_ROOT.resolve("data").toString());
        registry.add("DISK_MIN_FREE_BYTES", () -> "1024");
        registry.add("PICKUP_SECRET", () -> "p1-oss-multipart-test-pickup-secret-0123456789abcdef");
        registry.add("BOOTSTRAP_ADMIN_LOGIN", () -> "");
        registry.add("TEST_PAYMENTS_ENABLED", () -> "true");
        registry.add("BANK_TRANSFER_ENABLED", () -> "false");
        registry.add("WECHAT_PAY_ENABLED", () -> "false");
        registry.add("WECHAT_PAY_SIMULATOR_ENABLED", () -> "false");
        registry.add("S3_PUBLIC_BASE_URL", () -> CDN_ORIGIN + "/public/media");
        registry.add("market.jobs.delay", () -> "3600000");
    }

    @TestConfiguration
    static class TestConfig {
        @Bean
        CatalogUnitOfWork testCatalogUnitOfWork() {
            return new MemoryUnitOfWork();
        }

        @Bean
        SpyObjectStoragePort spyObjectStoragePort() {
            return new SpyObjectStoragePort();
        }
    }

    @Autowired
    MockMvc mockMvc;

    @Autowired
    SpyObjectStoragePort spyStorage;

    @Autowired
    IdentityCases identityCases;

    @Autowired
    MerchantOnboardingCases merchantCases;

    @Autowired
    CatalogUnitOfWork uow;

    @BeforeEach
    void resetCounters() {
        spyStorage.resetMetrics();
    }

    @Test
    void multipartUploadValidatesMagicBytesSizeLimitAndRoutesToPublicPrivateBuckets() throws Exception {
        var seller = registerUser("p1_mp_seller", Set.of());
        var finance = registerUser("p1_mp_finance", Set.of("FINANCE"));
        var buyer = registerUser("p1_mp_buyer", Set.of());

        // 1. 合法 PNG（PRODUCT）经 MultipartFile 上传 -> 写入 PUBLIC_MEDIA 公有桶并返回 publicUrl
        var pngFile = new MockMultipartFile("file", "sku-photo.png", "image/png", VALID_PNG);
        var productRes = mockMvc.perform(multipart("/api/evidence/upload")
                .file(pngFile)
                .param("purpose", "PRODUCT")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + seller.token())
                .header("Idempotency-Key", "p1-mp-product-01"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.txOutcome").value("COMMITTED"))
                .andExpect(jsonPath("$.replayed").value(false))
                .andExpect(jsonPath("$.data.purpose").value("PRODUCT"))
                .andExpect(jsonPath("$.data.mediaType").value("image/png"))
                .andExpect(jsonPath("$.data.publicUrl").isString())
                .andReturn();

        JsonNode productData = JSON.readTree(productRes.getResponse().getContentAsString(StandardCharsets.UTF_8))
                .path("data");
        String productId = productData.path("id").asText();
        String productPublicUrl = productData.path("publicUrl").asText();
        assertTrue(productPublicUrl.startsWith(CDN_ORIGIN + "/public/media/" + productId),
                "公开商品图上传响应应直接携带公有 CDN URL: " + productPublicUrl);
        assertEquals(StorageVisibility.PUBLIC_MEDIA, spyStorage.visibilityOf(productId));
        assertEquals(1, spyStorage.putObjectCalls.get());

        // 同幂等键重放不重复写对象存储
        mockMvc.perform(multipart("/api/evidence/upload")
                .file(new MockMultipartFile("file", "sku-photo.png", "image/png", VALID_PNG))
                .param("purpose", "PRODUCT")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + seller.token())
                .header("Idempotency-Key", "p1-mp-product-01"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.replayed").value(true))
                .andExpect(jsonPath("$.data.id").value(productId));
        assertEquals(1, spyStorage.putObjectCalls.get());

        // 2. 合法 PDF（INVOICE）经 MultipartFile 上传 -> 写入 PRIVATE_SENSITIVE 私有桶且绝不返回 publicUrl
        var pdfFile = new MockMultipartFile("file", "invoice-2026.pdf", "application/pdf", VALID_PDF);
        var invoiceRes = mockMvc.perform(multipart("/api/evidence/upload")
                .file(pdfFile)
                .param("purpose", "INVOICE")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + finance.token())
                .header("Idempotency-Key", "p1-mp-invoice-01"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.txOutcome").value("COMMITTED"))
                .andExpect(jsonPath("$.data.purpose").value("INVOICE"))
                .andExpect(jsonPath("$.data.mediaType").value("application/pdf"))
                .andReturn();
        JsonNode invoiceData = JSON.readTree(invoiceRes.getResponse().getContentAsString(StandardCharsets.UTF_8))
                .path("data");
        String invoiceId = invoiceData.path("id").asText();
        assertTrue(invoiceData.path("publicUrl").isNull(), "敏感发票凭证严禁暴露 publicUrl");
        assertEquals(StorageVisibility.PRIVATE_SENSITIVE, spyStorage.visibilityOf(invoiceId));

        int putsAfterValid = spyStorage.putObjectCalls.get();

        // 3. 无权限买家尝试上传 INVOICE -> 403 FORBIDDEN 且零对象写入
        mockMvc.perform(multipart("/api/evidence/upload")
                .file(new MockMultipartFile("file", "invoice-unauth.pdf", "application/pdf", VALID_PDF))
                .param("purpose", "INVOICE")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyer.token())
                .header("Idempotency-Key", "p1-mp-invoice-unauth-01"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        // 4. 伪造魔数（伪装 image/png 实际文本字节）-> 422 UNSUPPORTED_FILE_TYPE 且零对象写入
        var forgedPng = new MockMultipartFile(
                "file", "fake.png", "image/png", "THIS-IS-NOT-A-VALID-PNG-PAYLOAD".getBytes(StandardCharsets.UTF_8));
        mockMvc.perform(multipart("/api/evidence/upload")
                .file(forgedPng)
                .param("purpose", "PRODUCT")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + seller.token())
                .header("Idempotency-Key", "p1-mp-forged-png-01"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("UNSUPPORTED_FILE_TYPE"));

        // 5. 伪造 PDF 魔数 -> 422 UNSUPPORTED_FILE_TYPE 且零对象写入
        var forgedPdf = new MockMultipartFile(
                "file", "fake.pdf", "application/pdf",
                "HTML_SCRIPT_DISGUISED_AS_PDF".getBytes(StandardCharsets.UTF_8));
        mockMvc.perform(multipart("/api/evidence/upload")
                .file(forgedPdf)
                .param("purpose", "INVOICE")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + finance.token())
                .header("Idempotency-Key", "p1-mp-forged-pdf-01"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("UNSUPPORTED_FILE_TYPE"));

        // 6. PRODUCT 用途上传 PDF -> 422 UNSUPPORTED_FILE_TYPE
        mockMvc.perform(multipart("/api/evidence/upload")
                .file(new MockMultipartFile("file", "wrong.pdf", "application/pdf", VALID_PDF))
                .param("purpose", "PRODUCT")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + seller.token())
                .header("Idempotency-Key", "p1-mp-pdf-for-product-01"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("UNSUPPORTED_FILE_TYPE"));

        // 7. 超过 2MB 上限（合法 PNG 魔数 + 2MB+1 字节）-> 422 FILE_SIZE_LIMIT 且零对象写入
        byte[] oversizedPng = new byte[2 * 1024 * 1024 + 1];
        System.arraycopy(VALID_PNG, 0, oversizedPng, 0, VALID_PNG.length);
        mockMvc.perform(multipart("/api/evidence/upload")
                .file(new MockMultipartFile("file", "too-big.png", "image/png", oversizedPng))
                .param("purpose", "PRODUCT")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + seller.token())
                .header("Idempotency-Key", "p1-mp-oversize-01"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("FILE_SIZE_LIMIT"));

        // 7b. 超过 5MB 上限的 PDF（5MB+1 字节）-> 422 FILE_SIZE_LIMIT 且零对象写入
        byte[] oversizedPdf = new byte[5 * 1024 * 1024 + 1];
        System.arraycopy(VALID_PDF, 0, oversizedPdf, 0, VALID_PDF.length);
        mockMvc.perform(multipart("/api/evidence/upload")
                .file(new MockMultipartFile("file", "too-big-invoice.pdf", "application/pdf", oversizedPdf))
                .param("purpose", "INVOICE")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + finance.token())
                .header("Idempotency-Key", "p1-mp-oversize-pdf-01"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("FILE_SIZE_LIMIT"));

        // 8. 未登录 Multipart 上传前置鉴权拦截 -> 401 UNAUTHORIZED + Connection: close
        mockMvc.perform(multipart("/api/evidence/upload")
                .file(new MockMultipartFile("file", "anon.png", "image/png", VALID_PNG))
                .param("purpose", "PRODUCT")
                .header("Idempotency-Key", "p1-mp-unauth-01"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string(HttpHeaders.CONNECTION, "close"))
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        assertEquals(putsAfterValid, spyStorage.putObjectCalls.get(),
                "任何被拒绝的上传都不得写入对象存储");

        // 9. 3MB 合法 PDF（超过 2MB 图片线但在 5MB PDF 限额内）-> 200 COMMITTED
        byte[] mediumPdf = new byte[3 * 1024 * 1024];
        System.arraycopy(VALID_PDF, 0, mediumPdf, 0, VALID_PDF.length);
        mockMvc.perform(multipart("/api/evidence/upload")
                .file(new MockMultipartFile("file", "scanned-invoice-3mb.pdf", "application/pdf", mediumPdf))
                .param("purpose", "INVOICE")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + finance.token())
                .header("Idempotency-Key", "p1-mp-medium-pdf-01"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.txOutcome").value("COMMITTED"))
                .andExpect(jsonPath("$.data.mediaType").value("application/pdf"));
        assertEquals(putsAfterValid + 1, spyStorage.putObjectCalls.get());
    }

    @Test
    void publicProductMediaReturnsCdnUrlDirectlyWithoutReadingObjectBytesIntoJvmHeap() throws Exception {
        var seller = registerUser("p1_pub_seller", Set.of());
        var reviewer = registerUser("p1_pub_reviewer", Set.of("REVIEWER"));

        // 上传商品实拍图与店铺 Logo（PRODUCT -> PUBLIC_MEDIA）
        var uploadRes = mockMvc.perform(multipart("/api/evidence/upload")
                .file(new MockMultipartFile("file", "shop-logo.png", "image/png", VALID_PNG))
                .param("purpose", "PRODUCT")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + seller.token())
                .header("Idempotency-Key", "p1-pub-logo-01"))
                .andExpect(status().isOk())
                .andReturn();
        String logoId = JSON.readTree(uploadRes.getResponse().getContentAsString(StandardCharsets.UTF_8))
                .at("/data/id").asText();
        assertEquals(StorageVisibility.PUBLIC_MEDIA, spyStorage.visibilityOf(logoId));

        // 开通店铺并绑定公开 Logo
        var qualRes = mockMvc.perform(multipart("/api/evidence/upload")
                .file(new MockMultipartFile("file", "qual.png", "image/png", VALID_PNG))
                .param("purpose", "QUALIFICATION")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + seller.token())
                .header("Idempotency-Key", "p1-pub-qual-01"))
                .andExpect(status().isOk())
                .andReturn();
        String qualId = JSON.readTree(qualRes.getResponse().getContentAsString(StandardCharsets.UTF_8))
                .at("/data/id").asText();
        var merchant = merchantCases.apply(
                new Actor(seller.userId()), "p1-pub-m-apply",
                new MerchantApplyRequestDTO("公有图直链测试商行", qualId, Set.of("GENERAL")));
        merchantCases.reviewMerchant(
                new Actor(reviewer.userId()), "p1-pub-m-review",
                new Commands.MerchantReview(merchant.id(), true, "approved", "payee-pub-1"));
        merchantCases.saveStorefront(
                new Actor(seller.userId()), "p1-pub-sf",
                new StorefrontSaveRequestDTO(merchant.id(), "公有图测试店", logoId, "intro", "13800001111", "杭州"));

        // 1. 访问 GET /api/shops/{merchantId}/logo -> 302 直返公有 CDN URL（零字节读堆，带公开短缓存与 ETag）
        var logoResp = mockMvc.perform(get("/api/shops/{merchantId}/logo", merchant.id()))
                .andExpect(status().isFound())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "public, max-age=300, must-revalidate"))
                .andExpect(header().exists(HttpHeaders.ETAG))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andReturn().getResponse();
        String logoLocation = logoResp.getHeader(HttpHeaders.LOCATION);
        assertNotNull(logoLocation);
        assertTrue(logoLocation.startsWith(CDN_ORIGIN + "/public/media/" + logoId),
                "公开店铺 Logo 应直返公有 CDN URL: " + logoLocation);
        assertEquals(0, logoResp.getContentAsByteArray().length);

        // 2. 携带 Accept: image/webp -> 自动附加 WebP 参数
        var webpResp = mockMvc.perform(get("/api/evidence/{id}", logoId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + seller.token())
                .header(HttpHeaders.ACCEPT, "image/webp,image/png,*/*"))
                .andExpect(status().isFound())
                .andReturn().getResponse();
        String webpLocation = webpResp.getHeader(HttpHeaders.LOCATION);
        assertNotNull(webpLocation);
        assertTrue(webpLocation.contains("x-oss-process=image/format,webp"),
                "支持 WebP 时公开图 CDN URL 应附加 WebP 转换参数: " + webpLocation);

        // 3. 铁证：对象存储 getObject 字节读取方法从未被调用！
        assertEquals(0, spyStorage.getObjectCalls.get(),
                "公有 CDN 分发严禁将图片字节读入 JVM 堆中转");
        assertTrue(spyStorage.buildPublicUrlCalls.get() >= 2);
    }

    @Test
    void sensitiveEvidenceEnforcesAuthAndReturns302ShortPresignedUrlWithoutHeapReads() throws Exception {
        var buyer = registerUser("p1_priv_buyer", Set.of());
        var otherMerchant = registerUser("p1_priv_other_merchant", Set.of());
        var finance = registerUser("p1_priv_finance", Set.of("FINANCE"));

        // 1. 上传 PAYMENT 与 INVOICE 敏感凭证 -> 强制落 PRIVATE_SENSITIVE 私有桶
        var paymentUpload = mockMvc.perform(multipart("/api/evidence/upload")
                .file(new MockMultipartFile("file", "bank-voucher.png", "image/png", VALID_PNG))
                .param("purpose", "PAYMENT")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyer.token())
                .header("Idempotency-Key", "p1-priv-pay-01"))
                .andExpect(status().isOk())
                .andReturn();
        String paymentId = JSON.readTree(paymentUpload.getResponse().getContentAsString(StandardCharsets.UTF_8))
                .at("/data/id").asText();
        assertEquals(StorageVisibility.PRIVATE_SENSITIVE, spyStorage.visibilityOf(paymentId));

        var invoiceUpload = mockMvc.perform(multipart("/api/evidence/upload")
                .file(new MockMultipartFile("file", "vat-invoice.pdf", "application/pdf", VALID_PDF))
                .param("purpose", "INVOICE")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + finance.token())
                .header("Idempotency-Key", "p1-priv-inv-01"))
                .andExpect(status().isOk())
                .andReturn();
        String invoiceId = JSON.readTree(invoiceUpload.getResponse().getContentAsString(StandardCharsets.UTF_8))
                .at("/data/id").asText();
        assertEquals(StorageVisibility.PRIVATE_SENSITIVE, spyStorage.visibilityOf(invoiceId));

        // 私有敏感对象严禁生成公有 CDN 链接（403 FORBIDDEN）
        BusinessException publicOnPrivate = assertThrows(
                BusinessException.class,
                () -> spyStorage.buildPublicMediaUrl(
                        StorageVisibility.PRIVATE_SENSITIVE, spyStorage.keyOf(paymentId), false));
        assertEquals(CommonErrorCode.FORBIDDEN.code(), publicOnPrivate.code());

        // 2. 无权限/跨商家请求拒绝：
        //    - 非财务角色上传 INVOICE -> 403 FORBIDDEN
        mockMvc.perform(multipart("/api/evidence/upload")
                .file(new MockMultipartFile("file", "illegal-inv.pdf", "application/pdf", VALID_PDF))
                .param("purpose", "INVOICE")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + otherMerchant.token())
                .header("Idempotency-Key", "p1-priv-inv-forbid-01"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        //    - 跨商家/无关用户下载 PAYMENT / INVOICE -> 既有反枚举鉴权拦截，零预签名签发、零字节读取
        mockMvc.perform(get("/api/evidence/{id}", paymentId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + otherMerchant.token()))
                .andExpect(status().isNotFound());
        mockMvc.perform(get("/api/evidence/{id}", invoiceId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + otherMerchant.token()))
                .andExpect(status().isNotFound());
        assertEquals(0, spyStorage.presignCalls.get(), "未通过鉴权绝不得签发预签名 URL");
        assertEquals(0, spyStorage.getObjectCalls.get(), "未通过鉴权绝不得读取对象字节");

        // 3. 有权限访问 PAYMENT（买家本人 & 平台财务）-> 302 + Location(<=60s 预签名 URL) + Cache-Control: no-store + 零堆字节读取
        var paymentResp = mockMvc.perform(get("/api/evidence/{id}", paymentId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyer.token()))
                .andExpect(status().isFound())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andReturn().getResponse();
        String paymentLocation = paymentResp.getHeader(HttpHeaders.LOCATION);
        assertNotNull(paymentLocation);
        assertTrue(paymentLocation.startsWith(PRIVATE_OSS_ORIGIN + "/private/sensitive/" + paymentId),
                "敏感水单必须重定向至私有桶预签名 URL: " + paymentLocation);
        assertTrue(paymentLocation.contains("X-Amz-Expires=60"), "预签名有效期必须 <= 60s");
        assertEquals(0, paymentResp.getContentAsByteArray().length, "302 重定向响应体必须为空");

        // 4. 有权限访问 INVOICE（平台财务）-> 302 + Location(<=60s 预签名 URL) + Cache-Control: no-store + 零堆字节读取
        var invoiceResp = mockMvc.perform(get("/api/evidence/{id}", invoiceId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + finance.token()))
                .andExpect(status().isFound())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andReturn().getResponse();
        String invoiceLocation = invoiceResp.getHeader(HttpHeaders.LOCATION);
        assertNotNull(invoiceLocation);
        assertTrue(invoiceLocation.startsWith(PRIVATE_OSS_ORIGIN + "/private/sensitive/" + invoiceId),
                "敏感发票必须重定向至私有桶预签名 URL: " + invoiceLocation);
        assertEquals(0, invoiceResp.getContentAsByteArray().length, "302 重定向响应体必须为空");

        // 5. 校验所有预签名 TTL 严格 <= 60s，且对象存储 getObject 字节读取方法调用次数恒为 0！
        assertEquals(2, spyStorage.presignCalls.get());
        assertNotNull(spyStorage.lastPresignTtl);
        assertTrue(spyStorage.lastPresignTtl.compareTo(Duration.ZERO) > 0
                && spyStorage.lastPresignTtl.compareTo(ObjectStorageAccessPort.MAX_PRESIGN_TTL) <= 0,
                "预签名 TTL 必须在 (0, 60s] 内: " + spyStorage.lastPresignTtl);
        assertEquals(0, spyStorage.getObjectCalls.get(),
                "敏感凭证下载严禁将文件字节读入 JVM 堆内存转发");
    }

    @Test
    void browserSecurityFilterAllowsConfiguredHttpsCdnOriginInImgSrcWhileLockingScriptSrc() throws Exception {
        // 1. 真实 Spring Boot 过滤链响应头验证（本测试类通过 S3_PUBLIC_BASE_URL 配置了 CDN_ORIGIN）
        var healthResp = mockMvc.perform(get("/api/health"))
                .andExpect(status().isOk())
                .andReturn().getResponse();
        String csp = healthResp.getHeader("Content-Security-Policy");
        assertNotNull(csp, "响应必须包含 Content-Security-Policy 头");

        Map<String, String> directives = parseCsp(csp);
        assertEquals("'self'", directives.get("default-src"), "default-src 必须严锁 'self'");
        assertEquals("'self'", directives.get("script-src"), "script-src 必须严锁 'self'");
        assertEquals("'none'", directives.get("object-src"), "object-src 必须严锁 'none'");
        assertEquals("'self'", directives.get("base-uri"), "base-uri 必须严锁 'self'");
        assertEquals("'none'", directives.get("frame-ancestors"), "frame-ancestors 必须严锁 'none'");
        assertEquals("'self' data: blob: " + CDN_ORIGIN, directives.get("img-src"),
                "img-src 必须精准包含配置的公开 CDN 源");
        assertEquals("'self' " + CDN_ORIGIN, directives.get("connect-src"),
                "connect-src 必须放行已配置的合法 HTTPS 对象存储/CDN 源以允许 302 预签名凭证拉取");
        assertFalse(csp.contains("unsafe-eval"));

        // 2. 配置解析边界测试：支持 CDN_PUBLIC_ORIGIN / S3 私有桶虚拟主机源 / 去重 / 拒绝明文 HTTP 与 CSP 注入字符
        String resolved = BrowserSecurityFilter.resolveContentSecurityPolicy(Map.of(
                "CDN_PUBLIC_ORIGIN", "https://media.yifulu.example.com:8443/path?x=1",
                "S3_PUBLIC_CDN_BASE_URL", "https://cdn.yifulu.example.com:443/public/media",
                "S3_PUBLIC_BASE_URL", "http://insecure.example.com; script-src 'unsafe-inline'",
                "S3_ENDPOINT", "https://oss-cn-hangzhou.aliyuncs.com",
                "S3_PRIVATE_BUCKET", "yifulu-private-prod"));
        Map<String, String> parsedResolved = parseCsp(resolved);
        assertEquals("'self'", parsedResolved.get("script-src"));
        assertEquals(
                "'self' data: blob: https://media.yifulu.example.com:8443 https://cdn.yifulu.example.com",
                parsedResolved.get("img-src"));
        assertTrue(parsedResolved.get("connect-src").contains("https://oss-cn-hangzhou.aliyuncs.com"),
                "connect-src 应包含合法 HTTPS S3_ENDPOINT: " + parsedResolved.get("connect-src"));
        assertTrue(
                parsedResolved.get("connect-src").contains("https://yifulu-private-prod.oss-cn-hangzhou.aliyuncs.com"),
                "virtual-host 模式下 connect-src 应包含私有桶源以支持 302 预签名下载: " + parsedResolved.get("connect-src"));
        assertFalse(resolved.contains("insecure.example.com"));
        assertNull(BrowserSecurityFilter.extractSafeHttpsOrigin("https://*.example.com").orElse(null));
        assertNull(BrowserSecurityFilter.extractSafeHttpsOrigin("javascript:alert(1)").orElse(null));
        assertNull(BrowserSecurityFilter.extractSafeHttpsOrigin("https://user:pass@cdn.example.com").orElse(null));
    }

    private IdentityCases.LoginResult registerUser(String login, Set<String> platformRoles) {
        var session = identityCases.register(login, "StrongP1Pass!2026");
        if (!platformRoles.isEmpty()) {
            var adminId = identityCases.bootstrap("p1_bootstrap_admin", "StrongP1Pass!2026").id();
            identityCases.grant(
                    new Actor(adminId),
                    "p1-grant-" + login,
                    new RoleChangeRequestDTO(session.userId(), platformRoles));
        }
        return session;
    }

    private static Map<String, String> parseCsp(String csp) {
        Map<String, String> directives = new LinkedHashMap<>();
        for (String part : csp.split(";")) {
            String trimmed = part.strip();
            if (trimmed.isEmpty()) {
                continue;
            }
            int firstSpace = trimmed.indexOf(' ');
            assertTrue(firstSpace > 0, "Invalid CSP directive: " + trimmed);
            directives.put(trimmed.substring(0, firstSpace), trimmed.substring(firstSpace + 1).strip());
        }
        return directives;
    }

    /** 模拟外部 OSS/S3 公私分桶端口并精确计数每次 put/get/presign/publicUrl 调用，用于证明零 JVM 堆字节中转。 */
    static final class SpyObjectStoragePort implements ObjectStorageAccessPort {
        private final Map<String, byte[]> publicBucket = new ConcurrentHashMap<>();
        private final Map<String, byte[]> privateBucket = new ConcurrentHashMap<>();
        private final Map<String, StorageVisibility> visibilityByEvidenceId = new ConcurrentHashMap<>();
        private final Map<String, String> keyByEvidenceId = new ConcurrentHashMap<>();

        final AtomicInteger putObjectCalls = new AtomicInteger();
        final AtomicInteger getObjectCalls = new AtomicInteger();
        final AtomicInteger presignCalls = new AtomicInteger();
        final AtomicInteger buildPublicUrlCalls = new AtomicInteger();
        volatile Duration lastPresignTtl;

        void resetMetrics() {
            putObjectCalls.set(0);
            getObjectCalls.set(0);
            presignCalls.set(0);
            buildPublicUrlCalls.set(0);
            lastPresignTtl = null;
        }

        StorageVisibility visibilityOf(String evidenceId) {
            return visibilityByEvidenceId.get(evidenceId);
        }

        String keyOf(String evidenceId) {
            return keyByEvidenceId.get(evidenceId);
        }

        @Override
        public String putObject(StorageVisibility visibility, String logicalKey, byte[] bytes, String contentType) {
            putObjectCalls.incrementAndGet();
            String fullKey = S3ObjectKeyGuard.resolveWriteKey(visibility, logicalKey);
            Map<String, byte[]> target = visibility == StorageVisibility.PUBLIC_MEDIA ? publicBucket : privateBucket;
            target.put(fullKey, Arrays.copyOf(bytes, bytes.length));
            String fileName = fullKey.substring(fullKey.lastIndexOf('/') + 1);
            int dot = fileName.indexOf('.');
            String evidenceId = dot > 0 ? fileName.substring(0, dot) : fileName;
            visibilityByEvidenceId.put(evidenceId, visibility);
            keyByEvidenceId.put(evidenceId, fullKey);
            return fullKey;
        }

        @Override
        public byte[] getObject(StorageVisibility visibility, String objectKey) {
            getObjectCalls.incrementAndGet();
            String fullKey = S3ObjectKeyGuard.resolveAccessKey(visibility, objectKey);
            Map<String, byte[]> target = visibility == StorageVisibility.PUBLIC_MEDIA ? publicBucket : privateBucket;
            byte[] found = target.get(fullKey);
            if (found == null) {
                throw new BusinessException(CommonErrorCode.NOT_FOUND);
            }
            return Arrays.copyOf(found, found.length);
        }

        @Override
        public void deleteObjectIfExists(StorageVisibility visibility, String objectKey) {
            String fullKey = S3ObjectKeyGuard.resolveAccessKey(visibility, objectKey);
            Map<String, byte[]> target = visibility == StorageVisibility.PUBLIC_MEDIA ? publicBucket : privateBucket;
            target.remove(fullKey);
        }

        @Override
        public PresignedDownloadUrl presignDownload(StorageVisibility visibility, String objectKey, Duration ttl) {
            ObjectStorageAccessPort.validatePresignTtl(ttl);
            String fullKey = S3ObjectKeyGuard.resolveAccessKey(visibility, objectKey);
            presignCalls.incrementAndGet();
            lastPresignTtl = ttl;
            String url = PRIVATE_OSS_ORIGIN + "/" + fullKey
                    + "?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=" + ttl.getSeconds()
                    + "&X-Amz-Signature=deadbeef";
            return new PresignedDownloadUrl(url, Instant.now().plus(ttl), visibility, fullKey);
        }

        @Override
        public PublicMediaUrl buildPublicMediaUrl(StorageVisibility visibility, String objectKey, boolean webp) {
            BusinessException.require(visibility == StorageVisibility.PUBLIC_MEDIA, CommonErrorCode.FORBIDDEN);
            String fullKey = S3ObjectKeyGuard.resolveAccessKey(StorageVisibility.PUBLIC_MEDIA, objectKey);
            buildPublicUrlCalls.incrementAndGet();
            String base = CDN_ORIGIN + "/" + fullKey;
            String finalUrl = webp ? base + "?x-oss-process=image/format,webp" : base;
            return new PublicMediaUrl(finalUrl, null, StorageVisibility.PUBLIC_MEDIA, fullKey, webp);
        }

        @Override
        public boolean supportsExternalUrlDelivery() {
            return true;
        }

        @Override
        public boolean healthy() {
            return true;
        }
    }
}
