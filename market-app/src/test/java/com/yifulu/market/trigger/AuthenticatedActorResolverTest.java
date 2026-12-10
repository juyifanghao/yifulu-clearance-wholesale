package com.yifulu.market.trigger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.spring.AuthenticatedActorResolver;
import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.trigger.http.RequestContext;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.lang.reflect.Method;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.core.MethodParameter;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.ServletWebRequest;

class AuthenticatedActorResolverTest {

    @SuppressWarnings("unused")
    static class HandlerSignatureHost {
        void needsActor(Actor actor, String other) {
        }
    }

    private static IdentityCases buildIdentityCases() {
        var settings = new Settings(
                false,
                Set.of("GENERAL"),
                false,
                true,
                "",
                "",
                Duration.ofMinutes(30),
                Duration.ofHours(24),
                Duration.ofHours(48),
                Duration.ofHours(72),
                Duration.ofHours(24));
        var support = new CaseSupport(
                new MemoryUnitOfWork(),
                new StrictJacksonJsonCodec(),
                new SecurityAdapter("actor-resolver-test-pickup-secret-0123456789abcdef"),
                Clock.fixed(Instant.parse("2026-04-02T10:00:00Z"), ZoneOffset.UTC),
                settings);
        var authCases = new AuthorizationCases(support);
        return new IdentityCases(support, code -> "wx_" + code, authCases);
    }

    @Test
    void supportsOnlyActorParametersAndPrefersPreflightCachedActor() throws Exception {
        IdentityCases identity = buildIdentityCases();
        var resolver = new AuthenticatedActorResolver(identity);

        Method method = HandlerSignatureHost.class.getDeclaredMethod("needsActor", Actor.class, String.class);
        MethodParameter actorParam = new MethodParameter(method, 0);
        MethodParameter stringParam = new MethodParameter(method, 1);

        assertTrue(resolver.supportsParameter(actorParam));
        assertFalse(resolver.supportsParameter(stringParam));

        // 1. 预检阶段已缓存 Actor 时直接复用，无需 Authorization 头或二次查库
        MockHttpServletRequest preflightedReq = new MockHttpServletRequest("POST", "/api/commands/evidence.upload");
        Actor cachedActor = new Actor("u_preflight");
        RequestContext.setActor(preflightedReq, cachedActor);

        Object resolvedCached = resolver.resolveArgument(
                actorParam, null, new ServletWebRequest(preflightedReq), null);
        assertSame(cachedActor, resolvedCached);

        // 2. 未缓存时解析 Bearer token 鉴权并回写 RequestContext
        var login = identity.register("resolver_buyer", "StrongPass!2026");
        MockHttpServletRequest bearerReq = new MockHttpServletRequest("GET", "/api/me");
        bearerReq.addHeader("Authorization", "Bearer " + login.token());

        Actor authenticated = (Actor) resolver.resolveArgument(
                actorParam, null, new ServletWebRequest(bearerReq), null);
        assertEquals(login.userId(), authenticated.userId());
        assertEquals(authenticated, RequestContext.getActor(bearerReq).orElseThrow());

        // 3. 缺少或非法 Authorization 头返回 401 UNAUTHORIZED
        MockHttpServletRequest anonReq = new MockHttpServletRequest("GET", "/api/me");
        BusinessException missingEx = assertThrows(
                BusinessException.class,
                () -> resolver.resolveArgument(actorParam, null, new ServletWebRequest(anonReq), null));
        assertEquals(CommonErrorCode.UNAUTHORIZED.code(), missingEx.code());

        MockHttpServletRequest badTokenReq = new MockHttpServletRequest("GET", "/api/me");
        badTokenReq.addHeader("Authorization", "Bearer invalid-token-xyz");
        BusinessException invalidEx = assertThrows(
                BusinessException.class,
                () -> resolver.resolveArgument(actorParam, null, new ServletWebRequest(badTokenReq), null));
        assertEquals(CommonErrorCode.UNAUTHORIZED.code(), invalidEx.code());
    }
}
