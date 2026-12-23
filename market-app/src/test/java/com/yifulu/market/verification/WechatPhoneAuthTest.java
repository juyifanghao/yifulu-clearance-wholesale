package com.yifulu.market.verification;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.identity.AccountDeleteRequestDTO;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.identity.IdentityQueryService;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.shared.adapter.port.WechatIdentityPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatAccessTokenManager;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatIdentityAdapter;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.infrastructure.gateway.dto.GatewayHttpResponse;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.types.BusinessException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

/** 微信小程序 wx.getPhoneNumber 动态令牌换取、账号加密绑定、冲突防重、跨端保留与注销释放测试。 */
class WechatPhoneAuthTest {
    private static final StrictJacksonJsonCodec JSON = new StrictJacksonJsonCodec();
    private static final Clock FIXED_CLOCK = Clock.fixed(Instant.parse("2026-12-23T06:00:00Z"), ZoneOffset.UTC);

    @Test
    void adapterExchangesPhoneCodeAndRefreshesExpiredTokenOnce() {
        var tokenCalls = new AtomicInteger();
        var phoneCalls = new AtomicInteger();
        List<String> requestedUris = new ArrayList<>();
        WechatIdentityAdapter.Wire wire = new WechatIdentityAdapter.Wire() {
            @Override
            public GatewayHttpResponse get(String uri) {
                throw new AssertionError("GET should not be called for phone exchange");
            }

            @Override
            public GatewayHttpResponse postJson(String uri, String body) {
                requestedUris.add(uri);
                if (uri.equals(WechatAccessTokenManager.TOKEN_URL)) {
                    int n = tokenCalls.incrementAndGet();
                    return new GatewayHttpResponse(
                            200, JSON.encode(Map.of("access_token", "tok_" + n, "expires_in", 7200)));
                }
                int call = phoneCalls.incrementAndGet();
                if (call == 1) {
                    return new GatewayHttpResponse(200, JSON.encode(Map.of("errcode", 40001, "errmsg", "expired")));
                }
                return new GatewayHttpResponse(
                        200,
                        JSON.encode(Map.of(
                                "errcode",
                                0,
                                "errmsg",
                                "ok",
                                "phone_info",
                                Map.of("purePhoneNumber", "13800138000", "phoneNumber", "+8613800138000"))));
            }
        };

        var adapter = new WechatIdentityAdapter(
                "wxf04b0b4fd86b4a1c", "secret_test", JSON, new WechatAccessTokenManager(FIXED_CLOCK), wire);
        String phone = adapter.exchangePhoneCode("phone_code_valid");

        assertEquals("13800138000", phone);
        assertEquals(2, tokenCalls.get(), "40001 应触发一次 stable_token 强刷");
        assertEquals(2, phoneCalls.get());
        assertTrue(requestedUris.get(1).contains("access_token=tok_1"));
        assertTrue(requestedUris.get(3).contains("access_token=tok_2"));
    }

    @Test
    void adapterRejectsInvalidCodeAndUnconfiguredCredentials() {
        var unconfigured = new WechatIdentityAdapter("", "", JSON);
        BusinessException notConfigured = assertThrows(
                BusinessException.class, () -> unconfigured.exchangePhoneCode("code_1"));
        assertEquals(IdentityErrorCode.WECHAT_LOGIN_NOT_CONFIGURED.code(), notConfigured.code());

        WechatIdentityAdapter.Wire rejectWire = new WechatIdentityAdapter.Wire() {
            @Override
            public GatewayHttpResponse get(String uri) {
                throw new AssertionError("unexpected GET");
            }

            @Override
            public GatewayHttpResponse postJson(String uri, String body) {
                if (uri.equals(WechatAccessTokenManager.TOKEN_URL)) {
                    return new GatewayHttpResponse(
                            200, JSON.encode(Map.of("access_token", "tok_ok", "expires_in", 7200)));
                }
                return new GatewayHttpResponse(200, JSON.encode(Map.of("errcode", 40029, "errmsg", "invalid code")));
            }
        };
        var adapter = new WechatIdentityAdapter(
                "wxf04b0b4fd86b4a1c", "secret_test", JSON, new WechatAccessTokenManager(FIXED_CLOCK), rejectWire);
        BusinessException rejected = assertThrows(
                BusinessException.class, () -> adapter.exchangePhoneCode("bad_code"));
        assertEquals(GatewayErrorCode.WECHAT_CODE_REJECTED.code(), rejected.code());
    }

    @Test
    void bindWechatPhonePersistsPreventsConflictPreservesAcrossCredentialChangesAndReleasesOnDelete() {
        try (var world = new MarketTestWorld()) {
            var wechatPort = new WechatIdentityPort() {
                @Override
                public String exchangeCode(String code) {
                    return "oid_" + code;
                }

                @Override
                public String exchangePhoneCode(String phoneCode) {
                    return switch (phoneCode) {
                        case "p_138" -> "13800138000";
                        case "p_139" -> "13900139000";
                        default -> throw new BusinessException(GatewayErrorCode.WECHAT_CODE_REJECTED);
                    };
                }
            };
            var identity = new IdentityCases(world.s, wechatPort, world.authorization);
            var identityQueries = new IdentityQueryService(world.s);

            var buyer1Login = identity.wechat("buyer_one");
            var buyer2Login = identity.wechat("buyer_two");
            Actor actor1 = new Actor(buyer1Login.userId());
            Actor actor2 = new Actor(buyer2Login.userId());

            // 1. 首次绑定与幂等重复绑定
            var bound = identity.bindWechatPhone(actor1, "p_138");
            assertEquals("13800138000", bound.phone());
            var idempotent = identity.bindWechatPhone(actor1, "p_138");
            assertEquals(bound.version(), idempotent.version());
            assertEquals("13800138000", identityQueries.me(actor1).phone());

            // 审计日志仅留脱敏手机号，不落明文
            var audits = world.s.auditLogStore().listKeyset(null, null, 20).items();
            var bindAudit = audits.stream()
                    .filter(a -> "identity.bindWechatPhone".equals(a.command()))
                    .findFirst()
                    .orElseThrow();
            assertTrue(bindAudit.requestKey().contains("138****8000"));
            assertFalse(bindAudit.requestKey().contains("13800138000"));

            // 2. 其他账号绑定同一手机号应报 409 PHONE_ALREADY_BOUND
            BusinessException conflict = assertThrows(
                    BusinessException.class, () -> identity.bindWechatPhone(actor2, "p_138"));
            assertEquals(IdentityErrorCode.PHONE_ALREADY_BOUND.code(), conflict.code());

            // 3. 绑定 PC 账密与修改密码均不得擦除已绑手机号
            var withCreds = identity.bindCredentials(actor1, "buyer1_pc", "StrongPass123!");
            assertEquals("13800138000", withCreds.phone());
            identity.changePassword(actor1, "StrongPass123!", "NewStrongPass456!");
            assertEquals("13800138000", identityQueries.me(actor1).phone());

            // 4. 注销账号后释放手机号，其他账号可重新绑定
            identity.deleteAccount(actor1, "del-phone-release-1", new AccountDeleteRequestDTO("DELETE"));
            var rebound = identity.bindWechatPhone(actor2, "p_138");
            assertEquals("13800138000", rebound.phone());
        }
    }
}
