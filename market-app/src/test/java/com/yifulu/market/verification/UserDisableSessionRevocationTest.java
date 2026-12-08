package com.yifulu.market.verification;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.Transport.Response;
import com.yifulu.market.api.dto.ScalarRequests.AccountDelete;
import com.yifulu.market.api.dto.ScalarRequests.UserStatusChange;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.ApiRouter;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.CoreVerification.ADMIN;
import static com.yifulu.market.verification.CoreVerification.Fixture;
import static org.junit.jupiter.api.Assertions.assertEquals;

/**
 * Issue #345 回归测试：管理员停用账号必须原子吊销该账号全部已有会话。
 *
 * <p>核心不变量：
 * <ul>
 *   <li>账号被停用期间，持旧 token 访问受保护接口返回 {@code 403 ACCOUNT_DISABLED}（兼容既有契约并驱动前端强制踢出）；</li>
 *   <li>账号被重新启用后，停用前签发的全部旧 token 均永久失效（返回 {@code 401 UNAUTHORIZED}），绝不复活；</li>
 *   <li>账号重新启用后重新登录签发的新 token 返回 {@code 200 OK}；</li>
 *   <li>正常登出与自助注销账号的已吊销 token 保持返回 {@code 401 UNAUTHORIZED}。</li>
 * </ul>
 */
class UserDisableSessionRevocationTest {
    private static final String PASSWORD = "DisableSession#1234";
    private Fixture f;
    private ApiRouter router;

    @BeforeEach
    void setUp() {
        f = new Fixture();
        router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs, f.commands);
    }

    @AfterEach
    void tearDown() {
        if (f != null) {
            f.close();
        }
    }

    private Response getMe(String token) {
        return router.handle(new Request("GET", "/api/me", Map.of(),
                Map.of("authorization", "Bearer " + token), "", "127.0.0.1"));
    }

    private Map<?, ?> json(Response r) {
        return (Map<?, ?>) f.json.parse(new String(r.body(), StandardCharsets.UTF_8));
    }

    @Test
    void disableRevokesAllSessionsAndReenableNeverResurrectsPreDisableTokens() {
        var session1 = f.identity.register("disable_target_1", PASSWORD);
        var session2 = f.identity.login("disable_target_1", PASSWORD);
        assertEquals(200, getMe(session1.token()).status());
        assertEquals(200, getMe(session2.token()).status());

        // 停用账号：停用期间旧 token 必须返回 403 ACCOUNT_DISABLED
        f.identity.changeStatus(ADMIN, f.key(),
                new UserStatusChange(session1.userId(), false, "风控停用"));

        var disabled1 = getMe(session1.token());
        assertEquals(403, disabled1.status());
        assertEquals("ACCOUNT_DISABLED", json(disabled1).get("code"));

        var disabled2 = getMe(session2.token());
        assertEquals(403, disabled2.status());
        assertEquals("ACCOUNT_DISABLED", json(disabled2).get("code"));

        // 停用期间密码登录返回 401 INVALID_CREDENTIALS
        var loginWhileDisabled = router.handle(new Request("POST", "/api/auth/login", Map.of(), Map.of(),
                f.json.encode(Map.of("login", "disable_target_1", "password", PASSWORD)), "127.0.0.1"));
        assertEquals(401, loginWhileDisabled.status());
        assertEquals("INVALID_CREDENTIALS", json(loginWhileDisabled).get("code"));

        // 重新启用账号：停用前所有旧 token 必须永久失效（401 UNAUTHORIZED），绝不复活
        f.identity.changeStatus(ADMIN, f.key(),
                new UserStatusChange(session1.userId(), true, "人工复核解封"));

        var resurrected1 = getMe(session1.token());
        assertEquals(401, resurrected1.status());
        assertEquals("UNAUTHORIZED", json(resurrected1).get("code"));

        var resurrected2 = getMe(session2.token());
        assertEquals(401, resurrected2.status());
        assertEquals("UNAUTHORIZED", json(resurrected2).get("code"));

        // 重新登录后签发的新 token 正常可用
        var fresh = f.identity.login("disable_target_1", PASSWORD);
        assertEquals(200, getMe(fresh.token()).status());
    }

    @Test
    void activeLogoutAndSelfDeletedAccountRevokedTokensReturn401Unauthorized() {
        var active = f.identity.register("logout_target_1", PASSWORD);
        f.identity.logout(active.token());
        var afterLogout = getMe(active.token());
        assertEquals(401, afterLogout.status());
        assertEquals("UNAUTHORIZED", json(afterLogout).get("code"));

        var toDelete = f.identity.register("delete_target_1", PASSWORD);
        f.identity.deleteAccount(new Actor(toDelete.userId()), f.key(), new AccountDelete("DELETE"));
        var afterDelete = getMe(toDelete.token());
        assertEquals(401, afterDelete.status());
        assertEquals("UNAUTHORIZED", json(afterDelete).get("code"));
    }
}
