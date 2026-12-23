package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.OTHER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.payment.NativePrepayResponseDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentReferenceRequestDTO;
import com.yifulu.market.api.dto.payment.SimulatedPaymentRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatPaySimulator;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.config.WechatPayAccountConfig;
import com.yifulu.market.infrastructure.gateway.dto.WechatPayWireResponse;
import com.yifulu.market.infrastructure.gateway.wechat.WechatV3Crypto;
import com.yifulu.market.infrastructure.gateway.wechat.WechatV3Gateway;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.types.BusinessException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * Track P1-A：微信 APIv3 Native QR 预下单契约、无 openId 账密买家预下单/核销与模拟器闭环验证。
 */
class WechatNativePayTest {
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

    private static Path[] writePemFiles(Path dir) throws Exception {
        Path merchantPem = dir.resolve("merchant.pem");
        Path providerPem = dir.resolve("provider.pem");
        Files.writeString(merchantPem, pem("PRIVATE KEY", merchantKey.getPrivate().getEncoded()));
        Files.writeString(providerPem, pem("PUBLIC KEY", providerKey.getPublic().getEncoded()));
        return new Path[]{merchantPem, providerPem};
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

    private static WechatPayAccountConfig accountConfig(
            String key, String merchantId, String payeeRef, String mode, Path merchantPem, Path providerPem) {
        return new WechatPayAccountConfig(
                key, merchantId, payeeRef, mode, "wx-app-pc", "wx-sp-app", "1900000001",
                "PARTNER".equals(mode) ? "1900000002" : "", "SERIAL", merchantPem.toString(), "WX_KEY",
                Map.of("PUB_KEY_ID_TEST", providerPem.toString()),
                "https://example.invalid/api/wechat/notify/" + key,
                "https://example.invalid/api/wechat/notify/" + key,
                "TEST-CONTRACT-NOT-REAL-APPROVAL");
    }

    @Test
    void wechatV3GatewayDirectAndPartnerNativePrepayOmitsPayerAndParsesCodeUrl(@TempDir Path dir) throws Exception {
        Path[] pems = writePemFiles(dir);
        Map<String, String> env = Map.of("WECHAT_APP_ID", "wx-app-pc", "WX_KEY", API_KEY);

        // 1. DIRECT mode -> POST /v3/pay/transactions/native
        AtomicReference<String> directMethod = new AtomicReference<>();
        AtomicReference<String> directPath = new AtomicReference<>();
        AtomicReference<String> directBody = new AtomicReference<>();
        String directRespBody = JSON.encode(Map.of("code_url", "weixin://wxpay/bizpayurl?pr=DIRECT_CODE_01"));
        var directGw = new WechatV3Gateway(
                List.of(accountConfig("acc-direct", "m1", "payee-1", "DIRECT", pems[0], pems[1])),
                env,
                JSON,
                FIXED_CLOCK,
                (method, path, headers, body) -> {
                    directMethod.set(method);
                    directPath.set(path);
                    directBody.set(body);
                    return new WechatPayWireResponse(200,
                            signedHeaders(FIXED_CLOCK.instant(), "n-direct", directRespBody), directRespBody);
                });

        Instant expiresAt = FIXED_CLOCK.instant().plus(Duration.ofMinutes(15));
        WechatPayPort.NativePrepay directPrepay = directGw.prepayNative(new WechatPayPort.NativePayRequest(
                "m1", "payee-1", "NATIVE_DIRECT_01", 25800L, "聚方好货清仓/批发交易", expiresAt));

        assertEquals("POST", directMethod.get());
        assertEquals("/v3/pay/transactions/native", directPath.get());
        assertEquals("weixin://wxpay/bizpayurl?pr=DIRECT_CODE_01", directPrepay.codeUrl());
        assertEquals("NATIVE_DIRECT_01", directPrepay.outTradeNo());

        @SuppressWarnings("unchecked")
        Map<String, Object> directPayload = (Map<String, Object>) JSON.parse(directBody.get());
        assertEquals("wx-app-pc", directPayload.get("appid"));
        assertEquals("1900000001", directPayload.get("mchid"));
        assertEquals("NATIVE_DIRECT_01", directPayload.get("out_trade_no"));
        assertEquals("https://example.invalid/api/wechat/notify/acc-direct", directPayload.get("notify_url"));
        assertEquals("聚方好货清仓/批发交易", directPayload.get("description"));
        assertNotNull(directPayload.get("time_expire"));
        assertTrue(directPayload.get("time_expire").toString().endsWith("+08:00"));
        @SuppressWarnings("unchecked")
        Map<String, Object> directAmount = (Map<String, Object>) directPayload.get("amount");
        assertEquals(25800L, ((Number) directAmount.get("total")).longValue());
        assertEquals("CNY", directAmount.get("currency"));
        assertFalse(directPayload.containsKey("payer"), "Native prepay must NEVER include payer");
        assertFalse(directPayload.containsKey("openid"), "Native prepay must NEVER include openid");

        // 2. PARTNER mode -> POST /v3/pay/partner/transactions/native
        AtomicReference<String> partnerPath = new AtomicReference<>();
        AtomicReference<String> partnerBody = new AtomicReference<>();
        String partnerRespBody = JSON.encode(Map.of("code_url", "weixin://wxpay/bizpayurl?pr=PARTNER_CODE_02"));
        var partnerGw = new WechatV3Gateway(
                List.of(accountConfig("acc-partner", "m2", "payee-2", "PARTNER", pems[0], pems[1])),
                env,
                JSON,
                FIXED_CLOCK,
                (method, path, headers, body) -> {
                    partnerPath.set(path);
                    partnerBody.set(body);
                    return new WechatPayWireResponse(200,
                            signedHeaders(FIXED_CLOCK.instant(), "n-partner", partnerRespBody), partnerRespBody);
                });

        WechatPayPort.NativePrepay partnerPrepay = partnerGw.prepayNative(new WechatPayPort.NativePayRequest(
                "m2", "payee-2", "NATIVE_PARTNER_02", 9900L, "聚方好货清仓/批发交易", expiresAt));

        assertEquals("/v3/pay/partner/transactions/native", partnerPath.get());
        assertEquals("weixin://wxpay/bizpayurl?pr=PARTNER_CODE_02", partnerPrepay.codeUrl());
        assertEquals("NATIVE_PARTNER_02", partnerPrepay.outTradeNo());

        @SuppressWarnings("unchecked")
        Map<String, Object> partnerPayload = (Map<String, Object>) JSON.parse(partnerBody.get());
        assertEquals("wx-sp-app", partnerPayload.get("sp_appid"));
        assertEquals("1900000001", partnerPayload.get("sp_mchid"));
        assertEquals("wx-app-pc", partnerPayload.get("sub_appid"));
        assertEquals("1900000002", partnerPayload.get("sub_mchid"));
        assertFalse(partnerPayload.containsKey("payer"), "Partner native prepay must NEVER include payer");
        assertFalse(partnerPayload.containsKey("sub_openid"), "Partner native prepay must NEVER include sub_openid");

        // 3. Blank code_url rejected with WECHAT_RESPONSE_INVALID
        String blankRespBody = JSON.encode(Map.of("code_url", "   "));
        var badGw = new WechatV3Gateway(
                List.of(accountConfig("acc-bad", "m3", "payee-3", "DIRECT", pems[0], pems[1])),
                env,
                JSON,
                FIXED_CLOCK,
                (method, path, headers, body) -> new WechatPayWireResponse(200,
                        signedHeaders(FIXED_CLOCK.instant(), "n-bad", blankRespBody), blankRespBody));
        assertBizError("WECHAT_RESPONSE_INVALID", () -> badGw.prepayNative(new WechatPayPort.NativePayRequest(
                "m3", "payee-3", "NATIVE_BAD_03", 1000L, "desc", expiresAt)));
    }

    @Test
    void prepareNativeAllowsPasswordBuyerWithoutOpenIdAndEnforcesSecurityGuards() {
        try (var f = new MarketTestWorld()) {
            var livePort = new RecordingLiveNativePort();
            var payCases = new PaymentCases(f.s, livePort, TransactionalPaymentReservationRepository::new);
            var wxCases = new WechatPaymentCases(f.s, payCases, f.after, livePort);
            var offer = f.offer(1, 1, 10);

            // Password-registered PC buyer (BUYER has NO openId): JSAPI prepare fails, Native prepare succeeds!
            var order = f.order(offer.id(), 1);
            var wxPay = payCases.create(BUYER, f.key(), new PaymentCreateRequestDTO(order.id(), "WECHAT"));
            assertBizError("WECHAT_LOGIN_REQUIRED", () -> wxCases.prepare(BUYER, wxPay.id()));

            NativePrepayResponseDTO nativeRes = wxCases.prepareNative(BUYER, wxPay.id());
            assertEquals("weixin://wxpay/bizpayurl?pr=LIVE_" + nativeRes.outTradeNo(), nativeRes.codeUrl());
            assertFalse(nativeRes.simulated());
            assertEquals(order.expiresAt(), nativeRes.expiresAt());
            assertNotNull(livePort.lastNativeRequest);
            assertEquals(wxPay.amountCents(), livePort.lastNativeRequest.amountCents());

            PaymentOrder marked = f.get(PaymentOrder.class, wxPay.id());
            assertNotNull(marked.prepayRequestedAt());
            assertEquals("", marked.payerOpenId());

            // Wrong buyer rejected with NOT_FOUND
            assertBizError("NOT_FOUND", () -> wxCases.prepareNative(OTHER, wxPay.id()));

            // Non-WECHAT (BANK) payment rejected with NOT_WECHAT_PAYMENT
            f.makeSelfOperated();
            var bankOrder = f.order(offer.id(), 1);
            var bankPay = payCases.create(BUYER, f.key(), new PaymentCreateRequestDTO(bankOrder.id(), "BANK"));
            assertBizError("NOT_WECHAT_PAYMENT", () -> wxCases.prepareNative(BUYER, bankPay.id()));

            // Scanner payment callback with real openId confirms order & snapshots payerOpenId; blank openId still rejected!
            assertBizError("PAYMENT_PAYER_MISMATCH", () -> wxCases.applyPayment(new WechatPayPort.PaymentFact(
                    wxPay.merchantId(), wxPay.payeeRef(), nativeRes.outTradeNo(),
                    "WX_NATIVE_TX_BLANK", "", wxPay.amountCents(), "CNY", "SUCCESS", f.time.instant())));

            PaymentOrder paid = wxCases.applyPayment(new WechatPayPort.PaymentFact(
                    wxPay.merchantId(), wxPay.payeeRef(), nativeRes.outTradeNo(),
                    "WX_NATIVE_TX_001", "oRealPcScanner001", wxPay.amountCents(), "CNY", "SUCCESS",
                    f.time.instant()));
            assertEquals("SUCCEEDED", paid.state());
            assertEquals("oRealPcScanner001", paid.payerOpenId());
            TradeOrder paidOrder = f.get(TradeOrder.class, order.id());
            assertEquals("ACTIVE", paidOrder.state());
            assertEquals("PAID", paidOrder.paymentState());

            // Payee suspended rejected with WECHAT_PAY_NOT_CONFIGURED without calling prepayNative
            var suspendedOrder = f.order(offer.id(), 1);
            var suspendedPay = payCases.create(BUYER, f.key(),
                    new PaymentCreateRequestDTO(suspendedOrder.id(), "WECHAT"));
            livePort.lastNativeRequest = null;
            livePort.payeeSuspended = true;
            assertBizError("WECHAT_PAY_NOT_CONFIGURED", () -> wxCases.prepareNative(BUYER, suspendedPay.id()));
            assertNull(livePort.lastNativeRequest);
            livePort.payeeSuspended = false;

            // Expired order rejected with ORDER_EXPIRED
            var expOrder = f.order(offer.id(), 1);
            var expPay = payCases.create(BUYER, f.key(), new PaymentCreateRequestDTO(expOrder.id(), "WECHAT"));
            f.time.value = expOrder.expiresAt().plusSeconds(5);
            assertBizError("ORDER_EXPIRED", () -> wxCases.prepareNative(BUYER, expPay.id()));
        }
    }

    @Test
    void simulatorNativePrepayPersistsTradeAndCompletesSimulatorPayRoundtrip(@TempDir Path dir) {
        try (var f = new MarketTestWorld()) {
            Path simFile = dir.resolve("wechat-pay-simulator.json");
            var simulator = new WechatPaySimulator(simFile, f.json, f.clock);
            var payCases = new PaymentCases(f.s, simulator, TransactionalPaymentReservationRepository::new);
            var wxCases = new WechatPaymentCases(f.s, payCases, f.after, simulator);
            var offer = f.offer(1, 1, 10);

            var order = f.order(offer.id(), 2);
            var payment = payCases.create(BUYER, f.key(), new PaymentCreateRequestDTO(order.id(), "WECHAT"));

            NativePrepayResponseDTO first = wxCases.prepareNative(BUYER, payment.id());
            assertTrue(first.simulated());
            assertEquals("weixin://wxpay/bizpayurl?pr=SIM_" + first.outTradeNo(), first.codeUrl());
            assertEquals(order.expiresAt(), first.expiresAt());

            // Idempotent re-invocation returns identical deterministic codeUrl
            NativePrepayResponseDTO second = wxCases.prepareNative(BUYER, payment.id());
            assertEquals(first.codeUrl(), second.codeUrl());

            // Persisted trade survives simulator reload before payment
            var reloaded = new WechatPaySimulator(simFile, f.json, f.clock);
            assertEquals("NOTPAY", reloaded.query(payment.merchantId(), payment.payeeRef(), first.outTradeNo())
                    .tradeState());

            // Simulate payment success -> query & confirm local PaymentOrder + TradeOrder
            PaymentOrder confirmed = wxCases.simulate(BUYER, payment.id(), "SUCCESS");
            assertEquals("SUCCEEDED", confirmed.state());
            assertTrue(confirmed.providerTradeNo().startsWith(WechatPaySimulator.PREFIX));
            assertFalse(confirmed.payerOpenId().isBlank());
            TradeOrder confirmedOrder = f.get(TradeOrder.class, order.id());
            assertEquals("ACTIVE", confirmedOrder.state());
            assertEquals("PAID", confirmedOrder.paymentState());
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void httpEndpointNativePrepayEnforcesAuthOwnershipAndCompletesSimulatorRoundtrip(@TempDir Path dir) {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 10);
            var buyerSession = f.identity.register("pc_native_http_1", "StrongPass#1234");
            var otherSession = f.identity.register("pc_native_http_2", "StrongPass#1234");
            Actor buyerActor = new Actor(buyerSession.userId());

            var unconfiguredApi = MockMvcApiDriver.of(f);
            var unconfiguredRes = unconfiguredApi.send("POST", "/api/wechat/native-prepay", Map.of(),
                    Map.of("authorization", "Bearer " + buyerSession.token()),
                    JSON.encode(new PaymentReferenceRequestDTO("pay_missing")), "127.0.0.1");
            assertEquals(503, unconfiguredRes.status());
            Map<String, Object> unconfiguredBody = (Map<String, Object>) JSON.parse(unconfiguredRes.bodyText());
            assertEquals("WECHAT_PAY_NOT_CONFIGURED", unconfiguredBody.get("code"));

            var sim = f.wechatSimulator(dir.resolve("http-native-sim.json"));
            var api = MockMvcApiDriver.builder(f).withWechat(sim.wx()).build();
            var quote = f.checkout.preview(buyerActor, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")),
                            MarketTestWorld.delivery("SHIP")));
            var order = f.checkout.place(buyerActor, f.key(), Commands.PlaceOrder.fromQuote(quote));
            var payment = sim.pay().create(buyerActor, f.key(), new PaymentCreateRequestDTO(order.id(), "WECHAT"));
            String payload = JSON.encode(new PaymentReferenceRequestDTO(payment.id()));

            // Unauthenticated -> 401
            var anonRes = api.send("POST", "/api/wechat/native-prepay", Map.of(), Map.of(), payload, "127.0.0.1");
            assertEquals(401, anonRes.status());

            // Non-owner -> 404
            var otherRes = api.send("POST", "/api/wechat/native-prepay", Map.of(),
                    Map.of("authorization", "Bearer " + otherSession.token()), payload, "127.0.0.1");
            assertEquals(404, otherRes.status());

            // Password-registered buyer without openId -> 200 with NativePrepayResponseDTO envelope
            var prepayRes = api.send("POST", "/api/wechat/native-prepay", Map.of(),
                    Map.of("authorization", "Bearer " + buyerSession.token()), payload, "127.0.0.1");
            assertEquals(200, prepayRes.status(), prepayRes.bodyText());
            Map<String, Object> prepayEnvelope = (Map<String, Object>) JSON.parse(prepayRes.bodyText());
            Map<String, Object> prepayData = (Map<String, Object>) prepayEnvelope.get("data");
            assertNotNull(prepayData);
            String outTradeNo = String.valueOf(prepayData.get("outTradeNo"));
            assertFalse(outTradeNo.isBlank());
            assertEquals("weixin://wxpay/bizpayurl?pr=SIM_" + outTradeNo, prepayData.get("codeUrl"));
            assertEquals(Boolean.TRUE, prepayData.get("simulated"));
            assertNotNull(prepayData.get("expiresAt"));

            // Simulator pay & query endpoint confirmation
            var simPayRes = api.send("POST", "/api/wechat/simulator/pay", Map.of(),
                    Map.of("authorization", "Bearer " + buyerSession.token()),
                    JSON.encode(new SimulatedPaymentRequestDTO(payment.id(), "SUCCESS")), "127.0.0.1");
            assertEquals(200, simPayRes.status(), simPayRes.bodyText());

            var queryRes = api.send("POST", "/api/wechat/query", Map.of(),
                    Map.of("authorization", "Bearer " + buyerSession.token()), payload, "127.0.0.1");
            assertEquals(200, queryRes.status(), queryRes.bodyText());
            Map<String, Object> queryData = (Map<String, Object>) ((Map<String, Object>) JSON
                    .parse(queryRes.bodyText())).get("data");
            assertEquals("SUCCEEDED", queryData.get("state"));
        }
    }

    @Test
    void queryShortCircuitsForSettledAndClosedPaymentsAndSweepReconcilesNativePaymentEndToEnd() {
        try (var f = new MarketTestWorld()) {
            var livePort = new RecordingLiveNativePort();
            var payCases = new PaymentCases(f.s, livePort, TransactionalPaymentReservationRepository::new);
            var wxCases = new WechatPaymentCases(f.s, payCases, f.after, livePort);
            var offer = f.offer(1, 1, 10);

            // 1. Native prepay leaves payerOpenId blank; WechatCompensationJob.sweep() reconciles it end-to-end
            var nativeOrder = f.order(offer.id(), 1);
            var nativePay = payCases.create(BUYER, f.key(), new PaymentCreateRequestDTO(nativeOrder.id(), "WECHAT"));
            NativePrepayResponseDTO nativePrepay = wxCases.prepareNative(BUYER, nativePay.id());
            assertEquals("", f.get(PaymentOrder.class, nativePay.id()).payerOpenId());

            livePort.nextFact = new WechatPayPort.PaymentFact(
                    nativePay.merchantId(),
                    nativePay.payeeRef(),
                    nativePrepay.outTradeNo(),
                    "WX_NATIVE_SWEEP_001",
                    "oNativeSweepScanner01",
                    nativePay.amountCents(),
                    "CNY",
                    "SUCCESS",
                    f.time.instant());
            livePort.queryCalls.set(0);

            Map<String, Integer> sweepResult = wxCases.sweep();
            assertEquals(1, sweepResult.get("checked"));
            assertEquals(0, sweepResult.get("failures"));
            assertEquals(1, livePort.queryCalls.get());

            PaymentOrder sweptPay = f.get(PaymentOrder.class, nativePay.id());
            assertEquals("SUCCEEDED", sweptPay.state());
            assertEquals("WX_NATIVE_SWEEP_001", sweptPay.providerTradeNo());
            assertEquals("oNativeSweepScanner01", sweptPay.payerOpenId());
            TradeOrder sweptOrder = f.get(TradeOrder.class, nativeOrder.id());
            assertEquals("ACTIVE", sweptOrder.state());
            assertEquals("PAID", sweptOrder.paymentState());

            // 2. query() on already SUCCEEDED payment short-circuits locally without calling port.query(...)
            livePort.queryCalls.set(0);
            PaymentOrder queriedSucceeded = wxCases.query(BUYER, nativePay.id());
            assertEquals("SUCCEEDED", queriedSucceeded.state());
            assertEquals("WX_NATIVE_SWEEP_001", queriedSucceeded.providerTradeNo());
            assertEquals(0, livePort.queryCalls.get(),
                    "query() must short-circuit SUCCEEDED payments without outbound port.query()");

            // 3. query() on already CLOSED payment also short-circuits locally without calling port.query(...)
            var closingOrder = f.order(offer.id(), 1);
            var closingPay = payCases.create(BUYER, f.key(), new PaymentCreateRequestDTO(closingOrder.id(), "WECHAT"));
            livePort.nextFact = null;
            f.pay.cancel(BUYER, f.key(), new OrderIdRequestDTO(closingOrder.id()));
            TradeOrder closedOrder = wxCases.close(BUYER, closingPay.id());
            assertEquals("CANCELLED", closedOrder.state());
            assertTrue(f.get(PaymentOrder.class, closingPay.id()).isClosed());

            livePort.queryCalls.set(0);
            PaymentOrder queriedClosed = wxCases.query(BUYER, closingPay.id());
            assertEquals("CLOSED", queriedClosed.state());
            assertEquals(0, livePort.queryCalls.get(),
                    "query() must short-circuit CLOSED payments without outbound port.query()");
        }
    }

    private static final class RecordingLiveNativePort implements WechatPayPort {
        NativePayRequest lastNativeRequest;
        final AtomicInteger queryCalls = new AtomicInteger();
        final Set<String> closedOutTradeNos = ConcurrentHashMap.newKeySet();
        volatile PaymentFact nextFact;
        volatile boolean payeeSuspended;

        @Override
        public boolean configured(String merchantId, String payeeRef) {
            return true;
        }

        @Override
        public boolean payeeSuspended(String merchantId, String payeeRef) {
            return payeeSuspended;
        }

        @Override
        public Prepay prepay(PayRequest request) {
            return new Prepay("1", "n", "prepay_id=p", "RSA", "sig");
        }

        @Override
        public NativePrepay prepayNative(NativePayRequest request) {
            this.lastNativeRequest = request;
            return new NativePrepay("weixin://wxpay/bizpayurl?pr=LIVE_" + request.outTradeNo(), request.outTradeNo());
        }

        @Override
        public PaymentFact query(String merchantId, String payeeRef, String outTradeNo) {
            queryCalls.incrementAndGet();
            if (closedOutTradeNos.contains(outTradeNo)) {
                return new PaymentFact(merchantId, payeeRef, outTradeNo, null, null, -1L, "CNY", "CLOSED", null);
            }
            PaymentFact configuredFact = nextFact;
            if (configuredFact != null && outTradeNo.equals(configuredFact.outTradeNo())) {
                return configuredFact;
            }
            return new PaymentFact(merchantId, payeeRef, outTradeNo, null, null, -1L, "CNY", "NOTPAY", null);
        }

        @Override
        public void close(String merchantId, String payeeRef, String outTradeNo) {
            closedOutTradeNos.add(outTradeNo);
        }

        @Override
        public RefundFact refund(RefundRequest request) {
            throw new UnsupportedOperationException();
        }

        @Override
        public RefundFact queryRefund(String merchantId, String payeeRef, String outRefundNo) {
            throw new UnsupportedOperationException();
        }

        @Override
        public Notification notification(String accountKey, Map<String, String> headers, String rawBody) {
            throw new UnsupportedOperationException();
        }
    }
}
