package com.yifulu.market.trigger;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.Transport.Response;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.EvidenceCases;
import com.yifulu.market.cases.FulfillmentCases;
import com.yifulu.market.cases.IdentityCases;
import com.yifulu.market.cases.QueryFacade;
import com.yifulu.market.cases.ReliabilityJobs;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.cases.SupplierCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Wave 3 W3-11 行为特征测试：锁定 TrustedProxyResolver.parseIpv6Raw 全量安全边界向量
 * （:: / ::1 / 前导与尾部 :: / 内嵌 IPv4 / zone id / 非法 hextet / 多 :: / 超长 / 大小写 / 方括号与端口 / XFF 防伪造）
 * 以及 ApiRouter.handle 的 HTTP 状态码、错误码、响应头、精确 JSON 字段与顺序。
 */
class W311TriggerRouterProxyCharacterizationTest {

    @Test
    void trustedProxyResolverLocksFullIpv6VectorMatrixAndXffBoundary() {
        // 1. 合法向量：全 8 组、::、::1、前导/尾部 ::、内嵌 IPv4、大小写归一化、方括号、zone id
        assertEquals(Optional.of("2001:db8:0:0:0:0:2:1"),
                TrustedProxyResolver.normalizeIpLiteral("2001:0db8:0000:0000:0000:0000:0002:0001", false));
        assertEquals(Optional.of("0:0:0:0:0:0:0:1"),
                TrustedProxyResolver.normalizeIpLiteral("::1", false));
        assertEquals(Optional.of("0:0:0:0:0:0:0:0"),
                TrustedProxyResolver.normalizeIpLiteral("::", false));
        assertEquals(Optional.of("2001:db8:0:0:0:0:0:0"),
                TrustedProxyResolver.normalizeIpLiteral("2001:db8::", false));
        assertEquals(Optional.of("1:2:3:4:5:6:7:0"),
                TrustedProxyResolver.normalizeIpLiteral("1:2:3:4:5:6:7::", false));
        assertEquals(Optional.of("1.2.3.4"),
                TrustedProxyResolver.normalizeIpLiteral("::ffff:1.2.3.4", false));
        assertEquals(Optional.of("192.0.2.1"),
                TrustedProxyResolver.normalizeIpLiteral("::FFFF:192.0.2.1", false));
        assertEquals(Optional.of("192.0.2.1"),
                TrustedProxyResolver.normalizeIpLiteral("0:0:0:0:0:ffff:192.0.2.1", false));
        assertEquals(Optional.of("2001:db8:0:0:0:0:c000:201"),
                TrustedProxyResolver.normalizeIpLiteral("2001:db8::192.0.2.1", false));
        assertEquals(Optional.of("0:1:2:3:4:5:c000:201"),
                TrustedProxyResolver.normalizeIpLiteral("::1:2:3:4:5:192.0.2.1", false));
        assertEquals(Optional.of("2001:db8:abcd:0:0:0:0:ffff"),
                TrustedProxyResolver.normalizeIpLiteral("2001:DB8:aBcD::FfFf", false));
        assertEquals(Optional.of("2001:db8:0:0:0:0:0:1"),
                TrustedProxyResolver.normalizeIpLiteral("[2001:DB8::1]", false));
        assertEquals(Optional.of("fe80:0:0:0:0:0:0:1"),
                TrustedProxyResolver.normalizeIpLiteral("[fe80::1%eth0]", true));
        assertEquals(Optional.of("fe80:0:0:0:0:0:0:abcd"),
                TrustedProxyResolver.normalizeIpLiteral("FE80::AbCd%ETH0", true));

        // 2. zone id 权限开关与非法 zone id
        assertTrue(TrustedProxyResolver.normalizeIpLiteral("fe80::1%eth0", false).isEmpty());
        assertTrue(TrustedProxyResolver.normalizeIpLiteral("[fe80::1%eth0]", false).isEmpty());
        assertTrue(TrustedProxyResolver.normalizeIpLiteral("fe80::1%bad$zone", true).isEmpty());
        assertTrue(TrustedProxyResolver.normalizeIpLiteral("fe80::1%a%b", true).isEmpty());
        assertTrue(TrustedProxyResolver.normalizeIpLiteral("192.0.2.1%eth0", true).isEmpty());

        // 3. 非法向量：多组 ::、单冒号起止、组数不足/溢出、:: 左侧嵌 IPv4、超长(>45)、非法 hextet、方括号与端口
        List<String> invalidInputs = List.of(
                ":",
                ":1:2:3:4:5:6:7",
                "1:2:3:4:5:6:7:",
                "2001::db8::1",
                "1:2:3:4:5:6:7",
                "1:2:3:4:5:6:7:8:9",
                "1:2:3:4:5:6:7:8::",
                "::1:2:3:4:5:6:7:8",
                "1:2:3:4:192.0.2.1",
                "1:2:3:4:5:6:7:192.0.2.1",
                "1:192.0.2.1::2",
                "::1:2:3:4:5:6:192.0.2.1",
                "2001:db8::999.0.0.1",
                "2001:db8::zzzz",
                "2001:db8::12345",
                "2001:db8::-1",
                "0000:0000:0000:0000:0000:0000:0000:0000:0000:1",
                "0000:0000:0000:0000:0000:ffff:192.000.002.001",
                "[2001:db8::1]:8080",
                "[2001:db8::1",
                "2001:db8::1]",
                "[192.0.2.1]",
                "192.0.2.1:8080");
        for (String invalid : invalidInputs) {
            assertTrue(TrustedProxyResolver.normalizeIpLiteral(invalid, false).isEmpty(),
                    "Expected invalid IPv6/IP literal to be rejected: " + invalid);
        }

        // 4. CIDR 匹配与 X-Forwarded-For 安全边界（不可信来源不能伪造，可信代理按右向左剥离）
        var resolver = new TrustedProxyResolver("2001:db8::/32, ::ffff:10.0.0.0/104");
        assertTrue(resolver.isTrustedIpLiteral("2001:db8:abcd::1"));
        assertFalse(resolver.isTrustedIpLiteral("2001:db9::1"));
        assertTrue(resolver.isTrustedIpLiteral("10.20.30.40"));
        assertTrue(resolver.isTrustedIpLiteral("::ffff:10.20.30.40"));
        assertEquals("2001:db9:0:0:0:0:0:9",
                resolver.resolveClientIp("2001:db9::9", Map.of("x-forwarded-for", "1.2.3.4")));
        assertEquals("203.0.113.7",
                resolver.resolveClientIp("[2001:db8::1%eth0]",
                        Map.of("x-forwarded-for", "198.51.100.1, ::FFFF:203.0.113.7, 10.0.0.5")));
        assertEquals("2001:db8:0:0:0:0:0:1",
                resolver.resolveClientIp("2001:db8::1",
                        Map.of("x-forwarded-for", "203.0.113.7, [2001:db8::1]:8080")));
    }

    @Test
    void apiRouterHandleLocksExactStatusHeadersJsonFieldsAndKeyOrder() {
        var codec = new RecordJsonCodec();
        var clock = Clock.fixed(Instant.parse("2026-11-15T00:00:00Z"), ZoneOffset.UTC);
        var support = new CaseSupport(
                new MemoryUnitOfWork(),
                codec,
                new SecurityAdapter("test-secret-only-not-a-production-credential-123456"),
                clock,
                Settings.local());
        var identity = mock(IdentityCases.class);
        var fulfillment = mock(FulfillmentCases.class);
        var suppliers = mock(SupplierCases.class);
        var evidence = mock(EvidenceCases.class);
        var queries = mock(QueryFacade.class);
        var jobs = mock(ReliabilityJobs.class);
        var catalog = mock(CommandCatalog.class);
        when(catalog.commands()).thenReturn(List.of());

        when(identity.authenticate("biz-token")).thenThrow(new BusinessException(CommonErrorCode.FORBIDDEN));
        when(identity.authenticate("arg-token")).thenThrow(new IllegalArgumentException("bad header"));
        when(identity.authenticate("boom-token")).thenThrow(new IllegalStateException("unexpected boom"));
        when(identity.authenticate("ok-token")).thenReturn(new Actor("usr_1"));

        var router = new ApiRouter(support, identity, fulfillment, suppliers, evidence, queries, jobs, catalog);

        // 1. 413 REQUEST_TOO_LARGE：命令与非命令路由的精确 JSON 字段与顺序、响应头、状态码
        Response cmdLarge = router.handle(new Request("POST", "/api/commands/cart.change", Map.of(),
                Map.of("x-request-id", "req-413-1"), "x".repeat(ApiRouter.DEFAULT_MAX_BODY_BYTES + 1), "127.0.0.1"));
        assertEquals(413, cmdLarge.status());
        assertEquals("application/json; charset=utf-8", cmdLarge.contentType());
        assertEquals("req-413-1", cmdLarge.headers().get("X-Request-Id"));
        assertEquals(
                "{\"code\":\"REQUEST_TOO_LARGE\",\"message\":\"REQUEST_TOO_LARGE\",\"requestId\":\"req-413-1\",\"txOutcome\":\"UNKNOWN\"}",
                bodyText(cmdLarge));

        Response readLarge = router.handle(new Request("GET", "/api/me", Map.of(),
                Map.of("x-request-id", "req-413-2"), "x".repeat(ApiRouter.DEFAULT_MAX_BODY_BYTES + 1), "127.0.0.1"));
        assertEquals(413, readLarge.status());
        assertEquals("application/json; charset=utf-8", readLarge.contentType());
        assertEquals("req-413-2", readLarge.headers().get("X-Request-Id"));
        assertEquals("{\"code\":\"REQUEST_TOO_LARGE\",\"message\":\"REQUEST_TOO_LARGE\",\"requestId\":\"req-413-2\"}",
                bodyText(readLarge));

        // 2. BusinessException：命令路由带 txOutcome，非命令路由省略 txOutcome
        Response cmdBiz = router.handle(new Request("POST", "/api/commands/cart.change", Map.of(),
                Map.of("authorization", "Bearer biz-token", "x-request-id", "req-biz-1"), "{}", "127.0.0.1"));
        assertEquals(403, cmdBiz.status());
        assertEquals("application/json; charset=utf-8", cmdBiz.contentType());
        assertEquals("req-biz-1", cmdBiz.headers().get("X-Request-Id"));
        assertEquals(
                "{\"code\":\"FORBIDDEN\",\"message\":\"FORBIDDEN\",\"requestId\":\"req-biz-1\",\"txOutcome\":\"UNKNOWN\"}",
                bodyText(cmdBiz));

        Response readBiz = router.handle(new Request("GET", "/api/me", Map.of(),
                Map.of("authorization", "Bearer biz-token", "x-request-id", "req-biz-2"), "", "127.0.0.1"));
        assertEquals(403, readBiz.status());
        assertEquals("req-biz-2", readBiz.headers().get("X-Request-Id"));
        assertEquals("{\"code\":\"FORBIDDEN\",\"message\":\"FORBIDDEN\",\"requestId\":\"req-biz-2\"}",
                bodyText(readBiz));

        // 3. IllegalArgumentException -> 400 INVALID_REQUEST
        Response cmdArg = router.handle(new Request("POST", "/api/commands/cart.change", Map.of(),
                Map.of("authorization", "Bearer arg-token", "x-request-id", "req-arg-1"), "{}", "127.0.0.1"));
        assertEquals(400, cmdArg.status());
        assertEquals("req-arg-1", cmdArg.headers().get("X-Request-Id"));
        assertEquals(
                "{\"code\":\"INVALID_REQUEST\",\"message\":\"INVALID_REQUEST\",\"requestId\":\"req-arg-1\",\"txOutcome\":\"UNKNOWN\"}",
                bodyText(cmdArg));

        // 4. 未捕获 RuntimeException -> 500 INTERNAL_ERROR（不泄漏内部异常原文）
        Response cmdBoom = router.handle(new Request("POST", "/api/commands/cart.change", Map.of(),
                Map.of("authorization", "Bearer boom-token", "x-request-id", "req-boom-1"), "{}", "127.0.0.1"));
        assertEquals(500, cmdBoom.status());
        assertEquals("req-boom-1", cmdBoom.headers().get("X-Request-Id"));
        assertEquals(
                "{\"code\":\"INTERNAL_ERROR\",\"message\":\"INTERNAL_ERROR\",\"requestId\":\"req-boom-1\",\"txOutcome\":\"UNKNOWN\"}",
                bodyText(cmdBoom));

        // 5. 未知路由 -> 404 NOT_FOUND
        Response missing = router.handle(new Request("GET", "/api/does-not-exist", Map.of(),
                Map.of("authorization", "Bearer ok-token", "x-request-id", "req-404-1"), "", "127.0.0.1"));
        assertEquals(404, missing.status());
        assertEquals("req-404-1", missing.headers().get("X-Request-Id"));
        assertEquals("{\"code\":\"NOT_FOUND\",\"message\":\"NOT_FOUND\",\"requestId\":\"req-404-1\"}",
                bodyText(missing));
    }

    private static String bodyText(Response response) {
        return new String(response.body(), StandardCharsets.UTF_8);
    }
}
