package com.yifulu.market.verification;
import com.yifulu.market.api.dto.DedicatedRequests;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatPaySimulator;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter;
import com.yifulu.market.infrastructure.config.WechatPayAccountConfig;
import com.yifulu.market.infrastructure.gateway.dto.GatewayHttpResponse;
import com.yifulu.market.infrastructure.gateway.dto.WechatPayWireResponse;
import com.yifulu.market.infrastructure.gateway.wechat.WechatV3Crypto;
import com.yifulu.market.infrastructure.gateway.wechat.WechatV3Gateway;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.cases.*;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.operations.model.aggregate.*;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.infrastructure.json.*;
import com.yifulu.market.infrastructure.storage.LocalBlobStore;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.types.*;
import java.io.ByteArrayOutputStream;
import java.security.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.*;
import java.util.function.*;
import javax.crypto.*;
import javax.crypto.spec.*;
import static com.yifulu.market.verification.CoreVerification.*;
/** 合成 RSA/AES 测试密钥 + 可控 Wire；是真实加解密测试，不是微信官方沙箱或实付验收。 */
public final class WechatVerification {
    static KeyPair merchantKey, providerKey;
    static final RecordJsonCodec JSON = new RecordJsonCodec();
    static final Clock CLOCK = Clock.fixed(Instant.parse("2026-11-15T00:00:00Z"), ZoneOffset.UTC);
    static final String APIKEY = "01234567890123456789012345678901";
    static Path tmp;
    static String pem(String label, byte[] data) {
        return "-----BEGIN " + label + "-----\n" + Base64.getMimeEncoder(64, new byte[]{'\n'}).encodeToString(data)
                + "\n-----END " + label + "-----\n";
    }
    static byte[] derLen(int len) {
        if (len < 128)
            return new byte[]{(byte) len};
        if (len < 256)
            return new byte[]{(byte) 0x81, (byte) len};
        return new byte[]{(byte) 0x82, (byte) (len >> 8), (byte) len};
    }
    static byte[] derTag(int tag, byte[]... parts) {
        var content = new ByteArrayOutputStream();
        for (byte[] p : parts)
            content.writeBytes(p);
        byte[] body = content.toByteArray();
        var out = new ByteArrayOutputStream();
        out.write(tag);
        out.writeBytes(derLen(body.length));
        out.writeBytes(body);
        return out.toByteArray();
    }
    static byte[] selfSignedCertDer(KeyPair kp) throws Exception {
        byte[] algSha256Rsa = new byte[]{0x30, 0x0d, 0x06, 0x09, 0x2a, (byte) 0x86, 0x48, (byte) 0x86, (byte) 0xf7,
                0x0d, 0x01, 0x01, 0x0b, 0x05, 0x00};
        byte[] serial = new byte[]{0x02, 0x01, 0x01};
        byte[] cnOid = new byte[]{0x06, 0x03, 0x55, 0x04, 0x03};
        byte[] name = derTag(0x30,
                derTag(0x31,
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
    static Map<String, String> signed(String body) {
        String ts = Long.toString(CLOCK.instant().getEpochSecond()), nonce = "test-nonce";
        return Map.of("wechatpay-serial", "PUB_KEY_ID_TEST", "wechatpay-timestamp", ts, "wechatpay-nonce", nonce,
                "wechatpay-signature",
                WechatV3Crypto.sign(providerKey.getPrivate(), ts + "\n" + nonce + "\n" + body + "\n"));
    }
    static String encrypt(String text) throws Exception {
        var cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(APIKEY.getBytes(StandardCharsets.UTF_8), "AES"),
                new GCMParameterSpec(128, "123456789012".getBytes(StandardCharsets.UTF_8)));
        cipher.updateAAD("transaction".getBytes(StandardCharsets.UTF_8));
        return Base64.getEncoder().encodeToString(cipher.doFinal(text.getBytes(StandardCharsets.UTF_8)));
    }
    static WechatPayAccountConfig spec(String mode) {
        return new WechatPayAccountConfig("a1", "merchant", "payee", mode, "wx-new", "wx-provider", "1900000001",
                mode.equals("PARTNER") ? "1900000002" : "", "SERIAL", tmp.resolve("merchant.pem").toString(), "WX_KEY",
                Map.of("PUB_KEY_ID_TEST", tmp.resolve("provider.pem").toString()),
                "https://example.invalid/api/wechat/notify/a1", "https://example.invalid/api/wechat/notify/a1",
                "TEST-CONTRACT-NOT-REAL-APPROVAL");
    }
    static WechatV3Gateway gateway(String mode, WechatV3Gateway.Wire wire) {
        return new WechatV3Gateway(List.of(spec(mode)), Map.of("WX_KEY", APIKEY, "WECHAT_APP_ID", "wx-new"), JSON,
                CLOCK, wire);
    }
    static WechatPayWireResponse response(Object value) {
        String body = JSON.encode(value);
        return new WechatPayWireResponse(200, signed(body), body);
    }
    static Map<String, Object> payment(String mode) {
        var map = new LinkedHashMap<String, Object>();
        if (mode.equals("DIRECT")) {
            map.put("appid", "wx-new");
            map.put("mchid", "1900000001");
        } else {
            map.put("sp_appid", "wx-provider");
            map.put("sub_appid", "wx-new");
            map.put("sp_mchid", "1900000001");
            map.put("sub_mchid", "1900000002");
        }
        map.put("out_trade_no", "TRADE1");
        map.put("transaction_id", "WXTX1");
        map.put("trade_state", "SUCCESS");
        map.put("success_time", CLOCK.instant().toString());
        map.put("payer", Map.of(mode.equals("DIRECT") ? "openid" : "sub_openid", "openid-test"));
        map.put("amount", Map.of("total", 1000, "currency", "CNY"));
        return map;
    }
    static String envelope(String event, Map<String, Object> fact) {
        try {
            return JSON.encode(Map.of("id", "event1", "event_type", event, "resource",
                    Map.of("algorithm", "AEAD_AES_256_GCM", "nonce", "123456789012", "associated_data", "transaction",
                            "ciphertext", encrypt(JSON.encode(fact)))));
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }
    static class FakePort implements WechatPayPort {
        PaymentFact fact;
        RefundFact refund;
        boolean unknown;
        public boolean configured(String m, String p) {
            return true;
        }
        public Prepay prepay(PayRequest r) {
            if (unknown)
                throw new BusinessException("WECHAT_RESULT_UNKNOWN");
            return new Prepay("1", "nonce", "prepay_id=test", "RSA", "test-not-real");
        }
        public PaymentFact query(String m, String p, String n) {
            return fact;
        }
        public void close(String m, String p, String n) {
            fact = new PaymentFact(m, p, n, null, null, fact.totalCents(), "CNY", "CLOSED", null);
        }
        public RefundFact refund(RefundRequest r) {
            return refund == null
                    ? new RefundFact(r.merchantId(), r.payeeRef(), r.outTradeNo(), r.outRefundNo(), r.transactionId(),
                            "wx-ref", r.totalCents(), r.refundCents(), "CNY", "PROCESSING")
                    : refund;
        }
        public RefundFact queryRefund(String m, String p, String n) {
            return refund;
        }
        public Notification notification(String k, Map<String, String> h, String b) {
            return new Notification("event", refund == null ? "TRANSACTION.SUCCESS" : "REFUND.SUCCESS",
                    refund == null ? fact : null, refund);
        }
    }
    static void wechatUser(Fixture f) {
        f.db.transact(tx -> {
            var u = tx.get(UserAccount.class, BUYER.userId());
            tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(), "openid-test",
                    java.util.Set.of(), true), u.version());
            return null;
        });
    }
    static WechatPayPort.PaymentFact fact(Fixture f, PaymentOrder p) {
        return new WechatPayPort.PaymentFact(p.merchantId(), p.payeeRef(), f.s.security.hash(p.id()).substring(0, 32),
                "wx-tx-test", "openid-test", p.amountCents(), "CNY", "SUCCESS", f.time.instant());
    }
    // ---- 演示模拟渠道（WECHAT_PAY_SIMULATOR_ENABLED）：模拟器 + 真实 WechatPaymentCases；不是实付验收 ----
    record Sim(Path file, WechatPaySimulator port, PaymentCases pay, WechatPaymentCases wx) {}
    static Sim sim(Fixture f, Path file) {
        var port = new WechatPaySimulator(file, JSON, f.time);
        var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
        return new Sim(file, port, pay, new WechatPaymentCases(f.s, pay, f.after, port));
    }
    static Sim sim(Fixture f) {
        return sim(f, tmp.resolve("sim-" + UUID.randomUUID() + ".json"));
    }
    static PaymentOrder simPayment(Fixture f, Sim x, TradeOrder o) {
        return x.pay().create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "WECHAT"));
    }
    static Map<String, String> runtimeEnv(Path dir, String... pairs) {
        var env = new HashMap<String, String>(Map.of("STORE_BACKEND", "mysql-v2", "DATA_DIR", dir.toString(),
                "PICKUP_SECRET", "test-secret-only-not-a-production-credential-123456", "LIVE_MODE", "false"));
        for (int i = 0; i < pairs.length; i += 2)
            env.put(pairs[i], pairs[i + 1]);
        return env;
    }
    static void refusesStartup(Map<String, String> env, String fragment) {
        try {
            new com.yifulu.market.app.RuntimeWiring(
                    env, null, null, null, new com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork(), null)
                    .close();
            throw new AssertionError("Expected startup refusal");
        } catch (IllegalArgumentException e) {
            yes(e.getMessage().contains(fragment));
        }
    }
    static com.yifulu.market.api.Transport.Response call(com.yifulu.market.app.RuntimeWiring rt, String method,
            String path, String body) {
        return rt.router.handle(
                new com.yifulu.market.api.Transport.Request(method, path, Map.of(), Map.of(), body, "127.0.0.1"));
    }
    static Map<?, ?> data(com.yifulu.market.api.Transport.Response r) {
        return (Map<?, ?>) ((Map<?, ?>) JSON.parse(new String(r.body(), StandardCharsets.UTF_8))).get("data");
    }
    static void deleteTree(Path root) {
        try (var walk = Files.walk(root)) {
            walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                try {
                    Files.delete(p);
                } catch (java.io.IOException e) {
                    throw new RuntimeException(e);
                }
            });
        } catch (java.io.IOException e) {
            throw new RuntimeException(e);
        }
    }
    static void withRuntime(Map<String, String> extra,
            java.util.function.Consumer<com.yifulu.market.app.RuntimeWiring> body) {
        Path dir;
        try {
            dir = Files.createTempDirectory("wx-sim-runtime");
        } catch (java.io.IOException e) {
            throw new RuntimeException(e);
        }
        var pairs = extra.entrySet().stream().flatMap(e -> java.util.stream.Stream.of(e.getKey(), e.getValue()))
                .toArray(String[]::new);
        try (var rt = new com.yifulu.market.app.RuntimeWiring(
                runtimeEnv(dir, pairs), null, null, null,
                new com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork(), null)) {
            body.accept(rt);
        } finally {
            deleteTree(dir);
        }
    }
    public static void main(String[] args) throws Exception {
        passed = 0;
        failed = 0;
        failures.clear();
        var generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        merchantKey = generator.generateKeyPair();
        providerKey = generator.generateKeyPair();
        tmp = Files.createTempDirectory("wx-crypto-test");
        Files.writeString(tmp.resolve("merchant.pem"), pem("PRIVATE KEY", merchantKey.getPrivate().getEncoded()));
        Files.writeString(tmp.resolve("provider.pem"), pem("PUBLIC KEY", providerKey.getPublic().getEncoded()));
        check("W001_RSA_valid_raw_body", () -> WechatV3Crypto.verify(Map.of("PUB_KEY_ID_TEST", providerKey.getPublic()),
                signed("{\"x\":1}"), "{\"x\":1}", CLOCK));
        check("W002_RSA_tamper_rejected", () -> reject("WECHAT_SIGNATURE_INVALID", () -> WechatV3Crypto
                .verify(Map.of("PUB_KEY_ID_TEST", providerKey.getPublic()), signed("{}"), "{ }", CLOCK)));
        check("W003_untrusted_serial_rejected", () -> reject("WECHAT_SIGNATURE_INVALID",
                () -> WechatV3Crypto.verify(Map.of("OTHER", providerKey.getPublic()), signed("{}"), "{}", CLOCK)));
        check("W004_old_timestamp_rejected",
                () -> reject("WECHAT_TIMESTAMP_INVALID",
                        () -> WechatV3Crypto.verify(Map.of("PUB_KEY_ID_TEST", providerKey.getPublic()), signed("{}"),
                                "{}", Clock.offset(CLOCK, Duration.ofMinutes(6)))));
        check("W005_signature_probe_rejected", () -> {
            var h = new HashMap<>(signed("{}"));
            h.put("wechatpay-signature", "WECHATPAY/SIGNTEST/invalid");
            reject("WECHAT_SIGNATURE_INVALID",
                    () -> WechatV3Crypto.verify(Map.of("PUB_KEY_ID_TEST", providerKey.getPublic()), h, "{}", CLOCK));
        });
        check("W006_AES_GCM_roundtrip", () -> {
            try {
                eq(WechatV3Crypto.decrypt(APIKEY, "123456789012", "transaction", encrypt("中文支付事实")), "中文支付事实");
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
        });
        check("W007_AES_GCM_wrong_key_rejected", () -> {
            try {
                String c = encrypt("x");
                reject("WECHAT_DECRYPTION_FAILED", () -> WechatV3Crypto.decrypt("11234567890123456789012345678901",
                        "123456789012", "transaction", c));
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
        });
        check("W008_prepay_authorization_and_payload", () -> {
            var g = gateway("DIRECT", (method, path, h, body) -> {
                eq(method, "POST");
                eq(path, "/v3/pay/transactions/jsapi");
                var auth = h.get("Authorization");
                yes(auth.contains("mchid=\"1900000001\""));
                var parsed = (Map<?, ?>) JSON.parse(body);
                eq(parsed.get("out_trade_no"), "TRADE1");
                eq(parsed.get("appid"), "wx-new");
                return response(Map.of("prepay_id", "p1"));
            });
            var p = g.prepay(new WechatPayPort.PayRequest("merchant", "payee", "TRADE1", 1000, "openid-test", "test",
                    CLOCK.instant().plusSeconds(1000)));
            eq(p.packageValue(), "prepay_id=p1");
            try {
                var verifier = Signature.getInstance("SHA256withRSA");
                verifier.initVerify(merchantKey.getPublic());
                verifier.update(("wx-new\n" + p.timeStamp() + "\n" + p.nonceStr() + "\n" + p.packageValue() + "\n")
                        .getBytes(StandardCharsets.UTF_8));
                yes(verifier.verify(Base64.getDecoder().decode(p.paySign())));
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
        });
        check("W009_partner_query_account_payer_mapping", () -> {
            var g = gateway("PARTNER", (m, p, h, b) -> {
                yes(p.contains("sp_mchid=1900000001&sub_mchid=1900000002"));
                return response(payment("PARTNER"));
            });
            eq(g.query("merchant", "payee", "TRADE1").payerOpenId(), "openid-test");
        });
        check("W010_response_signature_required", () -> {
            var g = gateway("DIRECT",
                    (m, p, h, b) -> new WechatPayWireResponse(200, Map.of(), "{\"prepay_id\":\"x\"}"));
            reject("WECHAT_SIGNATURE_INVALID", () -> g.prepay(new WechatPayPort.PayRequest("merchant", "payee",
                    "TRADE1", 1000, "x", "x", CLOCK.instant().plusSeconds(1000))));
        });
        check("W011_signed_encrypted_notification", () -> {
            var g = gateway("DIRECT", (m, p, h, b) -> response(Map.of()));
            String raw = envelope("TRANSACTION.SUCCESS", payment("DIRECT"));
            eq(g.notification("a1", signed(raw), raw).payment().totalCents(), 1000L);
        });
        check("W012_notification_wrong_merchant_rejected", () -> {
            var data = payment("DIRECT");
            data.put("mchid", "1900000999");
            String raw = envelope("TRANSACTION.SUCCESS", data);
            var g = gateway("DIRECT", (m, p, h, b) -> response(Map.of()));
            reject("WECHAT_ACCOUNT_MISMATCH", () -> g.notification("a1", signed(raw), raw));
        });
        check("W013_partner_refund_callback_no_currency_field", () -> {
            var data = new LinkedHashMap<String, Object>();
            data.put("sp_mchid", "1900000001");
            data.put("sub_mchid", "1900000002");
            data.put("out_trade_no", "TRADE1");
            data.put("out_refund_no", "REF1");
            data.put("transaction_id", "WXTX1");
            data.put("refund_id", "WXREF1");
            data.put("refund_status", "SUCCESS");
            data.put("success_time", CLOCK.instant().toString());
            data.put("amount", Map.of("total", 1000, "refund", 500));
            String raw = envelope("REFUND.SUCCESS", data);
            eq(gateway("PARTNER", (m, p, h, b) -> response(Map.of())).notification("a1", signed(raw), raw).refund()
                    .currency(), "CNY");
        });
        test("W014_prepay_does_not_mark_paid", f -> {
            wechatUser(f);
            var port = new FakePort();
            var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, port);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "WECHAT"));
            wx.prepare(BUYER, p.id());
            eq(f.get(TradeOrder.class, o.id()).state(), "PENDING_PAYMENT");
        });
        test("W015_verified_fact_replay_once", f -> {
            wechatUser(f);
            var port = new FakePort();
            var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, port);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "WECHAT"));
            port.fact = fact(f, p);
            wx.query(BUYER, p.id());
            wx.query(BUYER, p.id());
            eq(f.get(TradeOrder.class, o.id()).state(), "ACTIVE");
            eq(f.get(TradeOrder.class, o.id()).paymentState(), "PAID");
        });
        test("W016_wrong_payer_rejected", f -> {
            wechatUser(f);
            var port = new FakePort();
            var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, port);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "WECHAT"));
            var v = fact(f, p);
            port.fact = new WechatPayPort.PaymentFact(v.merchantId(), v.payeeRef(), v.outTradeNo(), v.transactionId(),
                    "attacker", v.totalCents(), "CNY", "SUCCESS", v.paidAt());
            reject("PAYMENT_PAYER_MISMATCH", () -> wx.query(BUYER, p.id()));
            eq(f.get(PaymentOrder.class, p.id()).state(), "PENDING");
        });
        test("W017_unknown_network_preserves_intent", f -> {
            wechatUser(f);
            var port = new FakePort();
            port.unknown = true;
            var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, port);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "WECHAT"));
            reject("WECHAT_RESULT_UNKNOWN", () -> wx.prepare(BUYER, p.id()));
            eq(f.get(PaymentOrder.class, p.id()).state(), "PENDING");
        });
        test("W018_provider_close_before_stock_release", f -> {
            wechatUser(f);
            var port = new FakePort();
            var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, port);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "WECHAT"));
            pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(o.id()));
            port.fact = new WechatPayPort.PaymentFact(p.merchantId(), p.payeeRef(),
                    f.s.security.hash(p.id()).substring(0, 32), null, null, p.amountCents(), "CNY", "NOTPAY", null);
            wx.close(BUYER, p.id());
            eq(f.get(TradeOrder.class, o.id()).state(), "CANCELLED");
        });
        test("W019_refund_processing_not_success_then_callback", f -> {
            wechatUser(f);
            var port = new FakePort();
            var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, port);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "WECHAT"));
            port.fact = fact(f, p);
            wx.query(BUYER, p.id());
            var as = f.refund(o, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "已核实"));
            var ref = f.after.requestRefund(FINANCE, f.key(), new ScalarRequests.AfterSalesId(as.id()));
            reject("MAKER_CHECKER_REQUIRED", () -> wx.executeRefund(FINANCE, ref.id()));
            var executing = wx.executeRefund(FINANCE_CHECKER, ref.id());
            eq(executing.state(), "EXECUTING");
            eq(executing.requestedBy(), FINANCE.userId());
            eq(executing.authorizedBy(), FINANCE_CHECKER.userId());
            yes(executing.authorizedAt() != null);
            port.refund = new WechatPayPort.RefundFact(p.merchantId(), p.payeeRef(),
                    f.s.security.hash(p.id()).substring(0, 32), f.s.security.hash(ref.id()).substring(0, 32),
                    port.fact.transactionId(), "wx-ref", p.amountCents(), ref.amountCents(), "CNY", "SUCCESS");
            wx.notification("unused", Map.of(), "verified-in-adapter-suite");
            wx.notification("unused", Map.of(), "verified-in-adapter-suite");
            var confirmed = f.get(RefundOrder.class, ref.id());
            eq(confirmed.state(), "SUCCEEDED");
            eq(confirmed.requestedBy(), FINANCE.userId());
            eq(confirmed.authorizedBy(), FINANCE_CHECKER.userId());
            eq(confirmed.authorizedAt(), executing.authorizedAt());
            eq(f.get(PaymentOrder.class, p.id()).refundedCents(), ref.amountCents());
        });
        check("W020_simulator_off_by_default_health_and_trigger_404", () -> withRuntime(Map.of(), rt -> {
            eq(rt.wechat, null);
            var h = data(call(rt, "GET", "/api/health", ""));
            eq(h.get("wechatPayMode"), "DISABLED");
            eq(h.get("wechatPayments"), false);
            eq(h.get("wechatPaySimulator"), false);
            eq(call(rt, "POST", "/api/wechat/simulator/pay", "{\"paymentId\":\"x\",\"outcome\":\"SUCCESS\"}").status(),
                    404);
        }));
        check("W021_startup_refuses_live_mode_with_simulator", () -> {
            try {
                var dir = Files.createTempDirectory("wx-sim-live");
                try {
                    refusesStartup(runtimeEnv(dir, "LIVE_MODE", "true", "STORE_BACKEND", "mysql-v2",
                            "WECHAT_PAY_SIMULATOR_ENABLED", "true"), "LIVE_MODE=true");
                } finally {
                    deleteTree(dir);
                }
            } catch (java.io.IOException e) {
                throw new RuntimeException(e);
            }
        });
        check("W022_startup_refuses_simulator_with_real_merchant_config", () -> {
            try {
                var dir = Files.createTempDirectory("wx-sim-real");
                try {
                    refusesStartup(
                            runtimeEnv(dir, "WECHAT_PAY_SIMULATOR_ENABLED", "true", "WECHAT_PAY_ENABLED", "true"),
                            "real WeChat merchant credentials");
                    refusesStartup(runtimeEnv(dir, "WECHAT_PAY_SIMULATOR_ENABLED", "true", "WECHAT_PAY_ACCOUNTS_FILE",
                            "accounts.json"), "real WeChat merchant credentials");
                    refusesStartup(
                            runtimeEnv(dir, "WECHAT_PAY_SIMULATOR_ENABLED", "true", "WECHAT_MCH_ID", "1900000001"),
                            "real WeChat merchant credentials");
                    refusesStartup(runtimeEnv(dir, "WECHAT_PAY_SIMULATOR_ENABLED", "true", "WECHAT_API_V3_KEY",
                            "01234567890123456789012345678901"), "real WeChat merchant credentials");
                    refusesStartup(
                            runtimeEnv(dir, "WECHAT_PAY_SIMULATOR_ENABLED", "true", "FUNDS_APPROVAL_REF", "APPROVAL-1"),
                            "real WeChat merchant credentials");
                } finally {
                    deleteTree(dir);
                }
            } catch (java.io.IOException e) {
                throw new RuntimeException(e);
            }
        });
        check("W023_simulator_enabled_reports_SIMULATOR_and_requires_session",
                () -> withRuntime(Map.of("WECHAT_PAY_SIMULATOR_ENABLED", "true"), rt -> {
                    yes(rt.wechat.simulator());
                    var h = data(call(rt, "GET", "/api/health", ""));
                    eq(h.get("wechatPayMode"), "SIMULATOR");
                    eq(h.get("wechatPaySimulator"), true);
                    eq(h.get("wechatPayments"), false);
                    eq(h.get("liveMode"), false);
                    eq(call(rt, "POST", "/api/wechat/simulator/pay", "{\"paymentId\":\"x\",\"outcome\":\"SUCCESS\"}")
                            .status(), 401);
                }));
        test("W024_prepay_alone_does_not_mark_paid", f -> {
            var x = sim(f);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = simPayment(f, x, o);
            var pre = x.wx().prepare(BUYER, p.id());
            eq(pre.signType(), "SIMULATED");
            eq(f.get(TradeOrder.class, o.id()).state(), "PENDING_PAYMENT");
            eq(f.get(PaymentOrder.class, p.id()).state(), "PENDING");
            x.wx().query(BUYER, p.id());
            eq(f.get(TradeOrder.class, o.id()).state(), "PENDING_PAYMENT");
        });
        test("W025_sim_success_reconciles_via_cases_and_replay_idempotent", f -> {
            var x = sim(f);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = simPayment(f, x, o);
            x.wx().prepare(BUYER, p.id());
            var paid = x.wx().simulate(BUYER, p.id(), "SUCCESS");
            eq(paid.state(), "SUCCEEDED");
            yes(paid.providerTradeNo().startsWith(WechatPaySimulator.PREFIX));
            var orderAfter = f.get(TradeOrder.class, o.id());
            eq(orderAfter.paymentState(), "PAID");
            eq(orderAfter.state(), "ACTIVE");
            var replay = x.wx().simulate(BUYER, p.id(), "SUCCESS");
            eq(replay.version(), paid.version());
            eq(replay.providerTradeNo(), paid.providerTradeNo());
            var queried = x.wx().query(BUYER, p.id());
            eq(queried.version(), paid.version());
            eq(f.get(TradeOrder.class, o.id()).version(), orderAfter.version());
            var audits = f.db.readOnly(
                    tx -> tx.query(com.yifulu.market.domain.operations.model.aggregate.AuditEntry.class,
                            new Repository.Query(null, o.merchantId(), null, null, 50)));
            yes(audits.stream().anyMatch(a -> a.command().equals("WechatPaymentVerified")
                    && a.requestKey().equals("simulated-provider-fact-demo-only-not-real-funds")));
        });
        test("W026_sim_trigger_owner_only", f -> {
            var x = sim(f);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = simPayment(f, x, o);
            x.wx().prepare(BUYER, p.id());
            reject("NOT_FOUND", () -> x.wx().simulate(OTHER, p.id(), "SUCCESS"));
            reject("NOT_FOUND", () -> x.wx().simulate(SELLER, p.id(), "SUCCESS"));
            reject("NOT_FOUND", () -> x.wx().simulate(FINANCE, p.id(), "SUCCESS"));
            eq(f.get(TradeOrder.class, o.id()).state(), "PENDING_PAYMENT");
        });
        test("W027_sim_trigger_requires_prepay_and_valid_outcome", f -> {
            var x = sim(f);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = simPayment(f, x, o);
            reject("WECHAT_SIMULATOR_PREPAY_REQUIRED", () -> x.wx().simulate(BUYER, p.id(), "SUCCESS"));
            x.wx().prepare(BUYER, p.id());
            reject("INVALID_SIMULATED_OUTCOME", () -> x.wx().simulate(BUYER, p.id(), "PAID"));
            reject("INVALID_SIMULATED_OUTCOME", () -> x.wx().simulate(BUYER, p.id(), null));
            eq(f.get(PaymentOrder.class, p.id()).state(), "PENDING");
            x.wx().simulate(BUYER, p.id(), "SUCCESS");
            reject("WECHAT_ORDER_PAID", () -> x.wx().simulate(BUYER, p.id(), "CLOSED"));
            reject("WECHAT_ORDER_PAID", () -> x.wx().simulate(BUYER, p.id(), "FAIL"));
        });
        test("W028_sim_fail_keeps_unpaid_then_retry_succeeds", f -> {
            var x = sim(f);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = simPayment(f, x, o);
            x.wx().prepare(BUYER, p.id());
            eq(x.wx().simulate(BUYER, p.id(), "FAIL").state(), "PENDING");
            eq(f.get(TradeOrder.class, o.id()).state(), "PENDING_PAYMENT");
            x.wx().prepare(BUYER, p.id());
            eq(x.wx().simulate(BUYER, p.id(), "SUCCESS").state(), "SUCCEEDED");
            eq(f.get(TradeOrder.class, o.id()).paymentState(), "PAID");
        });
        test("W029_sim_closed_cancelled_or_expired_order_cannot_be_paid", f -> {
            var x = sim(f);
            var o1 = f.order(f.offer(1, 1, 10).id(), 1);
            var p1 = simPayment(f, x, o1);
            x.wx().prepare(BUYER, p1.id());
            f.pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(o1.id()));
            eq(x.wx().simulate(BUYER, p1.id(), "CLOSED").state(), "CLOSED");
            eq(f.get(TradeOrder.class, o1.id()).state(), "CANCELLED");
            reject("ORDER_NOT_PAYABLE", () -> x.wx().simulate(BUYER, p1.id(), "SUCCESS"));
            reject("WECHAT_SIMULATOR_TRADE_CLOSED", () -> x.port().simulatePayment(p1.merchantId(), p1.payeeRef(),
                    f.s.security.hash(p1.id()).substring(0, 32), "SUCCESS"));
            var o2 = f.order(f.offer(1, 1, 10).id(), 1);
            var p2 = simPayment(f, x, o2);
            x.wx().prepare(BUYER, p2.id());
            x.wx().simulate(BUYER, p2.id(), "CLOSED");
            reject("WECHAT_SIMULATOR_TRADE_CLOSED", () -> x.wx().simulate(BUYER, p2.id(), "SUCCESS"));
            f.pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(o2.id()));
            eq(x.wx().close(BUYER, p2.id()).state(), "CANCELLED");
            var o3 = f.order(f.offer(1, 1, 10).id(), 1);
            var p3 = simPayment(f, x, o3);
            f.pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(o3.id()));
            eq(x.wx().close(BUYER, p3.id()).state(), "CANCELLED");
            var o4 = f.order(f.offer(1, 1, 10).id(), 1);
            var p4 = simPayment(f, x, o4);
            x.wx().prepare(BUYER, p4.id());
            f.time.add(3600);
            reject("ORDER_NOT_PAYABLE", () -> x.wx().simulate(BUYER, p4.id(), "SUCCESS"));
            reject("ORDER_NOT_PAYABLE", () -> x.port().simulatePayment(p4.merchantId(), p4.payeeRef(),
                    f.s.security.hash(p4.id()).substring(0, 32), "SUCCESS"));
            eq(f.get(PaymentOrder.class, p4.id()).state(), "PENDING");
        });
        test("W030_sim_rejects_any_external_notification", f -> {
            var x = sim(f);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = simPayment(f, x, o);
            x.wx().prepare(BUYER, p.id());
            reject("WECHAT_SIMULATOR_NOTIFICATION_REJECTED",
                    () -> x.wx().notification("any", Map.of(), "{\"event_type\":\"TRANSACTION.SUCCESS\"}"));
            eq(f.get(TradeOrder.class, o.id()).state(), "PENDING_PAYMENT");
        });
        test("W031_sim_refund_loop_via_execute_and_sweep", f -> {
            var x = sim(f);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = simPayment(f, x, o);
            x.wx().prepare(BUYER, p.id());
            x.wx().simulate(BUYER, p.id(), "SUCCESS");
            var as = f.refund(o, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "已核实"));
            var ref = f.after.requestRefund(FINANCE, f.key(), new ScalarRequests.AfterSalesId(as.id()));
            reject("MAKER_CHECKER_REQUIRED", () -> f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(ref.id(), "MANUAL-NOT-ALLOWED", ref.amountCents())));
            reject("MAKER_CHECKER_REQUIRED", () -> x.wx().executeRefund(FINANCE, ref.id()));
            reject("REFUND_CHANNEL_ADAPTER_REQUIRED", () -> f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                    new ScalarRequests.RefundConfirm(ref.id(), "MANUAL-NOT-ALLOWED", ref.amountCents())));
            eq(x.wx().executeRefund(FINANCE_CHECKER, ref.id()).state(), "SUCCEEDED");
            eq(x.wx().executeRefund(FINANCE_CHECKER, ref.id()).state(), "SUCCEEDED");
            var done = f.get(RefundOrder.class, ref.id());
            eq(done.requestedBy(), FINANCE.userId());
            eq(done.authorizedBy(), FINANCE_CHECKER.userId());
            yes(done.authorizedAt() != null);
            yes(done.providerRefundNo().startsWith(WechatPaySimulator.PREFIX));
            eq(f.get(PaymentOrder.class, p.id()).refundedCents(), ref.amountCents());
            var o2 = f.order(f.offer(1, 1, 10).id(), 1);
            var p2 = simPayment(f, x, o2);
            x.wx().prepare(BUYER, p2.id());
            x.wx().simulate(BUYER, p2.id(), "SUCCESS");
            var as2 = f.refund(o2, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as2.id(), true, "已核实"));
            var ref2 = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as2.id()));
            // 商家发起的 REQUESTED 退款未经财务授权前，后台 sweep 绝不能绕过四眼原则自动出金
            x.wx().sweep();
            eq(f.get(RefundOrder.class, ref2.id()).state(), "REQUESTED");
            // 商家成员调用 executeRefund 无财务权限被拒；即使同时拥有财务权限也必须被四眼原则拦截
            reject("FORBIDDEN", () -> x.wx().executeRefund(SELLER, ref2.id()));
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), FINANCE.userId(), Set.of("AFTERSALES")));
            reject("MAKER_CHECKER_REQUIRED", () -> x.wx().executeRefund(FINANCE, ref2.id()));
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), FINANCE.userId(), Set.of()));
            // 解除关联后由独立财务授权执行，完成退款
            eq(x.wx().executeRefund(FINANCE, ref2.id()).state(), "SUCCEEDED");
            eq(f.get(RefundOrder.class, ref2.id()).state(), "SUCCEEDED");
        });
        test("W032_sim_channel_state_survives_restart_and_sweep_commits", f -> {
            var x = sim(f);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = simPayment(f, x, o);
            x.wx().prepare(BUYER, p.id());
            x.port().simulatePayment(p.merchantId(), p.payeeRef(), f.s.security.hash(p.id()).substring(0, 32),
                    "SUCCESS");
            var restarted = sim(f, x.file());
            restarted.wx().sweep();
            var paid = f.get(PaymentOrder.class, p.id());
            eq(paid.state(), "SUCCEEDED");
            eq(paid.providerTradeNo(), x.port()
                    .query(p.merchantId(), p.payeeRef(), f.s.security.hash(p.id()).substring(0, 32)).transactionId());
            eq(f.get(TradeOrder.class, o.id()).paymentState(), "PAID");
        });
        test("W033_real_port_unchanged_login_required_and_no_sim_trigger", f -> {
            var port = new FakePort();
            var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, port);
            yes(!wx.simulator());
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "WECHAT"));
            reject("WECHAT_LOGIN_REQUIRED", () -> wx.prepare(BUYER, p.id()));
            reject("NOT_FOUND", () -> wx.simulate(BUYER, p.id(), "SUCCESS"));
        });
        test("W034_sim_channel_guards_paid_trade_and_refund_amount", f -> {
            var x = sim(f);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = simPayment(f, x, o);
            x.wx().prepare(BUYER, p.id());
            String no = f.s.security.hash(p.id()).substring(0, 32);
            reject("WECHAT_TRADE_NOT_PAID", () -> x.port().refund(
                    new WechatPayPort.RefundRequest(p.merchantId(), p.payeeRef(), no, "R1", p.amountCents(), 1, null)));
            x.wx().simulate(BUYER, p.id(), "SUCCESS");
            reject("WECHAT_ORDER_PAID", () -> x.port().close(p.merchantId(), p.payeeRef(), no));
            reject("ORDER_NOT_PAYABLE", () -> x.wx().prepare(BUYER, p.id()));
            var tx = f.get(PaymentOrder.class, p.id()).providerTradeNo();
            reject("WECHAT_REFUND_AMOUNT_EXCEEDED",
                    () -> x.port().refund(new WechatPayPort.RefundRequest(p.merchantId(), p.payeeRef(), no, "R2",
                            p.amountCents(), p.amountCents() + 1, tx)));
            reject("WECHAT_ACCOUNT_MISMATCH", () -> x.port().query("other-merchant", p.payeeRef(), no));
        });
        test("W035_p0_refund_maker_checker_sweep_isolation_5xx_and_time_expire", f -> {
            wechatUser(f);
            var port = new FakePort();
            var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, port);
            var o = f.order(f.offer(1, 1, 10).id(), 1);
            var p = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "WECHAT"));
            port.fact = fact(f, p);
            wx.query(BUYER, p.id());
            var as = f.refund(o, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "同意退款"));
            var ref = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as.id()));
            // 未授权 REQUESTED 退款，sweep 不得触碰
            wx.sweep();
            eq(f.get(RefundOrder.class, ref.id()).state(), "REQUESTED");
            // 财务授权后进入 EXECUTING（模拟上游 PROCESSING），并留存财务审批人审计
            eq(wx.executeRefund(FINANCE, ref.id()).state(), "EXECUTING");
            var audits = f.query.list(ADMIN, "audit", "platform", null, null, null).items();
            yes(audits.stream().anyMatch(
                    x -> x instanceof com.yifulu.market.domain.operations.model.aggregate.AuditEntry ae
                            && ae.command().equals("WechatRefundAuthorized")
                            && ae.ownerId().equals(FINANCE.userId())
                            && ae.targetId().equals(ref.id())));
            // 之后上游变为 SUCCESS，sweep 扫 EXECUTING 即可正常收口为 SUCCEEDED
            port.refund = new WechatPayPort.RefundFact(p.merchantId(), p.payeeRef(),
                    f.s.security.hash(p.id()).substring(0, 32), f.s.security.hash(ref.id()).substring(0, 32),
                    port.fact.transactionId(), "wx-ref-sweep-ok", p.amountCents(), ref.amountCents(), "CNY", "SUCCESS");
            wx.sweep();
            eq(f.get(RefundOrder.class, ref.id()).state(), "SUCCEEDED");
            // WechatV3Gateway: 未签名 502 返回 WECHAT_HTTP_502 而非签名错误；time_expire 截断到秒
            var g502 = gateway("DIRECT",
                    (m, path, h, b) -> new WechatPayWireResponse(502, Map.of(), "Bad Gateway"));
            reject("WECHAT_HTTP_502", () -> g502.query("merchant", "payee", "TRADE502"));
            var capturedBody = new String[1];
            var gPrepay = gateway("DIRECT", (m, path, h, b) -> {
                capturedBody[0] = b;
                return response(Map.of("prepay_id", "prepay_sec_123"));
            });
            gPrepay.prepay(new WechatPayPort.PayRequest("merchant", "payee", "TRADE_SEC", 1000, "测试单", "openid-1",
                    CLOCK.instant().plusSeconds(600).plusNanos(123_456_789L)));
            yes(capturedBody[0].contains("\"time_expire\":\"") && !capturedBody[0].contains(".123456789Z"));
        });
        test("W036_pr50_wechat_late_payment_and_legacy_timeline_dual_finance_maker_checker", f -> {
            wechatUser(f);
            var port = new FakePort();
            var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, port);
            var offer = f.offer(1, 1, 10);
            var lateOrd = f.order(offer.id(), 1);
            var latePay = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(lateOrd.id(), "WECHAT"));
            f.time.add(1801);
            f.jobs.expire();
            eq(f.get(TradeOrder.class, lateOrd.id()).state(), "CLOSING");
            port.fact = new WechatPayPort.PaymentFact(latePay.merchantId(), latePay.payeeRef(),
                    f.s.security.hash(latePay.id()).substring(0, 32), "WXTX_LATE_01", "openid-test",
                    latePay.amountCents(), "CNY", "SUCCESS", f.time.instant());
            wx.query(BUYER, latePay.id());
            eq(f.get(TradeOrder.class, lateOrd.id()).state(), "PAYMENT_EXCEPTION");
            var lateRef = f.after.resolveLatePayment(FINANCE, f.key(),
                    new ScalarRequests.LatePaymentRefund(lateOrd.id(), "微信迟到款冲正需双人复核"));
            eq(lateRef.requestedBy(), FINANCE.userId());
            reject("MAKER_CHECKER_REQUIRED", () -> wx.executeRefund(FINANCE, lateRef.id()));
            port.refund = new WechatPayPort.RefundFact(latePay.merchantId(), latePay.payeeRef(),
                    f.s.security.hash(latePay.id()).substring(0, 32), f.s.security.hash(lateRef.id()).substring(0, 32),
                    port.fact.transactionId(), "wx-late-ref-ok", latePay.amountCents(), lateRef.amountCents(), "CNY",
                    "SUCCESS");
            var lateDone = wx.executeRefund(FINANCE_CHECKER, lateRef.id());
            eq(lateDone.state(), "SUCCEEDED");
            eq(lateDone.requestedBy(), FINANCE.userId());
            eq(lateDone.authorizedBy(), FINANCE_CHECKER.userId());
            yes(lateDone.authorizedAt() != null);
        });
        test("W037_pr51_real_gateway_unprepaid_404_closes_safely_while_inflight_or_5xx_holds_stock", f -> {
            wechatUser(f);
            var account = new WechatPayAccountConfig("a_w037", f.merchant.id(), f.merchant.payeeRef(), "DIRECT",
                    "wx-new", "", "1900000001", "", "SERIAL", tmp.resolve("merchant.pem").toString(), "WX_KEY",
                    Map.of("PUB_KEY_ID_TEST", tmp.resolve("provider.pem").toString()),
                    "https://example.invalid/api/wechat/notify/a_w037",
                    "https://example.invalid/api/wechat/notify/a_w037", "TEST-CONTRACT-NOT-REAL-APPROVAL");
            var wireRef = new AtomicReference<WechatV3Gateway.Wire>();
            var gw = new WechatV3Gateway(List.of(account), Map.of("WX_KEY", APIKEY, "WECHAT_APP_ID", "wx-new"), JSON,
                    f.time, (m, path, h, b) -> wireRef.get().send(m, path, h, b));
            var pay = new PaymentCases(f.s, gw, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, gw);
            var jobs = new ReliabilityJobs(f.s, pay);
            yes(!wx.simulator());
            BiFunction<Integer, String, WechatPayWireResponse> signedAtClock = (status, body) -> {
                String ts = Long.toString(f.time.instant().getEpochSecond());
                String nonce = "nonce-w036";
                String sig = WechatV3Crypto.sign(providerKey.getPrivate(), ts + "\n" + nonce + "\n" + body + "\n");
                return new WechatPayWireResponse(status,
                        Map.of("wechatpay-serial", "PUB_KEY_ID_TEST", "wechatpay-timestamp", ts, "wechatpay-nonce",
                                nonce, "wechatpay-signature", sig),
                        body);
            };
            String notExistBody = "{\"code\":\"ORDERNOTEXIST\",\"message\":\"订单不存在\"}";

            // 1) 从未发起 prepay 的真实网关微信支付单到期进入 CLOSING：未签名 404 拒绝放库，验签通过的 404 双重确认后安全取消并释放锁库
            var offer = f.offer(1, 1, 5);
            var o1 = f.order(offer.id(), 2);
            eq(f.get(InventoryItem.class, offer.id()).available(), 3);
            eq(f.get(InventoryItem.class, offer.id()).reserved(), 2);
            var p1 = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o1.id(), "WECHAT"));
            eq(p1.prepayRequestedAt(), null);
            f.time.add(1801);
            jobs.expire();
            eq(f.get(TradeOrder.class, o1.id()).state(), "CLOSING");
            eq(f.get(StockReservation.class, o1.id()).state(), "RESERVED");

            wireRef.set((m, path, h, b) -> new WechatPayWireResponse(404, Map.of(), notExistBody));
            reject("WECHAT_SIGNATURE_INVALID", () -> wx.close(BUYER, p1.id()));
            eq(f.get(TradeOrder.class, o1.id()).state(), "CLOSING");
            eq(f.get(StockReservation.class, o1.id()).state(), "RESERVED");

            wireRef.set((m, path, h, b) -> signedAtClock.apply(404, notExistBody));
            var s1 = wx.sweep();
            eq(s1.get("checked"), 1);
            eq(s1.get("failures"), 0);
            eq(f.get(TradeOrder.class, o1.id()).state(), "CANCELLED");
            eq(f.get(PaymentOrder.class, p1.id()).state(), "CLOSED");
            eq(f.get(StockReservation.class, o1.id()).state(), "RELEASED");
            eq(f.get(InventoryItem.class, offer.id()).available(), 5);
            eq(f.get(InventoryItem.class, offer.id()).reserved(), 0);

            // 2) 已调用 prepare（含外呼超时前已先落库 prepayRequestedAt）：10s (<120s) 在途窗口内遇 404 拒绝关单保库存；
            //    推进 +121s 后遇 502/网络故障仍保库存，收到验签 404 双重确认后安全收口释放库存
            var o2 = f.order(offer.id(), 2);
            var p2 = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o2.id(), "WECHAT"));
            Instant prepayAt = f.time.instant();
            wireRef.set((m, path, h, b) -> {
                throw new BusinessException("WECHAT_RESULT_UNKNOWN");
            });
            reject("WECHAT_RESULT_UNKNOWN", () -> wx.prepare(BUYER, p2.id()));
            eq(f.get(PaymentOrder.class, p2.id()).prepayRequestedAt(), prepayAt);

            pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(o2.id()));
            eq(f.get(TradeOrder.class, o2.id()).state(), "CLOSING");
            f.time.add(10);
            wireRef.set((m, path, h, b) -> signedAtClock.apply(404, notExistBody));
            reject("PAYMENT_RESULT_UNKNOWN", () -> wx.close(BUYER, p2.id()));
            eq(wx.sweep().get("failures"), 1);
            eq(f.get(TradeOrder.class, o2.id()).state(), "CLOSING");
            eq(f.get(PaymentOrder.class, p2.id()).state(), "PENDING");
            eq(f.get(StockReservation.class, o2.id()).state(), "RESERVED");
            eq(f.get(InventoryItem.class, offer.id()).reserved(), 2);

            f.time.add(111);
            wireRef.set((m, path, h, b) -> new WechatPayWireResponse(502, Map.of(), "Bad Gateway"));
            reject("WECHAT_HTTP_502", () -> wx.close(BUYER, p2.id()));
            eq(wx.sweep().get("failures"), 1);
            eq(f.get(TradeOrder.class, o2.id()).state(), "CLOSING");
            eq(f.get(StockReservation.class, o2.id()).state(), "RESERVED");

            wireRef.set((m, path, h, b) -> {
                throw new BusinessException("WECHAT_RESULT_UNKNOWN");
            });
            reject("WECHAT_RESULT_UNKNOWN", () -> wx.close(BUYER, p2.id()));
            eq(f.get(TradeOrder.class, o2.id()).state(), "CLOSING");
            eq(f.get(StockReservation.class, o2.id()).state(), "RESERVED");

            wireRef.set((m, path, h, b) -> signedAtClock.apply(404, notExistBody));
            var s2 = wx.sweep();
            eq(s2.get("checked"), 1);
            eq(s2.get("failures"), 0);
            eq(f.get(TradeOrder.class, o2.id()).state(), "CANCELLED");
            eq(f.get(PaymentOrder.class, p2.id()).state(), "CLOSED");
            eq(f.get(StockReservation.class, o2.id()).state(), "RELEASED");
            eq(f.get(InventoryItem.class, offer.id()).available(), 5);
            eq(f.get(InventoryItem.class, offer.id()).reserved(), 0);

            // 3) 最终一致性护栏：首次查单 404，关单后复查若发现上游实已 SUCCESS，必须转为已付款确认库存而非误取消
            var o3 = f.order(offer.id(), 1);
            var p3 = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o3.id(), "WECHAT"));
            pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(o3.id()));
            var queryCount = new AtomicInteger();
            String outNo3 = f.s.security.hash(p3.id()).substring(0, 32);
            wireRef.set((m, path, h, b) -> {
                if (m.equals("GET") && queryCount.getAndIncrement() == 0)
                    return signedAtClock.apply(404, notExistBody);
                if (m.equals("POST") && path.endsWith("/close"))
                    return signedAtClock.apply(204, "");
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
            var recoveredPaid = wx.close(BUYER, p3.id());
            eq(recoveredPaid.state(), "ACTIVE");
            eq(recoveredPaid.paymentState(), "PAID");
            eq(f.get(PaymentOrder.class, p3.id()).state(), "SUCCEEDED");
            eq(f.get(StockReservation.class, o3.id()).state(), "CONFIRMED");

            // 4) 二次查单分支闭环：404 -> close(204) -> USERPAYING 报 PAYMENT_RESULT_UNKNOWN 保库存；
            //    404 -> close(204) -> CLOSED 校验商户/金额防篡改后正常关闭并释放锁库
            var o4 = f.order(offer.id(), 1);
            var p4 = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o4.id(), "WECHAT"));
            pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(o4.id()));
            String outNo4 = f.s.security.hash(p4.id()).substring(0, 32);

            var qUserPaying = new AtomicInteger();
            wireRef.set((m, path, h, b) -> {
                if (m.equals("GET") && qUserPaying.getAndIncrement() == 0)
                    return signedAtClock.apply(404, notExistBody);
                if (m.equals("POST") && path.endsWith("/close"))
                    return signedAtClock.apply(204, "");
                var upMap = new LinkedHashMap<String, Object>();
                upMap.put("appid", "wx-new");
                upMap.put("mchid", "1900000001");
                upMap.put("out_trade_no", outNo4);
                upMap.put("trade_state", "USERPAYING");
                upMap.put("amount", Map.of("total", p4.amountCents(), "currency", "CNY"));
                return signedAtClock.apply(200, JSON.encode(upMap));
            });
            reject("PAYMENT_RESULT_UNKNOWN", () -> wx.close(BUYER, p4.id()));
            eq(f.get(TradeOrder.class, o4.id()).state(), "CLOSING");
            eq(f.get(PaymentOrder.class, p4.id()).state(), "PENDING");
            eq(f.get(StockReservation.class, o4.id()).state(), "RESERVED");

            var qClosedMismatch = new AtomicInteger();
            wireRef.set((m, path, h, b) -> {
                if (m.equals("GET") && qClosedMismatch.getAndIncrement() == 0)
                    return signedAtClock.apply(404, notExistBody);
                if (m.equals("POST") && path.endsWith("/close"))
                    return signedAtClock.apply(204, "");
                var badClosed = new LinkedHashMap<String, Object>();
                badClosed.put("appid", "wx-new");
                badClosed.put("mchid", "1900000001");
                badClosed.put("out_trade_no", outNo4);
                badClosed.put("trade_state", "CLOSED");
                badClosed.put("amount", Map.of("total", p4.amountCents() + 1, "currency", "CNY"));
                return signedAtClock.apply(200, JSON.encode(badClosed));
            });
            reject("PAYMENT_FACT_MISMATCH", () -> wx.close(BUYER, p4.id()));
            eq(f.get(TradeOrder.class, o4.id()).state(), "CLOSING");
            eq(f.get(StockReservation.class, o4.id()).state(), "RESERVED");

            var qClosedOk = new AtomicInteger();
            wireRef.set((m, path, h, b) -> {
                if (m.equals("GET") && qClosedOk.getAndIncrement() == 0)
                    return signedAtClock.apply(404, notExistBody);
                if (m.equals("POST") && path.endsWith("/close"))
                    return signedAtClock.apply(204, "");
                var okClosed = new LinkedHashMap<String, Object>();
                okClosed.put("appid", "wx-new");
                okClosed.put("mchid", "1900000001");
                okClosed.put("out_trade_no", outNo4);
                okClosed.put("trade_state", "CLOSED");
                okClosed.put("amount", Map.of("total", p4.amountCents(), "currency", "CNY"));
                return signedAtClock.apply(200, JSON.encode(okClosed));
            });
            var closedOrder4 = wx.close(BUYER, p4.id());
            eq(closedOrder4.state(), "CANCELLED");
            eq(f.get(PaymentOrder.class, p4.id()).state(), "CLOSED");
            eq(f.get(StockReservation.class, o4.id()).state(), "RELEASED");
        });
        test("W038_pr56_wechat_refund_rfc3339_offset_time_cross_day_reconcile", f -> {
            wechatUser(f);
            var account = new WechatPayAccountConfig("a_w038", f.merchant.id(), f.merchant.payeeRef(), "DIRECT",
                    "wx-new", "", "1900000001", "", "SERIAL", tmp.resolve("merchant.pem").toString(), "WX_KEY",
                    Map.of("PUB_KEY_ID_TEST", tmp.resolve("provider.pem").toString()),
                    "https://example.invalid/api/wechat/notify/a_w038",
                    "https://example.invalid/api/wechat/notify/a_w038", "TEST-CONTRACT-NOT-REAL-APPROVAL");
            var wireRef = new AtomicReference<WechatV3Gateway.Wire>();
            var gw = new WechatV3Gateway(List.of(account), Map.of("WX_KEY", APIKEY, "WECHAT_APP_ID", "wx-new"), JSON,
                    f.time, (m, path, h, b) -> wireRef.get().send(m, path, h, b));
            var pay = new PaymentCases(f.s, gw, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, gw);
            BiFunction<Integer, String, WechatPayWireResponse> signedAtClock = (status, body) -> {
                String ts = Long.toString(f.time.instant().getEpochSecond());
                String nonce = "nonce-w038";
                String sig = WechatV3Crypto.sign(providerKey.getPrivate(), ts + "\n" + nonce + "\n" + body + "\n");
                return new WechatPayWireResponse(status,
                        Map.of("wechatpay-serial", "PUB_KEY_ID_TEST", "wechatpay-timestamp", ts, "wechatpay-nonce",
                                nonce, "wechatpay-signature", sig),
                        body);
            };

            // 1) WeChat payment success_time with +08:00 RFC3339 offset vs malformed timestamp
            f.time.value = Instant.parse("2026-11-26T12:00:00Z"); // 2026-11-26 20:00:00+08:00
            var offer = f.offer(1, 1, 10);
            var ord = f.order(offer.id(), 2);
            var p = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(ord.id(), "WECHAT"));
            String outTradeNo = f.s.security.hash(p.id()).substring(0, 32);

            wireRef.set((m, path, h, b) -> {
                var bad = new LinkedHashMap<String, Object>();
                bad.put("appid", "wx-new");
                bad.put("mchid", "1900000001");
                bad.put("out_trade_no", outTradeNo);
                bad.put("transaction_id", "WXTX_W038_01");
                bad.put("trade_state", "SUCCESS");
                bad.put("success_time", "2026/11/26 20:00:15");
                bad.put("payer", Map.of("openid", "openid-test"));
                bad.put("amount", Map.of("total", p.amountCents(), "currency", "CNY"));
                return signedAtClock.apply(200, JSON.encode(bad));
            });
            reject("WECHAT_RESPONSE_INVALID", () -> wx.query(BUYER, p.id()));

            wireRef.set((m, path, h, b) -> {
                var paidMap = new LinkedHashMap<String, Object>();
                paidMap.put("appid", "wx-new");
                paidMap.put("mchid", "1900000001");
                paidMap.put("out_trade_no", outTradeNo);
                paidMap.put("transaction_id", "WXTX_W038_01");
                paidMap.put("trade_state", "SUCCESS");
                paidMap.put("success_time", "2026-11-26T20:00:15+08:00");
                paidMap.put("payer", Map.of("openid", "openid-test"));
                paidMap.put("amount", Map.of("total", p.amountCents(), "currency", "CNY"));
                return signedAtClock.apply(200, JSON.encode(paidMap));
            });
            var paidRes = wx.query(BUYER, p.id());
            eq(paidRes.state(), "SUCCEEDED");
            eq(paidRes.paidAt(), Instant.parse("2026-11-26T12:00:15Z"));
            eq(f.get(TradeOrder.class, ord.id()).state(), "ACTIVE");

            // 2) Cross-midnight WeChat refund: refunded 2026-11-26T23:59:10+08:00, confirmed 2026-11-27T00:05:00+08:00
            f.ship(ord, 2);
            var afterCase = f.refund(ord, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(afterCase.id(), true, "同意退1件"));
            var rfReq = f.after.requestRefund(FINANCE, f.key(), new ScalarRequests.AfterSalesId(afterCase.id()));
            String outRefundNo = f.s.security.hash(rfReq.id()).substring(0, 32);

            f.time.value = Instant.parse("2026-11-26T15:58:00Z"); // 2026-11-26 23:58:00+08:00
            wireRef.set((m, path, h, b) -> {
                var proc = new LinkedHashMap<String, Object>();
                proc.put("out_trade_no", outTradeNo);
                proc.put("out_refund_no", outRefundNo);
                proc.put("transaction_id", "WXTX_W038_01");
                proc.put("refund_id", "WXRF_W038_01");
                proc.put("status", "PROCESSING");
                proc.put("success_time", "   ");
                proc.put("amount", Map.of("total", p.amountCents(), "refund", rfReq.amountCents(), "currency", "CNY"));
                return signedAtClock.apply(200, JSON.encode(proc));
            });
            var executing = wx.executeRefund(FINANCE_CHECKER, rfReq.id());
            eq(executing.state(), "EXECUTING");
            eq(executing.authorizedAt(), Instant.parse("2026-11-26T15:58:00Z"));
            eq(executing.confirmedAt(), null);
            eq(executing.providerRefundedAt(), null);

            // Blank/missing success_time on SUCCESS refund must fail-closed with WECHAT_RESPONSE_INVALID
            var missingTimeData = new LinkedHashMap<String, Object>();
            missingTimeData.put("mchid", "1900000001");
            missingTimeData.put("out_trade_no", outTradeNo);
            missingTimeData.put("out_refund_no", outRefundNo);
            missingTimeData.put("transaction_id", "WXTX_W038_01");
            missingTimeData.put("refund_id", "WXRF_W038_01");
            missingTimeData.put("refund_status", "SUCCESS");
            missingTimeData.put("amount", Map.of("total", p.amountCents(), "refund", rfReq.amountCents()));
            String missingTimeBody = envelope("REFUND.SUCCESS", missingTimeData);
            String missingTs = Long.toString(f.time.instant().getEpochSecond());
            String missingSig = WechatV3Crypto.sign(providerKey.getPrivate(),
                    missingTs + "\nnonce-w038-miss\n" + missingTimeBody + "\n");
            reject("WECHAT_RESPONSE_INVALID", () -> wx.notification("a_w038",
                    Map.of("wechatpay-serial", "PUB_KEY_ID_TEST", "wechatpay-timestamp", missingTs, "wechatpay-nonce",
                            "nonce-w038-miss", "wechatpay-signature", missingSig),
                    missingTimeBody));

            // Advance system clock past midnight CST to 2026-11-27T00:05:00+08:00 (2026-11-26T16:05:00Z)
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
            String notifyBody = envelope("REFUND.SUCCESS", refundDoneData);
            String notifyTs = Long.toString(f.time.instant().getEpochSecond());
            String notifySig = WechatV3Crypto.sign(providerKey.getPrivate(),
                    notifyTs + "\nnonce-w038-cb\n" + notifyBody + "\n");
            var notifyHeaders = Map.of("wechatpay-serial", "PUB_KEY_ID_TEST", "wechatpay-timestamp", notifyTs,
                    "wechatpay-nonce", "nonce-w038-cb", "wechatpay-signature", notifySig);
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    f.commands);
            // A second configured merchant trusts the same fixture provider but has a different merchant number.
            var otherAccount = new WechatPayAccountConfig("other", "other-shop", "other-payee", "DIRECT",
                    "wx-new", "", "1900000002", "", "SERIAL", tmp.resolve("merchant.pem").toString(), "WX_KEY",
                    Map.of("PUB_KEY_ID_TEST", tmp.resolve("provider.pem").toString()),
                    "https://example.invalid/api/wechat/notify/other",
                    "https://example.invalid/api/wechat/notify/other",
                    "TEST-CONTRACT-NOT-REAL-APPROVAL");
            var callbackEnv = Map.of("WX_KEY", APIKEY, "WECHAT_APP_ID", "wx-new");
            var both = new WechatV3Gateway(List.of(account, otherAccount), callbackEnv, JSON, f.time, wireRef.get());
            router.enableWechat(new WechatPaymentCases(f.s, pay, f.after, both));
            var callback = new Request("POST", "/api/wechat/notify/a_w038", Map.of(), notifyHeaders, notifyBody,
                    "local");
            var wrongAccount = router.handle(new Request("POST", "/api/wechat/notify/other", Map.of(), notifyHeaders,
                    notifyBody, "local"));
            eq(wrongAccount.status(), 422);
            eq(((Map<?, ?>) JSON.parse(new String(wrongAccount.body(), StandardCharsets.UTF_8))).get("code"),
                    "WECHAT_ACCOUNT_MISMATCH");
            var accepted = router.handle(callback);
            eq(accepted.status(), 204);
            eq(accepted.body().length, 0);
            var done = f.get(RefundOrder.class, rfReq.id());
            var refundedPayment = f.get(PaymentOrder.class, p.id());
            var repeated = router.handle(callback);
            eq(repeated.status(), 204);
            eq(repeated.body().length, 0);
            eq(f.get(RefundOrder.class, rfReq.id()), done);
            eq(f.get(PaymentOrder.class, p.id()), refundedPayment);
            var remaining = new WechatV3Gateway(List.of(otherAccount), callbackEnv, JSON, f.time, wireRef.get());
            router.enableWechat(new WechatPaymentCases(f.s, pay, f.after, remaining));
            var removedAccount = router.handle(callback);
            eq(removedAccount.status(), 503);
            eq(((Map<?, ?>) JSON.parse(new String(removedAccount.body(), StandardCharsets.UTF_8))).get("code"),
                    "WECHAT_ACCOUNT_NOT_CONFIGURED");
            eq(f.get(RefundOrder.class, rfReq.id()), done);
            eq(done.state(), "SUCCEEDED");
            eq(done.authorizedAt(), Instant.parse("2026-11-26T15:58:00Z"));
            eq(done.providerRefundedAt(), Instant.parse("2026-11-26T15:59:10Z"));
            eq(done.confirmedAt(), Instant.parse("2026-11-26T16:05:00Z"));

            Instant nov26Start = OffsetDateTime.parse("2026-11-26T00:00:00+08:00").toInstant();
            Instant nov27Start = OffsetDateTime.parse("2026-11-27T00:00:00+08:00").toInstant();
            Instant nov28Start = OffsetDateTime.parse("2026-11-28T00:00:00+08:00").toInstant();

            var nov26Recon = f.reconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                    f.merchant.id(),
                    "WX-CST-20261126",
                    List.of(
                            new ScalarRequests.StatementRow("WXTX_W038_01", p.amountCents(), 0, "PAYMENT", "WECHAT",
                                    f.merchant.payeeRef(), null, paidRes.paidAt()),
                            new ScalarRequests.StatementRow("WXTX_W038_01", 0, done.amountCents(), "REFUND", "WECHAT",
                                    f.merchant.payeeRef(), "WXRF_W038_01", done.providerRefundedAt())),
                    nov26Start, nov27Start, "WECHAT", f.merchant.payeeRef()));
            eq(nov26Recon.status(), "MATCHED");
            eq(nov26Recon.comparedPayments(), 1);
            eq(nov26Recon.comparedRefunds(), 1);
            yes(nov26Recon.mismatches().isEmpty());

            var nov27Recon = f.reconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                    f.merchant.id(),
                    "WX-CST-20261127",
                    List.of(),
                    nov27Start, nov28Start, "WECHAT", f.merchant.payeeRef()));
            eq(nov27Recon.status(), "MATCHED");
            eq(nov27Recon.comparedPayments(), 0);
            eq(nov27Recon.comparedRefunds(), 0);
            yes(nov27Recon.mismatches().isEmpty());

            // 3) WechatPaySimulator backward-compatible 5-field Refund state reload + new refundedAt population
            Path simStateFile = tmp.resolve("legacy-sim-w038.json");
            try {
                String legacySimJson = "{\"trades\":[{\"outTradeNo\":\"SIM_T1\",\"merchantId\":\"" + f.merchant.id()
                        + "\",\"payeeRef\":\"" + f.merchant.payeeRef()
                        + "\",\"amountCents\":1300,\"payerOpenId\":\"op1\",\"state\":\"SUCCESS\","
                        + "\"transactionId\":\"SIMULATED_TX_LEGACY1\",\"paidAt\":\"2026-11-26T10:00:00Z\","
                        + "\"expiresAt\":\"2026-11-26T11:00:00Z\",\"failedAttempts\":0}],"
                        + "\"refunds\":[{\"outRefundNo\":\"SIM_R1\",\"outTradeNo\":\"SIM_T1\","
                        + "\"refundId\":\"SIMULATED_REFUND_LEGACY1\",\"refundCents\":500,\"status\":\"SUCCESS\"}]}";
                Files.writeString(simStateFile, legacySimJson, StandardCharsets.UTF_8);
                var simPort = new WechatPaySimulator(simStateFile, JSON, f.time);
                var legacyFact = simPort.queryRefund(f.merchant.id(), f.merchant.payeeRef(), "SIM_R1");
                eq(legacyFact.status(), "SUCCESS");
                eq(legacyFact.refundedAt(), null);
                var newFact = simPort.refund(new WechatPayPort.RefundRequest(f.merchant.id(), f.merchant.payeeRef(),
                        "SIM_T1", "SIM_R2", 1300, 800, "SIMULATED_TX_LEGACY1"));
                eq(newFact.status(), "SUCCESS");
                eq(newFact.refundedAt(), f.time.instant());
            } catch (java.io.IOException e) {
                throw new RuntimeException(e);
            } finally {
                try {
                    Files.deleteIfExists(simStateFile);
                } catch (java.io.IOException ignored) {
                }
            }
        });
        test("W039_pr61_wechat_v3_cert_pem_time_expire_plus08_and_notpay_without_amount", f -> {
            wechatUser(f);
            Path certFile = tmp.resolve("provider-x509.pem");
            try {
                String certPem = "Bag Attributes\n  subject=/CN=wechatpay-platform-cert\n"
                        + pem("CERTIFICATE", selfSignedCertDer(providerKey));
                Files.writeString(certFile, certPem, StandardCharsets.UTF_8);
                eq(WechatV3Crypto.publicKey(certPem), providerKey.getPublic());

                var certAccount = new WechatPayAccountConfig("a_cert", f.merchant.id(), f.merchant.payeeRef(),
                        "DIRECT", "wx-new", "", "1900000001", "", "SERIAL", tmp.resolve("merchant.pem").toString(),
                        "WX_KEY", Map.of("PUB_KEY_ID_TEST", certFile.toString()),
                        "https://example.invalid/api/wechat/notify/a_cert",
                        "https://example.invalid/api/wechat/notify/a_cert", "TEST-CONTRACT-NOT-REAL-APPROVAL");
                var wireRef = new AtomicReference<WechatV3Gateway.Wire>();
                var gw = new WechatV3Gateway(List.of(certAccount), Map.of("WX_KEY", APIKEY, "WECHAT_APP_ID", "wx-new"),
                        JSON, f.time, (m, path, h, b) -> wireRef.get().send(m, path, h, b));
                var pay = new PaymentCases(f.s, gw, TransactionalPaymentReservationRepository::new);
                var wx = new WechatPaymentCases(f.s, pay, f.after, gw);

                BiFunction<Integer, String, WechatPayWireResponse> signedAtClock = (status, body) -> {
                    String ts = Long.toString(f.time.instant().getEpochSecond());
                    String nonce = "nonce-w039";
                    String sig = WechatV3Crypto.sign(providerKey.getPrivate(), ts + "\n" + nonce + "\n" + body + "\n");
                    return new WechatPayWireResponse(status,
                            Map.of("wechatpay-serial", "PUB_KEY_ID_TEST", "wechatpay-timestamp", ts,
                                    "wechatpay-nonce", nonce, "wechatpay-signature", sig),
                            body);
                };

                // 1) prepay rejects expiresAt <= now + 60s and formats time_expire with +08:00 RFC3339 offset
                f.time.value = Instant.parse("2026-11-27T08:00:00Z");
                reject("ORDER_NOT_PAYABLE", () -> gw.prepay(new WechatPayPort.PayRequest(
                        f.merchant.id(), f.merchant.payeeRef(), "TRADE_EXP_60", 1000, "openid-test", "临期单",
                        f.time.instant().plusSeconds(60))));
                reject("ORDER_NOT_PAYABLE", () -> gw.prepay(new WechatPayPort.PayRequest(
                        f.merchant.id(), f.merchant.payeeRef(), "TRADE_EXP_30", 1000, "openid-test", "临期单",
                        f.time.instant().plusSeconds(30))));

                var capturedPrepayJson = new String[1];
                wireRef.set((m, path, h, b) -> {
                    capturedPrepayJson[0] = b;
                    return signedAtClock.apply(200, "{\"prepay_id\":\"wx_prepay_plus08\"}");
                });
                gw.prepay(new WechatPayPort.PayRequest(
                        f.merchant.id(), f.merchant.payeeRef(), "TRADE_PLUS08", 1000, "openid-test", "标准单",
                        Instant.parse("2026-11-27T08:30:00.987654321Z")));
                var parsedPrepay = (Map<?, ?>) JSON.parse(capturedPrepayJson[0]);
                eq(parsedPrepay.get("time_expire"), "2026-11-27T16:30:00+08:00");

                // 2) prepare() rejects <60s left before marking prepayRequestedAt
                var offer = f.offer(1, 1, 10);
                var nearOrd = f.order(offer.id(), 1);
                var nearPay = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(nearOrd.id(), "WECHAT"));
                f.time.value = nearOrd.expiresAt().minusSeconds(45);
                reject("ORDER_NOT_PAYABLE", () -> wx.prepare(BUYER, nearPay.id()));
                eq(f.get(PaymentOrder.class, nearPay.id()).prepayRequestedAt(), null);

                // 3) Real WeChat APIv3 NOTPAY & CLOSED queries without amount field succeed in query() and closeVerified()
                f.time.value = Instant.parse("2026-11-27T09:00:00Z");
                var ordClose = f.order(offer.id(), 2);
                var payClose = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(ordClose.id(), "WECHAT"));
                String outNo = f.s.security.hash(payClose.id()).substring(0, 32);

                wireRef.set((m, path, h, b) -> {
                    var notPayNoAmount = new LinkedHashMap<String, Object>();
                    notPayNoAmount.put("appid", "wx-new");
                    notPayNoAmount.put("mchid", "1900000001");
                    notPayNoAmount.put("out_trade_no", outNo);
                    notPayNoAmount.put("trade_state", "NOTPAY");
                    return signedAtClock.apply(200, JSON.encode(notPayNoAmount));
                });
                eq(wx.query(BUYER, payClose.id()).state(), "PENDING");

                // SUCCESS without amount must STILL fail closed with WECHAT_RESPONSE_INVALID
                wireRef.set((m, path, h, b) -> {
                    var badSuccess = new LinkedHashMap<String, Object>();
                    badSuccess.put("appid", "wx-new");
                    badSuccess.put("mchid", "1900000001");
                    badSuccess.put("out_trade_no", outNo);
                    badSuccess.put("transaction_id", "WXTX_BAD_01");
                    badSuccess.put("trade_state", "SUCCESS");
                    badSuccess.put("success_time", "2026-11-27T17:00:05+08:00");
                    badSuccess.put("payer", Map.of("openid", "openid-test"));
                    return signedAtClock.apply(200, JSON.encode(badSuccess));
                });
                reject("WECHAT_RESPONSE_INVALID", () -> wx.query(BUYER, payClose.id()));

                pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(ordClose.id()));
                var closedState = new AtomicBoolean(false);
                wireRef.set((m, path, h, b) -> {
                    if (m.equals("POST") && path.endsWith("/close")) {
                        closedState.set(true);
                        return signedAtClock.apply(204, "");
                    }
                    var qMap = new LinkedHashMap<String, Object>();
                    qMap.put("appid", "wx-new");
                    qMap.put("mchid", "1900000001");
                    qMap.put("out_trade_no", outNo);
                    qMap.put("trade_state", closedState.get() ? "CLOSED" : "NOTPAY");
                    if (closedState.get())
                        qMap.put("amount", Map.of());
                    return signedAtClock.apply(200, JSON.encode(qMap));
                });
                var closedOrder = wx.close(BUYER, payClose.id());
                eq(closedOrder.state(), "CANCELLED");
                eq(f.get(PaymentOrder.class, payClose.id()).state(), "CLOSED");
                eq(f.get(StockReservation.class, ordClose.id()).state(), "RELEASED");
            } catch (Exception e) {
                throw new RuntimeException(e);
            } finally {
                try {
                    Files.deleteIfExists(certFile);
                } catch (java.io.IOException ignored) {
                }
            }
        });
        test("W040_pr61_terminal_abnormal_closed_refund_exit_and_maker_checker_http", f -> {
            wechatUser(f);
            var port = new FakePort();
            var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, port);
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    f.commands);
            router.enableWechat(wx);

            var buyerCred = f.identity.register("w040_buyer_" + UUID.randomUUID().toString().substring(0, 6),
                    "StrongPass#2026!");
            f.db.transact(tx -> {
                var u = tx.get(UserAccount.class, buyerCred.userId());
                tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(), "openid-w040",
                        Set.of(), true), u.version());
                return null;
            });
            Actor w040Buyer = new Actor(buyerCred.userId());
            var finMakerCred = f.identity.register("w040_fin1_" + UUID.randomUUID().toString().substring(0, 6),
                    "StrongPass#2026!");
            var finCheckerCred = f.identity.register("w040_fin2_" + UUID.randomUUID().toString().substring(0, 6),
                    "StrongPass#2026!");
            f.identity.grant(ADMIN, f.key(),
                    new ScalarRequests.RoleChange(finMakerCred.userId(), Set.of("FINANCE")));
            f.identity.grant(ADMIN, f.key(),
                    new ScalarRequests.RoleChange(finCheckerCred.userId(), Set.of("FINANCE")));
            Actor finMaker = new Actor(finMakerCred.userId());
            Actor finChecker = new Actor(finCheckerCred.userId());

            var offer = f.offer(1, 1, 10);
            var quote = f.checkout.preview(w040Buyer, f.key(), new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 2, "")),
                    new Delivery("SHIP", "买方收货人", "13800138000", "上海市浦东新区世纪大道100号")));
            var ord = f.checkout.place(w040Buyer, f.key(), new ScalarRequests.PlaceOrder(quote.id()));
            var p = pay.create(w040Buyer, f.key(), new ScalarRequests.PaymentCreate(ord.id(), "WECHAT"));
            port.fact = new WechatPayPort.PaymentFact(p.merchantId(), p.payeeRef(),
                    f.s.security.hash(p.id()).substring(0, 32), "WXTX_W040_01", "openid-w040",
                    p.amountCents(), "CNY", "SUCCESS", f.time.instant());
            wx.query(w040Buyer, p.id());
            var sh = f.fulfill.ship(SELLER, f.key(), new ScalarRequests.Ship(
                    ord.id(), Map.of(ord.lines().get(0).lineId(), 2), "顺丰", "SF_W040_1", "", null, "SF"));
            f.fulfill.receive(w040Buyer, f.key(),
                    new ScalarRequests.Receive(sh.id(), Map.of(ord.lines().get(0).lineId(), 2)));

            var as = f.after.open(w040Buyer, f.key(), new ScalarRequests.AfterSalesOpen(
                    ord.id(), "REFUND_ONLY", Map.of(ord.lines().get(0).lineId(), 1), false, "包装破损协商退1件",
                    List.of(f.proof(w040Buyer, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "同意退1件"));
            var ref = f.after.requestRefund(finMaker, f.key(), new ScalarRequests.AfterSalesId(as.id()));

            // 1) Network timeout -> UNKNOWN: manual offline resolve MUST be rejected (REFUND_NOT_ABNORMAL)
            var requests = new ArrayList<String>();
            var queryError = new AtomicReference<>("WECHAT_HTTP_502");
            var timeoutRefPort = new FakePort() {
                @Override
                public RefundFact refund(RefundRequest r) {
                    requests.add("send:" + r.outRefundNo());
                    throw new BusinessException("WECHAT_RESULT_UNKNOWN");
                }
                @Override
                public RefundFact queryRefund(String merchant, String payee, String refundNo) {
                    requests.add("query:" + refundNo);
                    throw new BusinessException(queryError.get());
                }
            };
            var wxTimeout = new WechatPaymentCases(f.s, pay, f.after, timeoutRefPort);
            reject("WECHAT_RESULT_UNKNOWN", () -> wxTimeout.executeRefund(finChecker, ref.id()));
            eq(f.get(RefundOrder.class, ref.id()).state(), "UNKNOWN");
            reject("REFUND_NOT_ABNORMAL", () -> wx.resolveAbnormalRefund(
                    finChecker, f.key(), ref.id(), "OFFLINE-PREMATURE", ref.amountCents(), f.time.instant()));

            String originalRefundNo = f.s.security.hash(ref.id()).substring(0, 32);
            eq(wxTimeout.sweep().get("failures"), 1);
            eq(requests, List.of("send:" + originalRefundNo, "query:" + originalRefundNo));
            queryError.set("WECHAT_HTTP_404");
            eq(wxTimeout.sweep().get("failures"), 1);
            eq(requests, List.of("send:" + originalRefundNo, "query:" + originalRefundNo,
                    "query:" + originalRefundNo, "send:" + originalRefundNo));
            eq(f.get(RefundOrder.class, ref.id()).state(), "UNKNOWN");
            eq(f.get(PaymentOrder.class, p.id()).refundedCents(), 0L);

            // 2) WeChat queryRefund returns ABNORMAL -> transitions to ABNORMAL, emits WechatRefundAbnormal, alerts sweep
            port.refund = new WechatPayPort.RefundFact(p.merchantId(), p.payeeRef(),
                    f.s.security.hash(p.id()).substring(0, 32), f.s.security.hash(ref.id()).substring(0, 32),
                    "WXTX_W040_01", "WXREF_ABN_01", p.amountCents(), ref.amountCents(), "CNY", "ABNORMAL");
            var sweepAbn = wx.sweep();
            eq(f.get(RefundOrder.class, ref.id()).state(), "ABNORMAL");
            eq(sweepAbn.get("failures"), 0);
            eq(sweepAbn.get("abnormalRefunds"), 1);
            yes(f.db.readOnly(tx -> tx.query(OutboxEvent.class, Repository.Query.all())).stream()
                    .anyMatch(
                            ev -> "WechatRefundAbnormal".equals(ev.eventType()) && ref.id().equals(ev.aggregateId())));

            // Account deletion & re-executing channel refund are blocked while ABNORMAL
            reject("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                    () -> f.identity.deleteAccount(w040Buyer, f.key(), new ScalarRequests.AccountDelete("DELETE")));
            reject("WECHAT_REFUND_ABNORMAL", () -> wx.executeRefund(finChecker, ref.id()));
            reject("REFUND_CHANNEL_ADAPTER_REQUIRED", () -> f.after.confirmRefund(finChecker, f.key(),
                    new ScalarRequests.RefundConfirm(ref.id(), "MANUAL-DIRECT", ref.amountCents())));

            // 3) HTTP POST /api/wechat/refund-abnormal-resolve enforces permission + Maker-Checker + amount + idempotency
            String resolveBody = JSON.encode(new DedicatedRequests.AbnormalRefundResolution(
                    ref.id(), "  OFFLINE-CMB-20261127-01  ", ref.amountCents(), f.time.instant()));
            eq(router.handle(new Request("POST", "/api/wechat/refund-abnormal-resolve", Map.of(),
                    Map.of("authorization", "Bearer " + buyerCred.token(), "idempotency-key", f.key()),
                    resolveBody, "127.0.0.1")).status(), 403);
            eq(router.handle(new Request("POST", "/api/wechat/refund-abnormal-resolve", Map.of(),
                    Map.of("authorization", "Bearer " + finMakerCred.token(), "idempotency-key", f.key()),
                    resolveBody, "127.0.0.1")).status(), 403);
            var otherStoreUser = f.identity.register("w040_other_store", "StrongPass#2026!");
            var otherOwner = new Actor(otherStoreUser.userId());
            var otherStore = f.merchantCases.apply(otherOwner, f.key(), new ScalarRequests.MerchantApply("Other store",
                    f.proof(otherOwner, "QUALIFICATION").id(), Set.of("GENERAL")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(), new Commands.MerchantReview(otherStore.id(), true,
                    "approved", "other-payee"));
            var otherDenied = router.handle(new Request("POST", "/api/wechat/refund-abnormal-resolve", Map.of(),
                    Map.of("authorization", "Bearer " + otherStoreUser.token(), "idempotency-key", f.key()),
                    resolveBody, "local"));
            eq(otherDenied.status(), 403);
            eq(((Map<?, ?>) JSON.parse(new String(otherDenied.body(), StandardCharsets.UTF_8))).get("code"),
                    "FORBIDDEN");
            String wrongAmtBody = JSON.encode(new DedicatedRequests.AbnormalRefundResolution(
                    ref.id(), "OFFLINE-CMB-20261127-01", ref.amountCents() - 1, f.time.instant()));
            eq(router.handle(new Request("POST", "/api/wechat/refund-abnormal-resolve", Map.of(),
                    Map.of("authorization", "Bearer " + finCheckerCred.token(), "idempotency-key", f.key()),
                    wrongAmtBody, "127.0.0.1")).status(), 422);

            String idemKey = f.key();
            var okRes = router.handle(new Request("POST", "/api/wechat/refund-abnormal-resolve", Map.of(),
                    Map.of("authorization", "Bearer " + finCheckerCred.token(), "idempotency-key", idemKey),
                    resolveBody, "127.0.0.1"));
            eq(okRes.status(), 200);
            var replayRes = router.handle(new Request("POST", "/api/wechat/refund-abnormal-resolve", Map.of(),
                    Map.of("authorization", "Bearer " + finCheckerCred.token(), "idempotency-key", idemKey),
                    resolveBody, "127.0.0.1"));
            eq(replayRes.status(), 200);
            eq(data(okRes), data(replayRes));
            eq(data(okRes).get("id"), ref.id());
            eq(data(okRes).get("providerRefundNo"), "OFFLINE-CMB-20261127-01");
            eq(data(okRes).get("requestedBy"), finMaker.userId());
            eq(data(okRes).get("authorizedBy"), finChecker.userId());
            var conflictRes = router.handle(new Request("POST", "/api/wechat/refund-abnormal-resolve", Map.of(),
                    Map.of("authorization", "Bearer " + finCheckerCred.token(), "idempotency-key", idemKey),
                    wrongAmtBody, "127.0.0.1"));
            eq(conflictRes.status(), 409);

            f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(finChecker.userId(), Set.of()));
            var revoked = router.handle(new Request("POST", "/api/wechat/refund-abnormal-resolve", Map.of(),
                    Map.of("authorization", "Bearer " + finCheckerCred.token(), "idempotency-key", idemKey),
                    resolveBody, "local"));
            eq(revoked.status(), 403);
            eq(((Map<?, ?>) JSON.parse(new String(revoked.body(), StandardCharsets.UTF_8))).get("code"), "FORBIDDEN");

            var resolvedRef = f.get(RefundOrder.class, ref.id());
            eq(resolvedRef.state(), "SUCCEEDED");
            eq(resolvedRef.providerRefundNo(), "OFFLINE-CMB-20261127-01");
            eq(f.get(AfterSalesCase.class, as.id()).state(), "REFUNDED");
            eq(f.get(PaymentOrder.class, p.id()).refundedCents(), ref.amountCents());
            eq(wx.sweep().get("abnormalRefunds"), 0);
            yes(f.db.readOnly(tx -> tx.query(AuditEntry.class, Repository.Query.all())).stream()
                    .anyMatch(ae -> "WechatAbnormalRefundResolvedOffline".equals(ae.command())
                            && ref.id().equals(ae.targetId())));

            // Buyer can now cleanly delete account after all obligations are settled
            f.identity.deleteAccount(w040Buyer, f.key(), new ScalarRequests.AccountDelete("DELETE"));

            // Also verify WeChat CLOSED refund maps to ABNORMAL
            var ord2 = f.order(offer.id(), 1);
            var p2 = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(ord2.id(), "WECHAT"));
            port.fact = fact(f, p2);
            wx.query(BUYER, p2.id());
            var asClosed = f.refund(ord2, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(asClosed.id(), true, "同意退货款"));
            var refClosed = f.after.requestRefund(FINANCE, f.key(), new ScalarRequests.AfterSalesId(asClosed.id()));
            port.refund = new WechatPayPort.RefundFact(p2.merchantId(), p2.payeeRef(),
                    f.s.security.hash(p2.id()).substring(0, 32), f.s.security.hash(refClosed.id()).substring(0, 32),
                    port.fact.transactionId(), "WXREF_CLOSED_01", p2.amountCents(), refClosed.amountCents(), "CNY",
                    "CLOSED");
            eq(wx.executeRefund(FINANCE_CHECKER, refClosed.id()).state(), "ABNORMAL");
            eq(wx.resolveAbnormalRefund(FINANCE_CHECKER, f.key(), refClosed.id(), "OFFLINE-CLOSED-SETTLED-02",
                    refClosed.amountCents(), f.time.instant()).state(), "SUCCEEDED");
        });
        test("W041_pr61_shipping_openid_snapshot_deleted_buyer_40001_refresh_and_payment_ops_guards", f -> {
            // 1) WechatShippingAdapter errcode=40001 force_refresh=true retry + deleted buyer payerOpenId snapshot
            var tokenCalls = new ArrayList<Boolean>();
            var uploadedOpenIds = new ArrayList<String>();
            var uploadCalls = new AtomicInteger();
            var shippingAdapter = new WechatShippingAdapter(true, "wx-app-61", "wx-sec-61", JSON, f.time,
                    (method, url, headers, body) -> {
                        if (url.contains("stable_token")) {
                            var req = (Map<?, ?>) JSON.parse(body);
                            boolean forced = Boolean.TRUE.equals(req.get("force_refresh"));
                            tokenCalls.add(forced);
                            String tok = forced ? "fresh_tok_v2" : "stale_tok_v1";
                            return new GatewayHttpResponse(200,
                                    "{\"access_token\":\"" + tok + "\",\"expires_in\":7200}");
                        }
                        int callNo = uploadCalls.incrementAndGet();
                        if (callNo == 1 && url.contains("stale_tok_v1")) {
                            return new GatewayHttpResponse(200,
                                    "{\"errcode\":40001,\"errmsg\":\"invalid credential\"}");
                        }
                        var req = (Map<?, ?>) JSON.parse(body);
                        var payer = (Map<?, ?>) req.get("payer");
                        uploadedOpenIds.add((String) payer.get("openid"));
                        return new GatewayHttpResponse(200,
                                "{\"errcode\":0,\"errmsg\":\"ok\",\"rid\":\"rid_pr61_ok\"}");
                    });
            var shippingCases = new WechatShippingSyncCases(f.s, shippingAdapter);
            var jobsWithShip = new ReliabilityJobs(f.s, f.pay);
            jobsWithShip.attachWechatShipping(shippingCases);

            var port = new FakePort();
            var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, port);

            var delBuyerCred = f.identity.register("w041_del_" + UUID.randomUUID().toString().substring(0, 6),
                    "StrongPass#2026!");
            f.db.transact(tx -> {
                var u = tx.get(UserAccount.class, delBuyerCred.userId());
                tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(), "openid-survives-delete",
                        Set.of(), true), u.version());
                return null;
            });
            Actor delBuyer = new Actor(delBuyerCred.userId());
            f.makeSelfOperated();
            var pp = f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new ScalarRequests.PickupPointCreate(f.merchant.id(), "直营自提仓", "杭州市萧山区金城路1号", "0571-88889999",
                            "09:00-18:00"));
            var offer = f.offer(1, 1, 20);

            var quote = f.checkout.preview(delBuyer, f.key(), new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 1, "")),
                    new Delivery("PICKUP", "自提买家", "13900139000", null, pp.id(), null, null, null), pp.id(), false));
            var ord = f.checkout.place(delBuyer, f.key(), new ScalarRequests.PlaceOrder(quote.id()));
            var p = pay.create(delBuyer, f.key(), new ScalarRequests.PaymentCreate(ord.id(), "WECHAT"));
            wx.prepare(delBuyer, p.id());
            port.fact = new WechatPayPort.PaymentFact(p.merchantId(), p.payeeRef(),
                    f.s.security.hash(p.id()).substring(0, 32), "WXTX_W041_PICKUP", "openid-survives-delete",
                    p.amountCents(), "CNY", "SUCCESS", f.time.instant());
            wx.query(delBuyer, p.id());

            var pickupShip = f.fulfill.ship(SELLER, f.key(), new ScalarRequests.Ship(
                    ord.id(), Map.of(ord.lines().get(0).lineId(), 1), "", "", "",
                    f.time.instant().plusSeconds(3600), ""));
            String pickupCode = f.fulfill.pickupCode(delBuyer, pickupShip.id());
            f.fulfill.pickup(SELLER, f.key(), new ScalarRequests.Pickup(pickupShip.id(), pickupCode));
            eq(f.get(TradeOrder.class, ord.id()).state(), "COMPLETED");

            // Buyer immediately deletes account BEFORE ReliabilityJobs.dispatch() runs!
            f.identity.deleteAccount(delBuyer, f.key(), new ScalarRequests.AccountDelete("DELETE"));
            eq(f.get(UserAccount.class, delBuyer.userId()).openId(), "");

            jobsWithShip.dispatch();
            var syncBefore = f.get(WechatShippingSync.class, WechatShippingSync.idForShipment(pickupShip.id()));
            eq(syncBefore.state(), "PENDING");
            eq(syncBefore.payerOpenId(), "openid-survives-delete");

            var sweepRes = shippingCases.sweep();
            eq(sweepRes.get("synced"), 1);
            eq(tokenCalls, List.of(false, true));
            eq(uploadedOpenIds, List.of("openid-survives-delete"));
            var syncAfter = f.get(WechatShippingSync.class, syncBefore.id());
            eq(syncAfter.state(), "SYNCED");
            eq(syncAfter.providerTraceId(), "rid_pr61_ok");

            // ApiRouter.sanitize strips payerOpenId from HTTP responses, and SnapshotUpcasters defaults legacy missing field
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, jobsWithShip,
                    f.commands);
            var adminCred = f.identity.register("w041_adm_" + UUID.randomUUID().toString().substring(0, 6),
                    "StrongPass#2026!");
            f.identity.grant(ADMIN, f.key(),
                    new ScalarRequests.RoleChange(adminCred.userId(), Set.of("FINANCE")));
            var queryShipRes = router.handle(new Request("GET", "/api/query",
                    Map.of("view", "wechatShipping", "scope", "platform"),
                    Map.of("authorization", "Bearer " + adminCred.token()), "", "127.0.0.1"));
            eq(queryShipRes.status(), 200);
            String queryShipJson = new String(queryShipRes.body(), StandardCharsets.UTF_8);
            yes(!queryShipJson.contains("openid-survives-delete") && !queryShipJson.contains("\"payerOpenId\""));

            String legacySyncJson = "{\"id\":\"wxship_leg\",\"version\":0,\"buyerUserId\":\"u1\",\"merchantId\":\"m1\","
                    + "\"orderId\":\"o1\",\"shipmentId\":\"s1\",\"paymentId\":\"p1\",\"transactionId\":\"tx1\","
                    + "\"logisticsType\":1,\"expressCompany\":\"SF\",\"trackingNo\":\"SF1\",\"state\":\"PENDING\","
                    + "\"attempts\":0,\"lastError\":\"\",\"providerTraceId\":\"\","
                    + "\"nextAttemptAt\":\"2026-11-27T00:00:00Z\",\"syncedAt\":null,\"updatedAt\":\"2026-11-27T00:00:00Z\"}";
            eq(JSON.decodeSnapshot(legacySyncJson, WechatShippingSync.class).payerOpenId(), "");

            // 2) PaymentCases: trailing-whitespace external ref normalization + verifyBank lower-bound + claimBank WECHAT(CLOSED)->BANK
            f.makeSelfOperated();
            var bOrd1 = f.order(offer.id(), 1);
            var bPay1 = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(bOrd1.id(), "BANK"));
            var bV1 = f.pay.voucher(BUYER, f.key(),
                    new ScalarRequests.VoucherSubmit(bPay1.id(), List.of(f.proof(BUYER, "PAYMENT").id()), "水单1"));
            reject("INVALID_BANK_RECEIVED_TIME", () -> f.pay.verifyBank(FINANCE, f.key(),
                    new ScalarRequests.BankVerify(bV1.id(), true, "BNK-WS-61", bPay1.amountCents(), bPay1.payeeRef(),
                            bOrd1.createdAt().minusSeconds(301))));
            f.pay.verifyBank(FINANCE, f.key(), new ScalarRequests.BankVerify(
                    bV1.id(), true, "  BNK-WS-61  ", bPay1.amountCents(), bPay1.payeeRef(), f.time.instant()));
            eq(f.get(PaymentOrder.class, bPay1.id()).providerTradeNo(), "BNK-WS-61");

            var bOrd2 = f.order(offer.id(), 1);
            reject("UNIQUE_CLAIM_CONFLICT", () -> f.pay.claimBank(FINANCE, f.key(), new ScalarRequests.BankClaim(
                    bOrd2.id(), "BNK-WS-61", bOrd2.totalCents(), bOrd2.payeeRef(), f.time.instant(), "去空格防重")));

            // Buyer starts WECHAT payment, cancels & closes WECHAT, then wires corporate bank -> claimBank converts CLOSED WECHAT to BANK
            wechatUser(f);
            var switchOrd = f.order(offer.id(), 1);
            var switchPay = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(switchOrd.id(), "WECHAT"));
            // While WECHAT is still PENDING, claimBank MUST reject with NOT_BANK_PAYMENT
            reject("NOT_BANK_PAYMENT", () -> pay.claimBank(FINANCE, f.key(), new ScalarRequests.BankClaim(
                    switchOrd.id(), "BNK-SWITCH-01", switchOrd.totalCents(), switchOrd.payeeRef(), f.time.instant(),
                    "在途微信禁切对公")));
            pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(switchOrd.id()));
            port.fact = new WechatPayPort.PaymentFact(switchPay.merchantId(), switchPay.payeeRef(),
                    f.s.security.hash(switchPay.id()).substring(0, 32), null, null, -1L, "", "NOTPAY", null);
            wx.close(BUYER, switchPay.id());
            eq(f.get(PaymentOrder.class, switchPay.id()).state(), "CLOSED");
            eq(f.get(TradeOrder.class, switchOrd.id()).state(), "CANCELLED");

            var switchedBankPay = pay.claimBank(FINANCE, f.key(), new ScalarRequests.BankClaim(
                    switchOrd.id(), "  BNK-SWITCH-01  ", switchOrd.totalCents(), switchOrd.payeeRef(),
                    f.time.instant(), "微信关单后企业电汇认领"));
            eq(switchedBankPay.channel(), "BANK");
            eq(switchedBankPay.state(), "SUCCEEDED");
            eq(switchedBankPay.providerTradeNo(), "BNK-SWITCH-01");
            eq(f.get(TradeOrder.class, switchOrd.id()).state(), "PAYMENT_EXCEPTION");
            var switchLateRef = f.after.resolveLatePayment(FINANCE, f.key(),
                    new ScalarRequests.LatePaymentRefund(switchOrd.id(), "电汇迟到款原路退回"));
            eq(f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                    new ScalarRequests.RefundConfirm(switchLateRef.id(), "BNK-SWITCH-REF-01",
                            switchLateRef.amountCents(),
                            f.time.instant()))
                    .state(), "SUCCEEDED");

            // 3) ReliabilityJobs.expire() releases stock for buyer-cancelled (CLOSING) unvouchered BANK order after expiresAt
            var cancelBankOrd = f.order(offer.id(), 2);
            var cancelBankPay = f.pay.create(BUYER, f.key(),
                    new ScalarRequests.PaymentCreate(cancelBankOrd.id(), "BANK"));
            f.pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(cancelBankOrd.id()));
            eq(f.get(TradeOrder.class, cancelBankOrd.id()).state(), "CLOSING");
            eq(f.get(StockReservation.class, cancelBankOrd.id()).state(), "RESERVED");
            f.time.value = f.get(TradeOrder.class, cancelBankOrd.id()).expiresAt().plusSeconds(1);
            jobsWithShip.expire();
            eq(f.get(TradeOrder.class, cancelBankOrd.id()).state(), "CANCELLED");
            eq(f.get(PaymentOrder.class, cancelBankPay.id()).state(), "CLOSED");
            eq(f.get(StockReservation.class, cancelBankOrd.id()).state(), "RELEASED");
            eq(f.get(InventoryItem.class, offer.id()).reserved(), 0);
            eq(f.get(InventoryItem.class, offer.id()).available(), 18);

            // 4) EvidenceCases.upload cleans up orphan .bin if transaction fails; ApiRouter cross-IP login failure limiter
            Path blobDir;
            try {
                blobDir = Files.createTempDirectory("w041-blobs");
            } catch (java.io.IOException e) {
                throw new RuntimeException(e);
            }
            try {
                var realBlobs = new LocalBlobStore(blobDir);
                var failOnceUow = new UnitOfWork() {
                    @Override
                    public <T> T readOnly(Function<ReadRepository, T> work) {
                        return f.db.readOnly(work);
                    }
                    @Override
                    public <T> T transact(Function<Repository, T> work) {
                        return f.db.transact(tx -> {
                            T result = work.apply(tx);
                            if (result instanceof Evidence evidence) {
                                eq(Files.isRegularFile(blobDir.resolve(evidence.storageKey())), true);
                                throw new IllegalStateException("SIMULATED_COMMIT_FAILURE");
                            }
                            return result;
                        });
                    }
                };
                var failingEvidenceCases = new EvidenceCases(
                        new CaseSupport(failOnceUow, JSON, f.s.security, f.time, f.s.settings), realBlobs);
                try {
                    failingEvidenceCases.upload(BUYER, f.key(),
                            new ScalarRequests.EvidenceUpload("image/png", PNG, "PAYMENT"));
                    throw new AssertionError("Expected upload commit failure");
                } catch (IllegalStateException expected) {
                    eq(expected.getMessage(), "SIMULATED_COMMIT_FAILURE");
                }
                try (var stream = Files.list(blobDir)) {
                    eq(stream.count(), 0L);
                } catch (java.io.IOException e) {
                    throw new RuntimeException(e);
                }
            } finally {
                deleteTree(blobDir);
            }

            // Cross-IP per-account login failure SlidingFailureBucket: 25 valid logins pass, 20 wrong passwords from 20 IPs -> 21st 429
            String targetLogin = "w041_target_" + UUID.randomUUID().toString().substring(0, 6);
            f.identity.register(targetLogin, "CorrectHorse#2026!");
            String okLoginBody = JSON.encode(new DedicatedRequests.Credentials(targetLogin, "CorrectHorse#2026!"));
            for (int i = 1; i <= 25; i++) {
                eq(router.handle(new Request("POST", "/api/auth/login", Map.of(), Map.of(), okLoginBody,
                        "10.20.0." + i)).status(), 200);
            }
            String badLoginBody = JSON
                    .encode(new DedicatedRequests.Credentials("  " + targetLogin.toUpperCase(Locale.ROOT) + " ",
                            "WrongPassword#999"));
            for (int i = 1; i <= 20; i++) {
                eq(router.handle(new Request("POST", "/api/auth/login", Map.of(), Map.of(), badLoginBody,
                        "10.30.0." + i)).status(), 401);
            }
            eq(router.handle(new Request("POST", "/api/auth/login", Map.of(), Map.of(), okLoginBody,
                    "10.30.0.250")).status(), 429);
        });
        test("W042_pr63_partial_ship_plus_return_refund_keeps_all_delivered_false", f -> {
            wechatUser(f);
            var uploadedPayloads = new ArrayList<Map<?, ?>>();
            var shippingAdapter = new WechatShippingAdapter(true, "wx-app-63", "wx-sec-63", JSON, f.time,
                    (method, url, headers, body) -> {
                        if (url.contains("stable_token")) {
                            return new GatewayHttpResponse(200,
                                    "{\"access_token\":\"tok_pr63\",\"expires_in\":7200}");
                        }
                        uploadedPayloads.add((Map<?, ?>) JSON.parse(body));
                        return new GatewayHttpResponse(200,
                                "{\"errcode\":0,\"errmsg\":\"ok\",\"rid\":\"rid_pr63_ok\"}");
                    });
            var shippingCases = new WechatShippingSyncCases(f.s, shippingAdapter);
            var jobsWithShip = new ReliabilityJobs(f.s, f.pay);
            jobsWithShip.attachWechatShipping(shippingCases);

            var port = new FakePort();
            var pay = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wx = new WechatPaymentCases(f.s, pay, f.after, port);

            var offer = f.offer(1, 1, 30);
            var ord = f.order(offer.id(), 10);
            String lineId = ord.lines().get(0).lineId();
            var p = pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(ord.id(), "WECHAT"));
            wx.prepare(BUYER, p.id());
            port.fact = new WechatPayPort.PaymentFact(p.merchantId(), p.payeeRef(),
                    f.s.security.hash(p.id()).substring(0, 32), "WXTX_W042_01", "openid-test",
                    p.amountCents(), "CNY", "SUCCESS", f.time.instant());
            wx.query(BUYER, p.id());

            // Partial ship 5 of 10, buyer receives 5 and completes RETURN_REFUND for 5 -> 5 unshipped units remain!
            var ship1 = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(ord.id(), Map.of(lineId, 5), "顺丰", "SF-W042-1", "", null, "SF"));
            f.fulfill.receive(BUYER, f.key(), new ScalarRequests.Receive(ship1.id(), Map.of(lineId, 5)));
            var afEv = f.proof(BUYER, "AFTERSALES");
            var retCase = f.after.open(BUYER, f.key(),
                    new ScalarRequests.AfterSalesOpen(ord.id(), "RETURN_REFUND", Map.of(lineId, 5), false, "退回已收5件",
                            List.of(afEv.id())));
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(retCase.id(), true, "同意退货"));
            f.after.returnGoods(BUYER, f.key(), new ScalarRequests.ReturnGoods(retCase.id(), "顺丰", "SF-RET-W042"));
            f.after.inspect(SELLER, f.key(), new ScalarRequests.ReturnInspect(retCase.id(), "验货入库"));
            var rfRet = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(retCase.id()));
            port.refund = new WechatPayPort.RefundFact(p.merchantId(), p.payeeRef(),
                    f.s.security.hash(p.id()).substring(0, 32), f.s.security.hash(rfRet.id()).substring(0, 32),
                    "WXTX_W042_01", "WXREF_W042_RET", p.amountCents(), rfRet.amountCents(), "CNY", "SUCCESS");
            wx.executeRefund(FINANCE_CHECKER, rfRet.id());
            eq(f.get(RefundOrder.class, rfRet.id()).state(), "SUCCEEDED");

            var ordAfterRet = f.get(TradeOrder.class, ord.id());
            eq(ordAfterRet.shipped().get(lineId), 5);
            eq(ordAfterRet.refundBudget().paidQty().get(lineId), 5);
            eq(ordAfterRet.refundBudget().unshippedRefundedQty().getOrDefault(lineId, 0), 0);

            jobsWithShip.dispatch();
            eq(shippingCases.sweep().get("synced"), 1);
            eq(uploadedPayloads.size(), 1);
            eq(uploadedPayloads.get(0).get("is_all_delivered"), false);
            eq(((Number) uploadedPayloads.get(0).get("delivery_mode")).intValue(), 2);

            // Refund 2 unshipped units via REFUND_ONLY + ship remaining 3 units -> 8 shipped + 2 unshippedRefunded == 10
            var unshipCase = f.after.open(BUYER, f.key(),
                    new ScalarRequests.AfterSalesOpen(ord.id(), "REFUND_ONLY", Map.of(lineId, 2), false, "未发2件仅退款",
                            List.of(afEv.id())));
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(unshipCase.id(), true, "同意未发退款"));
            var rfUnship = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(unshipCase.id()));
            port.refund = new WechatPayPort.RefundFact(p.merchantId(), p.payeeRef(),
                    f.s.security.hash(p.id()).substring(0, 32), f.s.security.hash(rfUnship.id()).substring(0, 32),
                    "WXTX_W042_01", "WXREF_W042_UNSHIP", p.amountCents(), rfUnship.amountCents(), "CNY", "SUCCESS");
            wx.executeRefund(FINANCE_CHECKER, rfUnship.id());
            eq(f.get(RefundOrder.class, rfUnship.id()).state(), "SUCCEEDED");

            f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(ord.id(), Map.of(lineId, 3), "顺丰", "SF-W042-2", "", null, "SF"));
            jobsWithShip.dispatch();
            eq(shippingCases.sweep().get("synced"), 1);
            eq(uploadedPayloads.size(), 2);
            eq(uploadedPayloads.get(1).get("is_all_delivered"), true);
            eq(((Number) uploadedPayloads.get(1).get("delivery_mode")).intValue(), 2);
        });
        for (Path p : Files.list(tmp).toList())
            Files.delete(p);
        Files.delete(tmp);
        System.out.println("RESULT passed=" + passed + " failed=" + failed);
        if (failed > 0)
            throw new AssertionError(failures.toString());
    }
}
