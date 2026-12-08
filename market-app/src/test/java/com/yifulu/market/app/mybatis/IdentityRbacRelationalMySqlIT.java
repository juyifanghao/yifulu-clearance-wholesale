package com.yifulu.market.app.mybatis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.mybatis.identity.IdentityRbacSeedHelper;
import com.yifulu.market.app.mybatis.identity.SqlCountingDataSource;
import com.yifulu.market.domain.identity.adapter.repository.RbacRelationalRepository;
import com.yifulu.market.domain.identity.adapter.repository.RelationalAccessContext;
import com.yifulu.market.domain.identity.adapter.repository.SessionRelationalRepository;
import com.yifulu.market.domain.identity.adapter.repository.UserAccountRelationalRepository;
import com.yifulu.market.domain.identity.model.aggregate.PermissionRevision;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccountLifecycleState;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.identity.model.valobj.MerchantScope;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.crypto.FieldCryptoErrorCode;
import com.yifulu.market.infrastructure.crypto.FieldCryptoException;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate;
import com.yifulu.market.infrastructure.mybatis.identity.IdentityMyBatisSupport;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisRbacRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisSessionRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisUserAccountRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.identity.RbacMapper;
import com.yifulu.market.infrastructure.mybatis.identity.UserAccountMapper;
import com.yifulu.market.infrastructure.mybatis.identity.UserSessionMapper;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.SQLIntegrityConstraintViolationException;
import java.sql.Statement;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.output.MigrateResult;
import org.junit.jupiter.api.Test;

/**
 * 阶段 2 业务域 #1（身份与 RBAC）真实本机 MySQL 8.0.31 全量集成验证与 SQL 预算基准。
 *
 * <p>自动创建并在 {@code finally} 清理专属临时库 {@code yifulu_phase2_identity_<uuid>_test}：
 * <ol>
 *   <li>Flyway V1–V4 全量建表与 {@link MyBatisConfigurationGuard#verify(SqlSessionFactory)}；</li>
 *   <li>灌入 200 商家 + 60 供应商 + 300 无关用户 + 1,000 条无关角色绑定真实数据并执行 {@code ANALYZE TABLE}；</li>
 *   <li>验证 {@code UserAccount} / {@code Session} / {@code RoleDefinition} / {@code RoleBinding} /
 *       {@code PermissionRevision}（含 8 线程 {@link CyclicBarrier} 并发自增）全量往返忠实性、乐观锁冲突、
 *       唯一约束受控翻译与 AAD 跨行密文搬运拦截；</li>
 *   <li>实测 {@code loadAccessContext}（{@code /api/me}）SQL 条数 ≤ 4 条及停用角色/停用供应商零泄漏；</li>
 *   <li>对 {@code identity/} 下注册的全部 SELECT/UPDATE/DELETE 语句执行 {@link MyBatisExplainGate} 零全表/全索引扫描门禁。</li>
 * </ol>
 */
class IdentityRbacRelationalMySqlIT {
    private static final Pattern JDBC_BASE_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]*)(\\?.*)?$");
    private static final String TEMP_DB_PREFIX = "yifulu_phase2_identity_";
    private static final String AES_KEY_1_HEX = "101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f";
    private static final String AES_KEY_2_HEX = "f0e1d2c3b4a5968778695a4b3c2d1e0f0f1e2d3c4b5a69788796a5b4c3d2e1f0";
    private static final String HMAC_KEY_HEX = "aa55aa55aa55aa55aa55aa55aa55aa5500112233445566778899aabbccddeeff";
    private static final Instant ANCHOR_NOW = Instant.parse("2026-12-07T02:00:00Z");

    @Test
    void identityRbacRepositoriesSqlBudgetConcurrencyAndExplainGateOnRealMysql() throws Exception {
        MysqlTarget target = resolveMysqlTarget();
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String tempDb = TEMP_DB_PREFIX + suffix + "_test";
        String tempJdbcUrl = target.prefixUrl() + tempDb + target.querySuffix();

        try (Connection admin = DriverManager.getConnection(target.adminJdbcUrl(), target.user(), target.password())) {
            recreateTempDatabase(admin, tempDb);
            try (HikariDataSource rawPool = createPool(tempJdbcUrl, target.user(), target.password())) {
                MigrateResult migrateResult = Flyway.configure()
                        .dataSource(rawPool)
                        .locations("classpath:db/migration-v2")
                        .load()
                        .migrate();
                assertEquals(4, migrateResult.migrationsExecuted);
                assertEquals("4", migrateResult.targetSchemaVersion);

                FieldCipher cipher = FieldCipher.fromKeyringSpec(
                        "k1:" + AES_KEY_1_HEX + ",k2:" + AES_KEY_2_HEX, "k2");
                BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipher);
                var crypto = new FieldCryptoSupport(cipher, hasher);
                Clock fixedClock = Clock.fixed(ANCHOR_NOW, ZoneOffset.UTC);

                IdentityRbacSeedHelper.SeedAnchors anchors = IdentityRbacSeedHelper.seedW6ScaleDataset(
                        rawPool, crypto, ANCHOR_NOW);

                var countingDataSource = new SqlCountingDataSource(rawPool);
                SqlSessionFactory sessionFactory = MyBatisConfigurationGuard.buildGuardedSessionFactory(
                        countingDataSource, IdentityMyBatisSupport.mapperClasses());
                MyBatisConfigurationGuard.verify(sessionFactory);

                UserAccountRelationalRepository userRepo = new MyBatisUserAccountRelationalRepository(
                        sessionFactory, crypto, fixedClock);
                SessionRelationalRepository sessionRepo = new MyBatisSessionRelationalRepository(
                        sessionFactory, fixedClock);
                RbacRelationalRepository rbacRepo = new MyBatisRbacRelationalRepository(
                        sessionFactory, crypto, fixedClock);

                // 1) 在 200 商家 / 60 供应商 / 300 用户 / 1,000 绑定规模下实测 /api/me SQL 预算与防泄漏
                verifyLoadAccessContextSqlBudgetAndIsolation(countingDataSource, rbacRepo, anchors);

                // 2) 全量 MyBatisExplainGate 零全表/全索引扫描门禁（全部 identity Mapper SELECT/UPDATE/DELETE）
                verifyAllIdentityStatementsExplainGate(sessionFactory, rawPool, anchors);

                // 3) UserAccount 全量读写、盲索引、分页、乐观锁、唯一约束受控错误码、AAD 跨行防搬运
                verifyUserAccountRoundTripOptimisticLockAndAad(rawPool, userRepo);

                // 4) Session 点查、乐观锁、revokeAllActiveAndExpiredByUserId（ACTIVE + EXPIRED -> REVOKED）与过期清理
                verifySessionLifecycleAndRevokeAll(sessionRepo);

                // 5) RoleDefinition（含空权限集）、RoleBinding、PermissionRevision 8 线程并发自增
                verifyRoleDefinitionBindingAndConcurrentRevision(rbacRepo, anchors);

                // 6) MF-1 并发单快照一致性回归：写线程原子翻转角色绑定与 PLATFORM 修订号，读线程并发 loadAccessContext 零撕裂读且仍 ≤ 4 SQL
                verifyLoadAccessContextConsistentSnapshotUnderConcurrency(
                        rawPool, countingDataSource, rbacRepo, anchors);
            } finally {
                dropTempDatabaseQuietly(admin, tempDb);
            }
        }
    }

    private static void verifyLoadAccessContextSqlBudgetAndIsolation(
            SqlCountingDataSource countingDataSource,
            RbacRelationalRepository rbacRepo,
            IdentityRbacSeedHelper.SeedAnchors anchors) {
        countingDataSource.reset();
        RelationalAccessContext ctx = rbacRepo.loadAccessContext(anchors.targetUserId()).orElseThrow();
        int sqlCount = countingDataSource.count();
        List<String> executed = countingDataSource.executedSqls();
        assertTrue(sqlCount >= 1 && sqlCount <= 4,
                "loadAccessContext 必须以 ≤ 4 条索引 SQL 完成（W6 基线为 617 条），实际=" + sqlCount + " SQL=" + executed);

        assertEquals(anchors.targetUserId(), ctx.userId());
        assertEquals(anchors.targetLogin(), ctx.login());
        assertTrue(ctx.enabled());
        assertFalse(ctx.admin());
        assertEquals(7L, ctx.platformRevision());
        assertEquals(Set.of("FINANCE_OPS"), ctx.platformRoles());
        assertEquals(
                Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY, PermissionCatalog.PLATFORM_RECONCILIATION_READ),
                ctx.platformPermissions());

        // 商家作用域：m_001（有效角色 + 停用自定义角色必须过滤）、m_002（有效角色）、m_004（直属店主）；
        // m_003（仅有停用角色）与 m_005（仅有停用绑定）绝不可泄漏！
        assertEquals(Set.of(anchors.merchant1Id(), anchors.merchant2Id(), anchors.merchant4OwnedId()),
                ctx.merchants().keySet(),
                "商家集合必须精确排除仅绑定停用角色或已停用绑定的商家");

        MerchantScope m1 = ctx.merchants().get(anchors.merchant1Id());
        assertNotNull(m1);
        assertEquals("易富路批发主体_001", m1.merchantName());
        assertEquals("ACTIVE", m1.merchantState());
        assertFalse(m1.owner());
        assertEquals(3L, m1.revision());
        assertEquals(Set.of("M1_FULFILL"), m1.roles(), "停用自定义角色 M1_DISABLED_CUSTOM 绝不可泄漏");
        assertEquals(Set.of(PermissionCatalog.MERCHANT_ORDER_READ, PermissionCatalog.MERCHANT_ORDER_SHIP),
                m1.permissions(), "停用自定义角色的权限绝不可泄漏");
        assertFalse(m1.permissions().contains(PermissionCatalog.MERCHANT_STAFF_MANAGE));

        MerchantScope m2 = ctx.merchants().get(anchors.merchant2Id());
        assertNotNull(m2);
        assertEquals("易富路批发主体_002", m2.merchantName());
        assertEquals(5L, m2.revision());
        assertEquals(Set.of("M2_AFTERSALES"), m2.roles());
        assertEquals(Set.of(PermissionCatalog.MERCHANT_AFTERSALES_READ, PermissionCatalog.MERCHANT_REFUND_REQUEST),
                m2.permissions());

        MerchantScope m4 = ctx.merchants().get(anchors.merchant4OwnedId());
        assertNotNull(m4);
        assertEquals("易富路批发主体_004", m4.merchantName());
        assertTrue(m4.owner(), "直属店主无 role_binding 也必须进入商家作用域并标记 owner=true");
        assertEquals(9L, m4.revision());
        assertTrue(m4.permissions().contains(PermissionCatalog.MERCHANT_STAFF_MANAGE));
        assertTrue(m4.allows(PermissionCatalog.MERCHANT_SHOP_EDIT));

        // 活跃供应商：sup_001 在列，停用供应商 sup_002 必须被过滤！
        assertEquals(Set.of(anchors.activeSupplierId()), ctx.suppliers().keySet(),
                "已停用供应商 sup_002 绝不可泄漏进活跃供应商作用域");
        var activeSup = ctx.suppliers().get(anchors.activeSupplierId());
        assertEquals(anchors.merchant1Id(), activeSup.merchantId());
        assertEquals("慈溪源头工厂_001", activeSup.supplierName());
        assertTrue(activeSup.isActive());

        // 领域 AccessContext 无损转换核验
        var domainCtx = ctx.toAccessContext();
        assertEquals(ctx.platformRevision(), domainCtx.platformRevision());
        assertEquals(ctx.merchants().keySet(), domainCtx.merchants().keySet());
        assertEquals(ctx.suppliers().keySet(), domainCtx.suppliers().keySet());

        // 纯买家（0 角色/0 商家/0 供应商）同样 ≤ 4 条 SQL
        countingDataSource.reset();
        RelationalAccessContext buyerCtx = rbacRepo.loadAccessContext(anchors.pureBuyerUserId()).orElseThrow();
        assertTrue(countingDataSource.count() <= 4);
        assertTrue(buyerCtx.platformRoles().isEmpty());
        assertTrue(buyerCtx.merchants().isEmpty());
        assertTrue(buyerCtx.suppliers().isEmpty());

        // 首尾空白归一化点查与停用账号 toAccessContext() 防御性拦截
        RelationalAccessContext paddedCtx = rbacRepo.loadAccessContext("  " + anchors.targetUserId() + " ")
                .orElseThrow();
        assertEquals(anchors.targetUserId(), paddedCtx.userId());
        RelationalAccessContext disabledCtx = rbacRepo.loadAccessContext("u_bg_271").orElseThrow();
        assertFalse(disabledCtx.enabled());
        BusinessException disabledEx = assertThrows(BusinessException.class, disabledCtx::toAccessContext);
        assertEquals(CommonErrorCode.ACCOUNT_DISABLED.code(), disabledEx.code());

        // 不存在用户仅执行 1 条 SQL 并返回 Optional.empty()
        countingDataSource.reset();
        assertTrue(rbacRepo.loadAccessContext("u_non_existent").isEmpty());
        assertEquals(1, countingDataSource.count());
    }

    private static void verifyAllIdentityStatementsExplainGate(
            SqlSessionFactory sessionFactory,
            DataSource rawDataSource,
            IdentityRbacSeedHelper.SeedAnchors anchors) {
        String userPrefix = UserAccountMapper.class.getName() + ".";
        String sessionPrefix = UserSessionMapper.class.getName() + ".";
        String rbacPrefix = RbacMapper.class.getName() + ".";

        Map<String, Object> sampleParams = new LinkedHashMap<>();
        sampleParams.put(userPrefix + "selectById", Map.of("id", anchors.targetUserId()));
        sampleParams.put(userPrefix + "selectByLoginBlindIndex", Map.of("loginBidx", anchors.targetLoginBidx()));
        sampleParams.put(userPrefix + "selectByOpenIdBlindIndex", Map.of("openIdBidx", anchors.bgOpenIdBidx()));
        sampleParams.put(userPrefix + "selectByEnabledPage", Map.of("enabled", true, "limit", 20, "offset", 0));
        sampleParams.put(userPrefix + "updateOptimistic", Map.of(
                "id", anchors.targetUserId(),
                "loginEnc", "enc",
                "loginBidx", anchors.targetLoginBidx(),
                "passwordHash", "hash",
                "openIdEnc", "enc",
                "openIdBidx", anchors.bgOpenIdBidx(),
                "enabled", true,
                "updatedAt", anchors.anchorTime(),
                "expectedVersion", 0L));

        sampleParams.put(sessionPrefix + "selectById", Map.of("id", anchors.sampleSessionId()));
        sampleParams.put(sessionPrefix + "updateOptimistic", Map.of(
                "id", anchors.sampleSessionId(),
                "expiresAt", anchors.anchorTime().plusHours(8),
                "revoked", true,
                "updatedAt", anchors.anchorTime(),
                "expectedVersion", 0L));
        sampleParams.put(sessionPrefix + "revokeAllActiveAndExpiredByUserId", Map.of(
                "userId", "u_bg_001",
                "updatedAt", anchors.anchorTime()));
        sampleParams.put(sessionPrefix + "deleteExpiredBefore", Map.of(
                "cutoff", anchors.anchorTime().minusHours(12),
                "limit", 10));

        sampleParams.put(rbacPrefix + "deleteRolePermissions",
                Map.of("roleId", IdentityRbacSeedHelper.ROLE_M1_ACTIVE_ID));
        sampleParams.put(rbacPrefix + "updateRoleDefinitionOptimistic", Map.of(
                "id", IdentityRbacSeedHelper.ROLE_M1_ACTIVE_ID,
                "name", "更新名",
                "enabled", true,
                "updatedAt", anchors.anchorTime(),
                "expectedVersion", 0L));
        sampleParams.put(rbacPrefix + "selectRoleDefinitionById",
                Map.of("roleId", IdentityRbacSeedHelper.ROLE_M1_ACTIVE_ID));
        sampleParams.put(rbacPrefix + "selectRoleDefinitionsByScope", Map.of(
                "scopeType", "MERCHANT",
                "scopeId", anchors.merchant1Id()));
        sampleParams.put(rbacPrefix + "updateRoleBindingOptimistic", Map.of(
                "id", "rb_target_m1_on",
                "enabled", true,
                "updatedAt", anchors.anchorTime(),
                "expectedVersion", 0L));
        sampleParams.put(rbacPrefix + "selectRoleBindingById", Map.of("bindingId", "rb_target_m1_on"));
        sampleParams.put(rbacPrefix + "selectActiveRoleBindingsByUser", Map.of("userId", anchors.targetUserId()));
        sampleParams.put(rbacPrefix + "selectRoleBindingsByScope", Map.of(
                "scopeType", "MERCHANT",
                "scopeId", anchors.merchant1Id()));
        sampleParams.put(rbacPrefix + "selectPermissionRevisionById", Map.of("id", "PLATFORM"));
        sampleParams.put(rbacPrefix + "selectAccessUserWithPlatformRevision", Map.of(
                "userId", anchors.targetUserId(),
                "platformRevisionId", "PLATFORM"));
        sampleParams.put(rbacPrefix + "selectActiveAccessBindingsByUser", Map.of("userId", anchors.targetUserId()));
        sampleParams.put(rbacPrefix + "selectOwnedMerchantsByUser", Map.of("userId", anchors.targetUserId()));
        sampleParams.put(rbacPrefix + "selectActiveSuppliersByUser", Map.of("userId", anchors.targetUserId()));

        MyBatisExplainGate.ExplainReport report = MyBatisExplainGate.verifyAll(
                sessionFactory, rawDataSource, sampleParams);
        assertEquals(22, report.statements().size(),
                "identity 域全部 22 条 SELECT/UPDATE/DELETE 语句必须逐一通过 EXPLAIN 门禁");
        assertTrue(report.requireStatement(userPrefix + "selectByEnabledPage").tablePlans().stream()
                .anyMatch(p -> "ix_user_account_enabled_updated".equals(p.key())));
        assertTrue(report.requireStatement(sessionPrefix + "revokeAllActiveAndExpiredByUserId").tablePlans().stream()
                .anyMatch(p -> "ix_user_session_user_active".equals(p.key())));
        assertTrue(report.requireStatement(rbacPrefix + "selectActiveAccessBindingsByUser").tablePlans().stream()
                .anyMatch(p -> "ix_role_binding_user_enabled_scope".equals(p.key())));
        assertTrue(report.requireStatement(rbacPrefix + "selectOwnedMerchantsByUser").tablePlans().stream()
                .anyMatch(p -> "ix_merchant_owner_state".equals(p.key())));
        assertTrue(report.requireStatement(rbacPrefix + "selectActiveSuppliersByUser").tablePlans().stream()
                .anyMatch(p -> "ix_supplier_member_user".equals(p.key())));
    }

    private static void verifyUserAccountRoundTripOptimisticLockAndAad(
            DataSource rawDataSource, UserAccountRelationalRepository userRepo) throws SQLException {
        var alice = new UserAccount("u_it_alice", 0L, "alice_wholesale", "pbkdf2$v1$alice", "wx_openid_alice",
                Set.of(), true);
        userRepo.insert(alice);

        // 主键（含首尾空白归一化）、登录名盲索引（大小写归一化）、微信 OpenID 盲索引精确检索
        UserAccount byId = userRepo.findById("u_it_alice").orElseThrow();
        assertEquals("u_it_alice", userRepo.findById("  u_it_alice  ").orElseThrow().id());
        assertEquals("alice_wholesale", byId.login());
        assertEquals("wx_openid_alice", byId.openId());
        assertEquals("pbkdf2$v1$alice", byId.passwordHash());
        assertTrue(byId.enabled());

        UserAccount byLogin = userRepo.findByLogin("  ALICE_WHOLESALE ").orElseThrow();
        assertEquals("u_it_alice", byLogin.id());
        UserAccount byOpenId = userRepo.findByWechatOpenId("  wx_openid_alice ").orElseThrow();
        assertEquals("u_it_alice", byOpenId.id());

        // 后台按状态分页读取
        List<UserAccount> activePage = userRepo.findByState(AccountLifecycleState.ACTIVE, 10, 0);
        assertEquals(10, activePage.size());
        assertTrue(activePage.stream().allMatch(UserAccount::enabled));
        List<UserAccount> disabledPage = userRepo.findByState(AccountLifecycleState.DISABLED, 10, 0);
        assertEquals(10, disabledPage.size());
        assertTrue(disabledPage.stream().noneMatch(UserAccount::enabled));

        // 正常乐观锁更新（version 0 -> 1）及旧版本号更新触发 VERSION_CONFLICT
        UserAccount disabledAlice = new UserAccount(
                byId.id(), byId.version() + 1, byId.login(), "pbkdf2$v2$alice", byId.openId(), Set.of(), false);
        UserAccount updated = userRepo.updateWithOptimisticLock(disabledAlice, 0L);
        assertEquals(1L, updated.version());
        assertFalse(updated.enabled());
        assertEquals("pbkdf2$v2$alice", userRepo.findById("u_it_alice").orElseThrow().passwordHash());

        BusinessException conflict = assertThrows(BusinessException.class,
                () -> userRepo.updateWithOptimisticLock(disabledAlice, 0L));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), conflict.code());

        // 重复登录名唯一约束必须转换为受控 LOGIN_ALREADY_EXISTS，严禁泄漏 SQLIntegrityConstraintViolationException
        var dupLoginUser = new UserAccount("u_it_dup_login", 0L, "ALICE_WHOLESALE", "hash", "", Set.of(), true);
        BusinessException dupLoginEx = assertThrows(BusinessException.class, () -> userRepo.insert(dupLoginUser));
        assertEquals(IdentityErrorCode.LOGIN_ALREADY_EXISTS.code(), dupLoginEx.code());
        assertNoRawSqlIntegrityLeak(dupLoginEx);

        // 重复微信 OpenID 唯一约束转换为受控 UNIQUE_CLAIM_CONFLICT
        var dupOpenIdUser = new UserAccount("u_it_dup_open", 0L, "bob_unique_login", "hash", "wx_openid_alice",
                Set.of(), true);
        BusinessException dupOpenEx = assertThrows(BusinessException.class, () -> userRepo.insert(dupOpenIdUser));
        assertEquals(CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code(), dupOpenEx.code());
        assertNoRawSqlIntegrityLeak(dupOpenEx);

        // 数据库直接将 alice 的 login_enc 密文搬运到 bob 行，读取 bob 必须被 AAD 强制拦停
        var bob = new UserAccount("u_it_bob", 0L, "bob_aad_target", "hash", "", Set.of(), true);
        userRepo.insert(bob);
        // 更新登录名撞车同样必须翻译为受控 LOGIN_ALREADY_EXISTS（不泄漏原始 SQL 异常）
        var bobConflictLogin = new UserAccount("u_it_bob", 1L, "alice_wholesale", "hash", "", Set.of(), true);
        BusinessException updateDupLoginEx = assertThrows(BusinessException.class,
                () -> userRepo.updateWithOptimisticLock(bobConflictLogin, 0L));
        assertEquals(IdentityErrorCode.LOGIN_ALREADY_EXISTS.code(), updateDupLoginEx.code());
        assertNoRawSqlIntegrityLeak(updateDupLoginEx);
        try (Connection conn = rawDataSource.getConnection();
                PreparedStatement ps = conn.prepareStatement("""
                        UPDATE user_account dst
                        JOIN (SELECT login_enc FROM user_account WHERE id = 'u_it_alice') src
                        SET dst.login_enc = src.login_enc
                        WHERE dst.id = 'u_it_bob'
                        """)) {
            assertEquals(1, ps.executeUpdate());
        }
        FieldCryptoException aadEx = assertThrows(FieldCryptoException.class, () -> userRepo.findById("u_it_bob"));
        assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, aadEx.errorCode());
    }

    private static void verifySessionLifecycleAndRevokeAll(SessionRelationalRepository sessionRepo) {
        String activeTokenHash = sha256HexPlaceholder("aa", 1);
        String expiredTokenHash = sha256HexPlaceholder("bb", 2);
        String alreadyRevokedHash = sha256HexPlaceholder("cc", 3);
        String otherUserTokenHash = sha256HexPlaceholder("dd", 4);
        String otherUserActiveTokenHash = sha256HexPlaceholder("df", 6);

        Session active = new Session(activeTokenHash, 0L, "u_bg_201", ANCHOR_NOW.plusSeconds(8 * 3600), false);
        Session expired = new Session(expiredTokenHash, 0L, "u_bg_201", ANCHOR_NOW.minusSeconds(3600), false);
        Session alreadyRevoked = new Session(alreadyRevokedHash, 2L, "u_bg_201", ANCHOR_NOW.plusSeconds(3600), true);
        Session otherUser = new Session(otherUserTokenHash, 0L, "u_bg_202", ANCHOR_NOW.plusSeconds(8 * 3600), false);
        Session otherUserActive = new Session(otherUserActiveTokenHash, 0L, "u_bg_202",
                ANCHOR_NOW.plusSeconds(8 * 3600),
                false);

        sessionRepo.insert(active);
        sessionRepo.insert(expired);
        sessionRepo.insert(alreadyRevoked);
        sessionRepo.insert(otherUser);
        sessionRepo.insert(otherUserActive);

        // 点查与乐观锁校验（SHA-256 tokenHash 恰好 64 字符；短 ID 与 userId 同步验证首尾空白归一化）
        Session loadedOther = sessionRepo.findByTokenHash(otherUserTokenHash).orElseThrow();
        assertEquals("u_bg_202", loadedOther.ownerId());
        assertFalse(loadedOther.revoked());
        Session shortPaddedSession = new Session("sess_short_pad", 0L, "u_bg_202", ANCHOR_NOW.plusSeconds(3600), false);
        sessionRepo.insert(shortPaddedSession);
        assertEquals("sess_short_pad", sessionRepo.findById("  sess_short_pad  ").orElseThrow().id());
        Session updatedOther = sessionRepo.updateWithOptimisticLock(loadedOther.revoke(), 0L);
        assertEquals(1L, updatedOther.version());
        assertTrue(updatedOther.revoked());
        BusinessException staleSessionEx = assertThrows(BusinessException.class,
                () -> sessionRepo.updateWithOptimisticLock(loadedOther.revoke(), 0L));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), staleSessionEx.code());

        // revokeAllActiveAndExpiredByUserId（含首尾空白归一化）：将 u_bg_201 的 ACTIVE + EXPIRED 共 2 条全部推进为 REVOKED 且 version+1
        int revokedCount = sessionRepo.revokeAllActiveAndExpiredByUserId("  u_bg_201  ");
        assertEquals(2, revokedCount, "必须同时吊销 ACTIVE 与已自然过期的 EXPIRED 会话");

        Session activeAfter = sessionRepo.findById(activeTokenHash).orElseThrow();
        assertTrue(activeAfter.revoked());
        assertEquals(1L, activeAfter.version());

        Session expiredAfter = sessionRepo.findById(expiredTokenHash).orElseThrow();
        assertTrue(expiredAfter.revoked(), "已自然过期的 EXPIRED 会话也必须持久化推进至 REVOKED");
        assertEquals(1L, expiredAfter.version());

        Session alreadyRevokedAfter = sessionRepo.findById(alreadyRevokedHash).orElseThrow();
        assertEquals(2L, alreadyRevokedAfter.version(), "已吊销会话不应重复递增 version");

        Session otherActiveAfter = sessionRepo.findById(otherUserActiveTokenHash).orElseThrow();
        assertFalse(otherActiveAfter.revoked(), "吊销 u_bg_201 会话绝不可波及他人活跃会话");
        assertEquals(0L, otherActiveAfter.version());

        // 过期会话分批清理
        String veryOldTokenHash = sha256HexPlaceholder("ee", 5);
        sessionRepo.insert(new Session(veryOldTokenHash, 0L, "u_bg_202", ANCHOR_NOW.minusSeconds(86400 * 30L), true));
        int deleted = sessionRepo.deleteExpiredBefore(ANCHOR_NOW.minusSeconds(86400 * 10L), 50);
        assertEquals(1, deleted);
        assertTrue(sessionRepo.findById(veryOldTokenHash).isEmpty());
    }

    private static void verifyRoleDefinitionBindingAndConcurrentRevision(
            RbacRelationalRepository rbacRepo,
            IdentityRbacSeedHelper.SeedAnchors anchors) throws Exception {
        // 1) RoleDefinition 多权限 -> 修改替换 -> 置空权限集全量往返忠实性
        var customRole = new RoleDefinition(
                "role_it_custom",
                0L,
                RoleScopeType.MERCHANT.name(),
                anchors.merchant1Id(),
                "CUSTOM_WAREHOUSE",
                "仓库自定义角色",
                Set.of(PermissionCatalog.MERCHANT_INVENTORY_READ, PermissionCatalog.MERCHANT_INVENTORY_ADJUST),
                true);
        rbacRepo.insertRoleDefinition(customRole);

        RoleDefinition loaded = rbacRepo.findRoleDefinitionById("role_it_custom").orElseThrow();
        assertEquals(Set.of(PermissionCatalog.MERCHANT_INVENTORY_READ, PermissionCatalog.MERCHANT_INVENTORY_ADJUST),
                loaded.permissions());

        // 同作用域重名 roleCode 拦截
        var dupRole = new RoleDefinition(
                "role_it_custom_dup", 0L, RoleScopeType.MERCHANT.name(), anchors.merchant1Id(),
                "CUSTOM_WAREHOUSE", "重名角色", Set.of(PermissionCatalog.MERCHANT_ORDER_READ), true);
        BusinessException dupRoleEx = assertThrows(BusinessException.class,
                () -> rbacRepo.insertRoleDefinition(dupRole));
        assertEquals(IdentityErrorCode.ROLE_CODE_CONFLICT.code(), dupRoleEx.code());
        assertNoRawSqlIntegrityLeak(dupRoleEx);

        // 替换为空权限集并验证空权限集准确还原
        RoleDefinition emptyPermUpdated = rbacRepo.updateRoleDefinitionWithOptimisticLock(
                loaded.update("仓库空权限归档", Set.of(), false), 0L);
        assertEquals(1L, emptyPermUpdated.version());
        RoleDefinition reloadedEmpty = rbacRepo.findRoleDefinitionById("role_it_custom").orElseThrow();
        assertFalse(reloadedEmpty.enabled());
        assertTrue(reloadedEmpty.permissions().isEmpty(), "空权限集角色必须准确还原为空集合而非丢失记录");
        assertEquals("仓库空权限归档", reloadedEmpty.name());

        // 乐观锁冲突
        BusinessException roleConflict = assertThrows(BusinessException.class,
                () -> rbacRepo.updateRoleDefinitionWithOptimisticLock(
                        loaded.update("旧版本更新", Set.of(), true), 0L));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), roleConflict.code());

        // 按作用域查询
        List<RoleDefinition> merchant1Roles = rbacRepo.findRoleDefinitionsByScope(
                RoleScopeType.MERCHANT, anchors.merchant1Id());
        assertTrue(merchant1Roles.stream().anyMatch(r -> r.id().equals("role_it_custom") && r.permissions().isEmpty()));
        assertTrue(merchant1Roles.stream().anyMatch(
                r -> r.id().equals(IdentityRbacSeedHelper.ROLE_M1_ACTIVE_ID) && r.permissions().size() == 2));

        // 2) RoleBinding 读写、启停与乐观锁
        var binding = new RoleBinding(
                "rb_it_custom", 0L, "u_bg_260", RoleScopeType.MERCHANT.name(),
                anchors.merchant1Id(), "role_it_custom", true);
        rbacRepo.insertRoleBinding(binding);
        // 重复 (user_id, scope_type, scope_id, role_id) 绑定必须翻译为受控 UNIQUE_CLAIM_CONFLICT
        var dupBinding = new RoleBinding(
                "rb_it_custom_dup", 0L, "u_bg_260", RoleScopeType.MERCHANT.name(),
                anchors.merchant1Id(), "role_it_custom", true);
        BusinessException dupBindingEx = assertThrows(BusinessException.class,
                () -> rbacRepo.insertRoleBinding(dupBinding));
        assertEquals(CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code(), dupBindingEx.code());
        assertNoRawSqlIntegrityLeak(dupBindingEx);

        assertEquals(1, rbacRepo.findActiveRoleBindingsByUser("u_bg_260").size());
        assertTrue(rbacRepo.findRoleBindingsByScope(RoleScopeType.MERCHANT, anchors.merchant1Id())
                .stream().anyMatch(rb -> rb.id().equals("rb_it_custom")));

        RoleBinding disabledBinding = rbacRepo.updateRoleBindingWithOptimisticLock(binding.enable(false), 0L);
        assertEquals(1L, disabledBinding.version());
        assertFalse(rbacRepo.findRoleBindingById("rb_it_custom").orElseThrow().enabled());
        assertTrue(rbacRepo.findActiveRoleBindingsByUser("u_bg_260").isEmpty());

        BusinessException bindingConflict = assertThrows(BusinessException.class,
                () -> rbacRepo.updateRoleBindingWithOptimisticLock(binding.enable(true), 0L));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), bindingConflict.code());

        // 首尾空白归一化校验
        assertTrue(rbacRepo.findRoleDefinitionById(" role_it_custom ").isPresent());
        assertTrue(rbacRepo.findRoleBindingById(" rb_it_custom ").isPresent());
        assertTrue(rbacRepo.findActiveRoleBindingsByUser(" " + anchors.targetUserId() + " ").size() >= 1);

        // 3) PermissionRevision 8 线程 CyclicBarrier 并发 bumpRevision（冷启动 0->8 + 热更新 8->16）
        String concurrentMerchantId = "m_199";
        assertEquals(0L, rbacRepo.findCurrentRevision(RoleScopeType.MERCHANT, concurrentMerchantId));
        runConcurrentBumpRound(rbacRepo, RoleScopeType.MERCHANT, concurrentMerchantId, 8, 1L, 8L);
        assertEquals(8L, rbacRepo.findCurrentRevision(RoleScopeType.MERCHANT, concurrentMerchantId));

        runConcurrentBumpRound(rbacRepo, RoleScopeType.MERCHANT, concurrentMerchantId, 8, 9L, 16L);
        PermissionRevision finalRev = rbacRepo.findPermissionRevision(RoleScopeType.MERCHANT, concurrentMerchantId)
                .orElseThrow();
        assertEquals(16L, finalRev.revision(), "两轮各 8 线程并发自增后修订号必须精确为 16、零丢更新");
        assertEquals(15L, finalRev.version(), "首次插入 version=0，后续 15 次递增后 version 必须精确为 15");
    }

    private static void verifyLoadAccessContextConsistentSnapshotUnderConcurrency(
            DataSource rawDataSource,
            SqlCountingDataSource countingDataSource,
            RbacRelationalRepository rbacRepo,
            IdentityRbacSeedHelper.SeedAnchors anchors) throws Exception {
        String snapshotUserId = "u_bg_290";
        String snapshotBindingId = "rb_snap_plat";
        rbacRepo.insertRoleBinding(new RoleBinding(
                snapshotBindingId,
                0L,
                snapshotUserId,
                RoleScopeType.PLATFORM.name(),
                "",
                IdentityRbacSeedHelper.ROLE_PLAT_TARGET_ID,
                false));

        // 初始状态对齐严格不变量：(platformRevision % 2 == 1) <=> 持有 FINANCE_OPS
        try (Connection conn = rawDataSource.getConnection()) {
            conn.setAutoCommit(false);
            try (PreparedStatement revPs = conn.prepareStatement(
                    "UPDATE permission_revision SET revision = 100, version = version + 1, updated_at = ? WHERE id = 'PLATFORM'");
                    PreparedStatement bindPs = conn.prepareStatement(
                            "UPDATE role_binding SET enabled = 0, version = version + 1, updated_at = ? WHERE id = ?")) {
                revPs.setObject(1, anchors.anchorTime());
                assertEquals(1, revPs.executeUpdate());
                bindPs.setObject(1, anchors.anchorTime());
                bindPs.setString(2, snapshotBindingId);
                assertEquals(1, bindPs.executeUpdate());
            }
            conn.commit();
        }

        int writerFlips = 250;
        int readerThreads = 2;
        var writerDone = new AtomicBoolean(false);
        var startGate = new CountDownLatch(1);
        var totalReads = new AtomicInteger(0);
        var tornSamples = new CopyOnWriteArrayList<String>();
        ExecutorService pool = Executors.newFixedThreadPool(1 + readerThreads);
        try {
            Future<?> writer = pool.submit(() -> {
                startGate.await();
                try (Connection conn = rawDataSource.getConnection()) {
                    conn.setAutoCommit(false);
                    try (PreparedStatement bindPs = conn.prepareStatement(
                            "UPDATE role_binding SET enabled = ?, version = version + 1, updated_at = ? WHERE id = ?");
                            PreparedStatement revPs = conn.prepareStatement(
                                    "UPDATE permission_revision SET revision = revision + 1, version = version + 1, updated_at = ? WHERE id = 'PLATFORM'")) {
                        for (int flip = 1; flip <= writerFlips; flip++) {
                            boolean enableRole = (flip % 2) == 1;
                            bindPs.setBoolean(1, enableRole);
                            bindPs.setObject(2, anchors.anchorTime().plusSeconds(flip));
                            bindPs.setString(3, snapshotBindingId);
                            bindPs.executeUpdate();
                            revPs.setObject(1, anchors.anchorTime().plusSeconds(flip));
                            revPs.executeUpdate();
                            conn.commit();
                        }
                    }
                } finally {
                    writerDone.set(true);
                }
                return null;
            });

            List<Future<?>> readers = new ArrayList<>(readerThreads);
            for (int r = 0; r < readerThreads; r++) {
                readers.add(pool.submit(() -> {
                    startGate.await();
                    while (!writerDone.get() || totalReads.get() < 50) {
                        RelationalAccessContext ctx = rbacRepo.loadAccessContext(snapshotUserId).orElseThrow();
                        boolean expectedHasRole = (ctx.platformRevision() % 2L) == 1L;
                        boolean actualHasRole = ctx.platformRoles().contains("FINANCE_OPS");
                        totalReads.incrementAndGet();
                        if (actualHasRole != expectedHasRole && tornSamples.size() < 10) {
                            tornSamples.add("rev=" + ctx.platformRevision()
                                    + ", hasRole=" + actualHasRole
                                    + " (expected=" + expectedHasRole + ")");
                        }
                    }
                    return null;
                }));
            }

            startGate.countDown();
            writer.get();
            for (Future<?> reader : readers) {
                reader.get();
            }
        } finally {
            pool.shutdownNow();
        }

        assertTrue(totalReads.get() >= 50, "并发一致性快照验证必须执行足够多的并发读取，实际=" + totalReads.get());
        assertTrue(tornSamples.isEmpty(),
                "loadAccessContext 在单事务 REPEATABLE_READ 快照下绝不可出现 (platformRevision, platformRoles) 撕裂读；totalReads="
                        + totalReads.get() + ", samples=" + tornSamples);

        // 验证开启单快照只读事务后单次 loadAccessContext 仍严格保持 ≤ 4 条业务 SQL
        countingDataSource.reset();
        RelationalAccessContext postCtx = rbacRepo.loadAccessContext(anchors.targetUserId()).orElseThrow();
        assertTrue(countingDataSource.count() >= 1 && countingDataSource.count() <= 4,
                "单快照只读事务下 loadAccessContext 仍必须 ≤ 4 条 SQL，实际="
                        + countingDataSource.count() + " SQL=" + countingDataSource.executedSqls());
        assertEquals(100L + writerFlips, postCtx.platformRevision());
    }

    private static void runConcurrentBumpRound(
            RbacRelationalRepository rbacRepo,
            RoleScopeType scopeType,
            String scopeId,
            int threads,
            long expectedMinRev,
            long expectedMaxRev) throws Exception {
        var barrier = new CyclicBarrier(threads);
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        try {
            List<Future<Long>> futures = new ArrayList<>(threads);
            for (int idx = 0; idx < threads; idx++) {
                final int offsetSeconds = idx + 1;
                futures.add(pool.submit(() -> {
                    barrier.await();
                    PermissionRevision bumped = rbacRepo.bumpRevision(
                            scopeType, scopeId, ANCHOR_NOW.plusSeconds(offsetSeconds));
                    return bumped.revision();
                }));
            }
            var observed = new TreeSet<Long>();
            for (Future<Long> future : futures) {
                observed.add(future.get());
            }
            assertEquals(threads, observed.size(), "并发自增返回的修订号必须两两互异、零丢失: " + observed);
            assertEquals(expectedMinRev, observed.first());
            assertEquals(expectedMaxRev, observed.last());
        } finally {
            pool.shutdownNow();
        }
    }

    private static void assertNoRawSqlIntegrityLeak(Throwable throwable) {
        Throwable cursor = throwable;
        while (cursor != null) {
            assertFalse(cursor instanceof SQLIntegrityConstraintViolationException,
                    "禁止向外泄漏原始 SQLIntegrityConstraintViolationException");
            cursor = cursor.getCause();
        }
    }

    private static String sha256HexPlaceholder(String prefix, int seq) {
        return prefix + String.format(Locale.ROOT, "%062x", seq);
    }

    private record MysqlTarget(String adminJdbcUrl, String prefixUrl, String querySuffix, String user,
            String password) {}

    private static MysqlTarget resolveMysqlTarget() {
        String rawUrl = System.getenv("MYSQL_TEST_URL");
        if (rawUrl == null || rawUrl.isBlank()) {
            rawUrl = "jdbc:mysql://127.0.0.1:3306/?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC";
        }
        Matcher matcher = JDBC_BASE_PATTERN.matcher(rawUrl);
        assertTrue(matcher.matches(), "非法 MySQL JDBC URL: " + rawUrl);
        String prefix = matcher.group(1);
        String querySuffix = matcher.group(3) == null
                ? "?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
                : matcher.group(3);
        String user = System.getenv("MYSQL_TEST_USER");
        if (user == null || user.isBlank()) {
            user = "root";
        }
        String password = System.getenv("MYSQL_TEST_PASSWORD");
        if (password == null) {
            password = System.getenv("MYSQL_PWD");
        }
        if (password == null) {
            throw new IllegalStateException("请通过环境变量 MYSQL_TEST_PASSWORD 或 MYSQL_PWD 传入本机 MySQL 密码");
        }
        return new MysqlTarget(prefix + querySuffix, prefix, querySuffix, user, password);
    }

    private static HikariDataSource createPool(String jdbcUrl, String user, String password) {
        var config = new HikariConfig();
        config.setJdbcUrl(jdbcUrl);
        config.setUsername(user);
        config.setPassword(password);
        config.setMaximumPoolSize(10);
        config.setMinimumIdle(2);
        return new HikariDataSource(config);
    }

    private static void recreateTempDatabase(Connection admin, String dbName) throws SQLException {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            throw new IllegalArgumentException("拒绝操作非专属临时测试库: " + dbName);
        }
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
            stmt.execute("CREATE DATABASE `" + dbName + "` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        }
    }

    private static void dropTempDatabaseQuietly(Connection admin, String dbName) {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            return;
        }
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
        } catch (SQLException ignored) {
        }
    }
}
