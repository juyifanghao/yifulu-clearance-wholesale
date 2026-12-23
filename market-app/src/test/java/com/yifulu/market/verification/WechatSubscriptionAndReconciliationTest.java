package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.ADMIN;
import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE;
import static com.yifulu.market.verification.MarketTestWorld.OTHER;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.operations.HealthResponseDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.api.dto.payment.StatementRowRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.shared.DefaultEventJournal;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.operations.adapter.port.WechatSubscriptionNotifyPort;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.adapter.port.wechat.ConfigurableWechatSubscriptionNotifier;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatAccessTokenManager;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter;
import com.yifulu.market.infrastructure.gateway.dto.GatewayHttpResponse;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.trigger.http.PublicCatalogController;
import com.yifulu.market.types.BusinessException;
import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Track P1-C 契约与行为验证：
 * <ol>
 *   <li>微信订阅消息真实 HTTP 网关（{@code stable_token} 缓存与 40001/42001 刷新重试、43101 拒收非致命降级、
 *       缺凭据/占位模板 fail-closed 跳过、沙箱模拟器隔离、{@code /api/health} 模板清单暴露且绝不泄露密钥）；</li>
 *   <li>平台级跨商家对账（{@code merchantId=""} 在账期账本与历史汇总模式下聚合多商家收退款、
 *       纯商家主体越权被拒、非法非空 {@code merchantId} 仍返回 {@code NOT_FOUND}）。</li>
 * </ol>
 */
class WechatSubscriptionAndReconciliationTest {

    private static final String REAL_APP_ID = "wx_live_app_p1c";
    private static final String REAL_APP_SECRET = "super_secret_do_not_leak_987654";

    @Test
    void liveWechatGatewaySendsWithCachedTokenSanitizesFieldsAndExposesTemplatesOnHealth() {
        var clock = new MarketTestWorld.Time(Instant.parse("2026-12-16T02:00:00Z"));
        var codec = new StrictJacksonJsonCodec();
        var logRecorder = new RecordingDiagnosticLog();
        var wireCalls = new ArrayList<WireCall>();

        ConfigurableWechatSubscriptionNotifier.Wire wire = (url, body) -> {
            wireCalls.add(new WireCall(url, body));
            if (url.startsWith("https://api.weixin.qq.com/cgi-bin/stable_token")) {
                return "{\"access_token\":\"tok_live_cached_1\",\"expires_in\":7200}";
            }
            if (url.startsWith("https://api.weixin.qq.com/cgi-bin/message/subscribe/send")) {
                return "{\"errcode\":0,\"errmsg\":\"ok\"}";
            }
            throw new IOException("UNEXPECTED_URL");
        };

        var notifier = ConfigurableWechatSubscriptionNotifier.fromEnvironment(
                Map.of(
                        "WECHAT_SUBSCRIBE_NOTIFY_ENABLED", "true",
                        "WECHAT_APP_ID", REAL_APP_ID,
                        "WECHAT_APP_SECRET", REAL_APP_SECRET,
                        "WECHAT_TPL_QUOTATION_ISSUED", "tmpl_real_quote_01",
                        "WECHAT_TPL_SHIPMENT_CREATED", "tmpl_real_ship_02",
                        "WECHAT_TPL_PICKUP_PREPARED", "tmpl_real_pickup_03",
                        "WECHAT_TPL_AFTERSALES_RESULT", "tmpl_real_after_04"),
                true,
                codec,
                clock,
                logRecorder,
                wire);

        assertTrue(notifier.gatewayEnabled());
        assertFalse(notifier.simulatorEnabled());
        assertEquals(
                Map.of(
                        "QUOTATION_ISSUED", "tmpl_real_quote_01",
                        "SHIPMENT_CREATED", "tmpl_real_ship_02",
                        "PICKUP_PREPARED", "tmpl_real_pickup_03",
                        "AFTERSALES_RESULT", "tmpl_real_after_04"),
                notifier.activeTemplateIds());

        // 1) 首条消息：调用 stable_token + subscribe/send，并严格裁剪 thing(<=20) 与 character_string(<=32)
        var quoteResult = notifier.notifyEvent(
                "usr_buyer_1",
                "openid_buyer_001",
                "QUOTATION_ISSUED",
                "Quotation",
                "quo#2026/001!超长字符应该被过滤并且截断到32位以内_0123456789ABCDEF",
                Map.of(
                        "lotId", "lot_1",
                        "title", "超长二十个汉字清仓特惠整批货品名称必须截断保留前二十字",
                        "goodsTotalCents", "18850"));
        assertTrue(quoteResult.dispatched());
        assertEquals("GATEWAY_DELIVERED", quoteResult.status());
        assertEquals("QUOTATION_ISSUED", quoteResult.templateKey());
        assertEquals("tmpl_real_quote_01", quoteResult.templateId());

        // 2) 第二条消息：复用缓存 token，不再重复调用 stable_token
        var shipResult = notifier.notifyEvent(
                "usr_buyer_1",
                "openid_buyer_001",
                "SHIPMENT_CREATED",
                "Shipment",
                "shp_99",
                Map.of(
                        "orderId", "ord_20261216_01",
                        "carrier", "顺丰速运物流有限责任公司超长承运商名称截断测试",
                        "trackingNo", "SF 100-200#300/400",
                        "note", "已发出\n请注意\t查收"));
        assertTrue(shipResult.dispatched());
        assertEquals("GATEWAY_DELIVERED", shipResult.status());

        assertEquals(3, wireCalls.size(), "1 token call + 2 send calls (token cached)");
        assertEquals("https://api.weixin.qq.com/cgi-bin/stable_token", wireCalls.get(0).url());
        @SuppressWarnings("unchecked")
        var tokenReq = (Map<String, Object>) codec.parse(wireCalls.get(0).body());
        assertEquals("client_credential", tokenReq.get("grant_type"));
        assertEquals(REAL_APP_ID, tokenReq.get("appid"));
        assertEquals(REAL_APP_SECRET, tokenReq.get("secret"));
        assertEquals(false, tokenReq.get("force_refresh"));

        assertEquals(
                "https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=tok_live_cached_1",
                wireCalls.get(1).url());
        @SuppressWarnings("unchecked")
        var quotePayload = (Map<String, Object>) codec.parse(wireCalls.get(1).body());
        assertEquals("openid_buyer_001", quotePayload.get("touser"));
        assertEquals("tmpl_real_quote_01", quotePayload.get("template_id"));
        assertEquals("pages/quotes/index", quotePayload.get("page"));
        @SuppressWarnings("unchecked")
        var quoteData = (Map<String, Map<String, String>>) quotePayload.get("data");
        assertTrue(quoteData.get("thing1").get("value").length() <= 20);
        assertTrue(quoteData.get("thing2").get("value").length() <= 20);
        assertTrue(quoteData.get("character_string1").get("value").length() <= 32);
        assertTrue(quoteData.get("character_string1").get("value").matches("^[A-Za-z0-9_.:/-]+$"));

        assertEquals(
                "https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=tok_live_cached_1",
                wireCalls.get(2).url());
        @SuppressWarnings("unchecked")
        var shipPayload = (Map<String, Object>) codec.parse(wireCalls.get(2).body());
        assertEquals("pages/order/index?id=ord_20261216_01", shipPayload.get("page"));
        @SuppressWarnings("unchecked")
        var shipData = (Map<String, Map<String, String>>) shipPayload.get("data");
        assertTrue(shipData.get("thing1").get("value").length() <= 20);
        assertFalse(shipData.get("thing2").get("value").contains("\n"));
        assertEquals("SF100-200300/400", shipData.get("character_string2").get("value"));

        // 3) 诊断日志绝不泄露 secret 或 access_token
        assertFalse(logRecorder.containsSecret(REAL_APP_SECRET));
        assertFalse(logRecorder.containsSecret("tok_live_cached_1"));

        // 4) /api/health 正确暴露公开模板 ID（不含任何密钥）
        try (var f = new MarketTestWorld()) {
            var controller = new PublicCatalogController(
                    f.s, f.identity, f.evidenceCases, f.query,
                    Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty());
            controller.setWechatSubscriptionNotifier(notifier);
            var healthResp = controller.health(new MockHttpServletRequest());
            assertEquals(200, healthResp.getStatusCode().value());
            HealthResponseDTO dto = healthResp.getBody();
            assertNotNull(dto);
            assertEquals(notifier.activeTemplateIds(), dto.wechatSubscribeTemplates());
            String encodedHealth = codec.encode(dto);
            assertFalse(encodedHealth.contains(REAL_APP_SECRET));
            assertFalse(encodedHealth.contains("tok_live_cached_1"));
        }
    }

    @Test
    void liveGatewayRefreshesTokenOnceOn40001And42001AndFailsClosedWithoutInfiniteLoop() {
        var clock = new MarketTestWorld.Time(Instant.parse("2026-12-16T03:00:00Z"));
        var codec = new StrictJacksonJsonCodec();
        var tokenCounter = new AtomicInteger();
        var sendAttempts = new ArrayList<String>();
        var forceFlags = new ArrayList<Boolean>();

        ConfigurableWechatSubscriptionNotifier.Wire wire40001 = (url, body) -> {
            if (url.startsWith("https://api.weixin.qq.com/cgi-bin/stable_token")) {
                @SuppressWarnings("unchecked")
                var req = (Map<String, Object>) codec.parse(body);
                forceFlags.add(Boolean.TRUE.equals(req.get("force_refresh")));
                int seq = tokenCounter.incrementAndGet();
                return "{\"access_token\":\"tok_seq_" + seq + "\",\"expires_in\":7200}";
            }
            sendAttempts.add(url);
            if (url.endsWith("tok_seq_1")) {
                return "{\"errcode\":40001,\"errmsg\":\"invalid credential\"}";
            }
            return "{\"errcode\":0,\"errmsg\":\"ok\"}";
        };

        var notifier = ConfigurableWechatSubscriptionNotifier.fromEnvironment(
                Map.of(
                        "WECHAT_SUBSCRIBE_NOTIFY_ENABLED", "true",
                        "WECHAT_APP_ID", REAL_APP_ID,
                        "WECHAT_APP_SECRET", REAL_APP_SECRET,
                        "WECHAT_TPL_PICKUP_PREPARED", "tmpl_real_pickup_03"),
                true,
                codec,
                clock,
                DiagnosticLogPort.NOOP,
                wire40001);

        var retried = notifier.notifyEvent(
                "usr_buyer_1", "openid_buyer_001", "PICKUP_PREPARED", "Shipment", "shp_1",
                Map.of("orderId", "ord_1"));
        assertTrue(retried.dispatched());
        assertEquals("GATEWAY_DELIVERED", retried.status());
        assertEquals(List.of(false, true), forceFlags);
        assertEquals(2, sendAttempts.size());
        assertTrue(sendAttempts.get(0).endsWith("tok_seq_1"));
        assertTrue(sendAttempts.get(1).endsWith("tok_seq_2"));

        // 即使持续返回 42001，也只强制刷新重试一次，绝不无限循环
        var alwaysExpiredCalls = new AtomicInteger();
        var alwaysExpiredNotifier = ConfigurableWechatSubscriptionNotifier.fromEnvironment(
                Map.of(
                        "WECHAT_SUBSCRIBE_NOTIFY_ENABLED", "true",
                        "WECHAT_APP_ID", REAL_APP_ID,
                        "WECHAT_APP_SECRET", REAL_APP_SECRET,
                        "WECHAT_TPL_AFTERSALES_RESULT", "tmpl_real_after_04"),
                true,
                codec,
                clock,
                DiagnosticLogPort.NOOP,
                (url, body) -> {
                    alwaysExpiredCalls.incrementAndGet();
                    if (url.startsWith("https://api.weixin.qq.com/cgi-bin/stable_token")) {
                        return "{\"access_token\":\"tok_still_bad_" + alwaysExpiredCalls.get()
                                + "\",\"expires_in\":7200}";
                    }
                    return "{\"errcode\":42001,\"errmsg\":\"access_token expired\"}";
                });
        var exhausted = alwaysExpiredNotifier.notifyEvent(
                "usr_buyer_1", "openid_buyer_001", "AFTERSALES_APPROVED", "AfterSalesCase", "afs_1",
                Map.of("orderId", "ord_1"));
        assertFalse(exhausted.dispatched());
        assertEquals("GATEWAY_ERROR_42001", exhausted.status());
        assertEquals(4, alwaysExpiredCalls.get(), "2 token fetches + 2 subscribe/send attempts");
    }

    @Test
    void sharedTokenManagerDeduplicatesTokenFetchAcrossShippingAndSubscriptionUnderConcurrency() throws Exception {
        var clock = new MarketTestWorld.Time(Instant.parse("2026-12-23T06:00:00Z"));
        var codec = new StrictJacksonJsonCodec();
        var sharedTokenManager = new WechatAccessTokenManager(clock);
        var tokenCalls = new AtomicInteger();
        var releaseToken = new java.util.concurrent.CountDownLatch(1);
        var firstArrived = new java.util.concurrent.CountDownLatch(1);

        var shipping = new WechatShippingAdapter(
                true, REAL_APP_ID, REAL_APP_SECRET, codec, clock, sharedTokenManager,
                (method, url, headers, body) -> {
                    if (url.contains("stable_token")) {
                        tokenCalls.incrementAndGet();
                        firstArrived.countDown();
                        try {
                            assertTrue(releaseToken.await(5, java.util.concurrent.TimeUnit.SECONDS));
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                            throw new AssertionError(e);
                        }
                        return new GatewayHttpResponse(200,
                                "{\"access_token\":\"tok_cross_shared\",\"expires_in\":7200}");
                    }
                    assertTrue(url.endsWith("tok_cross_shared"));
                    return new GatewayHttpResponse(200, "{\"errcode\":0,\"errmsg\":\"ok\",\"rid\":\"rid_s\"}");
                });

        var notifier = ConfigurableWechatSubscriptionNotifier.fromEnvironment(
                Map.of(
                        "WECHAT_SUBSCRIBE_NOTIFY_ENABLED", "true",
                        "WECHAT_APP_ID", REAL_APP_ID,
                        "WECHAT_APP_SECRET", REAL_APP_SECRET,
                        "WECHAT_TPL_SHIPMENT_CREATED", "tmpl_real_ship_02"),
                true,
                codec,
                clock,
                DiagnosticLogPort.NOOP,
                sharedTokenManager,
                (url, body) -> {
                    if (url.contains("stable_token")) {
                        tokenCalls.incrementAndGet();
                        firstArrived.countDown();
                        try {
                            assertTrue(releaseToken.await(5, java.util.concurrent.TimeUnit.SECONDS));
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                            throw new AssertionError(e);
                        }
                        return "{\"access_token\":\"tok_cross_shared\",\"expires_in\":7200}";
                    }
                    assertTrue(url.endsWith("tok_cross_shared"));
                    return "{\"errcode\":0,\"errmsg\":\"ok\"}";
                });

        var startGate = new java.util.concurrent.CountDownLatch(1);
        var pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            var f1 = pool.submit(() -> {
                startGate.await();
                return shipping.upload(new WechatShippingPort.UploadCommand(
                        "ord_1", "shp_1", "wx_tx_1", "openid_buyer_001",
                        1, "SF", "SF1001", "清仓商品", "138****8000", true, clock.instant()));
            });
            var f2 = pool.submit(() -> {
                startGate.await();
                return notifier.notifyEvent(
                        "usr_buyer_1", "openid_buyer_001", "SHIPMENT_CREATED", "Shipment", "shp_1",
                        Map.of("orderId", "ord_1"));
            });
            startGate.countDown();
            assertTrue(firstArrived.await(5, java.util.concurrent.TimeUnit.SECONDS));
            Thread.sleep(60);
            releaseToken.countDown();

            assertTrue(f1.get(5, java.util.concurrent.TimeUnit.SECONDS).accepted());
            assertTrue(f2.get(5, java.util.concurrent.TimeUnit.SECONDS).dispatched());
            assertEquals(1, tokenCalls.get(),
                    "Concurrent shipping + subscription calls sharing WechatAccessTokenManager must fetch token once");
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void aftersalesResultNotificationPrioritizesAftersalesTargetIdOverOrderIdInTargetPage() {
        var clock = new MarketTestWorld.Time(Instant.parse("2026-12-16T03:30:00Z"));
        var codec = new StrictJacksonJsonCodec();
        var wireCalls = new ArrayList<WireCall>();

        ConfigurableWechatSubscriptionNotifier.Wire wire = (url, body) -> {
            wireCalls.add(new WireCall(url, body));
            if (url.startsWith("https://api.weixin.qq.com/cgi-bin/stable_token")) {
                return "{\"access_token\":\"tok_aftersales_page\",\"expires_in\":7200}";
            }
            return "{\"errcode\":0,\"errmsg\":\"ok\"}";
        };

        var notifier = ConfigurableWechatSubscriptionNotifier.fromEnvironment(
                Map.of(
                        "WECHAT_SUBSCRIBE_NOTIFY_ENABLED", "true",
                        "WECHAT_APP_ID", REAL_APP_ID,
                        "WECHAT_APP_SECRET", REAL_APP_SECRET,
                        "WECHAT_TPL_AFTERSALES_RESULT", "tmpl_real_after_04"),
                true,
                codec,
                clock,
                DiagnosticLogPort.NOOP,
                wire);

        var withBothIds = notifier.notifyEvent(
                "usr_buyer_1",
                "openid_buyer_001",
                "AFTERSALES_RESULT",
                "AfterSalesCase",
                "as_1",
                Map.of("orderId", "ord_1", "outcome", "APPROVED", "note", "同意退款"));
        assertTrue(withBothIds.dispatched());

        var withOrderIdOnly = notifier.notifyEvent(
                "usr_buyer_1",
                "openid_buyer_001",
                "AFTERSALES_RESULT",
                "AfterSalesCase",
                "",
                Map.of("orderId", "ord_1", "outcome", "APPROVED", "note", "同意退款"));
        assertTrue(withOrderIdOnly.dispatched());

        assertEquals(3, wireCalls.size());
        @SuppressWarnings("unchecked")
        var primaryPayload = (Map<String, Object>) codec.parse(wireCalls.get(1).body());
        assertEquals("pages/aftersales/index?id=as_1", primaryPayload.get("page"));

        @SuppressWarnings("unchecked")
        var fallbackPayload = (Map<String, Object>) codec.parse(wireCalls.get(2).body());
        assertEquals("pages/aftersales/index?orderId=ord_1", fallbackPayload.get("page"));
    }

    @Test
    void liveGatewayHandles43101DeclineMissingCredentialsPlaceholderTemplatesExceptionsAndSimulatorIntact() {
        var clock = new MarketTestWorld.Time(Instant.parse("2026-12-16T04:00:00Z"));
        var codec = new StrictJacksonJsonCodec();
        var logRecorder = new RecordingDiagnosticLog();

        // 1) 43101 用户拒收/无订阅配额 -> 非致命 REJECTED_USER_DECLINED
        var declinedNotifier = ConfigurableWechatSubscriptionNotifier.fromEnvironment(
                Map.of(
                        "WECHAT_SUBSCRIBE_NOTIFY_ENABLED", "true",
                        "WECHAT_APP_ID", REAL_APP_ID,
                        "WECHAT_APP_SECRET", REAL_APP_SECRET,
                        "WECHAT_TPL_QUOTATION_ISSUED", "tmpl_real_quote_01"),
                true,
                codec,
                clock,
                logRecorder,
                (url, body) -> url.contains("stable_token")
                        ? "{\"access_token\":\"tok_declined\",\"expires_in\":7200}"
                        : "{\"errcode\":43101,\"errmsg\":\"user refuse to accept the msg\"}");
        var declined = declinedNotifier.notifyEvent(
                "usr_buyer_1", "openid_buyer_001", "QUOTATION_ISSUED", "Quotation", "quo_1", Map.of());
        assertFalse(declined.dispatched());
        assertEquals("REJECTED_USER_DECLINED", declined.status());

        // 2) 缺失 WECHAT_APP_ID 或 WECHAT_APP_SECRET -> fail-closed 不发 HTTP 请求也不抛出异常
        var wireInvocations = new AtomicInteger();
        var missingCredsNotifier = ConfigurableWechatSubscriptionNotifier.fromEnvironment(
                Map.of(
                        "WECHAT_SUBSCRIBE_NOTIFY_ENABLED", "true",
                        "WECHAT_APP_ID", REAL_APP_ID,
                        "WECHAT_TPL_QUOTATION_ISSUED", "tmpl_real_quote_01"),
                true,
                codec,
                clock,
                logRecorder,
                (url, body) -> {
                    wireInvocations.incrementAndGet();
                    return "{}";
                });
        var missingCreds = missingCredsNotifier.notifyEvent(
                "usr_buyer_1", "openid_buyer_001", "QUOTATION_ISSUED", "Quotation", "quo_1", Map.of());
        assertFalse(missingCreds.dispatched());
        assertEquals("SKIPPED_WECHAT_CREDENTIALS_MISSING", missingCreds.status());
        assertEquals(0, wireInvocations.get());

        // 3) 真实模式下占位符模板 (tpl_demo_*) 与未配置模板被跳过且不暴露在 activeTemplateIds()
        var placeholderNotifier = ConfigurableWechatSubscriptionNotifier.fromEnvironment(
                Map.of(
                        "WECHAT_SUBSCRIBE_NOTIFY_ENABLED", "true",
                        "WECHAT_APP_ID", REAL_APP_ID,
                        "WECHAT_APP_SECRET", REAL_APP_SECRET,
                        "WECHAT_TPL_QUOTATION_ISSUED", "tpl_demo_quote_01",
                        "WECHAT_TPL_SHIPMENT_CREATED", "tpl_shipment_created",
                        "WECHAT_TPL_PICKUP_PREPARED", "tmpl_real_pickup_03"),
                true,
                codec,
                clock,
                logRecorder,
                (url, body) -> {
                    wireInvocations.incrementAndGet();
                    return "{}";
                });
        assertEquals(Map.of("PICKUP_PREPARED", "tmpl_real_pickup_03"), placeholderNotifier.activeTemplateIds());
        var skippedDemo = placeholderNotifier.notifyEvent(
                "usr_buyer_1", "openid_buyer_001", "QUOTATION_ISSUED", "Quotation", "quo_1", Map.of());
        assertFalse(skippedDemo.dispatched());
        assertEquals("SKIPPED_TEMPLATE_NOT_CONFIGURED", skippedDemo.status());
        var skippedDefault = placeholderNotifier.notifyEvent(
                "usr_buyer_1", "openid_buyer_001", "SHIPMENT_CREATED", "Shipment", "shp_1", Map.of());
        assertFalse(skippedDefault.dispatched());
        assertEquals("SKIPPED_TEMPLATE_NOT_CONFIGURED", skippedDefault.status());
        var skippedUnconfigured = placeholderNotifier.notifyEvent(
                "usr_buyer_1", "openid_buyer_001", "AFTERSALES_CLOSED", "AfterSalesCase", "afs_1", Map.of());
        assertFalse(skippedUnconfigured.dispatched());
        assertEquals("SKIPPED_TEMPLATE_NOT_CONFIGURED", skippedUnconfigured.status());
        assertEquals(0, wireInvocations.get());

        // 4) 网络超时 / HTTP 异常受控降级，绝不抛出且绝不泄露凭据
        var errorNotifier = ConfigurableWechatSubscriptionNotifier.fromEnvironment(
                Map.of(
                        "WECHAT_SUBSCRIBE_NOTIFY_ENABLED", "true",
                        "WECHAT_APP_ID", REAL_APP_ID,
                        "WECHAT_APP_SECRET", REAL_APP_SECRET,
                        "WECHAT_TPL_QUOTATION_ISSUED", "tmpl_real_quote_01"),
                true,
                codec,
                clock,
                logRecorder,
                (url, body) -> {
                    throw new IOException("HTTP_502");
                });
        var errorRes = errorNotifier.notifyEvent(
                "usr_buyer_1", "openid_buyer_001", "QUOTATION_ISSUED", "Quotation", "quo_1", Map.of());
        assertFalse(errorRes.dispatched());
        assertEquals("GATEWAY_ERROR_HTTP_502", errorRes.status());
        assertFalse(logRecorder.containsSecret(REAL_APP_SECRET));

        // 5) 沙箱模拟器模式保持完整可用，且 LIVE_MODE=true 下依然严格禁止启动模拟器
        assertThrows(IllegalArgumentException.class, () -> ConfigurableWechatSubscriptionNotifier.fromEnvironment(
                Map.of("WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED", "true"), true, clock));
        var simulator = ConfigurableWechatSubscriptionNotifier.simulator(clock);
        assertEquals(4, simulator.activeTemplateIds().size());
        var simDelivered = simulator.notifyEvent(
                "usr_buyer_1", "openid_sim_1", "QUOTATION_ISSUED", "Quotation", "quo_sim", Map.of());
        assertTrue(simDelivered.dispatched());
        assertEquals("SIMULATED_DELIVERED", simDelivered.status());
        var simNoOpenId = simulator.notifyEvent(
                "usr_buyer_1", "", "QUOTATION_ISSUED", "Quotation", "quo_sim", Map.of());
        assertFalse(simNoOpenId.dispatched());
        assertEquals("SKIPPED_NO_OPENID", simNoOpenId.status());
    }

    @Test
    void platformLevelReconciliationAggregatesMultiMerchantPaymentsAndRefundsAndEnforcesAccessAndValidation() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String financeToken = issueToken(f, FINANCE);
            String sellerToken = issueToken(f, SELLER);

            Instant periodStart = f.time.instant();
            Instant periodEnd = periodStart.plusSeconds(7200);

            // 商家 A：自营/默认商家，产生 1 笔支付与 1 笔退款
            var offerA = f.offer(1, 1, 20);
            var orderA = f.order(offerA.id(), 2);
            var payA = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(orderA.id(), "TEST"));
            var paidA = f.pay.testConfirm(FINANCE, f.key(),
                    new TestPaymentRequestDTO(payA.id(), payA.amountCents(), payA.payeeRef(), "PLAT-PAY-A-01"));

            f.time.add(600);
            var afA = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    orderA.id(), "REFUND_ONLY", Map.of(orderA.lines().get(0).lineId(), 1), false, "少发退款",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(afA.id(), true, "同意退款"));
            var reqRefundA = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(afA.id()));
            var refundA = f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(reqRefundA.id(), "PLAT-REF-A-01", reqRefundA.amountCents()));

            // 商家 B：第二独立商家（独立 payeeRef），产生 1 笔支付与 1 笔退款
            var sellerBLogin = f.identity.register("seller_b_recon", "SellerB#12345");
            var sellerB = new Actor(sellerBLogin.userId());
            var merchantB = f.merchantCases.apply(sellerB, f.key(), new MerchantApplyRequestDTO(
                    "华南第二清仓商户", f.proof(sellerB, "QUALIFICATION").id(), Set.of("GENERAL")));
            merchantB = f.merchantCases.reviewMerchant(REVIEWER, f.key(), new Commands.MerchantReview(
                    merchantB.id(), true, "审核通过", "payee-b-002"));
            var offerB = f.listings.wholesale(sellerB, f.key(), new Commands.WholesaleCreate(
                    merchantB.id(), "spu-b", "sku-b", "商家B商品", "GENERAL", "件",
                    1, 1, List.of(new WholesaleOffer.Tier(1, 3500)), "",
                    Set.of(DeliveryMethod.SHIP), 0, "蓝色", List.of(f.proof(sellerB, "PRODUCT").id()), 30));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(offerB.id(), offerB.version(), true, "上架通过"));
            var orderB = f.order(offerB.id(), 3);
            var payB = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(orderB.id(), "TEST"));
            var paidB = f.pay.testConfirm(FINANCE, f.key(),
                    new TestPaymentRequestDTO(payB.id(), payB.amountCents(), payB.payeeRef(), "PLAT-PAY-B-01"));

            f.time.add(600);
            var afB = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    orderB.id(), "REFUND_ONLY", Map.of(orderB.lines().get(0).lineId(), 1), false, "退一件",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(sellerB, f.key(), new AfterSalesReviewRequestDTO(afB.id(), true, "同意退款"));
            var reqRefundB = f.after.requestRefund(sellerB, f.key(), new AfterSalesIdRequestDTO(afB.id()));
            var refundB = f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(reqRefundB.id(), "PLAT-REF-B-01", reqRefundB.amountCents()));

            // 1) 平台级账期账本对账（merchantId=""）通过 HTTP /api/commands/finance.reconcile 聚合两家商户全部收退款
            var platformLedgerPayload = new ReconcileRequestDTO(
                    "",
                    "PLAT-LEDGER-20261216",
                    List.of(
                            new StatementRowRequestDTO(paidA.providerTradeNo(), paidA.amountCents(), 0,
                                    "PAYMENT", "TEST", paidA.payeeRef(), null, paidA.paidAt()),
                            new StatementRowRequestDTO(paidB.providerTradeNo(), paidB.amountCents(), 0,
                                    "PAYMENT", "TEST", paidB.payeeRef(), null, paidB.paidAt()),
                            new StatementRowRequestDTO(paidA.providerTradeNo(), 0, refundA.amountCents(),
                                    "REFUND", "TEST", paidA.payeeRef(), refundA.providerRefundNo(),
                                    refundA.confirmedAt()),
                            new StatementRowRequestDTO(paidB.providerTradeNo(), 0, refundB.amountCents(),
                                    "REFUND", "TEST", paidB.payeeRef(), refundB.providerRefundNo(),
                                    refundB.confirmedAt())),
                    periodStart,
                    periodEnd,
                    "TEST",
                    null);

            String idemLedger = f.key();
            var httpResp = api.command("finance.reconcile", financeToken, idemLedger,
                    f.json.encode(platformLedgerPayload));
            assertEquals(200, httpResp.status(), httpResp::bodyText);
            @SuppressWarnings("unchecked")
            var body = (Map<String, Object>) f.json.parse(httpResp.bodyText());
            @SuppressWarnings("unchecked")
            var data = (Map<String, Object>) body.get("data");
            assertEquals("", data.get("merchantId"));
            assertEquals("MATCHED", data.get("status"));
            assertEquals(List.of(), data.get("mismatches"));
            assertEquals(2, ((Number) data.get("comparedPayments")).intValue());
            assertEquals(2, ((Number) data.get("comparedRefunds")).intValue());
            assertEquals(4, ((Number) data.get("comparedRows")).intValue());

            Reconciliation stored = f.get(Reconciliation.class, (String) data.get("id"));
            assertEquals("", stored.merchantId());

            // 同幂等键重放应返回完全一致的平台级对账快照
            var replayResp = api.command("finance.reconcile", financeToken, idemLedger,
                    f.json.encode(platformLedgerPayload));
            assertEquals(200, replayResp.status(), replayResp::bodyText);
            @SuppressWarnings("unchecked")
            var replayData = (Map<String, Object>) ((Map<String, Object>) f.json.parse(replayResp.bodyText()))
                    .get("data");
            assertEquals(stored.id(), replayData.get("id"));

            // 2) 平台级历史汇总对账（merchantId=""，无时间窗口）聚合两家商户收款
            var platformSummary = f.reconciliation.reconcile(FINANCE, f.key(), new ReconcileRequestDTO(
                    "",
                    "PLAT-SUMMARY-20261216",
                    List.of(
                            new StatementRowRequestDTO(paidA.providerTradeNo(), paidA.amountCents(),
                                    refundA.amountCents(), "SUMMARY", "TEST", paidA.payeeRef(), null, null),
                            new StatementRowRequestDTO(paidB.providerTradeNo(), paidB.amountCents(),
                                    refundB.amountCents(), "SUMMARY", "TEST", paidB.payeeRef(), null, null))));
            assertEquals("", platformSummary.merchantId());
            assertEquals("MATCHED", platformSummary.status());
            assertEquals(2, platformSummary.comparedPayments());
            assertTrue(platformSummary.mismatches().isEmpty());

            // 3) 平台级按 payeeRef 过滤对账仅命中目标商户，同时保留 merchantId=""
            var payeeScopedPlatform = f.reconciliation.reconcile(FINANCE, f.key(), new ReconcileRequestDTO(
                    "   ",
                    "PLAT-PAYEE-B-20261216",
                    List.of(new StatementRowRequestDTO(paidB.providerTradeNo(), paidB.amountCents(),
                            refundB.amountCents(), "SUMMARY", "TEST", paidB.payeeRef(), null, null)),
                    null, null, "TEST", paidB.payeeRef()));
            assertEquals("", payeeScopedPlatform.merchantId());
            assertEquals("MATCHED", payeeScopedPlatform.status());
            assertEquals(1, payeeScopedPlatform.comparedPayments());

            // 4) 平台级缺行时准确检测跨商家差异
            var mismatchPlatform = f.reconciliation.reconcile(FINANCE, f.key(), new ReconcileRequestDTO(
                    "",
                    "PLAT-MISMATCH-20261216",
                    List.of(new StatementRowRequestDTO(paidA.providerTradeNo(), paidA.amountCents(), 0,
                            "PAYMENT", "TEST", paidA.payeeRef(), null, paidA.paidAt())),
                    periodStart, periodEnd, "TEST", null));
            assertEquals("MISMATCH_DETECTED", mismatchPlatform.status());
            assertTrue(mismatchPlatform.mismatches().contains("EXTERNAL_MISSING:" + paidB.id()));
            assertTrue(mismatchPlatform.mismatches().contains("EXTERNAL_REFUND_MISSING:" + refundA.id()));
            assertTrue(mismatchPlatform.mismatches().contains("EXTERNAL_REFUND_MISSING:" + refundB.id()));

            // 5) 纯商家主体（含商家所有者及仅具备 MERCHANT 角色成员）不得发起平台级对账
            var merchantStaffLogin = f.identity.register("merchant_staff_only", "StaffPass#1234");
            var merchantStaff = new Actor(merchantStaffLogin.userId());
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), merchantStaff.userId(), Set.of("AFTERSALES")));

            long receiptsBeforeDeny = f.count(CommandReceipt.class);
            var sellerHttpDeny = api.command(
                    "finance.reconcile", sellerToken, f.key(), f.json.encode(platformLedgerPayload));
            assertEquals(403, sellerHttpDeny.status(), sellerHttpDeny::bodyText);
            assertEquals("FORBIDDEN", ((Map<?, ?>) f.json.parse(sellerHttpDeny.bodyText())).get("code"));

            BusinessException staffDirectDeny = assertThrows(
                    BusinessException.class,
                    () -> f.reconciliation.reconcile(merchantStaff, f.key(), platformLedgerPayload));
            assertEquals("FORBIDDEN", staffDirectDeny.code());

            // 6) 非法非空 merchantId 仍严格拒绝为 NOT_FOUND；null merchantId 被 HTTP 校验拒绝为 400 INVALID_ARGUMENT
            var missingMerchantHttp = api.command(
                    "finance.reconcile",
                    financeToken,
                    f.key(),
                    f.json.encode(new ReconcileRequestDTO(
                            "mer_non_existent_999", "PLAT-BAD-MERCHANT", List.of())));
            assertEquals(404, missingMerchantHttp.status(), missingMerchantHttp::bodyText);
            assertEquals("NOT_FOUND", ((Map<?, ?>) f.json.parse(missingMerchantHttp.bodyText())).get("code"));

            BusinessException missingMerchantDirect = assertThrows(
                    BusinessException.class,
                    () -> f.reconciliation.reconcile(FINANCE, f.key(),
                            new ReconcileRequestDTO("mer_non_existent_999", "PLAT-BAD-MERCHANT-2", List.of())));
            assertEquals("NOT_FOUND", missingMerchantDirect.code());

            var nullMerchantHttp = api.command(
                    "finance.reconcile",
                    financeToken,
                    f.key(),
                    "{\"merchantId\":null,\"sourceReference\":\"PLAT-NULL-MERCHANT\",\"rows\":[]}");
            assertEquals(400, nullMerchantHttp.status(), nullMerchantHttp::bodyText);
            assertEquals("INVALID_ARGUMENT", ((Map<?, ?>) f.json.parse(nullMerchantHttp.bodyText())).get("code"));

            assertEquals(receiptsBeforeDeny, f.count(CommandReceipt.class),
                    "Rejected reconciliation attempts must not create CommandReceipt rows");
        }
    }

    @Test
    void eventJournalDefersWechatSubscriptionNotificationsUntilAfterCommitAndSuppressesOnRollback() {
        try (var f = new MarketTestWorld();
                var journal = new DefaultEventJournal(f.s)) {
            var dispatchedCalls = new AtomicInteger();
            var asyncTasks = new ArrayList<Runnable>();
            journal.attachAsyncExecutor(asyncTasks::add);
            journal.attachWechatSubscriptionNotifier(
                    (userId, eventType, targetType, targetId, summary) -> {
                        dispatchedCalls.incrementAndGet();
                        return new WechatSubscriptionNotifyPort.DeliveryResult(
                                true, "GATEWAY_DELIVERED", eventType, "tmpl_tx_test");
                    });

            // 1) 活跃事务内 emit：提交前绝不触发外呼，事务回滚后永久抑制（零假通知）
            TransactionSynchronizationManager.initSynchronization();
            try {
                f.db.transact(tx -> {
                    journal.emit(tx, SELLER, "QUOTATION_ISSUED", BUYER.userId(), f.merchant.id(), "Quotation",
                            "quo_rollback");
                    return null;
                });
                assertEquals(0, dispatchedCalls.get(), "事务提交前绝不能同步触发微信外呼");
                assertEquals(0, asyncTasks.size(), "事务提交前不得投递异步任务");
                assertEquals(1, TransactionSynchronizationManager.getSynchronizations().size());
                for (TransactionSynchronization sync : TransactionSynchronizationManager.getSynchronizations()) {
                    sync.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK);
                }
            } finally {
                TransactionSynchronizationManager.clearSynchronization();
            }
            assertEquals(0, dispatchedCalls.get(), "回滚事务不得发出任何微信订阅通知");
            assertEquals(0, asyncTasks.size());

            // 2) 活跃事务提交后：通过 afterCommit 提交异步执行器，执行后精准投递
            TransactionSynchronizationManager.initSynchronization();
            try {
                f.db.transact(tx -> {
                    journal.emit(tx, SELLER, "QUOTATION_ISSUED", BUYER.userId(), f.merchant.id(), "Quotation",
                            "quo_commit");
                    return null;
                });
                assertEquals(0, dispatchedCalls.get(), "提交前零外呼");
                for (TransactionSynchronization sync : TransactionSynchronizationManager.getSynchronizations()) {
                    sync.afterCommit();
                }
            } finally {
                TransactionSynchronizationManager.clearSynchronization();
            }
            assertEquals(1, asyncTasks.size(), "afterCommit 后应入队异步投递任务");
            assertEquals(0, dispatchedCalls.get(), "异步任务尚未执行前不应阻塞调用线程");
            asyncTasks.forEach(Runnable::run);
            assertTrue(dispatchedCalls.get() >= 1, "异步执行器运行后应完成订阅通知投递");

            // 3) 队列满降级：RejectedExecutionException 被吞吐降级，绝不向上抛异常打断主业务
            journal.attachAsyncExecutor(command -> {
                throw new RejectedExecutionException("queue full");
            });
            TransactionSynchronizationManager.initSynchronization();
            try {
                f.db.transact(tx -> {
                    journal.emit(tx, SELLER, "QUOTATION_ISSUED", BUYER.userId(), f.merchant.id(), "Quotation",
                            "quo_full");
                    return null;
                });
                for (TransactionSynchronization sync : TransactionSynchronizationManager.getSynchronizations()) {
                    sync.afterCommit();
                }
            } finally {
                TransactionSynchronizationManager.clearSynchronization();
            }
        }
    }

    private static String issueToken(MarketTestWorld f, Actor actor) {
        String token = f.s.security.token();
        f.db.transact(tx -> {
            f.s.userSessionStore().insert(new Session(
                    f.s.security.hash(token), 0, actor.userId(), f.time.instant().plusSeconds(3600), false));
            return null;
        });
        return token;
    }

    private record WireCall(String url, String body) {}

    private static final class RecordingDiagnosticLog implements DiagnosticLogPort {
        private final List<Map<String, Object>> entries = new ArrayList<>();

        @Override
        public void info(String event, Map<String, Object> fields) {
            record(event, fields);
        }

        @Override
        public void warn(String event, Map<String, Object> fields, Throwable cause) {
            record(event, fields);
        }

        @Override
        public void error(String event, Map<String, Object> fields, Throwable cause) {
            record(event, fields);
        }

        private void record(String event, Map<String, Object> fields) {
            var entry = new LinkedHashMap<String, Object>();
            entry.put("_event", event);
            if (fields != null) {
                entry.putAll(fields);
            }
            entries.add(entry);
        }

        boolean containsSecret(String secret) {
            return entries.toString().contains(secret);
        }
    }
}
