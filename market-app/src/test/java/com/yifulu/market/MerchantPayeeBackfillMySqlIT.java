package com.yifulu.market;

import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantStatusReasonRequestDTO;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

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
import com.yifulu.market.cases.Settings;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.shared.InfraStoreProvider;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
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
 * 真实 MySQL 商家收款户唯一约束与多连接并发审批防重集成测试
 * （独立临时 *_test 库 + Flyway 全量迁移，测完自动 DROP）：
 * <ol>
 *   <li>审批通过（ACTIVE）与后续暂停（SUSPENDED）商家均在 {@code unique_claim} 持久持有 {@code merchantPayee} 唯一占位，
 *       拦截精确/大小写/空白变体复用且败方零脏写；</li>
 *   <li>HikariDataSource 多物理连接 + CyclicBarrier 并发执行 {@code reviewMerchant} 争抢等价收款户 ->
 *       仅 1 个连接胜出（ACTIVE），败方确定性返回 {@code UNIQUE_CLAIM_CONFLICT} 且零残余写入。</li>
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

    private record MySqlHarness(
            MerchantOnboardingCases merchantCases,
            AuthorizationCases authorization,
            SecurityAdapter security) {}

    @Test
    void mysqlEnforcesPayeeUniquenessAcrossActiveAndSuspendedStatesWithZeroDirtyWrite() throws Exception {
        withEphemeralDatabase((url, user, password, suffix) -> {
            var codec = new RecordJsonCodec();
            Actor reviewer = new Actor("usr_mysql_rev_" + suffix);
            Actor appFirst = new Actor("usr_mysql_app1_" + suffix);
            Actor appSecond = new Actor("usr_mysql_app2_" + suffix);
            Actor appThird = new Actor("usr_mysql_app3_" + suffix);

            try (var pool = pool(url, user, password, 4);
                    var uow = RelationalEngineFactory.createUnitOfWork(pool, v2Env())) {
                var h = harness(uow, codec, List.of(reviewer), List.of(appFirst, appSecond, appThird));

                Merchant first = applyNewMerchant(uow, h, appFirst, "MySQL首发自营商行");
                Merchant approved = h.merchantCases().reviewMerchant(
                        reviewer,
                        "idem_sql_first_" + UUID.randomUUID(),
                        new Commands.MerchantReview(
                                first.id(), true, "通过", "  mysql-active-acct-01  ", "SELF_OPERATED"));
                assertEquals(MerchantState.ACTIVE.name(), approved.state());
                assertEquals(
                        Optional.of(first.id()),
                        queryUniqueClaimInSql(
                                url, user, password, "merchantPayee",
                                payeeKey(h.security(), "mysql-active-acct-01")));

                // 暂停该商家后，收款户唯一占位仍阻止大小写与空白变体复用
                h.merchantCases().suspendMerchant(
                        reviewer,
                        "idem_sql_sus_" + UUID.randomUUID(),
                        new MerchantStatusReasonRequestDTO(first.id(), "整改暂停"));

                Merchant intruder = applyNewMerchant(uow, h, appSecond, "MySQL撞击收款户商行");
                BusinessException conflict = assertThrows(
                        BusinessException.class,
                        () -> h.merchantCases().reviewMerchant(
                                reviewer,
                                "idem_sql_conflict_" + UUID.randomUUID(),
                                new Commands.MerchantReview(
                                        intruder.id(), true, "通过", "MYSQL-ACTIVE-ACCT-01", "MERCHANT")));
                assertEquals(Optional.of(CommonErrorCode.UNIQUE_CLAIM_CONFLICT), conflict.errorCode());
                assertEquals(MerchantState.APPLIED.name(),
                        uow.readOnly(tx -> tx.get(Merchant.class, intruder.id())).state());
                assertTrue(uow.readOnly(tx -> tx.find(Storefront.class, intruder.id())).isEmpty());

                // 独立收款户的新商家仍可正常审批通过
                Merchant clean = applyNewMerchant(uow, h, appThird, "MySQL独立合规商行");
                Merchant cleanApproved = h.merchantCases().reviewMerchant(
                        reviewer,
                        "idem_sql_clean_" + UUID.randomUUID(),
                        new Commands.MerchantReview(clean.id(), true, "通过", "mysql-distinct-acct-02", "MERCHANT"));
                assertEquals(MerchantState.ACTIVE.name(), cleanApproved.state());
                assertEquals(
                        Optional.of(clean.id()),
                        queryUniqueClaimInSql(
                                url, user, password, "merchantPayee",
                                payeeKey(h.security(), "mysql-distinct-acct-02")));
            }
        });
    }

    @Test
    void mysqlMultiConnectionConcurrentReviewMerchantContentionAllowsSingleWinner() throws Exception {
        withEphemeralDatabase((url, user, password, suffix) -> {
            var codec = new RecordJsonCodec();
            Actor reviewerOne = new Actor("usr_sql_race_rev1_" + suffix);
            Actor reviewerTwo = new Actor("usr_sql_race_rev2_" + suffix);
            Actor appRaceOne = new Actor("usr_sql_app_r1_" + suffix);
            Actor appRaceTwo = new Actor("usr_sql_app_r2_" + suffix);

            ExecutorService threads = Executors.newFixedThreadPool(2);
            try (var pool = pool(url, user, password, 6);
                    var uow = RelationalEngineFactory.createUnitOfWork(pool, v2Env())) {
                var h = harness(
                        uow,
                        codec,
                        List.of(reviewerOne, reviewerTwo),
                        List.of(appRaceOne, appRaceTwo));

                // 真实多连接下两名审核员通过 CyclicBarrier 同时审批等价收款户 -> 1 胜 1 败(409)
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
        var support = new CaseSupport(
                uow, codec, security, Clock.fixed(NOW, ZoneOffset.UTC), Settings.local(), DiagnosticLogPort.NOOP);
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
        return new MySqlHarness(merchantCases, authorization, security);
    }

    private static void seedUserIfAbsent(Repository tx, String userId, Set<String> roles) {
        if (tx.find(UserAccount.class, userId).isEmpty()) {
            tx.save(new UserAccount(userId, 0, userId, "", "", roles, true), -1);
        }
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
                new MerchantApplyRequestDTO(legalName, evidenceId, Set.of("GENERAL")));
    }

    private static String payeeKey(SecurityAdapter security, String payeeRef) {
        return security.hash(payeeRef.strip().toUpperCase(Locale.ROOT));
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
