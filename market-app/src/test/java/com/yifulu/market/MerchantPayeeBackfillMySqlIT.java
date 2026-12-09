package com.yifulu.market;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.app.spring.RelationalEngineFactory;
import com.yifulu.market.cases.ActorAuthorization;
import com.yifulu.market.cases.AuthorizationCases;
import com.yifulu.market.cases.CaseRuntime;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.CommandKernel;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.EventJournal;
import com.yifulu.market.cases.MerchantOnboardingCases;
import com.yifulu.market.cases.MerchantOnboardingCases.PayeeBackfillReport;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.shared.InfraStoreProvider;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;

/**
 * 真实 MySQL 存量商家收款户回填、历史重复账户识别与多连接并发审批集成测试
 * （独立临时 *_test 库 + Flyway 全量迁移，测完自动 DROP）：
 * <ol>
 *   <li>直接落盘缺失 unique_claim 行的 ACTIVE / SUSPENDED 存量商家 -> backfillLegacyPayeeClaims() 幂等补齐唯一占位；</li>
 *   <li>跨商家重复存量收款户 -> duplicateMerchantGroups 精确输出碰撞商家 ID、记录脱敏告警日志、写入 !ambiguous，
 *       不拖垮无关商家准入，且继续以 UNIQUE_CLAIM_CONFLICT 拦截冲突收款户复用；</li>
 *   <li>HikariDataSource 多物理连接 + CyclicBarrier 并发执行 reviewMerchant 与首次回填竞态 ->
 *       仅 1 个连接胜出（ACTIVE），败方确定性返回 UNIQUE_CLAIM_CONFLICT 且零残余写入。</li>
 * </ol>
 */
class MerchantPayeeBackfillMySqlIT {
    private static final Instant NOW = Instant.parse("2026-12-03T08:00:00Z");
    private static final String TEST_SECRET = "mysql-it-176-secret-must-be-at-least-32-chars";
    private static final Pattern JDBC_DB_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]+)(\\?.*)?$");

    @FunctionalInterface
    private interface EphemeralDbAction {
        void run(String ephemeralUrl, String user, String password, String suffix) throws Exception;
    }

    private record LogEntry(String level, String event, Map<String, Object> fields) {}

    private static final class RecordingDiagnosticLog implements DiagnosticLogPort {
        private final List<LogEntry> entries = new CopyOnWriteArrayList<>();

        @Override
        public void info(String event, Map<String, Object> fields) {
            entries.add(new LogEntry("INFO", event, fields == null ? Map.of() : Map.copyOf(fields)));
        }

        @Override
        public void warn(String event, Map<String, Object> fields, Throwable error) {
            entries.add(new LogEntry("WARN", event, fields == null ? Map.of() : Map.copyOf(fields)));
        }

        @Override
        public void error(String event, Map<String, Object> fields, Throwable error) {
            entries.add(new LogEntry("ERROR", event, fields == null ? Map.of() : Map.copyOf(fields)));
        }

        List<LogEntry> warningsFor(String event) {
            return entries.stream()
                    .filter(e -> "WARN".equals(e.level()) && event.equals(e.event()))
                    .toList();
        }

        List<LogEntry> allEntries() {
            return List.copyOf(entries);
        }
    }

    private record MySqlHarness(
            MerchantOnboardingCases merchantCases,
            AuthorizationCases authorization,
            SecurityAdapter security,
            RecordingDiagnosticLog log) {}

    @Test
    void mysqlBackfillsLegacyActiveAndSuspendedMerchantsWithoutUniqueClaimIdempotently() throws Exception {
        withEphemeralDatabase((url, user, password, suffix) -> {
            var codec = new RecordJsonCodec();
            Actor reviewer = new Actor("usr_mysql_rev_" + suffix);
            Actor applicant = new Actor("usr_mysql_app_" + suffix);

            try (var pool = pool(url, user, password, 4);
                    var uow = RelationalEngineFactory.createUnitOfWork(pool, v2Env())) {
                seedLegacyMerchant(
                        uow, "mer_sql_active", "usr_sql_act", MerchantState.ACTIVE,
                        "mysql-legacy-active-acct", SellerType.SELF_OPERATED);
                seedLegacyMerchant(
                        uow, "mer_sql_suspended", "usr_sql_sus", MerchantState.SUSPENDED,
                        "  mysql-legacy-suspended-acct  ", SellerType.MERCHANT);
                seedLegacyMerchant(
                        uow, "mer_sql_rejected", "usr_sql_rej", MerchantState.REJECTED,
                        "mysql-free-rejected-acct", SellerType.MERCHANT);
                seedLegacyMerchant(
                        uow, "mer_sql_applied", "usr_sql_app", MerchantState.APPLIED,
                        "mysql-free-applied-acct", SellerType.MERCHANT);

                var h = harness(uow, codec, List.of(reviewer), List.of(applicant));
                assertEquals(0, countPayeeClaimsInSql(url, user, password));

                PayeeBackfillReport first = h.merchantCases().backfillLegacyPayeeClaims();
                assertEquals(2, first.backfilledClaims());
                assertEquals(0, first.quarantinedConflicts());
                assertEquals(Map.of(), first.duplicateMerchantGroups());
                assertEquals(0, h.log().warningsFor("merchant.payee_backfill.duplicate_detected").size());

                assertEquals(
                        Optional.of("merchants-v1"),
                        queryUniqueClaimInSql(url, user, password, "merchantPayeeArchive", "merchants-v1"));
                assertEquals(
                        Optional.of("mer_sql_active"),
                        queryUniqueClaimInSql(
                                url, user, password, "merchantPayee",
                                payeeKey(h.security(), "mysql-legacy-active-acct")));
                assertEquals(
                        Optional.of("mer_sql_suspended"),
                        queryUniqueClaimInSql(
                                url, user, password, "merchantPayee",
                                payeeKey(h.security(), "mysql-legacy-suspended-acct")));
                assertEquals(
                        Optional.empty(),
                        queryUniqueClaimInSql(
                                url, user, password, "merchantPayee",
                                payeeKey(h.security(), "mysql-free-rejected-acct")));

                // 二次幂等调用零新增、空报告
                assertEquals(PayeeBackfillReport.EMPTY, h.merchantCases().backfillLegacyPayeeClaims());

                Merchant candidate = applyNewMerchant(uow, h, applicant, "MySQL撞击存量收款户商行");
                BusinessException conflict = assertThrows(
                        BusinessException.class,
                        () -> h.merchantCases().reviewMerchant(
                                reviewer,
                                "idem_sql_conflict_" + UUID.randomUUID(),
                                new Commands.MerchantReview(
                                        candidate.id(), true, "通过", "  MYSQL-LEGACY-SUSPENDED-ACCT  ", "MERCHANT")));
                assertEquals(Optional.of(CommonErrorCode.UNIQUE_CLAIM_CONFLICT), conflict.errorCode());
                assertEquals(MerchantState.APPLIED.name(),
                        uow.readOnly(tx -> tx.get(Merchant.class, candidate.id())).state());
            }
        });
    }

    @Test
    void mysqlQuarantinesLegacyDuplicatePayeesRecordsStructuredWarningAndBlocksReuseWhileAllowingUnrelated()
            throws Exception {
        withEphemeralDatabase((url, user, password, suffix) -> {
            var codec = new RecordJsonCodec();
            Actor reviewer = new Actor("usr_mysql_dup_rev_" + suffix);
            Actor appOk = new Actor("usr_mysql_dup_ok_" + suffix);
            Actor appBlocked = new Actor("usr_mysql_dup_blk_" + suffix);

            try (var pool = pool(url, user, password, 4);
                    var uow = RelationalEngineFactory.createUnitOfWork(pool, v2Env())) {
                seedLegacyMerchant(
                        uow, "mer_sql_dup_b", "usr_sql_db", MerchantState.ACTIVE,
                        "mysql-shared-dup-9001", SellerType.SELF_OPERATED);
                seedLegacyMerchant(
                        uow, "mer_sql_dup_a", "usr_sql_da", MerchantState.SUSPENDED,
                        "  MYSQL-SHARED-DUP-9001  ", SellerType.MERCHANT);
                seedLegacyMerchant(
                        uow, "mer_sql_clean", "usr_sql_cln", MerchantState.ACTIVE,
                        "mysql-clean-single-9002", SellerType.FACTORY);

                var h = harness(uow, codec, List.of(reviewer), List.of(appOk, appBlocked));
                String dupKey = payeeKey(h.security(), "mysql-shared-dup-9001");

                PayeeBackfillReport report = h.merchantCases().backfillLegacyPayeeClaims();
                assertEquals(1, report.backfilledClaims());
                assertEquals(1, report.quarantinedConflicts());
                assertEquals(Map.of(dupKey, List.of("mer_sql_dup_a", "mer_sql_dup_b")),
                        report.duplicateMerchantGroups());

                List<LogEntry> warnings = h.log().warningsFor("merchant.payee_backfill.duplicate_detected");
                assertEquals(1, warnings.size());
                assertEquals(dupKey, warnings.get(0).fields().get("claimKey"));
                assertEquals(List.of("mer_sql_dup_a", "mer_sql_dup_b"), warnings.get(0).fields().get("merchantIds"));
                for (LogEntry entry : h.log().allEntries()) {
                    assertFalse(entry.toString().toLowerCase(Locale.ROOT).contains("mysql-shared-dup-9001"));
                }

                assertEquals(
                        Optional.of("!ambiguous"),
                        queryUniqueClaimInSql(url, user, password, "merchantPayee", dupKey));
                assertEquals(
                        Map.of(dupKey, List.of("mer_sql_dup_a", "mer_sql_dup_b")),
                        h.merchantCases().inspectDuplicatePayeeGroups());

                Merchant okMerchant = applyNewMerchant(uow, h, appOk, "MySQL无关合规商行");
                Merchant approved = h.merchantCases().reviewMerchant(
                        reviewer,
                        "idem_sql_unrelated_" + UUID.randomUUID(),
                        new Commands.MerchantReview(okMerchant.id(), true, "通过", "mysql-brand-new-payee", "MERCHANT"));
                assertEquals(MerchantState.ACTIVE.name(), approved.state());
                assertTrue(uow.readOnly(tx -> tx.find(Storefront.class, okMerchant.id())).isPresent());

                Merchant intruder = applyNewMerchant(uow, h, appBlocked, "MySQL复用冲突收款户商行");
                BusinessException ex = assertThrows(
                        BusinessException.class,
                        () -> h.merchantCases().reviewMerchant(
                                reviewer,
                                "idem_sql_dup_block_" + UUID.randomUUID(),
                                new Commands.MerchantReview(
                                        intruder.id(), true, "通过", "mysql-shared-dup-9001", "MERCHANT")));
                assertEquals(Optional.of(CommonErrorCode.UNIQUE_CLAIM_CONFLICT), ex.errorCode());
                assertEquals(MerchantState.APPLIED.name(),
                        uow.readOnly(tx -> tx.get(Merchant.class, intruder.id())).state());
                assertTrue(uow.readOnly(tx -> tx.find(Storefront.class, intruder.id())).isEmpty());
            }
        });
    }

    @Test
    void mysqlMultiConnectionConcurrentReviewMerchantAndBackfillContentionAllowsSingleWinner() throws Exception {
        withEphemeralDatabase((url, user, password, suffix) -> {
            var codec = new RecordJsonCodec();
            Actor reviewerOne = new Actor("usr_sql_race_rev1_" + suffix);
            Actor reviewerTwo = new Actor("usr_sql_race_rev2_" + suffix);
            Actor appBfRace = new Actor("usr_sql_app_bf_" + suffix);
            Actor appRaceOne = new Actor("usr_sql_app_r1_" + suffix);
            Actor appRaceTwo = new Actor("usr_sql_app_r2_" + suffix);

            ExecutorService threads = Executors.newFixedThreadPool(2);
            try (var pool = pool(url, user, password, 6);
                    var uow = RelationalEngineFactory.createUnitOfWork(pool, v2Env())) {
                seedLegacyMerchant(
                        uow, "mer_sql_race_legacy", "usr_sql_rl1", MerchantState.ACTIVE,
                        "mysql-race-legacy-payee", SellerType.SELF_OPERATED);
                seedLegacyMerchant(
                        uow, "mer_sql_race_dup_1", "usr_sql_rd1", MerchantState.ACTIVE,
                        "mysql-race-dup-payee", SellerType.MERCHANT);
                seedLegacyMerchant(
                        uow, "mer_sql_race_dup_2", "usr_sql_rd2", MerchantState.SUSPENDED,
                        " MYSQL-RACE-DUP-PAYEE ", SellerType.FACTORY);

                var h = harness(
                        uow,
                        codec,
                        List.of(reviewerOne, reviewerTwo),
                        List.of(appBfRace, appRaceOne, appRaceTwo));

                // 阶段 A：真实多连接下首次 backfillLegacyPayeeClaims() 与首次 reviewMerchant() 并发抢占版本标记
                Merchant bfCandidate = applyNewMerchant(uow, h, appBfRace, "MySQL并发回填期新商家");
                var bfBarrier = new CyclicBarrier(2);
                Future<PayeeBackfillReport> bfFuture = threads.submit(() -> {
                    bfBarrier.await(10, TimeUnit.SECONDS);
                    return h.merchantCases().backfillLegacyPayeeClaims();
                });
                Future<Merchant> firstReviewFuture = threads.submit(() -> {
                    bfBarrier.await(10, TimeUnit.SECONDS);
                    return h.merchantCases().reviewMerchant(
                            reviewerOne,
                            "idem_sql_bf_race_" + UUID.randomUUID(),
                            new Commands.MerchantReview(
                                    bfCandidate.id(), true, "通过", "mysql-bf-race-ok-payee", "MERCHANT"));
                });

                bfFuture.get(10, TimeUnit.SECONDS);
                Merchant bfApproved = firstReviewFuture.get(10, TimeUnit.SECONDS);
                assertEquals(MerchantState.ACTIVE.name(), bfApproved.state());
                assertEquals(
                        Optional.of("mer_sql_race_legacy"),
                        queryUniqueClaimInSql(
                                url, user, password, "merchantPayee",
                                payeeKey(h.security(), "mysql-race-legacy-payee")));
                assertEquals(
                        Optional.of("!ambiguous"),
                        queryUniqueClaimInSql(
                                url, user, password, "merchantPayee",
                                payeeKey(h.security(), "mysql-race-dup-payee")));
                assertEquals(1, h.log().warningsFor("merchant.payee_backfill.duplicate_detected").size());

                // 阶段 B：真实多连接下两名审核员通过 CyclicBarrier 同时审批等价收款户 -> 1 胜 1 败(409)
                Merchant mOne = applyNewMerchant(uow, h, appRaceOne, "MySQL并发争抢商家1");
                Merchant mTwo = applyNewMerchant(uow, h, appRaceTwo, "MySQL并发争抢商家2");
                var raceBarrier = new CyclicBarrier(2);
                Future<Object> r1 = threads.submit(() -> {
                    raceBarrier.await(10, TimeUnit.SECONDS);
                    try {
                        return h.merchantCases().reviewMerchant(
                                reviewerOne,
                                "idem_sql_race_1_" + UUID.randomUUID(),
                                new Commands.MerchantReview(
                                        mOne.id(), true, "并发通过1", "  acct-mysql-race-01  ", "MERCHANT"));
                    } catch (BusinessException ex) {
                        return ex;
                    }
                });
                Future<Object> r2 = threads.submit(() -> {
                    raceBarrier.await(10, TimeUnit.SECONDS);
                    try {
                        return h.merchantCases().reviewMerchant(
                                reviewerTwo,
                                "idem_sql_race_2_" + UUID.randomUUID(),
                                new Commands.MerchantReview(
                                        mTwo.id(), true, "并发通过2", "ACCT-MYSQL-RACE-01", "FACTORY"));
                    } catch (BusinessException ex) {
                        return ex;
                    }
                });

                List<Merchant> winners = new ArrayList<>();
                List<BusinessException> losers = new ArrayList<>();
                for (Object outcome : List.of(r1.get(10, TimeUnit.SECONDS), r2.get(10, TimeUnit.SECONDS))) {
                    if (outcome instanceof Merchant m) {
                        winners.add(m);
                    } else if (outcome instanceof BusinessException ex) {
                        losers.add(ex);
                    }
                }

                assertEquals(1, winners.size(), "Exactly one MySQL connection must commit unique_claim");
                assertEquals(1, losers.size(), "Contending MySQL connection must fail with UNIQUE_CLAIM_CONFLICT");
                assertEquals(Optional.of(CommonErrorCode.UNIQUE_CLAIM_CONFLICT), losers.get(0).errorCode());

                Merchant winner = winners.get(0);
                String loserId = winner.id().equals(mOne.id()) ? mTwo.id() : mOne.id();
                assertEquals(
                        Optional.of(winner.id()),
                        queryUniqueClaimInSql(
                                url, user, password, "merchantPayee",
                                payeeKey(h.security(), "ACCT-MYSQL-RACE-01")));
                assertTrue(uow.readOnly(tx -> tx.find(Storefront.class, winner.id())).isPresent());

                assertTrue(uow.readOnly(tx -> tx.query(
                        OutboxEvent.class, new Repository.Query(null, winner.id(), null, null, 20)))
                        .stream()
                        .map(OutboxEvent::eventType)
                        .anyMatch("MerchantApproved"::equals));

                Merchant loserReloaded = uow.readOnly(tx -> tx.get(Merchant.class, loserId));
                assertEquals(MerchantState.APPLIED.name(), loserReloaded.state());
                assertEquals(0L, loserReloaded.version());
                assertEquals("", loserReloaded.payeeRef());
                assertTrue(uow.readOnly(tx -> tx.find(Storefront.class, loserId)).isEmpty());
                int loserReviews = uow.readOnly(tx -> ((InfraStoreProvider) uow).reviewRecordStore()
                        .listKeyset(loserId, null, null, null, 20).items().size());
                assertEquals(0, loserReviews);
                assertEquals(
                        List.of("MerchantApplicationSubmitted"),
                        uow.readOnly(tx -> tx.query(
                                OutboxEvent.class, new Repository.Query(null, loserId, null, null, 20)))
                                .stream()
                                .map(OutboxEvent::eventType)
                                .toList());
            } finally {
                threads.shutdownNow();
            }
        });
    }

    private static MySqlHarness harness(
            UnitOfWork uow,
            RecordJsonCodec codec,
            List<Actor> reviewers,
            List<Actor> applicants) {
        var security = new SecurityAdapter(TEST_SECRET);
        var log = new RecordingDiagnosticLog();
        var support = new CaseSupport(uow, codec, security, Clock.fixed(NOW, ZoneOffset.UTC), Settings.local(), log);
        var authorization = new AuthorizationCases(
                (CommandKernel) support,
                (ActorAuthorization) support,
                (EventJournal) support,
                (CaseRuntime) support);
        var merchantCases = new MerchantOnboardingCases(
                (CommandKernel) support,
                (ActorAuthorization) support,
                (EventJournal) support,
                (CaseRuntime) support,
                authorization);
        uow.transact(tx -> {
            for (Actor rev : reviewers) {
                seedUserIfAbsent(tx, rev.userId(), Set.of("REVIEWER"));
                authorization.replacePresetRoles(tx, rev.userId(), "PLATFORM", "", Set.of("REVIEWER"));
            }
            for (Actor app : applicants) {
                seedUserIfAbsent(tx, app.userId(), Set.of());
            }
            return null;
        });
        authorization.migrateLegacyRoles();
        return new MySqlHarness(merchantCases, authorization, security, log);
    }

    private static void seedUserIfAbsent(Repository tx, String userId, Set<String> roles) {
        if (tx.find(UserAccount.class, userId).isEmpty()) {
            tx.save(new UserAccount(userId, 0, userId, "", "", roles, true), -1);
        }
    }

    private static Merchant seedLegacyMerchant(
            UnitOfWork uow,
            String merchantId,
            String ownerId,
            MerchantState state,
            String payeeRef,
            SellerType sellerType) {
        return uow.transact(tx -> {
            seedUserIfAbsent(tx, ownerId, Set.of());
            var merchant = new Merchant(
                    merchantId,
                    0,
                    ownerId,
                    "MySQL存量商家-" + merchantId,
                    "ev_sql_legacy_" + merchantId,
                    Set.of("GENERAL"),
                    Map.of(),
                    state.name(),
                    "历史准入",
                    payeeRef,
                    sellerType == SellerType.SELF_OPERATED,
                    sellerType);
            tx.save(merchant, -1);
            return merchant;
        });
    }

    private static Merchant applyNewMerchant(UnitOfWork uow, MySqlHarness h, Actor applicant, String legalName) {
        String evidenceId = "ev_sql_qual_" + UUID.randomUUID().toString().replace("-", "");
        uow.transact(tx -> {
            ((InfraStoreProvider) uow).evidenceStore().append(new Evidence(
                    evidenceId, 0, applicant.userId(), "image/png", "sha_" + evidenceId, 128,
                    "blob/" + evidenceId, "QUALIFICATION", NOW));
            return null;
        });
        return h.merchantCases().apply(
                applicant,
                "apply_sql_" + UUID.randomUUID(),
                new ScalarRequests.MerchantApply(legalName, evidenceId, Set.of("GENERAL")));
    }

    private static String payeeKey(SecurityAdapter security, String payeeRef) {
        return security.hash(payeeRef.strip().toUpperCase(Locale.ROOT));
    }

    private static int countPayeeClaimsInSql(String url, String user, String password) throws Exception {
        try (var conn = DriverManager.getConnection(url, user, password);
                var st = conn.createStatement();
                ResultSet rs = st.executeQuery(
                        "SELECT COUNT(*) FROM unique_claim WHERE claim_namespace IN ('merchantPayee', 'merchantPayeeArchive')")) {
            assertTrue(rs.next());
            return rs.getInt(1);
        }
    }

    private static Optional<String> queryUniqueClaimInSql(
            String url, String user, String password, String namespace, String key) throws Exception {
        try (var conn = DriverManager.getConnection(url, user, password);
                PreparedStatement ps = conn.prepareStatement(
                        "SELECT owner_id FROM unique_claim WHERE claim_namespace=? AND claim_key=?")) {
            ps.setString(1, namespace);
            ps.setString(2, key);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? Optional.of(rs.getString(1)) : Optional.empty();
            }
        }
    }

    private static void withEphemeralDatabase(EphemeralDbAction action) throws Exception {
        var env = System.getenv();
        String baseUrl = requireTestDatabaseUrl(env);
        Class.forName("com.mysql.cj.jdbc.Driver");
        Matcher matcher = JDBC_DB_PATTERN.matcher(baseUrl);
        assertTrue(matcher.matches(), "Unexpected JDBC URL shape: " + baseUrl);
        String prefixUrl = matcher.group(1);
        String querySuffix = matcher.group(3) == null ? "" : matcher.group(3);
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        String ephemeralDb = "yifulu_payee_bf_" + suffix + "_test";
        String ephemeralUrl = prefixUrl + ephemeralDb + querySuffix;
        String user = env.get("MYSQL_TEST_USER");
        String password = env.get("MYSQL_TEST_PASSWORD");

        try (var admin = DriverManager.getConnection(baseUrl, user, password)) {
            try (var st = admin.createStatement()) {
                st.execute("DROP DATABASE IF EXISTS `" + ephemeralDb + "`");
                st.execute("CREATE DATABASE `" + ephemeralDb
                        + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci");
            }
            try {
                try (var initPool = pool(ephemeralUrl, user, password, 2)) {
                    MarketFlywayMigrator.migrateRelationalV2(initPool, DiagnosticLogPort.NOOP,
                            "classpath:db/migration-v2");
                }
                action.run(ephemeralUrl, user, password, suffix);
            } finally {
                try (var st = admin.createStatement()) {
                    st.execute("DROP DATABASE IF EXISTS `" + ephemeralDb + "`");
                }
            }
        }
    }

    private static Map<String, String> v2Env() {
        return Map.of(
                "LIVE_MODE", "false",
                "STORE_BACKEND", RelationalEngineFactory.STORE_BACKEND_MYSQL_V2,
                "PICKUP_SECRET", TEST_SECRET);
    }

    private static HikariDataSource pool(String jdbcUrl, String user, String password, int maxPoolSize) {
        var config = new HikariConfig();
        config.setJdbcUrl(RelationalEngineFactory.ensureUtcJdbcUrl(jdbcUrl));
        config.setUsername(user);
        config.setPassword(password);
        config.setMaximumPoolSize(maxPoolSize);
        return new HikariDataSource(config);
    }

    private static String requireTestDatabaseUrl(Map<String, String> env) {
        String url = env.get("MYSQL_TEST_URL");
        Assumptions.assumeTrue(
                "true".equals(env.get("ALLOW_TEST_DATABASE")) && url != null
                        && url.matches("jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?"),
                "Set ALLOW_TEST_DATABASE=true and MYSQL_TEST_URL to a dedicated *_test database");
        return url;
    }
}
