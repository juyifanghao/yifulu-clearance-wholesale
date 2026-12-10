package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.identity.AccountDeleteRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.payment.AbnormalRefundResolutionRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.api.dto.payment.StatementRowRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import static com.yifulu.market.verification.MarketTestWorld.ADMIN;
import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE_CHECKER;
import static com.yifulu.market.verification.MarketTestWorld.OTHER;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatPaySimulator;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.config.WechatPayAccountConfig;
import com.yifulu.market.infrastructure.gateway.dto.WechatPayWireResponse;
import com.yifulu.market.infrastructure.gateway.wechat.WechatV3Crypto;
import com.yifulu.market.infrastructure.gateway.wechat.WechatV3Gateway;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.types.BusinessException;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BiFunction;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * 微信支付 V3 加解密、网关协议、证书 PEM / +08:00 过期时间、5xx/404 关单防护、
 * 模拟器持久化重启恢复及双人复核退款契约测试（沉淀自原 WechatVerification）。
 */
class WechatCryptoAndGatewayContractTest {
    private static final StrictJacksonJsonCodec JSON = new StrictJacksonJsonCodec();
    private static final Clock FIXED_CLOCK = Clock.fixed(Instant.parse("2026-11-15T00:00:00Z"), ZoneOffset.UTC);
    private static final String API_KEY = "01234567890123456789012345678901";

    private static KeyPair merchantKey;
    private static KeyPair providerKey;

    @BeforeAll
    static void generateKeys() throws Exception {
        var generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        merchantKey = generator.generateKeyPair();
        providerKey = generator.generateKeyPair();
    }

    private static void assertBizError(String expectedCode, Runnable action) {
        BusinessException ex = assertThrows(BusinessException.class, action::run);
        assertEquals(expectedCode, ex.code());
    }

    private static String pem(String label, byte[] data) {
        return "-----BEGIN " + label + "-----\n" + Base64.getMimeEncoder(64, new byte[]{'\n'}).encodeToString(data)
                + "\n-----END " + label + "-----\n";
    }

    private static byte[] derLen(int len) {
        if (len < 128) {
            return new byte[]{(byte) len};
        }
        if (len < 256) {
            return new byte[]{(byte) 0x81, (byte) len};
        }
        return new byte[]{(byte) 0x82, (byte) (len >> 8), (byte) len};
    }

    private static byte[] derTag(int tag, byte[]... parts) {
        var content = new ByteArrayOutputStream();
        for (byte[] part : parts) {
            content.writeBytes(part);
        }
        byte[] body = content.toByteArray();
        var out = new ByteArrayOutputStream();
        out.write(tag);
        out.writeBytes(derLen(body.length));
        out.writeBytes(body);
        return out.toByteArray();
    }

    private static byte[] selfSignedCertDer(KeyPair kp) throws Exception {
        byte[] algSha256Rsa = new byte[]{0x30, 0x0d, 0x06, 0x09, 0x2a, (byte) 0x86, 0x48, (byte) 0x86, (byte) 0xf7,
                0x0d, 0x01, 0x01, 0x0b, 0x05, 0x00};
        byte[] serial = new byte[]{0x02, 0x01, 0x01};
        byte[] cnOid = new byte[]{0x06, 0x03, 0x55, 0x04, 0x03};
        byte[] name = derTag(0x30, derTag(0x31,
                derTag(0x30, cnOid, derTag(0x0c, "wechatpay-platform-cert".getBytes(StandardCharsets.UTF_8)))));
        byte[] validity = derTag(0x30,
                derTag(0x17, "250101000000Z".getBytes(StandardCharsets.US_ASCII)),
                derTag(0x17, "350101000000Z".getBytes(StandardCharsets.US_ASCII)));
        byte[] tbs = derTag(0x30, serial, algSha256Rsa, name, validity, name, kp.getPublic().getEncoded());
        var sig = Signature.getInstance("SHA256withRSA");
        sig.initSign(kp.getPrivate());
        sig.update(tbs);
        byte[] sigBytes = sig.sign();
        byte[] bitString = new byte[sigBytes.length + 1];
        System.arraycopy(sigBytes, 0, bitString, 1, sigBytes.length);
        return derTag(0x30, tbs, algSha256Rsa, derTag(0x03, bitString));
    }

    private static Map<String, String> signedHeaders(Instant at, String nonce, String body) {
        String ts = Long.toString(at.getEpochSecond());
        String sig = WechatV3Crypto.sign(providerKey.getPrivate(), ts + "\n" + nonce + "\n" + body + "\n");
        return Map.of(
                "wechatpay-serial", "PUB_KEY_ID_TEST",
                "wechatpay-timestamp", ts,
                "wechatpay-nonce", nonce,
                "wechatpay-signature", sig);
    }

    private static String encryptResource(String plaintext) throws Exception {
        var cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(API_KEY.getBytes(StandardCharsets.UTF_8), "AES"),
                new GCMParameterSpec(128, "123456789012".getBytes(StandardCharsets.UTF_8)));
        cipher.updateAAD("transaction".getBytes(StandardCharsets.UTF_8));
        return Base64.getEncoder().encodeToString(cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8)));
    }

    private static String notifyEnvelope(String eventType, Object fact) throws Exception {
        return JSON.encode(Map.of(
                "id", "evt-1",
                "event_type", eventType,
                "resource", Map.of(
                        "algorithm", "AEAD_AES_256_GCM",
                        "nonce", "123456789012",
                        "associated_data", "transaction",
                        "ciphertext", encryptResource(JSON.encode(fact)))));
    }

    private static Map<String, Object> samplePaymentFact(String mode) {
        var m = new LinkedHashMap<String, Object>();
        if ("DIRECT".equals(mode)) {
            m.put("appid", "wx-new");
            m.put("mchid", "1900000001");
            m.put("payer", Map.of("openid", "openid-test"));
        } else {
            m.put("sp_appid", "wx-provider");
            m.put("sp_mchid", "1900000001");
            m.put("sub_appid", "wx-new");
            m.put("sub_mchid", "1900000002");
            m.put("payer", Map.of("sub_openid", "openid-test"));
        }
        m.put("out_trade_no", "TRADE1");
        m.put("transaction_id", "WXTX1");
        m.put("trade_state", "SUCCESS");
        m.put("success_time", FIXED_CLOCK.instant().toString());
        m.put("amount", Map.of("total", 1000, "currency", "CNY"));
        return m;
    }

    private static Path[] writePemFiles(Path dir) throws Exception {
        Path merchantPem = dir.resolve("merchant.pem");
        Path providerPem = dir.resolve("provider.pem");
        Files.writeString(merchantPem, pem("PRIVATE KEY", merchantKey.getPrivate().getEncoded()));
        Files.writeString(providerPem, pem("PUBLIC KEY", providerKey.getPublic().getEncoded()));
        return new Path[]{merchantPem, providerPem};
    }

    private static WechatPayAccountConfig accountConfig(
            String key, String merchantId, String payeeRef, String mode, Path merchantPem, Path providerPem) {
        return new WechatPayAccountConfig(
                key, merchantId, payeeRef, mode, "wx-new", "wx-provider", "1900000001",
                "PARTNER".equals(mode) ? "1900000002" : "", "SERIAL", merchantPem.toString(), "WX_KEY",
                Map.of("PUB_KEY_ID_TEST", providerPem.toString()),
                "https://example.invalid/api/wechat/notify/" + key,
                "https://example.invalid/api/wechat/notify/" + key,
                "TEST-CONTRACT-NOT-REAL-APPROVAL");
    }

    @Test
    void wechatV3RsaSignatureVerificationAndAeadAes256GcmGatewayContract(@TempDir Path dir) throws Exception {
        Path[] pems = writePemFiles(dir);
        Map<String, String> validHeaders = signedHeaders(FIXED_CLOCK.instant(), "test-nonce", "{\"x\":1}");
        WechatV3Crypto.verify(Map.of("PUB_KEY_ID_TEST", providerKey.getPublic()), validHeaders, "{\"x\":1}",
                FIXED_CLOCK);

        assertBizError("WECHAT_SIGNATURE_INVALID", () -> WechatV3Crypto.verify(
                Map.of("PUB_KEY_ID_TEST", providerKey.getPublic()),
                signedHeaders(FIXED_CLOCK.instant(), "n", "{}"), "{ }", FIXED_CLOCK));
        assertBizError("WECHAT_SIGNATURE_INVALID", () -> WechatV3Crypto.verify(
                Map.of("OTHER", providerKey.getPublic()),
                signedHeaders(FIXED_CLOCK.instant(), "n", "{}"), "{}", FIXED_CLOCK));
        assertBizError("WECHAT_TIMESTAMP_INVALID", () -> WechatV3Crypto.verify(
                Map.of("PUB_KEY_ID_TEST", providerKey.getPublic()),
                signedHeaders(FIXED_CLOCK.instant(), "n", "{}"), "{}",
                Clock.offset(FIXED_CLOCK, Duration.ofMinutes(6))));
        var probeHeaders = new HashMap<>(signedHeaders(FIXED_CLOCK.instant(), "n", "{}"));
        probeHeaders.put("wechatpay-signature", "WECHATPAY/SIGNTEST/invalid");
        assertBizError("WECHAT_SIGNATURE_INVALID", () -> WechatV3Crypto.verify(
                Map.of("PUB_KEY_ID_TEST", providerKey.getPublic()), probeHeaders, "{}", FIXED_CLOCK));

        String encrypted = encryptResource("中文支付事实");
        assertEquals("中文支付事实", WechatV3Crypto.decrypt(API_KEY, "123456789012", "transaction", encrypted));
        assertBizError("WECHAT_DECRYPTION_FAILED", () -> WechatV3Crypto.decrypt(
                "11234567890123456789012345678901", "123456789012", "transaction", encrypted));

        // DIRECT prepay authorization + RSA paySign + unsigned response rejection
        var directGw = new WechatV3Gateway(
                List.of(accountConfig("a1", "merchant", "payee", "DIRECT", pems[0], pems[1])),
                Map.of("WX_KEY", API_KEY, "WECHAT_APP_ID", "wx-new"), JSON, FIXED_CLOCK,
                (method, path, h, body) -> {
                    assertEquals("POST", method);
                    assertEquals("/v3/pay/transactions/jsapi", path);
                    assertTrue(h.get("Authorization").contains("mchid=\"1900000001\""));
                    var parsed = (Map<?, ?>) JSON.parse(body);
                    assertEquals("TRADE1", parsed.get("out_trade_no"));
                    assertEquals("wx-new", parsed.get("appid"));
                    String resp = JSON.encode(Map.of("prepay_id", "p1"));
                    return new WechatPayWireResponse(200, signedHeaders(FIXED_CLOCK.instant(), "r1", resp), resp);
                });
        var prepay = directGw.prepay(new WechatPayPort.PayRequest(
                "merchant", "payee", "TRADE1", 1000, "openid-test", "test", FIXED_CLOCK.instant().plusSeconds(1000)));
        assertEquals("prepay_id=p1", prepay.packageValue());
        var verifier = Signature.getInstance("SHA256withRSA");
        verifier.initVerify(merchantKey.getPublic());
        verifier.update(("wx-new\n" + prepay.timeStamp() + "\n" + prepay.nonceStr() + "\n" + prepay.packageValue()
                + "\n").getBytes(StandardCharsets.UTF_8));
        assertTrue(verifier.verify(Base64.getDecoder().decode(prepay.paySign())));

        var unsignedGw = new WechatV3Gateway(
                List.of(accountConfig("a1", "merchant", "payee", "DIRECT", pems[0], pems[1])),
                Map.of("WX_KEY", API_KEY, "WECHAT_APP_ID", "wx-new"), JSON, FIXED_CLOCK,
                (m, p, h, b) -> new WechatPayWireResponse(200, Map.of(), "{\"prepay_id\":\"x\"}"));
        assertBizError("WECHAT_SIGNATURE_INVALID", () -> unsignedGw.prepay(new WechatPayPort.PayRequest(
                "merchant", "payee", "TRADE1", 1000, "x", "x", FIXED_CLOCK.instant().plusSeconds(1000))));

        // PARTNER query mapping + refund callback defaulting missing currency to CNY + wrong merchant mismatch
        var partnerGw = new WechatV3Gateway(
                List.of(accountConfig("a1", "merchant", "payee", "PARTNER", pems[0], pems[1])),
                Map.of("WX_KEY", API_KEY, "WECHAT_APP_ID", "wx-new"), JSON, FIXED_CLOCK,
                (m, path, h, b) -> {
                    assertTrue(path.contains("sp_mchid=1900000001&sub_mchid=1900000002"));
                    String resp = JSON.encode(samplePaymentFact("PARTNER"));
                    return new WechatPayWireResponse(200, signedHeaders(FIXED_CLOCK.instant(), "r2", resp), resp);
                });
        assertEquals("openid-test", partnerGw.query("merchant", "payee", "TRADE1").payerOpenId());

        String validNotify = notifyEnvelope("TRANSACTION.SUCCESS", samplePaymentFact("DIRECT"));
        assertEquals(1000L, directGw.notification(
                "a1", signedHeaders(FIXED_CLOCK.instant(), "n1", validNotify), validNotify).payment().totalCents());

        var badMerchant = samplePaymentFact("DIRECT");
        badMerchant.put("mchid", "1900000999");
        String badNotify = notifyEnvelope("TRANSACTION.SUCCESS", badMerchant);
        assertBizError("WECHAT_ACCOUNT_MISMATCH", () -> directGw.notification(
                "a1", signedHeaders(FIXED_CLOCK.instant(), "n2", badNotify), badNotify));

        var partnerRefund = new LinkedHashMap<String, Object>();
        partnerRefund.put("sp_mchid", "1900000001");
        partnerRefund.put("sub_mchid", "1900000002");
        partnerRefund.put("out_trade_no", "TRADE1");
        partnerRefund.put("out_refund_no", "REF1");
        partnerRefund.put("transaction_id", "WXTX1");
        partnerRefund.put("refund_id", "WXREF1");
        partnerRefund.put("refund_status", "SUCCESS");
        partnerRefund.put("success_time", FIXED_CLOCK.instant().toString());
        partnerRefund.put("amount", Map.of("total", 1000, "refund", 500));
        String refundNotify = notifyEnvelope("REFUND.SUCCESS", partnerRefund);
        assertEquals("CNY", partnerGw.notification(
                "a1", signedHeaders(FIXED_CLOCK.instant(), "n3", refundNotify), refundNotify).refund().currency());
    }

    @Test
    void certificatePemParsingPlus08TimeExpireAndNotPayWithoutAmount(@TempDir Path dir) throws Exception {
        Path[] pems = writePemFiles(dir);
        String certPem = "Bag Attributes\n  subject=/CN=wechatpay-platform-cert\n"
                + pem("CERTIFICATE", selfSignedCertDer(providerKey));
        Path certFile = dir.resolve("provider-x509.pem");
        Files.writeString(certFile, certPem, StandardCharsets.UTF_8);
        assertEquals(providerKey.getPublic(), WechatV3Crypto.publicKey(certPem));

        try (var f = new MarketTestWorld()) {
            f.bindBuyerWechatOpenId();
            var wireRef = new AtomicReference<WechatV3Gateway.Wire>();
            var gw = new WechatV3Gateway(
                    List.of(accountConfig("a_cert", f.merchant.id(), f.merchant.payeeRef(), "DIRECT", pems[0],
                            certFile)),
                    Map.of("WX_KEY", API_KEY, "WECHAT_APP_ID", "wx-new"), JSON, f.time,
                    (m, p, h, b) -> wireRef.get().send(m, p, h, b));
            var pay = new PaymentCases(f.s, gw, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, gw);

            f.time.value = Instant.parse("2026-11-27T08:00:00Z");
            assertBizError("ORDER_NOT_PAYABLE", () -> gw.prepay(new WechatPayPort.PayRequest(
                    f.merchant.id(), f.merchant.payeeRef(), "TRADE_EXP_60", 1000, "openid-test", "临期单",
                    f.time.instant().plusSeconds(60))));

            var capturedBody = new String[1];
            wireRef.set((m, p, h, b) -> {
                capturedBody[0] = b;
                String resp = "{\"prepay_id\":\"wx_prepay_plus08\"}";
                return new WechatPayWireResponse(200, signedHeaders(f.time.instant(), "w39", resp), resp);
            });
            gw.prepay(new WechatPayPort.PayRequest(
                    f.merchant.id(), f.merchant.payeeRef(), "TRADE_PLUS08", 1000, "openid-test", "标准单",
                    Instant.parse("2026-11-27T08:30:00.987654321Z")));
            assertEquals("2026-11-27T16:30:00+08:00", ((Map<?, ?>) JSON.parse(capturedBody[0])).get("time_expire"));

            var offer = f.offer(1, 1, 10);
            var nearOrd = f.order(offer.id(), 1);
            var nearPay = pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(nearOrd.id(), "WECHAT"));
            f.time.value = nearOrd.expiresAt().minusSeconds(45);
            assertBizError("ORDER_EXPIRED", () -> wx.prepare(BUYER, nearPay.id()));
            assertNull(f.get(PaymentOrder.class, nearPay.id()).prepayRequestedAt());

            f.time.value = Instant.parse("2026-11-27T09:00:00Z");
            var ordClose = f.order(offer.id(), 2);
            var payClose = pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(ordClose.id(), "WECHAT"));
            String outNo = f.s.security.hash(payClose.id()).substring(0, 32);

            wireRef.set((m, p, h, b) -> {
                String resp = JSON.encode(Map.of(
                        "appid", "wx-new", "mchid", "1900000001", "out_trade_no", outNo, "trade_state", "NOTPAY"));
                return new WechatPayWireResponse(200, signedHeaders(f.time.instant(), "np", resp), resp);
            });
            assertEquals("PENDING", wx.query(BUYER, payClose.id()).state());

            wireRef.set((m, p, h, b) -> {
                String resp = JSON.encode(Map.of(
                        "appid", "wx-new", "mchid", "1900000001", "out_trade_no", outNo,
                        "transaction_id", "WXTX_BAD_01", "trade_state", "SUCCESS",
                        "success_time", "2026-11-27T17:00:05+08:00", "payer", Map.of("openid", "openid-test")));
                return new WechatPayWireResponse(200, signedHeaders(f.time.instant(), "bs", resp), resp);
            });
            assertBizError("WECHAT_RESPONSE_INVALID", () -> wx.query(BUYER, payClose.id()));

            pay.cancel(BUYER, f.key(), new OrderIdRequestDTO(ordClose.id()));
            var closed = new AtomicBoolean(false);
            wireRef.set((m, p, h, b) -> {
                if ("POST".equals(m) && p.endsWith("/close")) {
                    closed.set(true);
                    return new WechatPayWireResponse(204, signedHeaders(f.time.instant(), "cl", ""), "");
                }
                var map = new LinkedHashMap<String, Object>();
                map.put("appid", "wx-new");
                map.put("mchid", "1900000001");
                map.put("out_trade_no", outNo);
                map.put("trade_state", closed.get() ? "CLOSED" : "NOTPAY");
                if (closed.get()) {
                    map.put("amount", Map.of());
                }
                String resp = JSON.encode(map);
                return new WechatPayWireResponse(200, signedHeaders(f.time.instant(), "qcl", resp), resp);
            });
            assertEquals("CANCELLED", wx.close(BUYER, payClose.id()).state());
            assertEquals("CLOSED", f.get(PaymentOrder.class, payClose.id()).state());
            assertEquals("RELEASED", f.get(StockReservation.class, ordClose.id()).state());
        }
    }

    @Test
    void unprepaid404ClosesSafelyWhileInflightOr5xxHoldsStockAndFinalCheckProtectsPaid(@TempDir Path dir)
            throws Exception {
        Path[] pems = writePemFiles(dir);
        String notExistBody = "{\"code\":\"ORDERNOTEXIST\",\"message\":\"订单不存在\"}";
        try (var f = new MarketTestWorld()) {
            f.bindBuyerWechatOpenId();
            var wireRef = new AtomicReference<WechatV3Gateway.Wire>();
            var gw = new WechatV3Gateway(
                    List.of(accountConfig("a_w037", f.merchant.id(), f.merchant.payeeRef(), "DIRECT", pems[0],
                            pems[1])),
                    Map.of("WX_KEY", API_KEY, "WECHAT_APP_ID", "wx-new"), JSON, f.time,
                    (m, p, h, b) -> wireRef.get().send(m, p, h, b));
            var pay = new PaymentCases(f.s, gw, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, gw);
            var jobs = new ReliabilityJobs(f.s, pay);
            BiFunction<Integer, String, WechatPayWireResponse> signedAtClock = (status,
                    body) -> new WechatPayWireResponse(
                            status, signedHeaders(f.time.instant(), "w37", body), body);

            // 1) Unprepaid expiring order: unsigned 404 rejected, signed 404 closes safely
            var offer = f.offer(1, 1, 5);
            var o1 = f.order(offer.id(), 2);
            var p1 = pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(o1.id(), "WECHAT"));
            f.time.add(1801);
            jobs.expire();
            assertEquals("CLOSING", f.get(TradeOrder.class, o1.id()).state());

            wireRef.set((m, p, h, b) -> new WechatPayWireResponse(404, Map.of(), notExistBody));
            assertBizError("WECHAT_SIGNATURE_INVALID", () -> wx.close(BUYER, p1.id()));
            assertEquals("RESERVED", f.get(StockReservation.class, o1.id()).state());

            wireRef.set((m, p, h, b) -> signedAtClock.apply(404, notExistBody));
            assertEquals(0, wx.sweep().get("failures"));
            assertEquals("CANCELLED", f.get(TradeOrder.class, o1.id()).state());
            assertEquals(5, f.get(InventoryItem.class, offer.id()).available());

            // 2) Prepay-attempted order: inflight 404 (<120s) and post-window 502 both hold stock; later signed 404 closes
            var o2 = f.order(offer.id(), 2);
            var p2 = pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(o2.id(), "WECHAT"));
            Instant prepayAt = f.time.instant();
            wireRef.set((m, p, h, b) -> {
                throw new BusinessException("WECHAT_RESULT_UNKNOWN");
            });
            assertBizError("WECHAT_RESULT_UNKNOWN", () -> wx.prepare(BUYER, p2.id()));
            assertEquals(prepayAt, f.get(PaymentOrder.class, p2.id()).prepayRequestedAt());

            pay.cancel(BUYER, f.key(), new OrderIdRequestDTO(o2.id()));
            f.time.add(10);
            wireRef.set((m, p, h, b) -> signedAtClock.apply(404, notExistBody));
            assertBizError("PAYMENT_RESULT_UNKNOWN", () -> wx.close(BUYER, p2.id()));
            assertEquals(2, f.get(InventoryItem.class, offer.id()).reserved());

            f.time.add(111);
            wireRef.set((m, p, h, b) -> new WechatPayWireResponse(502, Map.of(), "Bad Gateway"));
            assertBizError("WECHAT_HTTP_502", () -> wx.close(BUYER, p2.id()));
            assertEquals(2, f.get(InventoryItem.class, offer.id()).reserved());

            wireRef.set((m, p, h, b) -> signedAtClock.apply(404, notExistBody));
            assertEquals(0, wx.sweep().get("failures"));
            assertEquals("CANCELLED", f.get(TradeOrder.class, o2.id()).state());
            assertEquals(0, f.get(InventoryItem.class, offer.id()).reserved());

            // 3) Final-check safety rail: first query 404, post-close requery finds SUCCESS -> paid confirmed!
            var o3 = f.order(offer.id(), 1);
            var p3 = pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(o3.id(), "WECHAT"));
            pay.cancel(BUYER, f.key(), new OrderIdRequestDTO(o3.id()));
            var queryCount = new AtomicInteger();
            String outNo3 = f.s.security.hash(p3.id()).substring(0, 32);
            wireRef.set((m, p, h, b) -> {
                if ("GET".equals(m) && queryCount.getAndIncrement() == 0) {
                    return signedAtClock.apply(404, notExistBody);
                }
                if ("POST".equals(m) && p.endsWith("/close")) {
                    return signedAtClock.apply(204, "");
                }
                var paidMap = new LinkedHashMap<String, Object>();
                paidMap.put("appid", "wx-new");
                paidMap.put("mchid", "1900000001");
                paidMap.put("out_trade_no", outNo3);
                paidMap.put("transaction_id", "WXTX_FINAL_CHECK_OK");
                paidMap.put("trade_state", "SUCCESS");
                paidMap.put("success_time", f.time.instant().toString());
                paidMap.put("payer", Map.of("openid", "openid-test"));
                paidMap.put("amount", Map.of("total", p3.amountCents(), "currency", "CNY"));
                return signedAtClock.apply(200, JSON.encode(paidMap));
            });
            var recovered = wx.close(BUYER, p3.id());
            assertEquals("ACTIVE", recovered.state());
            assertEquals("PAID", recovered.paymentState());
            assertEquals("CONFIRMED", f.get(StockReservation.class, o3.id()).state());
        }
    }

    @Test
    void rfc3339CrossDayRefundNotificationAndDualAccountRouting(@TempDir Path dir) throws Exception {
        Path[] pems = writePemFiles(dir);
        try (var f = new MarketTestWorld()) {
            f.bindBuyerWechatOpenId();
            var primaryAccount = accountConfig("a_w038", f.merchant.id(), f.merchant.payeeRef(), "DIRECT", pems[0],
                    pems[1]);
            var otherAccount = new WechatPayAccountConfig("other", "other-shop", "other-payee", "DIRECT",
                    "wx-new", "", "1900000002", "", "SERIAL", pems[0].toString(), "WX_KEY",
                    Map.of("PUB_KEY_ID_TEST", pems[1].toString()),
                    "https://example.invalid/api/wechat/notify/other",
                    "https://example.invalid/api/wechat/notify/other", "TEST-CONTRACT-NOT-REAL-APPROVAL");
            var wireRef = new AtomicReference<WechatV3Gateway.Wire>();
            var env = Map.of("WX_KEY", API_KEY, "WECHAT_APP_ID", "wx-new");
            var gw = new WechatV3Gateway(List.of(primaryAccount, otherAccount), env, JSON, f.time,
                    (m, p, h, b) -> wireRef.get().send(m, p, h, b));
            var pay = new PaymentCases(f.s, gw, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, gw);

            f.time.value = Instant.parse("2026-11-26T12:00:00Z");
            var offer = f.offer(1, 1, 10);
            var ord = f.order(offer.id(), 2);
            var p = pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(ord.id(), "WECHAT"));
            String outTradeNo = f.s.security.hash(p.id()).substring(0, 32);

            wireRef.set((m, path, h, b) -> {
                String resp = JSON.encode(Map.of(
                        "appid", "wx-new", "mchid", "1900000001", "out_trade_no", outTradeNo,
                        "transaction_id", "WXTX_W038_01", "trade_state", "SUCCESS",
                        "success_time", "2026/11/26 20:00:15", "payer", Map.of("openid", "openid-test"),
                        "amount", Map.of("total", p.amountCents(), "currency", "CNY")));
                return new WechatPayWireResponse(200, signedHeaders(f.time.instant(), "badts", resp), resp);
            });
            assertBizError("WECHAT_RESPONSE_INVALID", () -> wx.query(BUYER, p.id()));

            wireRef.set((m, path, h, b) -> {
                String resp = JSON.encode(Map.of(
                        "appid", "wx-new", "mchid", "1900000001", "out_trade_no", outTradeNo,
                        "transaction_id", "WXTX_W038_01", "trade_state", "SUCCESS",
                        "success_time", "2026-11-26T20:00:15+08:00", "payer", Map.of("openid", "openid-test"),
                        "amount", Map.of("total", p.amountCents(), "currency", "CNY")));
                return new WechatPayWireResponse(200, signedHeaders(f.time.instant(), "okts", resp), resp);
            });
            var paidRes = wx.query(BUYER, p.id());
            assertEquals(Instant.parse("2026-11-26T12:00:15Z"), paidRes.paidAt());

            f.ship(ord, 2);
            var afterCase = f.refund(ord, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(afterCase.id(), true, "同意退1件"));
            var rfReq = f.after.requestRefund(FINANCE, f.key(), new AfterSalesIdRequestDTO(afterCase.id()));
            String outRefundNo = f.s.security.hash(rfReq.id()).substring(0, 32);

            f.time.value = Instant.parse("2026-11-26T15:58:00Z");
            wireRef.set((m, path, h, b) -> {
                String resp = JSON.encode(Map.of(
                        "out_trade_no", outTradeNo, "out_refund_no", outRefundNo,
                        "transaction_id", "WXTX_W038_01", "refund_id", "WXRF_W038_01",
                        "status", "PROCESSING", "success_time", "   ",
                        "amount", Map.of("total", p.amountCents(), "refund", rfReq.amountCents(), "currency", "CNY")));
                return new WechatPayWireResponse(200, signedHeaders(f.time.instant(), "proc", resp), resp);
            });
            assertEquals("EXECUTING", wx.executeRefund(FINANCE_CHECKER, rfReq.id()).state());

            f.time.value = Instant.parse("2026-11-26T16:05:00Z");
            var refundDoneData = new LinkedHashMap<String, Object>();
            refundDoneData.put("mchid", "1900000001");
            refundDoneData.put("out_trade_no", outTradeNo);
            refundDoneData.put("out_refund_no", outRefundNo);
            refundDoneData.put("transaction_id", "WXTX_W038_01");
            refundDoneData.put("refund_id", "WXRF_W038_01");
            refundDoneData.put("refund_status", "SUCCESS");
            refundDoneData.put("success_time", "2026-11-26T23:59:10+08:00");
            refundDoneData.put("amount", Map.of("total", p.amountCents(), "refund", rfReq.amountCents()));
            String notifyBody = notifyEnvelope("REFUND.SUCCESS", refundDoneData);
            var notifyHeaders = signedHeaders(f.time.instant(), "w38cb", notifyBody);

            var apiBoth = MockMvcApiDriver.builder(f).withWechat(wx).build();
            var wrongAccount = apiBoth.post("/api/wechat/notify/other", notifyHeaders, notifyBody);
            assertEquals(422, wrongAccount.status());
            assertEquals("WECHAT_ACCOUNT_MISMATCH", wrongAccount.code(f.json));

            assertEquals(204, apiBoth.post("/api/wechat/notify/a_w038", notifyHeaders, notifyBody).status());
            assertEquals(204, apiBoth.post("/api/wechat/notify/a_w038", notifyHeaders, notifyBody).status());

            var apiRemoved = MockMvcApiDriver.builder(f)
                    .withWechat(new WechatPaymentCases(f.s, pay, f.after,
                            new WechatV3Gateway(List.of(otherAccount), env, JSON, f.time, wireRef.get())))
                    .build();
            var removedRes = apiRemoved.post("/api/wechat/notify/a_w038", notifyHeaders, notifyBody);
            assertEquals(503, removedRes.status());
            assertEquals("WECHAT_ACCOUNT_NOT_CONFIGURED", removedRes.code(f.json));

            var done = f.get(RefundOrder.class, rfReq.id());
            assertEquals(Instant.parse("2026-11-26T15:59:10Z"), done.providerRefundedAt());
            assertEquals(Instant.parse("2026-11-26T16:05:00Z"), done.confirmedAt());

            Instant nov26Start = OffsetDateTime.parse("2026-11-26T00:00:00+08:00").toInstant();
            Instant nov27Start = OffsetDateTime.parse("2026-11-27T00:00:00+08:00").toInstant();
            Instant nov28Start = OffsetDateTime.parse("2026-11-28T00:00:00+08:00").toInstant();
            var nov26Recon = f.reconciliation.reconcile(FINANCE, f.key(), new ReconcileRequestDTO(
                    f.merchant.id(), "WX-CST-20261126",
                    List.of(
                            new StatementRowRequestDTO("WXTX_W038_01", p.amountCents(), 0, "PAYMENT", "WECHAT",
                                    f.merchant.payeeRef(), null, paidRes.paidAt()),
                            new StatementRowRequestDTO("WXTX_W038_01", 0, done.amountCents(), "REFUND", "WECHAT",
                                    f.merchant.payeeRef(), "WXRF_W038_01", done.providerRefundedAt())),
                    nov26Start, nov27Start, "WECHAT", f.merchant.payeeRef()));
            assertEquals("MATCHED", nov26Recon.status());
            assertEquals(1, nov26Recon.comparedRefunds());

            var nov27Recon = f.reconciliation.reconcile(FINANCE, f.key(), new ReconcileRequestDTO(
                    f.merchant.id(), "WX-CST-20261127", List.of(), nov27Start, nov28Start, "WECHAT",
                    f.merchant.payeeRef()));
            assertEquals("MATCHED", nov27Recon.status());
            assertEquals(0, nov27Recon.comparedRefunds());
        }
    }

    @Test
    void simulatorRestartRecoveryAndDualFinanceMakerCheckerRefunds(@TempDir Path dir) {
        try (var f = new MarketTestWorld()) {
            // 1) Simulator persistence across restart + guards
            var simFile = dir.resolve("sim-" + UUID.randomUUID() + ".json");
            var sim = f.wechatSimulator(simFile);
            var offer = f.offer(1, 1, 20);
            var o1 = f.order(offer.id(), 1);
            var p1 = sim.pay().create(BUYER, f.key(), new PaymentCreateRequestDTO(o1.id(), "WECHAT"));
            assertBizError("WECHAT_SIMULATOR_PREPAY_REQUIRED", () -> sim.wx().simulate(BUYER, p1.id(), "SUCCESS"));
            assertEquals("SIMULATED", sim.wx().prepare(BUYER, p1.id()).signType());
            assertBizError("NOT_FOUND", () -> sim.wx().simulate(OTHER, p1.id(), "SUCCESS"));
            assertBizError("WECHAT_SIMULATOR_NOTIFICATION_REJECTED",
                    () -> sim.wx().notification("any", Map.of(), "{\"event_type\":\"TRANSACTION.SUCCESS\"}"));
            assertEquals("PENDING", sim.wx().simulate(BUYER, p1.id(), "FAIL").state());

            sim.port().simulatePayment(p1.merchantId(), p1.payeeRef(), f.s.security.hash(p1.id()).substring(0, 32),
                    "SUCCESS");
            var restarted = f.wechatSimulator(simFile);
            restarted.wx().sweep();
            assertEquals("SUCCEEDED", f.get(PaymentOrder.class, p1.id()).state());
            assertTrue(f.get(PaymentOrder.class, p1.id()).providerTradeNo().startsWith(WechatPaySimulator.PREFIX));

            // 2) Dual-finance Maker-Checker on simulator refund (REQUESTED untouched by sweep until authorized)
            var as1 = f.refund(o1, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(as1.id(), true, "同意退款"));
            var ref1 = f.after.requestRefund(FINANCE, f.key(), new AfterSalesIdRequestDTO(as1.id()));
            restarted.wx().sweep();
            assertEquals("REQUESTED", f.get(RefundOrder.class, ref1.id()).state());
            assertBizError("MAKER_CHECKER_REQUIRED", () -> restarted.wx().executeRefund(FINANCE, ref1.id()));
            assertBizError("REFUND_CHANNEL_ADAPTER_REQUIRED", () -> f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                    new RefundConfirmRequestDTO(ref1.id(), "MANUAL-DENIED", ref1.amountCents())));
            var simRefundDone = restarted.wx().executeRefund(FINANCE_CHECKER, ref1.id());
            assertEquals("SUCCEEDED", simRefundDone.state());
            assertEquals(FINANCE.userId(), simRefundDone.requestedBy());
            assertEquals(FINANCE_CHECKER.userId(), simRefundDone.authorizedBy());
            assertNotNull(simRefundDone.authorizedAt());

            // 3) Abnormal refund HTTP dual-person offline resolution via MockMvcApiDriver
            var port = new FakeWechatPayPort();
            var wxPay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wxCases = new WechatPaymentCases(f.s, wxPay, f.after, port);
            var api = MockMvcApiDriver.builder(f).withWechat(wxCases).build();

            var buyerCred = f.identity.register("abn_wx_buyer", "StrongPass#2026!");
            f.db.transact(tx -> {
                var u = tx.get(UserAccount.class, buyerCred.userId());
                tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(), "openid-abn",
                        Set.of(), true), u.version());
                return null;
            });
            Actor abnBuyer = new Actor(buyerCred.userId());
            var makerCred = f.identity.register("fin_wx_maker", "StrongPass#2026!");
            var checkerCred = f.identity.register("fin_wx_checker", "StrongPass#2026!");
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(makerCred.userId(), Set.of("FINANCE")));
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(checkerCred.userId(), Set.of("FINANCE")));
            Actor finMaker = new Actor(makerCred.userId());
            Actor finChecker = new Actor(checkerCred.userId());

            var q = f.checkout.preview(abnBuyer, f.key(), new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 2, "")),
                    new Delivery("SHIP", "收货人", "13800138000", "测试地址")));
            var ord2 = f.checkout.place(abnBuyer, f.key(), Commands.PlaceOrder.fromQuote(q));
            var p2 = wxPay.create(abnBuyer, f.key(), new PaymentCreateRequestDTO(ord2.id(), "WECHAT"));
            port.fact = new WechatPayPort.PaymentFact(p2.merchantId(), p2.payeeRef(),
                    f.s.security.hash(p2.id()).substring(0, 32), "WXTX_ABN_01", "openid-abn",
                    p2.amountCents(), "CNY", "SUCCESS", f.time.instant());
            wxCases.query(abnBuyer, p2.id());
            var sh = f.fulfill.ship(SELLER, f.key(), new ShipRequestDTO(
                    ord2.id(), Map.of(ord2.lines().get(0).lineId(), 2), "顺丰", "SF-ABN-1", "", null, "SF"));
            f.fulfill.receive(abnBuyer, f.key(),
                    new ReceiveRequestDTO(sh.id(), Map.of(ord2.lines().get(0).lineId(), 2)));

            var as2 = f.after.open(abnBuyer, f.key(), new AfterSalesOpenRequestDTO(
                    ord2.id(), "REFUND_ONLY", Map.of(ord2.lines().get(0).lineId(), 1), false, "退1件",
                    List.of(f.proof(abnBuyer, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(as2.id(), true, "同意"));
            var ref2 = f.after.requestRefund(finMaker, f.key(), new AfterSalesIdRequestDTO(as2.id()));
            port.refund = new WechatPayPort.RefundFact(p2.merchantId(), p2.payeeRef(),
                    f.s.security.hash(p2.id()).substring(0, 32), f.s.security.hash(ref2.id()).substring(0, 32),
                    "WXTX_ABN_01", "WXREF_ABN_01", p2.amountCents(), ref2.amountCents(), "CNY", "ABNORMAL");
            assertEquals("ABNORMAL", wxCases.executeRefund(finChecker, ref2.id()).state());
            assertTrue(((MemoryUnitOfWork) f.db).allInboxEntries().stream()
                    .anyMatch(
                            ev -> "WechatRefundAbnormal".equals(ev.eventType()) && ref2.id().equals(ev.targetId())));
            assertBizError("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                    () -> f.identity.deleteAccount(abnBuyer, f.key(), new AccountDeleteRequestDTO("DELETE")));

            String resolveBody = JSON.encode(new AbnormalRefundResolutionRequestDTO(
                    ref2.id(), "  OFFLINE-CMB-20261127-01  ", ref2.amountCents(), f.time.instant()));
            assertEquals(403, api.post("/api/wechat/refund-abnormal-resolve",
                    Map.of("authorization", "Bearer " + buyerCred.token(), "idempotency-key", f.key()), resolveBody)
                    .status());
            assertEquals(403, api.post("/api/wechat/refund-abnormal-resolve",
                    Map.of("authorization", "Bearer " + makerCred.token(), "idempotency-key", f.key()), resolveBody)
                    .status());
            String wrongAmtBody = JSON.encode(new AbnormalRefundResolutionRequestDTO(
                    ref2.id(), "OFFLINE-CMB-20261127-01", ref2.amountCents() - 1, f.time.instant()));
            assertEquals(422, api.post("/api/wechat/refund-abnormal-resolve",
                    Map.of("authorization", "Bearer " + checkerCred.token(), "idempotency-key", f.key()), wrongAmtBody)
                    .status());

            String idemKey = f.key();
            var okRes = api.post("/api/wechat/refund-abnormal-resolve",
                    Map.of("authorization", "Bearer " + checkerCred.token(), "idempotency-key", idemKey), resolveBody);
            assertEquals(200, okRes.status(), okRes.bodyText());
            var replayRes = api.post("/api/wechat/refund-abnormal-resolve",
                    Map.of("authorization", "Bearer " + checkerCred.token(), "idempotency-key", idemKey), resolveBody);
            assertEquals(200, replayRes.status());
            assertEquals(okRes.dataMap(f.json), replayRes.dataMap(f.json));
            assertEquals("OFFLINE-CMB-20261127-01", okRes.dataMap(f.json).get("providerRefundNo"));
            assertEquals(409, api.post("/api/wechat/refund-abnormal-resolve",
                    Map.of("authorization", "Bearer " + checkerCred.token(), "idempotency-key", idemKey), wrongAmtBody)
                    .status());

            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(finChecker.userId(), Set.of()));
            assertEquals(403, api.post("/api/wechat/refund-abnormal-resolve",
                    Map.of("authorization", "Bearer " + checkerCred.token(), "idempotency-key", idemKey), resolveBody)
                    .status());

            assertEquals("SUCCEEDED", f.get(RefundOrder.class, ref2.id()).state());
            assertEquals("REFUNDED", f.get(AfterSalesCase.class, as2.id()).state());
            assertTrue(f.db.readOnly(tx -> f.s.auditLogStore().listKeyset(null, null, 200).items()).stream()
                    .anyMatch(
                            ae -> ae instanceof AuditEntry && "WechatAbnormalRefundResolvedOffline".equals(ae.command())
                                    && ref2.id().equals(ae.targetId())));
            assertFalse(f.identity.deleteAccount(abnBuyer, f.key(), new AccountDeleteRequestDTO("DELETE"))
                    .enabled());
        }
    }
}
