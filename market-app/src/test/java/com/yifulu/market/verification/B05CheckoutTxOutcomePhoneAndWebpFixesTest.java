package com.yifulu.market.verification;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.types.BusinessException;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockMultipartFile;

/**
 * B05 结账收银台后端回归测试套件：
 * <ul>
 *   <li>#553：事务前命令拒绝（401、参数/DTO 校验 422、缺失幂等键 422、凭证格式 422 等）确定性返回 {@code txOutcome="REJECTED"}，
 *       而 403 {@code FORBIDDEN}、404 {@code NOT_FOUND}、409 {@code IDEMPOTENCY_CONFLICT} 严格保持 {@code UNKNOWN}；</li>
 *   <li>#554：{@link Delivery} 强制校验联系电话格式（仅允许 ASCII 数字、+、-、(、) 与空格，且至少 7 位数字），
 *       拦截 {@code "-------"} / {@code "abc@@@"} 返回 422 {@code INVALID_PHONE} + {@code REJECTED}（零 500、零脏订单）；</li>
 *   <li>#555：凭证上传（Base64 与 Multipart）全链路支持合法 WebP（VP8/VP8L/VP8X），持久化 {@code .webp} 并按 {@code image/webp} 返回，
 *       同时拒绝伪造 RIFF/WEBP、GIF 与 MIME 伪装返回 422 {@code UNSUPPORTED_FILE_TYPE} + {@code REJECTED}。</li>
 * </ul>
 */
class B05CheckoutTxOutcomePhoneAndWebpFixesTest {

    /** 合法 1x1 VP8 (lossy) WebP。 */
    private static final String VALID_WEBP_VP8_BASE64 = "UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=";
    private static final byte[] VALID_WEBP_VP8_BYTES = Base64.getDecoder().decode(VALID_WEBP_VP8_BASE64);

    /** 合法最小 VP8L (lossless) WebP。 */
    private static final byte[] VALID_WEBP_VP8L_BYTES = new byte[]{
            0x52, 0x49, 0x46, 0x46, 0x12, 0x00, 0x00, 0x00,
            0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4C,
            0x06, 0x00, 0x00, 0x00, 0x2F, 0x00, 0x00, 0x00, 0x10, 0x00
    };

    /** 合法 VP8X (extended) WebP 头。 */
    private static final byte[] VALID_WEBP_VP8X_BYTES = new byte[]{
            0x52, 0x49, 0x46, 0x46, 0x16, 0x00, 0x00, 0x00,
            0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58,
            0x0A, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
    };

    /** 伪造 RIFF/WEBP（非 VP8 /VP8L/VP8X 块）。 */
    private static final byte[] FAKE_WEBP_BYTES = "RIFF\0\0\0\0WEBPjunkPAYLOAD".getBytes(StandardCharsets.ISO_8859_1);

    /** 合法 GIF89a 头（后端不支持 GIF）。 */
    private static final byte[] GIF89A_BYTES = new byte[]{
            'G', 'I', 'F', '8', '9', 'a', 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x3B
    };

    @Test
    void issue553_preTransactionRejectionsReturnRejectedWhile403_404_409RemainUnknown() throws Exception {
        try (var f = new MarketTestWorld()) {
            var buyer = f.identity.register("b05_553_buyer", "B05Pass#12345");
            var offer = f.offer(1, 1, 10);
            var api = MockMvcApiDriver.of(f);

            var validPreview = new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 2, "")), MarketTestWorld.delivery("SHIP"));
            var previewResp = api.command("checkout.preview", buyer.token(), f.key(), validPreview);
            assertEquals(200, previewResp.status(), previewResp::bodyText);
            long totalCents = ((Number) previewResp.dataMap(f.json).get("totalCents")).longValue();

            var validPlace = new Commands.PlaceOrder(
                    validPreview.selections(),
                    validPreview.delivery(),
                    validPreview.pickupPointId(),
                    validPreview.fromCart(),
                    totalCents);

            long receiptsBefore = f.count(CommandReceipt.class);

            // 1. order.place 未鉴权 -> 401 UNAUTHORIZED + txOutcome=REJECTED
            var unauthPlace = api.command("order.place", null, f.key(), validPlace);
            assertEquals(401, unauthPlace.status(), unauthPlace::bodyText);
            assertEquals("UNAUTHORIZED", unauthPlace.code(f.json));
            assertEquals("REJECTED", unauthPlace.txOutcome(f.json));

            // 2. order.place 81 字符 receiver -> 422 INVALID_RECEIVER + txOutcome=REJECTED
            String longReceiverJson = buildPlaceOrderJson(offer.id(), 2, "收".repeat(81), "13800138000", totalCents);
            var longReceiverResp = api.command("order.place", buyer.token(), f.key(), longReceiverJson);
            assertEquals(422, longReceiverResp.status(), longReceiverResp::bodyText);
            assertEquals("INVALID_RECEIVER", longReceiverResp.code(f.json));
            assertEquals("REJECTED", longReceiverResp.txOutcome(f.json));

            // 3. order.place 缺失 Idempotency-Key -> 422 INVALID_IDEMPOTENCY_KEY + txOutcome=REJECTED
            var missingKeyResp = api.command("order.place", buyer.token(), null, validPlace);
            assertEquals(422, missingKeyResp.status(), missingKeyResp::bodyText);
            assertEquals("INVALID_IDEMPOTENCY_KEY", missingKeyResp.code(f.json));
            assertEquals("REJECTED", missingKeyResp.txOutcome(f.json));

            // 4. evidence.upload 未鉴权（Preflight 401）-> 401 UNAUTHORIZED + txOutcome=REJECTED
            var unauthEvidence = api.command(
                    "evidence.upload",
                    null,
                    f.key(),
                    new EvidenceUploadRequestDTO("image/webp", VALID_WEBP_VP8_BASE64, "PAYMENT"));
            assertEquals(401, unauthEvidence.status(), unauthEvidence::bodyText);
            assertEquals("UNAUTHORIZED", unauthEvidence.code(f.json));
            assertEquals("REJECTED", unauthEvidence.txOutcome(f.json));

            // 5. /api/evidence/upload multipart 未鉴权（Preflight 401）-> 401 UNAUTHORIZED + txOutcome=REJECTED
            api.mockMvc().perform(multipart("/api/evidence/upload")
                    .file(new MockMultipartFile("file", "receipt.webp", "image/webp", VALID_WEBP_VP8_BYTES))
                    .param("purpose", "PAYMENT")
                    .header("Idempotency-Key", f.key()))
                    .andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.code").value("UNAUTHORIZED"))
                    .andExpect(jsonPath("$.txOutcome").value("REJECTED"));

            assertEquals(receiptsBefore, f.count(CommandReceipt.class),
                    "Pre-transaction rejected commands must not persist any CommandReceipt");
            assertEquals(0, f.count(TradeOrder.class));

            // 6. 对照安全不变量：403 FORBIDDEN（Preflight 与事务内）严格保持 txOutcome=UNKNOWN
            var forbiddenPreflight = api.command("finance.reconcile", buyer.token(), f.key(), "{}");
            assertEquals(403, forbiddenPreflight.status(), forbiddenPreflight::bodyText);
            assertEquals("FORBIDDEN", forbiddenPreflight.code(f.json));
            assertEquals("UNKNOWN", forbiddenPreflight.txOutcome(f.json));

            var forbiddenInTx = api.command(
                    "evidence.upload",
                    buyer.token(),
                    f.key(),
                    new EvidenceUploadRequestDTO("application/pdf", MarketTestWorld.PDF, "INVOICE"));
            assertEquals(403, forbiddenInTx.status(), forbiddenInTx::bodyText);
            assertEquals("FORBIDDEN", forbiddenInTx.code(f.json));
            assertEquals("UNKNOWN", forbiddenInTx.txOutcome(f.json));

            // 7. 对照安全不变量：404 NOT_FOUND 严格保持 txOutcome=UNKNOWN
            var notFoundResp = api.command("nonexistent.command", buyer.token(), f.key(), "{}");
            assertEquals(404, notFoundResp.status(), notFoundResp::bodyText);
            assertEquals("NOT_FOUND", notFoundResp.code(f.json));
            assertEquals("UNKNOWN", notFoundResp.txOutcome(f.json));

            // 8. 对照安全不变量：409 IDEMPOTENCY_CONFLICT 严格保持 txOutcome=UNKNOWN
            String reusedKey = f.key();
            var committedOrder = api.command("order.place", buyer.token(), reusedKey, validPlace);
            assertEquals(200, committedOrder.status(), committedOrder::bodyText);
            assertEquals("COMMITTED", committedOrder.txOutcome(f.json));

            var differentPlace = new Commands.PlaceOrder(
                    List.of(new Commands.Selection(offer.id(), 1, "")),
                    validPreview.delivery(),
                    null,
                    false,
                    totalCents / 2);
            var conflictResp = api.command("order.place", buyer.token(), reusedKey, differentPlace);
            assertEquals(409, conflictResp.status(), conflictResp::bodyText);
            assertEquals("IDEMPOTENCY_CONFLICT", conflictResp.code(f.json));
            assertEquals("UNKNOWN", conflictResp.txOutcome(f.json));
        }
    }

    @Test
    void issue554_deliveryRejectsInvalidPhoneFormatsWith422RejectedAndAllowsValidFormats() {
        try (var f = new MarketTestWorld()) {
            var buyer = f.identity.register("b05_554_buyer", "B05Pass#12345");
            var offer = f.offer(1, 1, 20);
            var api = MockMvcApiDriver.of(f);

            var baselinePreview = api.command(
                    "checkout.preview",
                    buyer.token(),
                    f.key(),
                    new Commands.Preview(
                            List.of(new Commands.Selection(offer.id(), 1, "")),
                            MarketTestWorld.delivery("SHIP")));
            assertEquals(200, baselinePreview.status(), baselinePreview::bodyText);
            long unitTotal = ((Number) baselinePreview.dataMap(f.json).get("totalCents")).longValue();

            // 1. 非法电话格式（含纯分隔符 "-------"、非法字符 "abc@@@"、不足 7 位数字、脱敏星号伪造输入）-> 422 INVALID_PHONE + REJECTED
            List<String> invalidPhones = List.of(
                    "-------",
                    "abc@@@",
                    "123456",
                    "+86----",
                    "138****8000",
                    "***",
                    "13800138000abc");
            for (String badPhone : invalidPhones) {
                BusinessException domainEx = assertThrows(
                        BusinessException.class,
                        () -> new Delivery(DeliveryMethod.SHIP, "测试买家", badPhone, "杭州市滨江区网商路1号"),
                        () -> "Delivery should reject phone=" + badPhone);
                assertEquals("INVALID_PHONE", domainEx.code());

                String previewBody = buildPreviewJson(offer.id(), 1, "测试买家", badPhone);
                var previewRes = api.command("checkout.preview", buyer.token(), f.key(), previewBody);
                assertEquals(422, previewRes.status(),
                        () -> "checkout.preview phone=" + badPhone + " body=" + previewRes.bodyText());
                assertEquals("INVALID_PHONE", previewRes.code(f.json));
                assertEquals("REJECTED", previewRes.txOutcome(f.json));

                String placeBody = buildPlaceOrderJson(offer.id(), 1, "测试买家", badPhone, unitTotal);
                var placeRes = api.command("order.place", buyer.token(), f.key(), placeBody);
                assertEquals(422, placeRes.status(),
                        () -> "order.place phone=" + badPhone + " body=" + placeRes.bodyText());
                assertEquals("INVALID_PHONE", placeRes.code(f.json));
                assertEquals("REJECTED", placeRes.txOutcome(f.json));
            }
            assertEquals(0, f.count(TradeOrder.class), "Invalid phone submissions must create zero orders");

            // 2. 合法电话格式均可通过 checkout.preview 与 order.place
            List<String> validPhones = List.of(
                    "13800138000",
                    "+86 138-0013-8000",
                    "(0571) 88886666");
            for (String goodPhone : validPhones) {
                String previewBody = buildPreviewJson(offer.id(), 1, "测试买家", goodPhone);
                var previewRes = api.command("checkout.preview", buyer.token(), f.key(), previewBody);
                assertEquals(200, previewRes.status(),
                        () -> "checkout.preview valid phone=" + goodPhone + " body=" + previewRes.bodyText());
                assertEquals("COMMITTED", previewRes.txOutcome(f.json));

                String placeBody = buildPlaceOrderJson(offer.id(), 1, "测试买家", goodPhone, unitTotal);
                var placeRes = api.command("order.place", buyer.token(), f.key(), placeBody);
                assertEquals(200, placeRes.status(),
                        () -> "order.place valid phone=" + goodPhone + " body=" + placeRes.bodyText());
                assertEquals("COMMITTED", placeRes.txOutcome(f.json));
            }
            assertEquals(validPhones.size(), f.count(TradeOrder.class));

            // 3. 读侧脱敏副本辅助仍支持 138****8000 与 ***，且不影响外部构造校验
            Delivery validDelivery = new Delivery(DeliveryMethod.SHIP, "张三", "13800138000", "杭州市余杭区1号");
            Delivery maskedDelivery = validDelivery.withMaskedPii("***", "138****8000", "***");
            assertEquals("138****8000", maskedDelivery.phone());
            Delivery shortMasked = validDelivery.withMaskedPii("***", "***", "***");
            assertEquals("***", shortMasked.phone());
        }
    }

    @Test
    void issue555_webpUploadDownloadSucceedsAcrossBase64AndMultipartWhileFakeWebpAndGifFailWithRejected()
            throws Exception {
        try (var f = new MarketTestWorld()) {
            var buyer = f.identity.register("b05_555_buyer", "B05Pass#12345");
            var api = MockMvcApiDriver.of(f);

            // 1. Base64 /api/commands/evidence.upload 支持合法 VP8 / VP8L / VP8X WebP
            Map<String, byte[]> validWebpVariants = new LinkedHashMap<>();
            validWebpVariants.put("vp8", VALID_WEBP_VP8_BYTES);
            validWebpVariants.put("vp8l", VALID_WEBP_VP8L_BYTES);
            validWebpVariants.put("vp8x", VALID_WEBP_VP8X_BYTES);

            for (var entry : validWebpVariants.entrySet()) {
                byte[] webpBytes = entry.getValue();
                var uploadResp = api.command(
                        "evidence.upload",
                        buyer.token(),
                        f.key(),
                        new EvidenceUploadRequestDTO(
                                "image/webp", Base64.getEncoder().encodeToString(webpBytes), "PAYMENT"));
                assertEquals(200, uploadResp.status(),
                        () -> "Base64 WebP variant=" + entry.getKey() + " body=" + uploadResp.bodyText());
                assertEquals("COMMITTED", uploadResp.txOutcome(f.json));

                Map<String, Object> data = uploadResp.dataMap(f.json);
                String evidenceId = (String) data.get("id");
                assertEquals("image/webp", data.get("mediaType"));

                Evidence persisted = f.s.evidenceStore().getById(evidenceId);
                assertEquals("image/webp", persisted.mediaType());
                assertTrue(persisted.storageKey().endsWith(".webp"),
                        () -> "Expected .webp object key, got " + persisted.storageKey());

                api.mockMvc().perform(get("/api/evidence/" + evidenceId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyer.token()))
                        .andExpect(status().isOk())
                        .andExpect(content().contentType("image/webp"))
                        .andExpect(content().bytes(webpBytes));
            }

            // 2. Multipart /api/evidence/upload 支持合法 WebP 并按 image/webp 下载
            var mpRes = api.mockMvc().perform(multipart("/api/evidence/upload")
                    .file(new MockMultipartFile("file", "voucher.webp", "image/webp", VALID_WEBP_VP8_BYTES))
                    .param("purpose", "PAYMENT")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyer.token())
                    .header("Idempotency-Key", f.key()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.txOutcome").value("COMMITTED"))
                    .andExpect(jsonPath("$.data.mediaType").value("image/webp"))
                    .andReturn();
            @SuppressWarnings("unchecked")
            Map<String, Object> mpEnvelope = (Map<String, Object>) f.json.parse(
                    mpRes.getResponse().getContentAsString(StandardCharsets.UTF_8));
            @SuppressWarnings("unchecked")
            String mpEvidenceId = (String) ((Map<String, Object>) mpEnvelope.get("data")).get("id");
            Evidence mpPersisted = f.s.evidenceStore().getById(mpEvidenceId);
            assertEquals("image/webp", mpPersisted.mediaType());
            assertTrue(mpPersisted.storageKey().endsWith(".webp"),
                    () -> "Expected .webp object key, got " + mpPersisted.storageKey());

            api.mockMvc().perform(get("/api/evidence/" + mpEvidenceId)
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyer.token()))
                    .andExpect(status().isOk())
                    .andExpect(content().contentType("image/webp"))
                    .andExpect(content().bytes(VALID_WEBP_VP8_BYTES));

            // 3. 伪造 RIFF/WEBP（非 VP8 /VP8L/VP8X）-> 422 UNSUPPORTED_FILE_TYPE + txOutcome=REJECTED
            var fakeWebpB64 = api.command(
                    "evidence.upload",
                    buyer.token(),
                    f.key(),
                    new EvidenceUploadRequestDTO(
                            "image/webp", Base64.getEncoder().encodeToString(FAKE_WEBP_BYTES), "PAYMENT"));
            assertEquals(422, fakeWebpB64.status(), fakeWebpB64::bodyText);
            assertEquals("UNSUPPORTED_FILE_TYPE", fakeWebpB64.code(f.json));
            assertEquals("REJECTED", fakeWebpB64.txOutcome(f.json));

            api.mockMvc().perform(multipart("/api/evidence/upload")
                    .file(new MockMultipartFile("file", "fake.webp", "image/webp", FAKE_WEBP_BYTES))
                    .param("purpose", "PAYMENT")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyer.token())
                    .header("Idempotency-Key", f.key()))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("UNSUPPORTED_FILE_TYPE"))
                    .andExpect(jsonPath("$.txOutcome").value("REJECTED"));

            // 4. GIF89a -> 422 UNSUPPORTED_FILE_TYPE + txOutcome=REJECTED
            var gifB64 = api.command(
                    "evidence.upload",
                    buyer.token(),
                    f.key(),
                    new EvidenceUploadRequestDTO(
                            "image/gif", Base64.getEncoder().encodeToString(GIF89A_BYTES), "PAYMENT"));
            assertEquals(422, gifB64.status(), gifB64::bodyText);
            assertEquals("UNSUPPORTED_FILE_TYPE", gifB64.code(f.json));
            assertEquals("REJECTED", gifB64.txOutcome(f.json));

            api.mockMvc().perform(multipart("/api/evidence/upload")
                    .file(new MockMultipartFile("file", "anim.gif", "image/gif", GIF89A_BYTES))
                    .param("purpose", "PAYMENT")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyer.token())
                    .header("Idempotency-Key", f.key()))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("UNSUPPORTED_FILE_TYPE"))
                    .andExpect(jsonPath("$.txOutcome").value("REJECTED"));

            // 5. 声明 MIME 与魔数不一致（合法 WebP 伪报 image/png）-> 422 UNSUPPORTED_FILE_TYPE + txOutcome=REJECTED
            var mimeMismatch = api.command(
                    "evidence.upload",
                    buyer.token(),
                    f.key(),
                    new EvidenceUploadRequestDTO("image/png", VALID_WEBP_VP8_BASE64, "PAYMENT"));
            assertEquals(422, mimeMismatch.status(), mimeMismatch::bodyText);
            assertEquals("UNSUPPORTED_FILE_TYPE", mimeMismatch.code(f.json));
            assertEquals("REJECTED", mimeMismatch.txOutcome(f.json));
        }
    }

    private static String buildPreviewJson(String listingId, int quantity, String receiver, String phone) {
        return """
                {
                  "selections": [{"listingId": "%s", "quantity": %d, "quotationId": ""}],
                  "delivery": {
                    "method": "SHIP",
                    "receiver": "%s",
                    "phone": "%s",
                    "address": "杭州市滨江区网商路1号"
                  },
                  "fromCart": false
                }
                """.formatted(listingId, quantity, receiver, phone);
    }

    private static String buildPlaceOrderJson(
            String listingId, int quantity, String receiver, String phone, long expectedTotalCents) {
        return """
                {
                  "selections": [{"listingId": "%s", "quantity": %d, "quotationId": ""}],
                  "delivery": {
                    "method": "SHIP",
                    "receiver": "%s",
                    "phone": "%s",
                    "address": "杭州市滨江区网商路1号"
                  },
                  "fromCart": false,
                  "expectedTotalCents": %d
                }
                """.formatted(listingId, quantity, receiver, phone, expectedTotalCents);
    }
}
