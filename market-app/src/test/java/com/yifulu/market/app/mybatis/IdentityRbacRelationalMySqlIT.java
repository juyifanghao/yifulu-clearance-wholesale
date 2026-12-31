package com.yifulu.market.app.mybatis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.mybatis.identity.IdentityRbacSeedHelper;
import com.yifulu.market.app.mybatis.identity.SqlCountingDataSource;
import com.yifulu.market.domain.identity.adapter.repository.RelationalAccessContext;
import com.yifulu.market.domain.identity.adapter.repository.UserAccountRelationalRepository;
import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccountLifecycleState;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.identity.model.valobj.MerchantScope;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.mybatis.identity.IdentityMyBatisSupport;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisUserAccountRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisUserRoleStore;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisUserSessionStore;
import com.yifulu.market.infrastructure.mybatis.identity.UserAccountMapper;
import com.yifulu.market.infrastructure.mybatis.identity.UserRoleMapper;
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
                assertEquals(12, migrateResult.migrationsExecuted);
                assertEquals("12", migrateResult.targetSchemaVersion);

                FieldCipher cipher = FieldCipher.fromKeyringSpec(
                        "k1:" + AES_KEY_1_HEX + ",k2:" + AES_KEY_2_HEX, "k2");
                BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipher);
                var crypto = new FieldCryptoSupport(cipher, hasher);
                Clock fixedClock = Clock.fixed(ANCHOR_NOW, ZoneOffset.UTC);

                IdentityRbacSeedHelper.SeedAnchors anchors = IdentityRbacSeedHelper.seedW6ScaleDataset(
                        rawPool, crypto, ANCHOR_NOW);

                var countingDataSource = new SqlCountingDataSource(rawPool);
                SqlSessionFactory sessionFactory = MyBatisConfigurationGuard.buildSpringSessionFactory(
                        countingDataSource, IdentityMyBatisSupport.mapperClasses());
                MyBatisConfigurationGuard.verify(sessionFactory);

                SpringMyBatisTx tx = SpringMyBatisTx.of(sessionFactory);
                var sqlSessionTemplate = new org.mybatis.spring.SqlSessionTemplate(sessionFactory);
                UserAccountRelationalRepository userRepo = new MyBatisUserAccountRelationalRepository(
                        sessionFactory, crypto, fixedClock);
                UserSessionStore sessionStore = new MyBatisUserSessionStore(sqlSessionTemplate, fixedClock);
                UserRoleStore userRoleStore = new MyBatisUserRoleStore(sqlSessionTemplate, fixedClock, crypto);

                // 1) 在 200 商家 / 60 供应商 / 300 用户 / 1,000 绑定规模下实测 /api/me SQL 预算与防泄漏
                verifyLoadAccessContextSqlBudgetAndIsolation(countingDataSource, userRoleStore, anchors);

                // 2) 为目标种子用户加密绑定手机号，再跑全量 MyBatisExplainGate（全部 23 条 identity SQL）
                UserAccount targetUser = userRepo.findById(anchors.targetUserId()).orElseThrow();
                UserAccount targetWithPhone = userRepo.updateWithOptimisticLock(
                        targetUser.bindPhone("13800138000"), targetUser.version());
                assertEquals("13800138000", userRepo.findById(anchors.targetUserId()).orElseThrow().phone());
                assertEquals("13800138000",
                        userRoleStore.loadAccessContext(anchors.targetUserId()).orElseThrow().phone());
                String seededPhoneBidx = crypto.blindIndex(BlindIndexScope.PHONE, "13800138000");
                verifyAllIdentityStatementsExplainGate(
                        sessionFactory, rawPool, anchors, seededPhoneBidx, targetWithPhone.version());

                // 3) UserAccount 全量读写、唯一约束点查、分页、乐观锁
                verifyUserAccountRoundTripOptimisticLockAndAad(rawPool, userRepo);

                // 4) Session 点查、无乐观锁直接吊销、revokeAllByUserId（ACTIVE + EXPIRED -> REVOKED）与过期清理
                verifySessionLifecycleAndRevokeAll(sessionStore);

                // 5) UserRoleStore 幂等授权/撤权、作用域检索与 8 线程并发 grant 压测
                verifyUserRoleStoreAndConcurrency(tx, userRoleStore, anchors);

                // 6) MF-1 并发单快照一致性回归：写线程原子增删角色，读线程并发 loadAccessContext 零撕裂读且仍 ≤ 4 SQL
                verifyLoadAccessContextConsistentSnapshotUnderConcurrency(
                        rawPool, countingDataSource, userRoleStore, anchors);
            } finally {
                dropTempDatabaseQuietly(admin, tempDb);
            }
        }
    }

    private static void verifyLoadAccessContextSqlBudgetAndIsolation(
            SqlCountingDataSource countingDataSource,
            UserRoleStore userRoleStore,
            IdentityRbacSeedHelper.SeedAnchors anchors) {
        countingDataSource.reset();
        RelationalAccessContext ctx = userRoleStore.loadAccessContext(anchors.targetUserId()).orElseThrow();
        int sqlCount = countingDataSource.count();
        List<String> executed = countingDataSource.executedSqls();
        assertTrue(sqlCount >= 1 && sqlCount <= 4,
                "loadAccessContext 必须以 ≤ 4 条索引 SQL 完成（W6 基线为 617 条），实际=" + sqlCount + " SQL=" + executed);

        assertEquals(anchors.targetUserId(), ctx.userId());
        assertEquals(anchors.targetLogin(), ctx.login());
        assertTrue(ctx.enabled());
        assertFalse(ctx.admin());
        assertEquals(Set.of(Role.FINANCE.code()), ctx.platformRoles());
        assertEquals(Role.FINANCE.permissions(), ctx.platformPermissions());

        // 商家作用域：m_001（FULFILLMENT）、m_002（AFTERSALES）、m_004（直属店主）
        assertEquals(Set.of(anchors.merchant1Id(), anchors.merchant2Id(), anchors.merchant4OwnedId()),
                ctx.merchants().keySet(),
                "商家集合必须精确覆盖有效绑定商家与直属店主商家");

        MerchantScope m1 = ctx.merchants().get(anchors.merchant1Id());
        assertNotNull(m1);
        assertEquals("易富路批发主体_001", m1.merchantName());
        assertEquals("ACTIVE", m1.merchantState());
        assertFalse(m1.owner());
        assertEquals(Set.of(Role.FULFILLMENT.code()), m1.roles());
        assertEquals(Role.FULFILLMENT.permissions(), m1.permissions());
        assertFalse(m1.permissions().contains(PermissionCatalog.MERCHANT_STAFF_MANAGE));

        MerchantScope m2 = ctx.merchants().get(anchors.merchant2Id());
        assertNotNull(m2);
        assertEquals("易富路批发主体_002", m2.merchantName());
        assertEquals(Set.of(Role.AFTERSALES.code()), m2.roles());
        assertEquals(Role.AFTERSALES.permissions(), m2.permissions());

        MerchantScope m4 = ctx.merchants().get(anchors.merchant4OwnedId());
        assertNotNull(m4);
        assertEquals("易富路批发主体_004", m4.merchantName());
        assertTrue(m4.owner(), "直属店主无 user_role 也必须进入商家作用域并标记 owner=true");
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
        assertEquals(ctx.merchants().keySet(), domainCtx.merchants().keySet());
        assertEquals(ctx.suppliers().keySet(), domainCtx.suppliers().keySet());

        // 纯买家（0 角色/0 商家/0 供应商）同样 ≤ 4 条 SQL
        countingDataSource.reset();
        RelationalAccessContext buyerCtx = userRoleStore.loadAccessContext(anchors.pureBuyerUserId()).orElseThrow();
        assertTrue(countingDataSource.count() <= 4);
        assertTrue(buyerCtx.platformRoles().isEmpty());
        assertTrue(buyerCtx.merchants().isEmpty());
        assertTrue(buyerCtx.suppliers().isEmpty());

        // 首尾空白归一化点查与停用账号 toAccessContext() 防御性拦截
        RelationalAccessContext paddedCtx = userRoleStore.loadAccessContext("  " + anchors.targetUserId() + " ")
                .orElseThrow();
        assertEquals(anchors.targetUserId(), paddedCtx.userId());
        RelationalAccessContext disabledCtx = userRoleStore.loadAccessContext("u_bg_271").orElseThrow();
        assertFalse(disabledCtx.enabled());
        BusinessException disabledEx = assertThrows(BusinessException.class, disabledCtx::toAccessContext);
        assertEquals(CommonErrorCode.ACCOUNT_DISABLED.code(), disabledEx.code());

        // 不存在用户仅执行 1 条 SQL 并返回 Optional.empty()
        countingDataSource.reset();
        assertTrue(userRoleStore.loadAccessContext("u_non_existent").isEmpty());
        assertEquals(1, countingDataSource.count());
    }

    private static void verifyAllIdentityStatementsExplainGate(
            SqlSessionFactory sessionFactory,
            DataSource rawDataSource,
            IdentityRbacSeedHelper.SeedAnchors anchors,
            String seededPhoneBidx,
            long targetVersion) {
        String userPrefix = UserAccountMapper.class.getName() + ".";
        String sessionPrefix = UserSessionMapper.class.getName() + ".";
        String rolePrefix = UserRoleMapper.class.getName() + ".";

        Map<String, Object> sampleParams = new LinkedHashMap<>();
        sampleParams.put(userPrefix + "selectById", Map.of("id", anchors.targetUserId()));
        sampleParams.put(userPrefix + "selectByIdForUpdate", Map.of("id", anchors.targetUserId()));
        sampleParams.put(userPrefix + "selectByLogin", Map.of("login", anchors.targetLogin()));
        sampleParams.put(userPrefix + "selectIdByLogin", Map.of("login", anchors.targetLogin()));
        sampleParams.put(userPrefix + "selectByOpenId", Map.of("openId", anchors.bgOpenIdBidx()));
        sampleParams.put(userPrefix + "selectIdByOpenId", Map.of("openId", anchors.bgOpenIdBidx()));
        sampleParams.put(userPrefix + "selectIdByPhoneBidx", Map.of("phoneBidx", seededPhoneBidx));
        sampleParams.put(userPrefix + "selectByEnabledPage", Map.of("enabled", true, "limit", 20, "offset", 0));
        sampleParams.put(userPrefix + "updateOptimistic", Map.of(
                "id", anchors.targetUserId(),
                "login", anchors.targetLogin(),
                "passwordHash", "hash",
                "openId", anchors.bgOpenIdBidx(),
                "phoneEnc", "enc:v1:sample",
                "phoneBidx", seededPhoneBidx,
                "enabled", true,
                "updatedAt", anchors.anchorTime(),
                "expectedVersion", targetVersion));

        sampleParams.put(sessionPrefix + "selectById", Map.of("id", anchors.sampleSessionId()));
        sampleParams.put(sessionPrefix + "selectAuthSnapshotById", Map.of("id", anchors.sampleSessionId()));
        sampleParams.put(sessionPrefix + "revokeById", Map.of(
                "id", anchors.sampleSessionId(),
                "updatedAt", anchors.anchorTime()));
        sampleParams.put(sessionPrefix + "revokeAllActiveAndExpiredByUserId", Map.of(
                "userId", "u_bg_001",
                "updatedAt", anchors.anchorTime()));
        sampleParams.put(sessionPrefix + "deleteExpiredBefore", Map.of(
                "cutoff", anchors.anchorTime().minusHours(12),
                "limit", 10));

        sampleParams.put(rolePrefix + "deleteOne", Map.of(
                "userId", anchors.targetUserId(),
                "scopeType", "MERCHANT",
                "scopeId", anchors.merchant1Id(),
                "roleCode", Role.FULFILLMENT.code()));
        sampleParams.put(rolePrefix + "deleteAllByUser", Map.of("userId", anchors.targetUserId()));
        sampleParams.put(rolePrefix + "selectByUser", Map.of("userId", anchors.targetUserId()));
        sampleParams.put(rolePrefix + "selectByUserAndScope", Map.of(
                "userId", anchors.targetUserId(),
                "scopeType", "MERCHANT",
                "scopeId", anchors.merchant1Id()));
        sampleParams.put(rolePrefix + "selectByScope", Map.of(
                "scopeType", "MERCHANT",
                "scopeId", anchors.merchant1Id()));
        sampleParams.put(rolePrefix + "selectUserIdsByRole", Map.of(
                "scopeType", "MERCHANT",
                "scopeId", anchors.merchant1Id(),
                "roleCode", Role.FULFILLMENT.code()));
        sampleParams.put(rolePrefix + "selectUserIdsByRoleForUpdate", Map.of(
                "scopeType", "MERCHANT",
                "scopeId", anchors.merchant1Id(),
                "roleCode", Role.FULFILLMENT.code()));
        sampleParams.put(rolePrefix + "selectAccessUser", Map.of("userId", anchors.targetUserId()));
        sampleParams.put(rolePrefix + "selectAccessRolesByUser", Map.of("userId", anchors.targetUserId()));
        sampleParams.put(rolePrefix + "selectOwnedMerchantsByUser", Map.of("userId", anchors.targetUserId()));
        sampleParams.put(rolePrefix + "selectActiveSuppliersByUser", Map.of("userId", anchors.targetUserId()));

        MyBatisExplainGate.ExplainReport report = MyBatisExplainGate.verifyAll(
                sessionFactory, rawDataSource, sampleParams);
        assertEquals(25, report.statements().size(),
                "identity 域全部 25 条 SELECT/UPDATE/DELETE 语句必须逐一通过 EXPLAIN 门禁");
        assertTrue(report.requireStatement(userPrefix + "selectIdByPhoneBidx").tablePlans().stream()
                .anyMatch(p -> "uk_user_account_phone_bidx".equals(p.key())));
        assertTrue(report.requireStatement(userPrefix + "selectByEnabledPage").tablePlans().stream()
                .anyMatch(p -> "ix_user_account_enabled_updated".equals(p.key())));
        assertTrue(report.requireStatement(sessionPrefix + "revokeAllActiveAndExpiredByUserId").tablePlans().stream()
                .anyMatch(p -> "ix_user_session_user_active".equals(p.key())));
        assertTrue(report.requireStatement(rolePrefix + "selectByScope").tablePlans().stream()
                .anyMatch(p -> "ix_user_role_scope".equals(p.key())));
        assertTrue(report.requireStatement(rolePrefix + "selectOwnedMerchantsByUser").tablePlans().stream()
                .anyMatch(p -> "uk_merchant_owner".equals(p.key()) || "ix_merchant_owner_state".equals(p.key())));
        assertTrue(report.requireStatement(rolePrefix + "selectActiveSuppliersByUser").tablePlans().stream()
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

        // 更新登录名撞车同样必须翻译为受控 LOGIN_ALREADY_EXISTS（不泄漏原始 SQL 异常）
        var bob = new UserAccount("u_it_bob", 0L, "bob_aad_target", "hash", "", Set.of(), true);
        userRepo.insert(bob);
        var bobConflictLogin = new UserAccount("u_it_bob", 1L, "alice_wholesale", "hash", "", Set.of(), true);
        BusinessException updateDupLoginEx = assertThrows(BusinessException.class,
                () -> userRepo.updateWithOptimisticLock(bobConflictLogin, 0L));
        assertEquals(IdentityErrorCode.LOGIN_ALREADY_EXISTS.code(), updateDupLoginEx.code());
        assertNoRawSqlIntegrityLeak(updateDupLoginEx);
    }

    private static void verifySessionLifecycleAndRevokeAll(UserSessionStore sessionStore) {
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

        sessionStore.insert(active);
        sessionStore.insert(expired);
        sessionStore.insert(alreadyRevoked);
        sessionStore.insert(otherUser);
        sessionStore.insert(otherUserActive);

        // 点查与无乐观锁直接幂等吊销（SHA-256 tokenHash 恰好 64 字符；短 ID 与 userId 同步验证首尾空白归一化）
        Session loadedOther = sessionStore.findById(otherUserTokenHash).orElseThrow();
        assertEquals("u_bg_202", loadedOther.ownerId());
        assertFalse(loadedOther.revoked());

        // 单句 LEFT JOIN AuthSnapshot 实查：覆盖正常启用账号、停用账号（TINYINT 0 -> Boolean.FALSE）与孤儿会话（LEFT JOIN NULL）
        UserSessionStore.AuthSnapshot activeSnap = sessionStore.findAuthSnapshotById(otherUserTokenHash).orElseThrow();
        assertEquals(otherUserTokenHash, activeSnap.sessionId());
        assertEquals("u_bg_202", activeSnap.userId());
        assertFalse(activeSnap.revoked());
        assertTrue(activeSnap.userPresent());
        assertEquals(Boolean.TRUE, activeSnap.userEnabled());

        String disabledUserTokenHash = sha256HexPlaceholder("de", 7);
        sessionStore.insert(new Session(disabledUserTokenHash, 0L, "u_bg_271", ANCHOR_NOW.plusSeconds(3600), false));
        UserSessionStore.AuthSnapshot disabledSnap = sessionStore.findAuthSnapshotById(disabledUserTokenHash)
                .orElseThrow();
        assertTrue(disabledSnap.userPresent());
        assertEquals(Boolean.FALSE, disabledSnap.userEnabled());

        String missingTokenHash = sha256HexPlaceholder("ef", 8);
        assertTrue(sessionStore.findAuthSnapshotById(missingTokenHash).isEmpty(), "不存在的会话应返回 empty");

        Session shortPaddedSession = new Session("sess_short_pad", 0L, "u_bg_202", ANCHOR_NOW.plusSeconds(3600), false);
        sessionStore.insert(shortPaddedSession);
        assertEquals("sess_short_pad", sessionStore.findById("  sess_short_pad  ").orElseThrow().id());
        assertTrue(sessionStore.revokeById(otherUserTokenHash));
        UserSessionStore.AuthSnapshot revokedSnap = sessionStore.findAuthSnapshotById(otherUserTokenHash)
                .orElseThrow();
        assertTrue(revokedSnap.revoked(), "已吊销会话单句快照必须实时返回 revoked=true");
        Session revokedOther = sessionStore.findById(otherUserTokenHash).orElseThrow();
        assertEquals(1L, revokedOther.version());
        assertTrue(revokedOther.revoked());
        assertFalse(sessionStore.revokeById(otherUserTokenHash), "重复吊销已吊销会话应幂等返回 false");

        // revokeAllByUserId（含首尾空白归一化）：将 u_bg_201 的 ACTIVE + EXPIRED 共 2 条全部推进为 REVOKED 且 version+1
        int revokedCount = sessionStore.revokeAllByUserId("  u_bg_201  ");
        assertEquals(2, revokedCount, "必须同时吊销 ACTIVE 与已自然过期的 EXPIRED 会话");

        Session activeAfter = sessionStore.findById(activeTokenHash).orElseThrow();
        assertTrue(activeAfter.revoked());
        assertEquals(1L, activeAfter.version());

        Session expiredAfter = sessionStore.findById(expiredTokenHash).orElseThrow();
        assertTrue(expiredAfter.revoked(), "已自然过期的 EXPIRED 会话也必须持久化推进至 REVOKED");
        assertEquals(1L, expiredAfter.version());

        Session alreadyRevokedAfter = sessionStore.findById(alreadyRevokedHash).orElseThrow();
        assertEquals(2L, alreadyRevokedAfter.version(), "已吊销会话不应重复递增 version");

        Session otherActiveAfter = sessionStore.findById(otherUserActiveTokenHash).orElseThrow();
        assertFalse(otherActiveAfter.revoked(), "吊销 u_bg_201 会话绝不可波及他人活跃会话");
        assertEquals(0L, otherActiveAfter.version());

        // 过期会话分批清理
        String veryOldTokenHash = sha256HexPlaceholder("ee", 5);
        sessionStore.insert(new Session(veryOldTokenHash, 0L, "u_bg_202", ANCHOR_NOW.minusSeconds(86400 * 30L), true));
        int deleted = sessionStore.deleteExpiredBefore(ANCHOR_NOW.minusSeconds(86400 * 10L), 50);
        assertEquals(1, deleted);
        assertTrue(sessionStore.findById(veryOldTokenHash).isEmpty());
    }

    private static void verifyUserRoleStoreAndConcurrency(
            SpringMyBatisTx tx,
            UserRoleStore userRoleStore,
            IdentityRbacSeedHelper.SeedAnchors anchors) throws Exception {
        // 1) 幂等 grant / 作用域检索 / revoke / revokeAllByUser
        String uid = "u_bg_260";
        tx.runInWriteTransaction(() -> userRoleStore.revokeAllByUser(uid));
        assertTrue(tx.executeInWriteTransaction(
                () -> userRoleStore.grant(uid, RoleScopeType.MERCHANT, anchors.merchant1Id(), Role.CATALOG.code())));
        assertFalse(tx.executeInWriteTransaction(
                () -> userRoleStore.grant(uid, RoleScopeType.MERCHANT, anchors.merchant1Id(), Role.CATALOG.code())),
                "重复 grant 必须幂等返回 false");
        assertEquals(1, userRoleStore.findByUser(uid).size());
        assertEquals(1, userRoleStore.findByUserAndScope(uid, RoleScopeType.MERCHANT, anchors.merchant1Id()).size());
        assertTrue(userRoleStore.findByScope(RoleScopeType.MERCHANT, anchors.merchant1Id())
                .stream().anyMatch(r -> r.userId().equals(uid) && Role.CATALOG.code().equals(r.roleCode())));
        assertTrue(userRoleStore.findUserIdsByRole(RoleScopeType.MERCHANT, anchors.merchant1Id(), Role.CATALOG.code())
                .contains(uid));
        assertTrue(tx.executeInWriteTransaction(() -> userRoleStore
                .findUserIdsByRoleForUpdate(RoleScopeType.MERCHANT, anchors.merchant1Id(), Role.CATALOG.code())
                .contains(uid)));

        assertTrue(tx.executeInWriteTransaction(
                () -> userRoleStore.revoke(uid, RoleScopeType.MERCHANT, anchors.merchant1Id(), Role.CATALOG.code())));
        assertFalse(tx.executeInWriteTransaction(
                () -> userRoleStore.revoke(uid, RoleScopeType.MERCHANT, anchors.merchant1Id(), Role.CATALOG.code())));
        assertTrue(userRoleStore.findByUser(uid).isEmpty());

        // 2) 8 线程 CyclicBarrier 并发幂等 grant（精确 1 次 true + 7 次 false，零原始 SQL 异常）
        String raceUid = "u_bg_261";
        tx.runInWriteTransaction(() -> userRoleStore.revokeAllByUser(raceUid));
        var barrier = new CyclicBarrier(8);
        ExecutorService pool = Executors.newFixedThreadPool(8);
        try {
            var futures = new ArrayList<Future<Boolean>>(8);
            for (int i = 0; i < 8; i++) {
                futures.add(pool.submit(() -> {
                    barrier.await();
                    return tx.executeInWriteTransaction(() -> userRoleStore.grant(
                            raceUid, RoleScopeType.MERCHANT, anchors.merchant2Id(), Role.FULFILLMENT.code()));
                }));
            }
            int added = 0;
            for (Future<Boolean> f : futures) {
                if (Boolean.TRUE.equals(f.get())) {
                    added++;
                }
            }
            assertEquals(1, added, "8 线程并发 grant 同一静态角色必须精确 1 次新增成功、其余幂等忽略");
            assertEquals(1, userRoleStore.findByUser(raceUid).size());
        } finally {
            pool.shutdownNow();
        }
    }

    private static void verifyLoadAccessContextConsistentSnapshotUnderConcurrency(
            DataSource rawDataSource,
            SqlCountingDataSource countingDataSource,
            UserRoleStore userRoleStore,
            IdentityRbacSeedHelper.SeedAnchors anchors) throws Exception {
        String snapshotUserId = "u_bg_290";
        int writerFlips = 120;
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
                    try (PreparedStatement insPs = conn.prepareStatement(
                            "INSERT IGNORE INTO user_role (user_id, scope_type, scope_id, role_code, created_at) VALUES (?, 'PLATFORM', '', 'FINANCE', ?)");
                            PreparedStatement delPs = conn.prepareStatement(
                                    "DELETE FROM user_role WHERE user_id = ? AND scope_type = 'PLATFORM' AND scope_id = '' AND role_code = 'FINANCE'")) {
                        for (int flip = 1; flip <= writerFlips; flip++) {
                            if ((flip % 2) == 1) {
                                insPs.setString(1, snapshotUserId);
                                insPs.setObject(2, anchors.anchorTime().plusSeconds(flip));
                                insPs.executeUpdate();
                            } else {
                                delPs.setString(1, snapshotUserId);
                                delPs.executeUpdate();
                            }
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
                        RelationalAccessContext ctx = userRoleStore.loadAccessContext(snapshotUserId).orElseThrow();
                        boolean hasRole = ctx.platformRoles().contains(Role.FINANCE.code());
                        Set<String> expectedPerms = hasRole ? Role.FINANCE.permissions() : Set.of();
                        totalReads.incrementAndGet();
                        if (!expectedPerms.equals(ctx.platformPermissions()) && tornSamples.size() < 10) {
                            tornSamples.add("hasRole=" + hasRole + ", perms=" + ctx.platformPermissions());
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
        assertTrue(tornSamples.isEmpty(), "loadAccessContext 不得出现角色与权限集合撕裂: " + tornSamples);

        countingDataSource.reset();
        userRoleStore.loadAccessContext(anchors.targetUserId()).orElseThrow();
        assertTrue(countingDataSource.count() >= 1 && countingDataSource.count() <= 4,
                "loadAccessContext 必须 ≤ 4 条 SQL，实际="
                        + countingDataSource.count() + " SQL=" + countingDataSource.executedSqls());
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
