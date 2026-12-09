package com.yifulu.market.verification;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.app.RuntimeWiring;
import com.yifulu.market.cases.*;
import com.yifulu.market.domain.fulfillment.adapter.port.LogisticsTrackingPort;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatIdentityAdapter;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatPaySimulator;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.gateway.dto.GatewayHttpResponse;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.trigger.PaymentCommandRegistry;
import com.yifulu.market.types.BusinessException;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Phase 3 FINAL-03 专项守护测试：
 * 1) 4 个外部 HTTP 网关适配器面对畸形 JSON / 非法字段类型 / 非法时间格式均收敛为受控 BusinessException；
 * 2) SupplierCases.rotateApiKey 与 WechatPaymentCases.executeRefund 在写事务内按序加排他锁并阻断停用态；
 * 3) RuntimeWiring 走窄能力接口装配且消除 ApiRouter 内重复 ReconciliationCases 实例与胖 CaseSupport 字段。
 */
class TypeSafetyAndGatewayHardeningTest {
    private static final Instant NOW = Instant.parse("2026-12-03T10:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);
    private final RecordJsonCodec codec = new RecordJsonCodec();

    @Test
    void trackingAdapterRejectsMalformedJsonAndInvalidTimestampsWithControlledBusinessException() {
        var nextBody = new AtomicReference<String>();
        LogisticsTrackingPort tracking = LogisticsAdapterFactory.trackingFromEnvironment(
                Map.of(
                        "LOGISTICS_TRACKING_PROVIDER", "HTTP_JSON",
                        "LOGISTICS_TRACKING_ENDPOINT", "https://track.example.com/query",
                        "LOGISTICS_TRACKING_API_KEY", "tk_test"),
                true,
                codec,
                FIXED_CLOCK,
                (method, url, headers, body) -> new GatewayHttpResponse(200, nextBody.get()));

        List<String> malformedBodies = List.of(
                "",
                "[]",
                "123",
                "\"plain-string\"",
                "<html>502 Bad Gateway</html>",
                "{\"state\":123}",
                "{\"events\":\"not-an-array\"}",
                "{\"events\":[123]}",
                "{\"events\":[{\"time\":\"not-an-iso-timestamp\",\"status\":\"DELIVERED\"}]}",
                "{\"events\":[{\"time\":1700000000,\"status\":\"DELIVERED\"}]}",
                "{\"events\":[{\"time\":\"2026-12-03T09:00:00Z\",\"status\":99}]}");

        for (String payload : malformedBodies) {
            nextBody.set(payload);
            BusinessException ex = assertThrows(
                    BusinessException.class,
                    () -> tracking.query("SF", "SF1001", "8899"),
                    "Malformed tracking payload must throw BusinessException: " + payload);
            assertEquals("LOGISTICS_TRACKING_UNAVAILABLE", ex.code(), payload);
        }

        // OffsetDateTime (+08:00) and null event timestamps parse cleanly without throwing
        nextBody.set("""
                {"state":"DELIVERED","events":[
                  {"time":"2026-12-03T17:30:00+08:00","status":"DELIVERED","description":"签收","location":"上海"},
                  {"time":null,"status":"INFO"}
                ]}
                """);
        var valid = tracking.query("SF", "SF1001", "8899");
        assertEquals("DELIVERED", valid.state());
        assertEquals(2, valid.events().size());
        assertEquals(Instant.parse("2026-12-03T09:30:00Z"), valid.events().get(0).time());
        assertEquals(NOW, valid.events().get(1).time());
    }

    @Test
    void waybillAdapterRejectsMalformedJsonAndNonStringFieldsWithControlledBusinessException() {
        var nextBody = new AtomicReference<String>();
        WaybillPort waybill = LogisticsAdapterFactory.waybillFromEnvironment(
                Map.of(
                        "WAYBILL_PROVIDER", "HTTP_JSON",
                        "WAYBILL_ENDPOINT", "https://waybill.example.com",
                        "WAYBILL_API_KEY", "wb_test"),
                true,
                codec,
                (method, url, headers, body) -> new GatewayHttpResponse(200, nextBody.get()));

        var sampleRequest = new WaybillPort.WaybillRequest(
                "mer_1", "ord_1", "SF", "仓管", "13800001111", "杭州",
                "采购商", "13900002222", "上海", "商用设备x1");

        List<String> malformedBodies = List.of(
                "",
                "[]",
                "123",
                "\"plain-string\"",
                "{}",
                "{\"waybillId\":12345,\"trackingNo\":\"SF1001\"}",
                "{\"waybillId\":\"wb_1\",\"trackingNo\":99999}",
                "{\"waybillId\":\"   \",\"trackingNo\":\"SF1001\"}",
                "{\"waybillId\":\"wb_1\",\"trackingNo\":\"SF1001\",\"carrierCode\":123}",
                "{\"waybillId\":\"wb_1\",\"trackingNo\":\"SF1001\",\"printPayload\":[]}");

        for (String payload : malformedBodies) {
            nextBody.set(payload);
            BusinessException ex = assertThrows(
                    BusinessException.class,
                    () -> waybill.create(sampleRequest, "idem-wb-1"),
                    "Malformed waybill payload must throw BusinessException: " + payload);
            assertEquals("WAYBILL_PROVIDER_UNAVAILABLE", ex.code(), payload);
        }
    }

    @Test
    void wechatIdentityAdapterRejectsMalformedJsonAndNonStringOpenIdWithControlledBusinessException() {
        var nextBody = new AtomicReference<String>();
        var identityAdapter = new WechatIdentityAdapter(
                "wx_app_01",
                "wx_secret_01",
                codec,
                uri -> new GatewayHttpResponse(200, nextBody.get()));

        for (String malformed : List.of("", "[]", "123", "\"plain\"", "not-json", "{\"openid\":12345}")) {
            nextBody.set(malformed);
            BusinessException ex = assertThrows(
                    BusinessException.class,
                    () -> identityAdapter.exchangeCode("js_code_1"),
                    "Malformed WeChat identity payload must throw BusinessException: " + malformed);
            assertEquals("WECHAT_IDENTITY_UNAVAILABLE", ex.code(), malformed);
        }

        for (String rejected : List.of("{}", "{\"errcode\":40029,\"errmsg\":\"invalid code\"}",
                "{\"openid\":\"  \"}")) {
            nextBody.set(rejected);
            BusinessException ex = assertThrows(
                    BusinessException.class,
                    () -> identityAdapter.exchangeCode("js_code_bad"));
            assertEquals("WECHAT_CODE_REJECTED", ex.code(), rejected);
        }

        nextBody.set("{\"openid\":\"o_buyer_valid_001\",\"session_key\":\"never_exposed\"}");
        assertEquals("o_buyer_valid_001", identityAdapter.exchangeCode("js_code_ok"));
    }

    @Test
    void wechatShippingAdapterRejectsMalformedTokenAndUploadJsonWithControlledBusinessException() {
        var tokenBody = new AtomicReference<String>();
        var uploadBody = new AtomicReference<String>();
        WechatShippingAdapter.Wire wire = (method, url, headers, body) -> url.contains("stable_token")
                ? new GatewayHttpResponse(200, tokenBody.get())
                : new GatewayHttpResponse(200, uploadBody.get());

        var command = new WechatShippingPort.UploadCommand(
                "ord_1", "ship_1", "wx_tx_1001", "o_buyer_1",
                1, "SF", "SF1001", "批发商品", "139****2222", true, NOW);

        for (String badTokenPayload : List.of(
                "", "[]", "123", "\"plain\"", "{}",
                "{\"access_token\":123}",
                "{\"access_token\":\"   \",\"expires_in\":7200}",
                "{\"access_token\":\"tok_1\",\"expires_in\":\"not-a-number\"}")) {
            var adapter = new WechatShippingAdapter(true, "wx_app", "wx_sec", codec, FIXED_CLOCK, wire);
            tokenBody.set(badTokenPayload);
            BusinessException ex = assertThrows(
                    BusinessException.class,
                    () -> adapter.upload(command),
                    "Malformed token payload must throw BusinessException: " + badTokenPayload);
            assertEquals("WECHAT_TOKEN_UNAVAILABLE", ex.code(), badTokenPayload);
        }

        tokenBody.set("{\"access_token\":\"tok_valid\",\"expires_in\":7200}");
        for (String badUploadPayload : List.of(
                "", "[]", "123", "\"plain\"",
                "{\"errcode\":\"not-a-number\"}",
                "{\"errcode\":0,\"errmsg\":123}",
                "{\"errcode\":0,\"errmsg\":\"ok\",\"rid\":[] }")) {
            var adapter = new WechatShippingAdapter(true, "wx_app", "wx_sec", codec, FIXED_CLOCK, wire);
            uploadBody.set(badUploadPayload);
            BusinessException ex = assertThrows(
                    BusinessException.class,
                    () -> adapter.upload(command),
                    "Malformed upload payload must throw BusinessException: " + badUploadPayload);
            assertEquals("WECHAT_SHIPPING_UNAVAILABLE", ex.code(), badUploadPayload);
        }

        var validAdapter = new WechatShippingAdapter(true, "wx_app", "wx_sec", codec, FIXED_CLOCK, wire);
        uploadBody.set("{\"errcode\":0,\"errmsg\":\"ok\",\"rid\":\"rid_99\"}");
        var uploaded = validAdapter.upload(command);
        assertTrue(uploaded.accepted());
        assertEquals(0, uploaded.errCode());
        assertEquals("rid_99", uploaded.providerTraceId());
    }

    @Test
    void supplierRotateApiKeyAndWechatExecuteRefundLockActiveActorAndTargetAggregates(@TempDir Path tempDir) {
        var locks = new ArrayList<String>();
        try (var backing = new MemoryUnitOfWork()) {
            UnitOfWork recordingUow = new UnitOfWork() {
                @Override
                public <T> T transact(java.util.function.Function<Repository, T> work) {
                    return backing.transact(tx -> work.apply(recordingRepository(tx, locks)));
                }

                @Override
                public <T> T readOnly(
                        java.util.function.Function<com.yifulu.market.domain.shared.ReadRepository, T> work) {
                    return backing.readOnly(work);
                }
            };
            var support = new CaseSupport(
                    recordingUow,
                    codec,
                    new SecurityAdapter("0123456789abcdef0123456789abcdef"),
                    FIXED_CLOCK,
                    Settings.local());
            var authCases = new AuthorizationCases(support, support, support, support);
            var identity = new IdentityCases(support, support, support, support, null, authCases);
            var onboarding = new MerchantOnboardingCases(support, support, support, support, authCases);
            var suppliers = new SupplierCases(support, support, support, support);

            UserAccount admin = identity.bootstrap("admin_lock", "AdminPass#2026");
            Actor adminActor = new Actor(admin.id());
            var reviewerLogin = identity.register("reviewer_lock", "ReviewerPass#2026");
            Actor reviewerActor = new Actor(reviewerLogin.userId());
            var sellerLogin = identity.register("seller_lock", "SellerPass#2026");
            Actor sellerActor = new Actor(sellerLogin.userId());
            var financeOneLogin = identity.register("finance_one", "FinancePass#2026");
            Actor financeOneActor = new Actor(financeOneLogin.userId());
            var financeTwoLogin = identity.register("finance_two", "FinancePass#2026");
            Actor financeTwoActor = new Actor(financeTwoLogin.userId());
            identity.grant(adminActor, "idem-rev",
                    new ScalarRequests.RoleChange(reviewerLogin.userId(), Set.of("REVIEWER")));
            identity.grant(adminActor, "idem-fin1",
                    new ScalarRequests.RoleChange(financeOneLogin.userId(), Set.of("FINANCE")));
            identity.grant(adminActor, "idem-fin2",
                    new ScalarRequests.RoleChange(financeTwoLogin.userId(), Set.of("FINANCE")));

            backing.transact(tx -> {
                tx.save(new Evidence("ev_qual_1", 0, sellerActor.userId(),
                        "image/png", "sha256:1", 64L, "ev_qual_1", "QUALIFICATION", FIXED_CLOCK.instant()), -1);
                return null;
            });
            Merchant applied = onboarding.apply(sellerActor, "idem-mer-apply",
                    new ScalarRequests.MerchantApply("锁测试商家", "ev_qual_1", Set.of("GENERAL")));
            onboarding.reviewMerchant(reviewerActor, "idem-mer-rev",
                    new Commands.MerchantReview(applied.id(), true, "ok", "MERCHANT_PAYEE", "MERCHANT"));
            Supplier supplier = suppliers.create(sellerActor, "idem-sup-create",
                    new ScalarRequests.SupplierCreate(applied.id(), "源头代发厂", "李厂长", "13800138000", ""));

            locks.clear();
            SupplierCases.SupplierApiKeyView rotated = suppliers.rotateApiKey(sellerActor, supplier.id());
            assertTrue(rotated.apiKey().startsWith("supk_"));
            assertEquals(
                    List.of("UserAccount:" + sellerActor.userId(), "Supplier:" + supplier.id()),
                    locks,
                    "rotateApiKey must lock UserAccount then Supplier in canonical order");

            // Disabled supplier must fail closed with SUPPLIER_DISABLED after acquiring locks
            suppliers.setState(sellerActor, "idem-sup-disable",
                    new ScalarRequests.SupplierStateChange(supplier.id(), "DISABLED", "停用测试"));
            locks.clear();
            BusinessException disabledSupplierEx = assertThrows(
                    BusinessException.class,
                    () -> suppliers.rotateApiKey(sellerActor, supplier.id()));
            assertEquals("SUPPLIER_DISABLED", disabledSupplierEx.code());
            assertEquals(List.of("UserAccount:" + sellerActor.userId(), "Supplier:" + supplier.id()), locks);

            // Re-enable supplier, disable actor -> must fail with ACCOUNT_DISABLED on lockActiveUser
            suppliers.setState(sellerActor, "idem-sup-enable",
                    new ScalarRequests.SupplierStateChange(supplier.id(), "ACTIVE", "恢复启用"));
            identity.changeStatus(adminActor, "idem-disable-seller",
                    new ScalarRequests.UserStatusChange(sellerActor.userId(), false, "冻结测试"));
            locks.clear();
            BusinessException disabledActorEx = assertThrows(
                    BusinessException.class,
                    () -> suppliers.rotateApiKey(sellerActor, supplier.id()));
            assertEquals("ACCOUNT_DISABLED", disabledActorEx.code());
            assertEquals(List.of("UserAccount:" + sellerActor.userId()), locks);

            // WechatPaymentCases.executeRefund locks refundApprover before RefundOrder
            var simulator = new WechatPaySimulator(tempDir.resolve("wx-sim.json"), codec, FIXED_CLOCK);
            var payments = new PaymentCases(support, support, support, support, simulator,
                    TransactionalPaymentReservationRepository::new);
            var afterSales = new AfterSalesCases(support, support, support, support,
                    TransactionalPaymentReservationRepository::new);
            var wechat = new WechatPaymentCases(support, support, support, support, payments, afterSales, simulator);

            backing.transact(tx -> {
                tx.save(new PaymentOrder("pay_lock_1", 0L, sellerActor.userId(), applied.id(), "ord_lock_1",
                        "WECHAT", "MERCHANT_PAYEE", 1000L, "SUCCEEDED", "wx_tx_lock_1",
                        NOW.minusSeconds(60), 0L, null, null, NOW.minusSeconds(120), "o_payer_1"), -1);
                tx.save(new RefundOrder("ref_lock_1", 0L, sellerActor.userId(), applied.id(), "ord_lock_1",
                        "pay_lock_1", "", 500L, "REQUESTED", "", null,
                        financeOneActor.userId(), null, null, null, "WECHAT", ""), -1);
                return null;
            });

            // Active independent finance approver locks UserAccount then RefundOrder before authorization fails/succeeds
            locks.clear();
            assertThrows(BusinessException.class, () -> wechat.executeRefund(financeTwoActor, "ref_lock_1"));
            assertTrue(locks.size() >= 2, "Expected UserAccount and RefundOrder locks, got " + locks);
            assertEquals("UserAccount:" + financeTwoActor.userId(), locks.get(0));
            assertEquals("RefundOrder:ref_lock_1", locks.get(1));

            // Disabled finance approver fails immediately at lockActiveUser before RefundOrder lock
            identity.changeStatus(adminActor, "idem-disable-fin2",
                    new ScalarRequests.UserStatusChange(financeTwoActor.userId(), false, "审批前冻结财务员"));
            locks.clear();
            BusinessException disabledApproverEx = assertThrows(
                    BusinessException.class,
                    () -> wechat.executeRefund(financeTwoActor, "ref_lock_1"));
            assertEquals("ACCOUNT_DISABLED", disabledApproverEx.code());
            assertEquals(List.of("UserAccount:" + financeTwoActor.userId()), locks);
        }
    }

    @Test
    void runtimeWiringAndTriggerCollaboratorsUseNarrowInterfacesWithoutDuplicateReconciliation(@TempDir Path tempDir)
            throws Exception {
        Map<String, String> env = Map.of(
                "DATA_DIR", tempDir.toString(),
                "PICKUP_SECRET", "0123456789abcdef0123456789abcdef",
                "WECHAT_PAY_SIMULATOR_ENABLED", "true",
                "BOOTSTRAP_ADMIN_LOGIN", "wiring_admin",
                "BOOTSTRAP_ADMIN_PASSWORD", "WiringAdmin#2026",
                "DISK_MIN_FREE_BYTES", "0");

        try (var wiring = new RuntimeWiring(env, null, null, null, new MemoryUnitOfWork(), null)) {
            assertNoCaseSupportInstanceField(ApiRouter.class);
            assertNoCaseSupportInstanceField(QueryFacade.class);
            assertNoCaseSupportInstanceField(PaymentCommandRegistry.class);
            for (String triggerInternal : List.of(
                    "com.yifulu.market.trigger.PublicRouteHandler",
                    "com.yifulu.market.trigger.SpecialRouteDispatcher",
                    "com.yifulu.market.trigger.TradeResponseMapper")) {
                assertNoCaseSupportInstanceField(Class.forName(triggerInternal));
            }

            // ApiRouter holds ReadOnlyCaseRuntime (focused DefaultCaseRuntime, not fat CaseSupport) and reuses ReconciliationCases
            Field runtimeField = ApiRouter.class.getDeclaredField("runtime");
            runtimeField.setAccessible(true);
            assertSame(ReadOnlyCaseRuntime.class, runtimeField.getType());
            Object routerRuntime = runtimeField.get(wiring.router);
            assertInstanceOf(DefaultCaseRuntime.class, routerRuntime);
            assertSame(wiring.support.runtime(), routerRuntime);
            assertNotSame(wiring.support, routerRuntime);

            Field reconField = ApiRouter.class.getDeclaredField("reconciliation");
            reconField.setAccessible(true);
            Object routerRecon = reconField.get(wiring.router);
            assertNotNull(routerRecon);

            var healthRes = wiring.router
                    .handle(new Request("GET", "/api/health", Map.of(), Map.of(), "", "127.0.0.1"));
            assertEquals(200, healthRes.status());

            var loginRes = wiring.router.handle(new Request(
                    "POST",
                    "/api/auth/login",
                    Map.of(),
                    Map.of("content-type", "application/json"),
                    codec.encode(Map.of("login", "wiring_admin", "password", "WiringAdmin#2026")),
                    "127.0.0.1"));
            assertEquals(200, loginRes.status());
            var loginBody = (Map<?, ?>) codec.parse(new String(loginRes.body(), StandardCharsets.UTF_8));
            String token = (String) ((Map<?, ?>) loginBody.get("data")).get("token");

            var csvRes = wiring.router.handle(new Request(
                    "GET",
                    "/api/reports/supplier-reconciliation",
                    Map.of("format", "csv"),
                    Map.of("authorization", "Bearer " + token),
                    "",
                    "127.0.0.1"));
            assertEquals(200, csvRes.status());
            String csvText = new String(csvRes.body(), StandardCharsets.UTF_8);
            assertTrue(csvText.startsWith("\uFEFFdispatchId,merchantId,supplierId,"));

            var piiRes = wiring.router.handle(new Request(
                    "GET",
                    "/api/admin/pii-encryption-status",
                    Map.of(),
                    Map.of("authorization", "Bearer " + token),
                    "",
                    "127.0.0.1"));
            assertEquals(200, piiRes.status());
        }
    }

    private static void assertNoCaseSupportInstanceField(Class<?> type) {
        for (Field field : type.getDeclaredFields()) {
            assertNotEquals(
                    CaseSupport.class,
                    field.getType(),
                    type.getSimpleName() + " must not hold fat CaseSupport field: " + field.getName());
        }
    }

    private static Repository recordingRepository(Repository delegate, List<String> locks) {
        return (Repository) Proxy.newProxyInstance(
                Repository.class.getClassLoader(),
                new Class<?>[]{Repository.class},
                (proxy, method, args) -> {
                    if (("findForUpdate".equals(method.getName()) || "getForUpdate".equals(method.getName()))
                            && args != null
                            && args.length == 2) {
                        Class<?> aggType = (Class<?>) args[0];
                        locks.add(aggType.getSimpleName() + ":" + args[1]);
                    }
                    try {
                        return method.invoke(delegate, args);
                    } catch (InvocationTargetException ex) {
                        throw ex.getTargetException();
                    }
                });
    }
}
