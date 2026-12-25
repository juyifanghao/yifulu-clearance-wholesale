package com.yifulu.market.verification;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.identity.UserStatusChangeRequestDTO;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

/**
 * P1-B 账号安全与跨端身份桥接验证（change-password / bind-credentials / admin reset-password）。
 */
class IdentityAccountSecurityTest {
    private static MarketTestWorld createWorldWithMockWechat() {
        return new MarketTestWorld();
    }

    private static MockMvcApiDriver buildDriverWithMockWechat(
            MarketTestWorld world, Map<String, String> wechatCodeToOpenId) {
        var identity = new IdentityCases(
                world.s,
                code -> {
                    String openId = wechatCodeToOpenId.get(code);
                    if (openId == null) {
                        throw new IllegalStateException("Unexpected wx code: " + code);
                    }
                    return openId;
                },
                world.authorization);
        return MockMvcApiDriver.builder(world)
                .withIdentity(identity)
                .build();
    }

    private static void assertNoPlaintextSecretInAuditsAndReceipts(
            MemoryUnitOfWork db, String... secrets) {
        List<AuditEntry> audits = db.allAuditEntries();
        List<CommandReceipt> receipts = db.readOnly(tx -> tx.query(CommandReceipt.class, Repository.Query.all()));
        for (String secret : secrets) {
            if (secret == null || secret.isEmpty()) {
                continue;
            }
            for (AuditEntry audit : audits) {
                assertFalse(audit.command().contains(secret), "Audit command leaked secret");
                assertFalse(audit.targetId().contains(secret), "Audit targetId leaked secret");
                assertFalse(audit.requestKey().contains(secret), "Audit requestKey leaked secret");
            }
            for (CommandReceipt receipt : receipts) {
                assertFalse(receipt.command().contains(secret), "CommandReceipt leaked secret");
            }
        }
    }

    @Test
    void changePasswordVerifiesCurrentRevokesAllPriorSessionsAndWritesSanitizedAudit() {
        try (var world = createWorldWithMockWechat()) {
            var db = (MemoryUnitOfWork) world.db;
            var api = buildDriverWithMockWechat(world, Map.of("wx_pwd_user", "openid_pwd_only_01"));
            var codec = api.codec();

            String initialPass = "InitialPass#2026";
            String nextPass = "RotatedStrong#2026";

            // 1. 注册并创建两个活跃会话
            var reg = api.post("/api/auth/register",
                    codec.encode(Map.of("login", "sec_buyer_01", "password", initialPass)));
            assertEquals(200, reg.status());
            String token1 = String.valueOf(reg.dataMap(codec).get("token"));
            String userId = String.valueOf(reg.dataMap(codec).get("userId"));

            var login2 = api.post("/api/auth/login",
                    codec.encode(Map.of("login", "sec_buyer_01", "password", initialPass)));
            assertEquals(200, login2.status());
            String token2 = String.valueOf(login2.dataMap(codec).get("token"));
            assertNotEquals(token1, token2);

            // 2. 错误旧密码被拒绝且保留当前会话
            var wrongOld = api.post("/api/auth/change-password", token1,
                    codec.encode(Map.of("currentPassword", "WrongOldPass#999", "newPassword", nextPass)));
            assertEquals(401, wrongOld.status());
            assertEquals(CommonErrorCode.INVALID_CREDENTIALS.code(), wrongOld.code(codec));
            assertEquals(200, api.get("/api/me", token1).status());
            assertEquals(200, api.get("/api/me", token2).status());

            // 3. 弱密码与复用旧密码被拒绝（普通买家至少 8 位且需两种以上字符组合；7 位拒绝、单字符类拒绝）
            var tooShort = api.post("/api/auth/change-password", token1,
                    codec.encode(Map.of("currentPassword", initialPass, "newPassword", "Abc123!")));
            assertEquals(422, tooShort.status());
            assertEquals(GatewayErrorCode.PASSWORD_TOO_SHORT.code(), tooShort.code(codec));

            var singleClass = api.post("/api/auth/change-password", token1,
                    codec.encode(Map.of("currentPassword", initialPass, "newPassword", "abababababab")));
            assertEquals(422, singleClass.status());
            assertEquals(GatewayErrorCode.PASSWORD_TOO_WEAK.code(), singleClass.code(codec));

            var reuseOld = api.post("/api/auth/change-password", token1,
                    codec.encode(Map.of("currentPassword", initialPass, "newPassword", initialPass)));
            assertEquals(400, reuseOld.status());
            assertEquals(CommonErrorCode.INVALID_ARGUMENT.code(), reuseOld.code(codec));

            // 4. wx_* 无密码账号拒绝调用 change-password
            var wxReg = api.post("/api/auth/wechat", codec.encode(Map.of("code", "wx_pwd_user")));
            assertEquals(200, wxReg.status());
            String wxToken = String.valueOf(wxReg.dataMap(codec).get("token"));
            var wxChange = api.post("/api/auth/change-password", wxToken,
                    codec.encode(Map.of("currentPassword", initialPass, "newPassword", nextPass)));
            assertEquals(400, wxChange.status());
            assertEquals(CommonErrorCode.INVALID_ARGUMENT.code(), wxChange.code(codec));

            // 5. 成功修改密码：吊销全部旧会话并签发新会话令牌
            int receiptsBeforeChange = db.readOnly(tx -> tx.query(CommandReceipt.class, Repository.Query.all())).size();
            var changed = api.post("/api/auth/change-password", token1,
                    codec.encode(Map.of("currentPassword", initialPass, "newPassword", nextPass)));
            assertEquals(200, changed.status());
            assertEquals(receiptsBeforeChange,
                    db.readOnly(tx -> tx.query(CommandReceipt.class, Repository.Query.all())).size());
            String token3 = String.valueOf(changed.dataMap(codec).get("token"));
            assertEquals(userId, String.valueOf(changed.dataMap(codec).get("userId")));
            assertNotEquals(token1, token3);
            assertNotEquals(token2, token3);

            assertEquals(401, api.get("/api/me", token1).status());
            assertEquals(401, api.get("/api/me", token2).status());
            assertEquals(200, api.get("/api/me", token3).status());

            // 6. 旧密码不可再登录，新密码可登录
            assertEquals(401, api.post("/api/auth/login",
                    codec.encode(Map.of("login", "sec_buyer_01", "password", initialPass))).status());
            assertEquals(200, api.post("/api/auth/login",
                    codec.encode(Map.of("login", "sec_buyer_01", "password", nextPass))).status());

            // 7. 审计日志落库且绝无明文密码，无新增 command_receipt
            List<AuditEntry> audits = db.allAuditEntries();
            assertTrue(audits.stream()
                    .anyMatch(a -> "identity.changePassword".equals(a.command()) && userId.equals(a.targetId())));
            assertFalse(db.readOnly(tx -> tx.query(CommandReceipt.class, Repository.Query.all())).stream()
                    .anyMatch(r -> r.command().contains("changePassword")));
            assertNoPlaintextSecretInAuditsAndReceipts(db, initialPass, nextPass, "WrongOldPass#999");

            // 8. #744 回归：普通买家支持 8~11 位双字符组合改密；平台角色仍严格要求 >= 12 位
            var buyerNineChar = api.post("/api/auth/change-password", token3,
                    codec.encode(Map.of("currentPassword", nextPass, "newPassword", "NewPass99")));
            assertEquals(200, buyerNineChar.status());
            String token4 = String.valueOf(buyerNineChar.dataMap(codec).get("token"));
            assertEquals(200, api.post("/api/auth/login",
                    codec.encode(Map.of("login", "sec_buyer_01", "password", "NewPass99"))).status());

            // 赋予平台角色后，9 位密码被拒绝（仍保留 12 位门槛）
            db.transact(tx -> {
                db.userRoleStore().grant(userId, RoleScopeType.PLATFORM, "", PermissionCatalog.ROLE_SUPPORT);
                return null;
            });
            var platformShort = api.post("/api/auth/change-password", token4,
                    codec.encode(Map.of("currentPassword", "NewPass99", "newPassword", "Abc12345!")));
            assertEquals(422, platformShort.status());
            assertEquals(GatewayErrorCode.PASSWORD_TOO_SHORT.code(), platformShort.code(codec));
        }
    }

    @Test
    void changePasswordRateLimitsRepeatedWrongCurrentPasswordAttempts() {
        try (var world = createWorldWithMockWechat()) {
            var api = buildDriverWithMockWechat(world, Map.of());
            var codec = api.codec();

            var reg = api.post("/api/auth/register",
                    codec.encode(Map.of("login", "rate_limit_buyer", "password", "InitialRate#2026")));
            assertEquals(200, reg.status());
            String token = String.valueOf(reg.dataMap(codec).get("token"));

            for (int i = 0; i < 10; i++) {
                var failRes = api.post("/api/auth/change-password", token,
                        codec.encode(
                                Map.of("currentPassword", "WrongPassAttempt!" + i, "newPassword", "AnotherPass#2026")));
                assertEquals(401, failRes.status(), "Attempt #" + (i + 1) + " should return 401");
            }
            var limited = api.post("/api/auth/change-password", token,
                    codec.encode(Map.of("currentPassword", "WrongPassAttempt!10", "newPassword", "AnotherPass#2026")));
            assertEquals(429, limited.status());
            assertEquals(CommonErrorCode.RATE_LIMITED.code(), limited.code(codec));
        }
    }

    @Test
    void bindCredentialsBridgesWechatAccountToPcLoginWhilePreservingUserIdAndOpenId() {
        try (var world = createWorldWithMockWechat()) {
            var db = (MemoryUnitOfWork) world.db;
            var api = buildDriverWithMockWechat(world, Map.of("mp_code_bridge", "wx_openid_bridge_99"));
            var codec = api.codec();

            // 先占用一个已有 PC 登录名
            String takenPass = "TakenAccount#2026";
            assertEquals(200, api.post("/api/auth/register",
                    codec.encode(Map.of("login", "taken_pc_login", "password", takenPass))).status());

            // 1. 微信小程序用户首次授权登录（生成 wx_* 登录名，无密码）
            var wxLoginRes = api.post("/api/auth/wechat", codec.encode(Map.of("code", "mp_code_bridge")));
            assertEquals(200, wxLoginRes.status());
            String wxToken = String.valueOf(wxLoginRes.dataMap(codec).get("token"));
            String userId = String.valueOf(wxLoginRes.dataMap(codec).get("userId"));

            UserAccount initialAccount = db.readOnly(tx -> tx.get(UserAccount.class, userId));
            assertTrue(initialAccount.login().startsWith("wx_"));
            assertTrue(initialAccount.passwordHash().isEmpty());
            assertEquals("wx_openid_bridge_99", initialAccount.openId());

            // 2. 非法登录名 / 弱密码 / 重复登录名校验
            var badPrefix = api.post("/api/auth/bind-credentials", wxToken,
                    codec.encode(Map.of("login", "wx_spoofed_01", "password", "BridgePass#2026")));
            assertEquals(422, badPrefix.status());
            assertEquals(IdentityErrorCode.INVALID_LOGIN.code(), badPrefix.code(codec));

            var weakPwd = api.post("/api/auth/bind-credentials", wxToken,
                    codec.encode(Map.of("login", "bridge_buyer_01", "password", "123456789012")));
            assertEquals(422, weakPwd.status());
            assertEquals(GatewayErrorCode.PASSWORD_TOO_WEAK.code(), weakPwd.code(codec));

            var dupLogin = api.post("/api/auth/bind-credentials", wxToken,
                    codec.encode(Map.of("login", "taken_pc_login", "password", "BridgePass#2026")));
            assertEquals(422, dupLogin.status());
            assertEquals(IdentityErrorCode.LOGIN_ALREADY_EXISTS.code(), dupLogin.code(codec));

            // 3. 成功绑定 PC 账号与合规买家密码（8~11 位双字符组合同样允许，与 register 策略一致）
            String boundPass = "Bridge88ab";
            var boundRes = api.post("/api/auth/bind-credentials", wxToken,
                    codec.encode(Map.of("login", "Bridge_Buyer_01", "password", boundPass)));
            assertEquals(200, boundRes.status());
            assertEquals(userId, String.valueOf(boundRes.dataMap(codec).get("id")));
            assertEquals("bridge_buyer_01", String.valueOf(boundRes.dataMap(codec).get("login")));

            UserAccount updatedAccount = db.readOnly(tx -> tx.get(UserAccount.class, userId));
            assertEquals("bridge_buyer_01", updatedAccount.login());
            assertEquals("wx_openid_bridge_99", updatedAccount.openId());
            assertFalse(updatedAccount.passwordHash().isBlank());

            // 4. 绑定后原小程序会话仍有效，/api/me 返回新登录名
            var meRes = api.get("/api/me", wxToken);
            assertEquals(200, meRes.status());
            assertEquals("bridge_buyer_01", String.valueOf(meRes.dataMap(codec).get("login")));

            // 5. PC Web 账号密码登录 & 小程序 wx.login 登录均映射到同一 userId
            var pcLoginRes = api.post("/api/auth/login",
                    codec.encode(Map.of("login", "bridge_buyer_01", "password", boundPass)));
            assertEquals(200, pcLoginRes.status());
            assertEquals(userId, String.valueOf(pcLoginRes.dataMap(codec).get("userId")));

            var mpReloginRes = api.post("/api/auth/wechat", codec.encode(Map.of("code", "mp_code_bridge")));
            assertEquals(200, mpReloginRes.status());
            assertEquals(userId, String.valueOf(mpReloginRes.dataMap(codec).get("userId")));

            // 6. 已绑定账号禁止再次 bind-credentials（409 CONFLICT）
            var rebind = api.post("/api/auth/bind-credentials", wxToken,
                    codec.encode(Map.of("login", "another_login_02", "password", "AnotherStrong#2026")));
            assertEquals(409, rebind.status());
            assertEquals(CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code(), rebind.code(codec));

            // 7. 审计日志含 identity.bindCredentials 且绝无明文密码
            assertTrue(db.allAuditEntries().stream()
                    .anyMatch(a -> "identity.bindCredentials".equals(a.command()) && userId.equals(a.targetId())));
            assertNoPlaintextSecretInAuditsAndReceipts(db, boundPass, takenPass);
        }
    }

    @Test
    void adminResetPasswordEnforcesAdminRbacForbidsSelfResetRevokesSessionsAndAuditsReason() {
        try (var world = createWorldWithMockWechat()) {
            var db = (MemoryUnitOfWork) world.db;
            var api = buildDriverWithMockWechat(world, Map.of("wx_unbound_reset", "openid_unbound_reset"));
            var codec = api.codec();

            // 1. 初始化平台管理员 + 客服人员（非 ADMIN）+ 普通买家 + 未绑定 wx_* 用户
            String adminPass = "PlatformAdmin#2026";
            String secondAdminPass = "SecondAdmin#2026";
            String supportPass = "SupportStaff#2026";
            String targetOldPass = "TargetBuyerOld#2026";
            String targetResetPass = "TargetBuyerReset#2026";

            UserAccount adminAcc = world.identity.bootstrap("sec_root_admin", adminPass);
            UserAccount admin2Acc = world.identity.bootstrap("sec_second_admin", secondAdminPass);
            var adminLogin = api.post("/api/auth/login",
                    codec.encode(Map.of("login", adminAcc.login(), "password", adminPass)));
            assertEquals(200, adminLogin.status());
            String adminToken = String.valueOf(adminLogin.dataMap(codec).get("token"));

            var supportReg = api.post("/api/auth/register",
                    codec.encode(Map.of("login", "sec_support_01", "password", supportPass)));
            assertEquals(200, supportReg.status());
            String supportToken = String.valueOf(supportReg.dataMap(codec).get("token"));
            String supportUserId = String.valueOf(supportReg.dataMap(codec).get("userId"));
            db.transact(tx -> {
                db.userRoleStore().grant(supportUserId, RoleScopeType.PLATFORM, "", PermissionCatalog.ROLE_SUPPORT);
                return null;
            });

            var targetReg = api.post("/api/auth/register",
                    codec.encode(Map.of("login", "sec_target_user", "password", targetOldPass)));
            assertEquals(200, targetReg.status());
            String targetToken1 = String.valueOf(targetReg.dataMap(codec).get("token"));
            String targetUserId = String.valueOf(targetReg.dataMap(codec).get("userId"));

            var targetLogin2 = api.post("/api/auth/login",
                    codec.encode(Map.of("login", "sec_target_user", "password", targetOldPass)));
            assertEquals(200, targetLogin2.status());
            String targetToken2 = String.valueOf(targetLogin2.dataMap(codec).get("token"));

            var wxUnbound = api.post("/api/auth/wechat", codec.encode(Map.of("code", "wx_unbound_reset")));
            assertEquals(200, wxUnbound.status());
            String wxUnboundUserId = String.valueOf(wxUnbound.dataMap(codec).get("userId"));

            // 2. 非 ADMIN 客服调用 -> 403 FORBIDDEN
            var nonAdminRes = api.post("/api/auth/admin/reset-password", supportToken,
                    codec.encode(Map.of("userId", targetUserId, "newPassword", targetResetPass, "reason", "越权重置")));
            assertEquals(403, nonAdminRes.status());
            assertEquals(CommonErrorCode.FORBIDDEN.code(), nonAdminRes.code(codec));
            assertEquals(200, api.get("/api/me", targetToken1).status());

            // 3. 管理员自重置 -> 403 FORBIDDEN
            var selfResetRes = api.post("/api/auth/admin/reset-password", adminToken,
                    codec.encode(Map.of("userId", adminAcc.id(), "newPassword", targetResetPass, "reason", "自重置测试")));
            assertEquals(403, selfResetRes.status());
            assertEquals(CommonErrorCode.FORBIDDEN.code(), selfResetRes.code(codec));

            // 4. 重置另一名系统管理员 -> 422 ADMIN_CANNOT_BE_CHANGED_HERE
            var otherAdminRes = api.post("/api/auth/admin/reset-password", adminToken,
                    codec.encode(
                            Map.of("userId", admin2Acc.id(), "newPassword", targetResetPass, "reason", "越权重置其他管理员")));
            assertEquals(422, otherAdminRes.status());
            assertEquals(IdentityErrorCode.ADMIN_CANNOT_BE_CHANGED_HERE.code(), otherAdminRes.code(codec));

            // 5. 未绑定 PC 凭证的 wx_* 账号不可直接重置密码
            var unboundReset = api.post("/api/auth/admin/reset-password", adminToken,
                    codec.encode(Map.of("userId", wxUnboundUserId, "newPassword", targetResetPass, "reason", "未绑定测试")));
            assertEquals(400, unboundReset.status());
            assertEquals(CommonErrorCode.INVALID_ARGUMENT.code(), unboundReset.code(codec));

            // 6. 弱密码与空原因拦截
            var weakReset = api.post("/api/auth/admin/reset-password", adminToken,
                    codec.encode(Map.of("userId", targetUserId, "newPassword", "Weak123!", "reason", "重置原因")));
            assertEquals(422, weakReset.status());
            assertEquals(GatewayErrorCode.PASSWORD_TOO_SHORT.code(), weakReset.code(codec));

            var blankReason = api.post("/api/auth/admin/reset-password", adminToken,
                    codec.encode(Map.of("userId", targetUserId, "newPassword", targetResetPass, "reason", "   ")));
            assertEquals(400, blankReason.status());

            // 7. 管理员合法重置目标用户密码：立即吊销目标用户全部会话并写审计日志
            String resetReason = "核实企业主体身份后重置登录密码";
            var okReset = api.post("/api/auth/admin/reset-password", adminToken,
                    codec.encode(
                            Map.of("userId", targetUserId, "newPassword", targetResetPass, "reason", resetReason)));
            assertEquals(200, okReset.status());
            assertEquals(targetUserId, String.valueOf(okReset.dataMap(codec).get("id")));

            // 目标用户全部现有会话立即失效
            assertEquals(401, api.get("/api/me", targetToken1).status());
            assertEquals(401, api.get("/api/me", targetToken2).status());

            // 旧密码失效，新密码可用
            assertEquals(401, api.post("/api/auth/login",
                    codec.encode(Map.of("login", "sec_target_user", "password", targetOldPass))).status());
            assertEquals(200, api.post("/api/auth/login",
                    codec.encode(Map.of("login", "sec_target_user", "password", targetResetPass))).status());

            // 审计日志包含操作人、目标用户、原因，绝无明文密码
            List<AuditEntry> audits = db.allAuditEntries();
            assertTrue(audits.stream().anyMatch(a -> "platform.resetUserPassword".equals(a.command())
                    && adminAcc.id().equals(a.ownerId())
                    && targetUserId.equals(a.targetId())
                    && a.requestKey().contains(resetReason)));
            assertNoPlaintextSecretInAuditsAndReceipts(
                    db, adminPass, secondAdminPass, supportPass, targetOldPass, targetResetPass);
        }
    }

    @Test
    void adminResetPasswordRejectsDisabledAccountWith403AndSkipsPbkdf2ForInvalidPasswords() {
        try (var world = createWorldWithMockWechat()) {
            var db = (MemoryUnitOfWork) world.db;
            var api = buildDriverWithMockWechat(world, Map.of());
            var codec = api.codec();

            String adminPass = "DisabledTestAdmin#2026";
            String userOldPass = "DisabledUserOld#2026";
            String userNewPass = "DisabledUserNew#2026";

            UserAccount adminAcc = world.identity.bootstrap("sec_disabled_admin", adminPass);
            var adminLogin = api.post("/api/auth/login",
                    codec.encode(Map.of("login", adminAcc.login(), "password", adminPass)));
            assertEquals(200, adminLogin.status());
            String adminToken = String.valueOf(adminLogin.dataMap(codec).get("token"));

            var userReg = api.post("/api/auth/register",
                    codec.encode(Map.of("login", "sec_disabled_target", "password", userOldPass)));
            assertEquals(200, userReg.status());
            String disabledUserId = String.valueOf(userReg.dataMap(codec).get("userId"));

            world.identity.changeStatus(new Actor(adminAcc.id()), world.key(),
                    new UserStatusChangeRequestDTO(disabledUserId, false, "账号违规停用"));
            UserAccount disabledBefore = db.readOnly(tx -> tx.get(UserAccount.class, disabledUserId));
            assertFalse(disabledBefore.enabled());

            var disabledReset = api.post("/api/auth/admin/reset-password", adminToken,
                    codec.encode(Map.of(
                            "userId", disabledUserId,
                            "newPassword", userNewPass,
                            "reason", "尝试重置已停用账号")));
            assertEquals(422, disabledReset.status());
            assertEquals(IdentityErrorCode.TARGET_ACCOUNT_DISABLED.code(), disabledReset.code(codec));

            UserAccount disabledAfter = db.readOnly(tx -> tx.get(UserAccount.class, disabledUserId));
            assertEquals(disabledBefore.version(), disabledAfter.version());
            assertEquals(disabledBefore.passwordHash(), disabledAfter.passwordHash());

            // 校验 legacy user.platformRoles() 含 ROLE_ADMIN 但无 RoleBinding 时亦受 ADMIN_CANNOT_BE_CHANGED_HERE 保护
            db.transact(tx -> {
                var legacyAdmin = new UserAccount(
                        "usr_legacy_admin_1", 0, "legacy_admin_1",
                        world.s.security.hashPassword("LegacyAdminPass#2026"),
                        "", Set.of(PermissionCatalog.ROLE_ADMIN), true);
                tx.save(legacyAdmin, -1);
                return null;
            });
            var legacyAdminReset = api.post("/api/auth/admin/reset-password", adminToken,
                    codec.encode(Map.of(
                            "userId", "usr_legacy_admin_1",
                            "newPassword", userNewPass,
                            "reason", "越权重置旧快照管理员")));
            assertEquals(422, legacyAdminReset.status());
            assertEquals(IdentityErrorCode.ADMIN_CANNOT_BE_CHANGED_HERE.code(), legacyAdminReset.code(codec));

            // 验证 invalid / single-class / weak 密码在调用 SecurityPort.hashPassword 之前被拦截，绝不浪费 210k PBKDF2
            AtomicInteger hashCalls = new AtomicInteger();
            SecurityPort delegateSecurity = new SecurityAdapter("test-secret-only-not-a-production-credential-123456");
            SecurityPort countingSecurity = new SecurityPort() {
                @Override
                public String token() {
                    return delegateSecurity.token();
                }

                @Override
                public String hash(String text) {
                    return delegateSecurity.hash(text);
                }

                @Override
                public String hashBytes(byte[] bytes) {
                    return delegateSecurity.hashBytes(bytes);
                }

                @Override
                public String hashPassword(String text) {
                    hashCalls.incrementAndGet();
                    return delegateSecurity.hashPassword(text);
                }

                @Override
                public boolean matches(String text, String hash) {
                    return delegateSecurity.matches(text, hash);
                }

                @Override
                public String generatePickupCode() {
                    return delegateSecurity.generatePickupCode();
                }
            };
            var countingSupport = new CaseSupport(
                    db, world.json, countingSecurity, world.clock, world.s.settings());
            var countingIdentity = new IdentityCases(countingSupport, null, world.authorization);
            hashCalls.set(0); // exclude dummyPasswordHash initialization

            Actor adminActor = new Actor(adminAcc.id());
            BusinessException shortEx = org.junit.jupiter.api.Assertions.assertThrows(
                    BusinessException.class,
                    () -> countingIdentity.adminResetPassword(adminActor, disabledUserId, "Short1!", "测试"));
            assertEquals(GatewayErrorCode.PASSWORD_TOO_SHORT.code(), shortEx.code());

            BusinessException singleClassEx = org.junit.jupiter.api.Assertions.assertThrows(
                    BusinessException.class,
                    () -> countingIdentity.adminResetPassword(adminActor, disabledUserId, "abababababab", "测试"));
            assertEquals(GatewayErrorCode.PASSWORD_TOO_WEAK.code(), singleClassEx.code());

            BusinessException asciiSeqEx = org.junit.jupiter.api.Assertions.assertThrows(
                    BusinessException.class,
                    () -> countingIdentity.adminResetPassword(adminActor, disabledUserId, "0123456789:;", "测试"));
            assertEquals(GatewayErrorCode.PASSWORD_TOO_WEAK.code(), asciiSeqEx.code());

            assertEquals(0, hashCalls.get(),
                    "Invalid/weak passwords must never trigger PBKDF2 hashPassword()");
        }
    }
}
