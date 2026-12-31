package com.yifulu.market.cases;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.identity.IdentityQueryService;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.identity.adapter.repository.RelationalAccessContext;
import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.model.valobj.UserRole;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.lang.reflect.Proxy;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

/**
 * 覆盖 Wave 1 P0 身份与鉴权优化回归：
 * <ul>
 *   <li>#14 {@link IdentityCases#changePassword} 将 42 万轮 PBKDF2 移出 {@code UserAccount FOR UPDATE} 事务并防御并发版本冲突；</li>
 *   <li>#23 单句鉴权快照错误码语义（零二次 {@code UserAccount} 点查）及 {@link IdentityQueryService#me} 消除二次查库。</li>
 * </ul>
 */
class IdentityAuthSnapshotAndPasswordTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-07-01T08:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    @Test
    void changePasswordRunsPbkdf2OutsideDbTransactionAndDetectsConcurrentVersionConflict() {
        var uow = new MemoryUnitOfWork();
        var activeTx = new AtomicBoolean(false);
        var verifyObservedInTx = new AtomicBoolean(false);
        var hashObservedInTx = new AtomicBoolean(false);
        var verifyCalls = new AtomicInteger();
        var hashCalls = new AtomicInteger();
        var realSecurity = new SecurityAdapter("test-secret-only-not-a-production-credential-123456");

        var trackingUow = new MemoryUnitOfWork.DelegatingUnitOfWork(uow) {
            @Override
            public <T> T readOnly(Function<ReadRepository, T> work) {
                activeTx.set(true);
                try {
                    return super.readOnly(work);
                } finally {
                    activeTx.set(false);
                }
            }

            @Override
            public <T> T transact(Function<Repository, T> work) {
                activeTx.set(true);
                try {
                    return super.transact(work);
                } finally {
                    activeTx.set(false);
                }
            }
        };

        var mutateDuringVerify = new AtomicBoolean(false);
        SecurityPort spySecurity = new SecurityPort() {
            @Override
            public String token() {
                return realSecurity.token();
            }

            @Override
            public String hash(String value) {
                return realSecurity.hash(value);
            }

            @Override
            public String hashBytes(byte[] bytes) {
                return realSecurity.hashBytes(bytes);
            }

            @Override
            public String hashPassword(String raw) {
                hashCalls.incrementAndGet();
                if (activeTx.get()) {
                    hashObservedInTx.set(true);
                }
                return realSecurity.hashPassword(raw);
            }

            @Override
            public String hashBuyerPassword(String raw) {
                hashCalls.incrementAndGet();
                if (activeTx.get()) {
                    hashObservedInTx.set(true);
                }
                return realSecurity.hashBuyerPassword(raw);
            }

            @Override
            public boolean matches(String raw, String stored) {
                verifyCalls.incrementAndGet();
                if (activeTx.get()) {
                    verifyObservedInTx.set(true);
                }
                boolean matched = realSecurity.matches(raw, stored);
                if (mutateDuringVerify.compareAndSet(true, false)) {
                    // 模拟在事务外验密窗口内，账号被另一请求并发修改 version
                    uow.transact(tx -> {
                        UserAccount current = tx.get(UserAccount.class, "u_pwd_1");
                        tx.save(current.bindPhone("13900139000"), current.version());
                        return null;
                    });
                }
                return matched;
            }

            @Override
            public String generatePickupCode() {
                return realSecurity.generatePickupCode();
            }
        };

        String initialHash = realSecurity.hashPassword("OldStrongPass!123");
        uow.transact(tx -> {
            tx.save(new UserAccount("u_pwd_1", 0, "buyer_pwd_1", initialHash, "", Set.of(), true), -1L);
            return null;
        });

        var support = new CaseSupport(
                trackingUow, new StrictJacksonJsonCodec(), spySecurity, FIXED_CLOCK, Settings.local());
        var identity = new IdentityCases(support, null, new AuthorizationCases(support));
        // 排除 IdentityCases 构造期初始化防时序攻击占位哈希的 1 次调用
        hashCalls.set(0);
        verifyCalls.set(0);
        hashObservedInTx.set(false);
        verifyObservedInTx.set(false);

        // 1) 正常改密：verifyPassword 与 hashPassword 均在数据库事务外执行
        var loginRes = identity.changePassword(
                new Actor("u_pwd_1"), "OldStrongPass!123", "NewStrongPass!456");
        assertFalse(loginRes.token().isBlank());
        assertEquals(1, verifyCalls.get());
        assertEquals(1, hashCalls.get());
        assertFalse(verifyObservedInTx.get(), "verifyPassword must run outside DB transaction");
        assertFalse(hashObservedInTx.get(), "hashPassword must run outside DB transaction");

        // 2) 事务外验密期间并发发生 version 变更 -> 写事务二次校验拒绝提交并抛出 VERSION_CONFLICT
        mutateDuringVerify.set(true);
        BusinessException conflict = assertThrows(
                BusinessException.class,
                () -> identity.changePassword(
                        new Actor("u_pwd_1"), "NewStrongPass!456", "ThirdStrongPass!789"));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), conflict.code());
    }

    @Test
    void authenticateUsesSingleAuthSnapshotWithoutSecondUserQueryAndPreservesErrorCodes() {
        var uow = new MemoryUnitOfWork();
        var userQueriesInReadOnly = new AtomicInteger();
        var observingUow = new MemoryUnitOfWork.DelegatingUnitOfWork(uow) {
            @Override
            public <T> T readOnly(Function<ReadRepository, T> work) {
                return super.readOnly(tx -> work.apply(countUserLookups(tx, userQueriesInReadOnly)));
            }
        };
        var security = new SecurityAdapter("test-secret-only-not-a-production-credential-123456");
        var support = new CaseSupport(
                observingUow, new StrictJacksonJsonCodec(), security, FIXED_CLOCK, Settings.local());
        var identity = new IdentityCases(support, null, new AuthorizationCases(support));

        String activeToken = security.token();
        String disabledActiveToken = security.token();
        String disabledRevokedToken = security.token();
        String deletedRevokedToken = security.token();
        String orphanToken = security.token();
        String expiredToken = security.token();
        String missingToken = security.token();

        uow.transact(tx -> {
            tx.save(new UserAccount("u_active", 0, "active_u", "h", "", "13800138001", Set.of(), true), -1L);
            tx.save(new UserAccount("u_disabled", 0, "disabled_u", "h", "", Set.of(), false), -1L);
            tx.save(new UserAccount("u_deleted", 0, "deleted_u_deleted", "", "", Set.of(), false), -1L);
            uow.userSessionStore().insert(new Session(
                    security.hash(activeToken), 0, "u_active", FIXED_NOW.plusSeconds(3600), false));
            uow.userSessionStore().insert(new Session(
                    security.hash(disabledActiveToken), 0, "u_disabled", FIXED_NOW.plusSeconds(3600), false));
            uow.userSessionStore().insert(new Session(
                    security.hash(disabledRevokedToken), 0, "u_disabled", FIXED_NOW.plusSeconds(3600), true));
            uow.userSessionStore().insert(new Session(
                    security.hash(deletedRevokedToken), 0, "u_deleted", FIXED_NOW.plusSeconds(3600), true));
            uow.userSessionStore().insert(new Session(
                    security.hash(orphanToken), 0, "u_missing", FIXED_NOW.plusSeconds(3600), false));
            uow.userSessionStore().insert(new Session(
                    security.hash(expiredToken), 0, "u_active", FIXED_NOW.minusSeconds(1), false));
            return null;
        });

        // 1) 正常鉴权：单句快照直接通过，零二次 UserAccount 查询
        Actor actor = identity.authenticate(activeToken);
        assertEquals("u_active", actor.userId());
        assertEquals(0, userQueriesInReadOnly.get(),
                "authenticate must not issue a second UserAccount lookup");

        // 2) 各类拒绝分支保持 100% 既有错误码语义
        assertEquals(CommonErrorCode.ACCOUNT_DISABLED.code(),
                assertThrows(BusinessException.class, () -> identity.authenticate(disabledActiveToken)).code());
        assertEquals(CommonErrorCode.ACCOUNT_DISABLED.code(),
                assertThrows(BusinessException.class, () -> identity.authenticate(disabledRevokedToken)).code());
        assertEquals(CommonErrorCode.UNAUTHORIZED.code(),
                assertThrows(BusinessException.class, () -> identity.authenticate(deletedRevokedToken)).code());
        assertEquals(CommonErrorCode.NOT_FOUND.code(),
                assertThrows(BusinessException.class, () -> identity.authenticate(orphanToken)).code());
        assertEquals(CommonErrorCode.UNAUTHORIZED.code(),
                assertThrows(BusinessException.class, () -> identity.authenticate(expiredToken)).code());
        assertEquals(CommonErrorCode.UNAUTHORIZED.code(),
                assertThrows(BusinessException.class, () -> identity.authenticate(missingToken)).code());
        assertEquals(0, userQueriesInReadOnly.get());
    }

    @Test
    void identityMeReturnsPhoneFromRelationalAccessContextWithoutSecondUserAccountLookup() {
        var uow = new MemoryUnitOfWork();
        var userQueries = new AtomicInteger();
        var pushedUserRoleStore = new UserRoleStore() {
            @Override
            public boolean grant(String userId, RoleScopeType scopeType, String scopeId, String roleCode) {
                return false;
            }

            @Override
            public boolean revoke(String userId, RoleScopeType scopeType, String scopeId, String roleCode) {
                return false;
            }

            @Override
            public int revokeAllByUser(String userId) {
                return 0;
            }

            @Override
            public List<UserRole> findByUser(String userId) {
                return List.of();
            }

            @Override
            public List<UserRole> findByUserAndScope(String userId, RoleScopeType scopeType, String scopeId) {
                return List.of();
            }

            @Override
            public List<UserRole> findByScope(RoleScopeType scopeType, String scopeId) {
                return List.of();
            }

            @Override
            public List<String> findUserIdsByRole(RoleScopeType scopeType, String scopeId, String roleCode) {
                return List.of();
            }

            @Override
            public List<String> findUserIdsByRoleForUpdate(RoleScopeType scopeType, String scopeId, String roleCode) {
                return List.of();
            }

            @Override
            public Optional<RelationalAccessContext> loadAccessContext(String userId) {
                return Optional.of(new RelationalAccessContext(
                        userId, "buyer_me", "13800138888", true, false, 0L,
                        Set.of(), Set.of(), Map.of(), Map.of()));
            }
        };

        var observingUow = new MemoryUnitOfWork.DelegatingUnitOfWork(uow) {
            @Override
            public <T> T readOnly(Function<ReadRepository, T> work) {
                return super.readOnly(tx -> work.apply(countUserLookups(tx, userQueries)));
            }

            @Override
            public UserRoleStore userRoleStore() {
                return pushedUserRoleStore;
            }
        };

        var support = new CaseSupport(
                observingUow,
                new StrictJacksonJsonCodec(),
                new SecurityAdapter("test-secret-only-not-a-production-credential-123456"),
                FIXED_CLOCK,
                Settings.local());
        var queryService = new IdentityQueryService(support);

        IdentityQueryService.IdentityView view = queryService.me(new Actor("u_me_1"));
        assertEquals("u_me_1", view.id());
        assertEquals("buyer_me", view.login());
        assertEquals("13800138888", view.phone());
        assertTrue(view.workspaces().contains("BUYER"));
        assertEquals(0, userQueries.get(),
                "IdentityQueryService.me() must reuse phone from AccessContext without a second UserAccount lookup");
    }

    private static ReadRepository countUserLookups(ReadRepository delegate, AtomicInteger counter) {
        return (ReadRepository) Proxy.newProxyInstance(
                ReadRepository.class.getClassLoader(),
                new Class<?>[]{ReadRepository.class},
                (proxy, method, args) -> {
                    if (("find".equals(method.getName()) || "get".equals(method.getName()))
                            && args != null && args.length >= 1 && args[0] == UserAccount.class) {
                        counter.incrementAndGet();
                    }
                    try {
                        return method.invoke(delegate, args);
                    } catch (java.lang.reflect.InvocationTargetException ex) {
                        throw ex.getTargetException();
                    }
                });
    }
}
