package com.yifulu.market.verification;

import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantStatusReasonRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.RuntimeWiring;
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
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.InfraStoreProvider;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.nio.file.Files;
import java.nio.file.Path;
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
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * 商家收款账户（payeeRef）跨商家唯一占位、大小写/空白规范化、暂停态持续占位、
 * 稳态 O(1) 零表扫描、重启保持与多线程并发防重回归测试。
 */
class MerchantPayeeBackfillTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-12-03T04:00:00Z");
    private static final String TEST_SECRET = "issue-176-test-secret-must-be-at-least-32-chars";
    private static final String PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    private static final Actor REVIEWER = new Actor("usr_reviewer_176");
    private static final Actor APPLICANT_A = new Actor("usr_applicant_a");
    private static final Actor APPLICANT_B = new Actor("usr_applicant_b");
    private static final Actor APPLICANT_C = new Actor("usr_applicant_c");
    private static final Actor APPLICANT_D = new Actor("usr_applicant_d");

    private record Harness(
            CaseSupport support,
            AuthorizationCases authorization,
            MerchantOnboardingCases merchantCases,
            RecordJsonCodec codec,
            SecurityAdapter security) {}

    private static Harness harness(UnitOfWork uow, boolean narrowConstructor) {
        var codec = new RecordJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter(TEST_SECRET);
        var support = new CaseSupport(uow, codec, security, clock, Settings.local(), DiagnosticLogPort.NOOP);
        var authorization = new AuthorizationCases(support);
        MerchantOnboardingCases merchantCases = narrowConstructor
                ? new MerchantOnboardingCases(
                        (CommandKernel) support,
                        (ActorAuthorization) support,
                        (EventJournal) support,
                        (CaseRuntime) support,
                        authorization)
                : new MerchantOnboardingCases(support, authorization);
        uow.transact(tx -> {
            seedUserIfAbsent(tx, REVIEWER.userId(), Set.of("REVIEWER"));
            authorization.replacePresetRoles(tx, REVIEWER.userId(), "PLATFORM", "", Set.of("REVIEWER"));
            seedUserIfAbsent(tx, APPLICANT_A.userId(), Set.of());
            seedUserIfAbsent(tx, APPLICANT_B.userId(), Set.of());
            seedUserIfAbsent(tx, APPLICANT_C.userId(), Set.of());
            seedUserIfAbsent(tx, APPLICANT_D.userId(), Set.of());
            return null;
        });
        return new Harness(support, authorization, merchantCases, codec, security);
    }

    private static void seedUserIfAbsent(Repository tx, String userId, Set<String> platformRoles) {
        if (tx.find(UserAccount.class, userId).isEmpty()) {
            tx.save(new UserAccount(userId, 0, userId, "", "", platformRoles, true), -1);
        }
    }

    private static Merchant applyNewMerchant(UnitOfWork uow, Harness h, Actor applicant, String legalName) {
        String evidenceId = "ev_qual_" + UUID.randomUUID().toString().replace("-", "");
        uow.transact(tx -> {
            ((InfraStoreProvider) uow).evidenceStore().append(new Evidence(
                    evidenceId, 0, applicant.userId(), "image/png", "sha_" + evidenceId, 128,
                    "blob/" + evidenceId, "QUALIFICATION", FIXED_NOW));
            return null;
        });
        return h.merchantCases().apply(
                applicant,
                "apply_" + UUID.randomUUID(),
                new MerchantApplyRequestDTO(legalName, evidenceId, Set.of("GENERAL")));
    }

    private static String payeeKey(SecurityAdapter security, String payeeRef) {
        return security.hash(payeeRef.strip().toUpperCase(Locale.ROOT));
    }

    private static void assertConflict(Runnable action) {
        BusinessException ex = assertThrows(BusinessException.class, action::run);
        assertEquals("UNIQUE_CLAIM_CONFLICT", ex.code());
    }

    @Test
    void activeAndSuspendedMerchantsBlockExactCaseAndWhitespacePayeeVariantsWithZeroDirtyWrite() {
        try (var uow = new MemoryUnitOfWork()) {
            var h = harness(uow, true);
            var first = applyNewMerchant(uow, h, APPLICANT_A, "自营旗舰商行");
            Merchant approvedFirst = h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_first_" + UUID.randomUUID(),
                    new Commands.MerchantReview(
                            first.id(), true, "审核通过", "demo-payee-yifulu-self", "SELF_OPERATED"));
            assertEquals(MerchantState.ACTIVE.name(), approvedFirst.state());
            assertEquals(
                    Optional.of(first.id()),
                    uow.readOnly(
                            tx -> tx.claimOwner("merchantPayee", payeeKey(h.security(), "demo-payee-yifulu-self"))));

            var candidate = applyNewMerchant(uow, h, APPLICANT_B, "仿冒自营结算户三方商行");
            int reviewsBefore = uow.allReviewRecords().size();
            int eventsBefore = uow.readOnly(tx -> tx.query(OutboxEvent.class, Repository.Query.all())).size();

            // 精确匹配、大小写变体、前后空白变体必须全部返回 409 UNIQUE_CLAIM_CONFLICT
            for (String conflictingPayee : new String[]{
                    "demo-payee-yifulu-self",
                    "DEMO-PAYEE-YIFULU-SELF",
                    "  Demo-Payee-Yifulu-Self  "
            }) {
                assertConflict(() -> h.merchantCases().reviewMerchant(
                        REVIEWER,
                        "rev_" + UUID.randomUUID(),
                        new Commands.MerchantReview(candidate.id(), true, "审核通过", conflictingPayee, "MERCHANT")));
            }

            // 失败事务零脏写：商家仍为 APPLIED，未创建店铺、审核记录和事件
            Merchant unchanged = uow.readOnly(tx -> tx.get(Merchant.class, candidate.id()));
            assertEquals(MerchantState.APPLIED.name(), unchanged.state());
            assertEquals("", unchanged.payeeRef());
            assertEquals(0L, unchanged.version());
            assertTrue(uow.readOnly(tx -> tx.find(Storefront.class, candidate.id())).isEmpty());
            assertEquals(reviewsBefore, uow.allReviewRecords().size());
            assertEquals(eventsBefore, uow.readOnly(tx -> tx.query(OutboxEvent.class, Repository.Query.all())).size());

            // 暂停首家商家后，其收款户唯一占位仍持续阻止复用
            h.merchantCases().suspendMerchant(
                    REVIEWER, "sus_" + UUID.randomUUID(), new MerchantStatusReasonRequestDTO(first.id(), "整改暂停"));
            assertConflict(() -> h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_sus_" + UUID.randomUUID(),
                    new Commands.MerchantReview(candidate.id(), true, "通过", "DEMO-PAYEE-YIFULU-SELF", "MERCHANT")));

            // 驳回申请不占收款户，其他商家仍可使用独立收款户正常通过
            var rejectedCandidate = applyNewMerchant(uow, h, APPLICANT_C, "待补材料商行");
            Merchant rejected = h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_rej_" + UUID.randomUUID(),
                    new Commands.MerchantReview(rejectedCandidate.id(), false, "资料不全", "", "MERCHANT"));
            assertEquals(MerchantState.REJECTED.name(), rejected.state());

            Merchant approvedSecond = h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_ok_" + UUID.randomUUID(),
                    new Commands.MerchantReview(candidate.id(), true, "合规通过", "distinct-payee-a", "MERCHANT"));
            assertEquals(MerchantState.ACTIVE.name(), approvedSecond.state());
            assertEquals(
                    Optional.of(candidate.id()),
                    uow.readOnly(tx -> tx.claimOwner("merchantPayee", payeeKey(h.security(), "distinct-payee-a"))));

            var third = applyNewMerchant(uow, h, APPLICANT_D, "重复新收款户商行");
            assertConflict(() -> h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_dup_new_" + UUID.randomUUID(),
                    new Commands.MerchantReview(third.id(), true, "审核通过", "  DISTINCT-PAYEE-A  ", "MERCHANT")));
        }
    }

    @Test
    void runtimeWiringEmptyStartupWritesZeroAndPersistsPayeeUniquenessAcrossRestart(@TempDir Path tempDir)
            throws Exception {
        // 1. 空白库启动 RuntimeWiring 零写事务
        Path emptyDir = tempDir.resolve("empty");
        Files.createDirectories(emptyDir);
        var emptyWrites = new AtomicInteger();
        var emptyUow = new MemoryUnitOfWork() {
            @Override
            public synchronized <T> T transact(Function<Repository, T> work) {
                emptyWrites.incrementAndGet();
                return super.transact(work);
            }
        };
        try (var emptyRt = new RuntimeWiring(Map.of(
                "STORE_BACKEND", "mysql-v2",
                "DATA_DIR", emptyDir.toString(),
                "PICKUP_SECRET", TEST_SECRET), null, null, null, emptyUow, null)) {
            assertEquals(0, emptyWrites.get(), "Empty DB startup should perform zero write transactions");
        }

        // 2. 通过原生 Spring MVC 审批首家商家后重启 RuntimeWiring，验证收款户唯一占位持久生效 -> 409 UNIQUE_CLAIM_CONFLICT
        Path persistDir = tempDir.resolve("persist");
        Files.createDirectories(persistDir);
        var codec = new RecordJsonCodec();
        var sharedStore = new MemoryUnitOfWork();

        String reviewerToken;
        try (var rt = new RuntimeWiring(Map.of(
                "STORE_BACKEND", "mysql-v2",
                "DATA_DIR", persistDir.toString(),
                "PICKUP_SECRET", TEST_SECRET,
                "BOOTSTRAP_ADMIN_LOGIN", "admin_176",
                "BOOTSTRAP_ADMIN_PASSWORD", "Admin#176StrongPass!"), null, null, null, sharedStore, null)) {
            var adminLogin = rt.identity.login("admin_176", "Admin#176StrongPass!");
            var reviewerReg = rt.identity.register("rev_http_176", "Reviewer#176Pass!");
            var applicant1 = rt.identity.register("app1_http_176", "Applicant1#176Pass!");
            reviewerToken = reviewerReg.token();

            assertEquals(200, postCmd(rt, adminLogin.token(), "platform.roles",
                    new RoleChangeRequestDTO(reviewerReg.userId(), Set.of("REVIEWER"))).status());

            String firstMerchantId = applyViaHttp(rt, codec, applicant1.token(), "首发合规商行");
            MockMvcApiDriver.ApiResponse okRes = postCmd(
                    rt, reviewerToken, "merchant.review",
                    new Commands.MerchantReview(
                            firstMerchantId, true, "通过", "demo-payee-yifulu-self", "SELF_OPERATED"));
            assertEquals(200, okRes.status(), bodyText(okRes));
        }

        try (var restarted = new RuntimeWiring(Map.of(
                "STORE_BACKEND", "mysql-v2",
                "DATA_DIR", persistDir.toString(),
                "PICKUP_SECRET", TEST_SECRET), null, null, null, sharedStore, null)) {
            var applicant2 = restarted.identity.register("app2_http_176", "Applicant2#176Pass!");
            String secondMerchantId = applyViaHttp(restarted, codec, applicant2.token(), "三方冒名收款商行");

            MockMvcApiDriver.ApiResponse reviewConflict = postCmd(
                    restarted, reviewerToken, "merchant.review",
                    new Commands.MerchantReview(
                            secondMerchantId, true, "通过", "  DEMO-PAYEE-YIFULU-SELF  ", "MERCHANT"));
            assertEquals(409, reviewConflict.status(), bodyText(reviewConflict));
            assertTrue(bodyText(reviewConflict).contains("\"code\":\"UNIQUE_CLAIM_CONFLICT\""),
                    bodyText(reviewConflict));
            assertEquals(
                    MerchantState.APPLIED.name(),
                    restarted.support.uow.readOnly(tx -> tx.get(Merchant.class, secondMerchantId)).state());
        }
    }

    @Test
    void reviewMerchantRunsInConstantTimeWithZeroMerchantTableScans() {
        var merchantQueries = new AtomicInteger();
        var writeTransactions = new AtomicInteger();
        try (var raw = new MemoryUnitOfWork()) {
            var countingUow = new CountingMerchantQueryUnitOfWork(raw, merchantQueries, writeTransactions);
            var h = harness(countingUow, true);
            var m1 = applyNewMerchant(countingUow, h, APPLICANT_A, "稳态测试商家1");
            var m2 = applyNewMerchant(countingUow, h, APPLICANT_B, "稳态测试商家2");

            merchantQueries.set(0);
            h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_perf_1_" + UUID.randomUUID(),
                    new Commands.MerchantReview(m1.id(), true, "通过", "steady-payee-1", "MERCHANT"));
            h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_perf_2_" + UUID.randomUUID(),
                    new Commands.MerchantReview(m2.id(), true, "通过", "steady-payee-2", "FACTORY"));
            assertEquals(0, merchantQueries.get(),
                    "reviewMerchant must enforce payee uniqueness in O(1) with zero Merchant table scans");
        }
    }

    @Test
    void merchantStateReservesPayeeRefMatchesDomainLifecycleAndNonReviewableMerchantRejectsBeforeClaim() {
        assertFalse(MerchantState.APPLIED.reservesPayeeRef());
        assertTrue(MerchantState.ACTIVE.reservesPayeeRef());
        assertFalse(MerchantState.REJECTED.reservesPayeeRef());
        assertTrue(MerchantState.SUSPENDED.reservesPayeeRef());

        try (var uow = new MemoryUnitOfWork()) {
            var h = harness(uow, true);
            var candidate = applyNewMerchant(uow, h, APPLICANT_A, "已通过商家");
            h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_first_" + UUID.randomUUID(),
                    new Commands.MerchantReview(candidate.id(), true, "首次通过", "first-payee-176", "MERCHANT"));

            BusinessException ex = assertThrows(BusinessException.class, () -> h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_again_" + UUID.randomUUID(),
                    new Commands.MerchantReview(candidate.id(), true, "重复审批", "unused-payee-176", "MERCHANT")));
            assertEquals("INVALID_MERCHANT_STATE", ex.code());
            assertEquals(Optional.empty(), uow.readOnly(
                    tx -> tx.claimOwner("merchantPayee", payeeKey(h.security(), "unused-payee-176"))));
        }
    }

    @Test
    void concurrentReviewMerchantContentionAllowsSingleWinnerAndRollsBackLoserCleanly() throws Exception {
        try (var uow = new MemoryUnitOfWork()) {
            var h = harness(uow, true);
            Actor reviewerOne = new Actor("usr_rev_race_one");
            Actor reviewerTwo = new Actor("usr_rev_race_two");
            uow.transact(tx -> {
                seedUserIfAbsent(tx, reviewerOne.userId(), Set.of("REVIEWER"));
                seedUserIfAbsent(tx, reviewerTwo.userId(), Set.of("REVIEWER"));
                h.authorization().replacePresetRoles(tx, reviewerOne.userId(), "PLATFORM", "", Set.of("REVIEWER"));
                h.authorization().replacePresetRoles(tx, reviewerTwo.userId(), "PLATFORM", "", Set.of("REVIEWER"));
                return null;
            });

            ExecutorService pool = Executors.newFixedThreadPool(2);
            try {
                for (int round = 0; round < 8; round++) {
                    Actor appOne = new Actor("usr_race_app_a_" + round);
                    Actor appTwo = new Actor("usr_race_app_b_" + round);
                    uow.transact(tx -> {
                        seedUserIfAbsent(tx, appOne.userId(), Set.of());
                        seedUserIfAbsent(tx, appTwo.userId(), Set.of());
                        return null;
                    });
                    Merchant mOne = applyNewMerchant(uow, h, appOne, "并发申请商家A-" + round);
                    Merchant mTwo = applyNewMerchant(uow, h, appTwo, "并发申请商家B-" + round);
                    String rawOne = "  acct-race-" + round + "  ";
                    String rawTwo = "ACCT-RACE-" + round;

                    var barrier = new CyclicBarrier(2);
                    Future<Object> f1 = pool.submit(() -> {
                        barrier.await(5, TimeUnit.SECONDS);
                        try {
                            return h.merchantCases().reviewMerchant(
                                    reviewerOne,
                                    "idem_race_1_" + UUID.randomUUID(),
                                    new Commands.MerchantReview(mOne.id(), true, "并发通过A", rawOne, "MERCHANT"));
                        } catch (BusinessException ex) {
                            return ex;
                        }
                    });
                    Future<Object> f2 = pool.submit(() -> {
                        barrier.await(5, TimeUnit.SECONDS);
                        try {
                            return h.merchantCases().reviewMerchant(
                                    reviewerTwo,
                                    "idem_race_2_" + UUID.randomUUID(),
                                    new Commands.MerchantReview(mTwo.id(), true, "并发通过B", rawTwo, "FACTORY"));
                        } catch (BusinessException ex) {
                            return ex;
                        }
                    });

                    List<Merchant> winners = new ArrayList<>();
                    List<BusinessException> losers = new ArrayList<>();
                    for (Object res : List.of(f1.get(5, TimeUnit.SECONDS), f2.get(5, TimeUnit.SECONDS))) {
                        if (res instanceof Merchant m) {
                            winners.add(m);
                        } else if (res instanceof BusinessException ex) {
                            losers.add(ex);
                        }
                    }

                    assertEquals(1, winners.size(), "Exactly one concurrent reviewMerchant must win");
                    assertEquals(1, losers.size(), "Exactly one concurrent reviewMerchant must lose with 409");
                    assertEquals(Optional.of(CommonErrorCode.UNIQUE_CLAIM_CONFLICT), losers.get(0).errorCode());
                    assertEquals("UNIQUE_CLAIM_CONFLICT", losers.get(0).code());

                    Merchant winner = winners.get(0);
                    String loserId = winner.id().equals(mOne.id()) ? mTwo.id() : mOne.id();
                    assertEquals(MerchantState.ACTIVE.name(), winner.state());
                    assertTrue(uow.readOnly(tx -> tx.find(Storefront.class, winner.id())).isPresent());
                    assertEquals(
                            Optional.of(winner.id()),
                            uow.readOnly(tx -> tx.claimOwner("merchantPayee", payeeKey(h.security(), rawTwo))));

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
                    assertEquals(
                            0,
                            uow.reviewRecordStore().listKeyset(loserId, null, null, null, 20).items().size());
                    assertEquals(
                            List.of("MerchantApplicationSubmitted"),
                            uow.readOnly(tx -> tx.query(
                                    OutboxEvent.class, new Repository.Query(null, loserId, null, null, 20)))
                                    .stream()
                                    .map(OutboxEvent::eventType)
                                    .toList());
                }
            } finally {
                pool.shutdownNow();
            }
        }
    }

    private static String applyViaHttp(RuntimeWiring rt, RecordJsonCodec codec, String token, String legalName) {
        MockMvcApiDriver.ApiResponse evRes = postCmd(
                rt, token, "evidence.upload",
                new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "QUALIFICATION"));
        assertEquals(200, evRes.status(), bodyText(evRes));
        @SuppressWarnings("unchecked")
        Map<String, Object> evBody = (Map<String, Object>) codec.parse(bodyText(evRes));
        @SuppressWarnings("unchecked")
        String qualId = ((Map<String, Object>) evBody.get("data")).get("id").toString();

        MockMvcApiDriver.ApiResponse applyRes = postCmd(
                rt, token, "merchant.apply",
                new MerchantApplyRequestDTO(legalName, qualId, Set.of("GENERAL")));
        assertEquals(200, applyRes.status(), bodyText(applyRes));
        @SuppressWarnings("unchecked")
        Map<String, Object> applyBody = (Map<String, Object>) codec.parse(bodyText(applyRes));
        @SuppressWarnings("unchecked")
        Map<String, Object> data = (Map<String, Object>) applyBody.get("data");
        return data.get("id").toString();
    }

    private static final class CountingMerchantQueryUnitOfWork extends MemoryUnitOfWork.DelegatingUnitOfWork {
        private final UnitOfWork delegate;
        private final AtomicInteger merchantQueries;
        private final AtomicInteger writeTransactions;

        private CountingMerchantQueryUnitOfWork(
                UnitOfWork delegate, AtomicInteger merchantQueries, AtomicInteger writeTransactions) {
            super(delegate);
            this.delegate = delegate;
            this.merchantQueries = merchantQueries;
            this.writeTransactions = writeTransactions;
        }

        @Override
        public <T> T transact(Function<Repository, T> work) {
            writeTransactions.incrementAndGet();
            return delegate.transact(tx -> work.apply(wrapRepository(tx)));
        }

        @Override
        public <T> T readOnly(Function<ReadRepository, T> work) {
            return delegate.readOnly(tx -> work.apply(wrapReadRepository(tx)));
        }

        private ReadRepository wrapReadRepository(ReadRepository tx) {
            return new ReadRepository() {
                @Override
                public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                    return tx.find(type, id);
                }

                @Override
                public <A extends Aggregate> List<A> query(Class<A> type, Repository.Query query) {
                    if (type == Merchant.class) {
                        merchantQueries.incrementAndGet();
                    }
                    return tx.query(type, query);
                }

                @Override
                public Optional<String> claimOwner(String namespace, String key) {
                    return tx.claimOwner(namespace, key);
                }
            };
        }

        private Repository wrapRepository(Repository tx) {
            return new Repository() {
                @Override
                public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                    return tx.find(type, id);
                }

                @Override
                public <A extends Aggregate> Optional<A> findForUpdate(Class<A> type, String id) {
                    return tx.findForUpdate(type, id);
                }

                @Override
                public <A extends Aggregate> List<A> query(Class<A> type, Query query) {
                    if (type == Merchant.class) {
                        merchantQueries.incrementAndGet();
                    }
                    return tx.query(type, query);
                }

                @Override
                public void save(Aggregate aggregate, long expectedVersion) {
                    tx.save(aggregate, expectedVersion);
                }

                @Override
                public Optional<String> claimOwner(String namespace, String key) {
                    return tx.claimOwner(namespace, key);
                }

                @Override
                public void claim(String namespace, String key, String ownerId) {
                    tx.claim(namespace, key, ownerId);
                }

                @Override
                public void releaseClaim(String namespace, String key, String ownerId) {
                    tx.releaseClaim(namespace, key, ownerId);
                }
            };
        }
    }

    private static String bodyText(MockMvcApiDriver.ApiResponse response) {
        return response.bodyText();
    }

    private static MockMvcApiDriver.ApiResponse postCmd(RuntimeWiring rt, String token, String command,
            Object payload) {
        return MockMvcApiDriver.forRuntime(rt).command(command, token, "idem-" + UUID.randomUUID(), payload);
    }
}
