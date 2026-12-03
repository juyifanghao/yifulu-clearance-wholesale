package com.yifulu.market.verification;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.Transport.Response;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.app.RuntimeWiring;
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
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.FileUnitOfWork;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.nio.charset.StandardCharsets;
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
import java.util.concurrent.CopyOnWriteArrayList;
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
 * GitHub Issue #176 回归与反例测试（先红后绿）：
 * 验证存量/预置 ACTIVE 与 SUSPENDED 商家缺失 merchantPayee 唯一占位时的自动回填、
 * 大小写与空白规范化、历史重复脏数据容错（!ambiguous 标记不阻塞无关商家且仍拒绝复用冲突收款户）、
 * 超页分页（>200 商家）以及 RuntimeWiring 启动回填与文件持久化重启保持。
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

    private record Harness(
            CaseSupport support,
            AuthorizationCases authorization,
            MerchantOnboardingCases merchantCases,
            RecordJsonCodec codec,
            SecurityAdapter security,
            RecordingDiagnosticLog log) {}

    private static Harness harness(UnitOfWork uow, boolean narrowConstructor) {
        var codec = new RecordJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter(TEST_SECRET);
        var log = new RecordingDiagnosticLog();
        var support = new CaseSupport(uow, codec, security, clock, Settings.local(), log);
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
            seedUserIfAbsent(tx, APPLICANT_A.userId(), Set.of());
            seedUserIfAbsent(tx, APPLICANT_B.userId(), Set.of());
            seedUserIfAbsent(tx, APPLICANT_C.userId(), Set.of());
            seedUserIfAbsent(tx, APPLICANT_D.userId(), Set.of());
            return null;
        });
        authorization.migrateLegacyRoles();
        return new Harness(support, authorization, merchantCases, codec, security, log);
    }

    private static void seedUserIfAbsent(Repository tx, String userId, Set<String> platformRoles) {
        if (tx.find(UserAccount.class, userId).isEmpty()) {
            tx.save(new UserAccount(userId, 0, userId, "", "", platformRoles, true), -1);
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
                    "存量商家-" + merchantId,
                    "ev_legacy_" + merchantId,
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

    private static Merchant applyNewMerchant(UnitOfWork uow, Harness h, Actor applicant, String legalName) {
        String evidenceId = "ev_qual_" + UUID.randomUUID().toString().replace("-", "");
        uow.transact(tx -> {
            tx.save(new Evidence(
                    evidenceId, 0, applicant.userId(), "image/png", "sha_" + evidenceId, 128,
                    "blob/" + evidenceId, "QUALIFICATION", FIXED_NOW), -1);
            return null;
        });
        return h.merchantCases().apply(
                applicant,
                "apply_" + UUID.randomUUID(),
                new ScalarRequests.MerchantApply(legalName, evidenceId, Set.of("GENERAL")));
    }

    private static String payeeKey(SecurityAdapter security, String payeeRef) {
        return security.hash(payeeRef.strip().toUpperCase(Locale.ROOT));
    }

    private static void assertConflict(Runnable action) {
        BusinessException ex = assertThrows(BusinessException.class, action::run);
        assertEquals("UNIQUE_CLAIM_CONFLICT", ex.code());
    }

    @Test
    void legacyActiveMerchantWithoutClaimBlocksExactCaseAndWhitespaceVariantsWithZeroDirtyWrite() {
        try (var uow = new MemoryUnitOfWork()) {
            seedLegacyMerchant(
                    uow,
                    "mer_legacy_self",
                    "usr_legacy_self",
                    MerchantState.ACTIVE,
                    "demo-payee-yifulu-self",
                    SellerType.SELF_OPERATED);
            var h = harness(uow, true);
            assertEquals(Optional.empty(), uow.readOnly(
                    tx -> tx.claimOwner("merchantPayee", payeeKey(h.security(), "demo-payee-yifulu-self"))));

            var candidate = applyNewMerchant(uow, h, APPLICANT_A, "仿冒自营结算户三方商行");
            int reviewsBefore = uow.readOnly(tx -> tx.query(ReviewRecord.class, Repository.Query.all())).size();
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
            assertEquals(reviewsBefore,
                    uow.readOnly(tx -> tx.query(ReviewRecord.class, Repository.Query.all())).size());
            assertEquals(eventsBefore, uow.readOnly(tx -> tx.query(OutboxEvent.class, Repository.Query.all())).size());

            // 更换独立收款户后可正常审批，且同时落盘历史回填占位与索引版本标记
            Merchant approved = h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_ok_" + UUID.randomUUID(),
                    new Commands.MerchantReview(candidate.id(), true, "合规通过", "distinct-payee-a", "MERCHANT"));
            assertEquals(MerchantState.ACTIVE.name(), approved.state());
            assertEquals("distinct-payee-a", approved.payeeRef());
            assertEquals(
                    Optional.of("mer_legacy_self"),
                    uow.readOnly(
                            tx -> tx.claimOwner("merchantPayee", payeeKey(h.security(), "demo-payee-yifulu-self"))));
            assertEquals(
                    Optional.of(candidate.id()),
                    uow.readOnly(tx -> tx.claimOwner("merchantPayee", payeeKey(h.security(), "distinct-payee-a"))));

            // 新审批后的收款户同样受到跨商家唯一约束保护
            var second = applyNewMerchant(uow, h, APPLICANT_B, "重复新收款户商行");
            assertConflict(() -> h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_dup_new_" + UUID.randomUUID(),
                    new Commands.MerchantReview(second.id(), true, "审核通过", "  DISTINCT-PAYEE-A  ", "MERCHANT")));
        }
    }

    @Test
    void legacySuspendedMerchantWithoutClaimBlocksReuseAndUnstrippedOrBlankLegacyPayeesHandledSafely() {
        try (var uow = new MemoryUnitOfWork()) {
            seedLegacyMerchant(
                    uow,
                    "mer_legacy_suspended",
                    "usr_legacy_sus",
                    MerchantState.SUSPENDED,
                    "  mch_payee_1c310469  ",
                    SellerType.MERCHANT);
            seedLegacyMerchant(
                    uow,
                    "mer_legacy_blank",
                    "usr_legacy_blank",
                    MerchantState.ACTIVE,
                    "   ",
                    SellerType.MERCHANT);
            // 未获批的 APPLIED / REJECTED 不应占据收款户
            seedLegacyMerchant(
                    uow,
                    "mer_legacy_rejected",
                    "usr_legacy_rej",
                    MerchantState.REJECTED,
                    "free-rejected-payee",
                    SellerType.MERCHANT);
            seedLegacyMerchant(
                    uow,
                    "mer_legacy_applied",
                    "usr_legacy_app",
                    MerchantState.APPLIED,
                    "free-applied-payee",
                    SellerType.MERCHANT);

            var h = harness(uow, false);
            var candidateA = applyNewMerchant(uow, h, APPLICANT_A, "抢占暂停商家收款户");
            assertConflict(() -> h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_sus_" + UUID.randomUUID(),
                    new Commands.MerchantReview(candidateA.id(), true, "通过", "MCH_PAYEE_1C310469", "MERCHANT")));
            assertEquals(MerchantState.APPLIED.name(),
                    uow.readOnly(tx -> tx.get(Merchant.class, candidateA.id())).state());

            // 空白存量记录不阻塞正常审批；REJECTED / APPLIED 快照残留也不阻塞正常审批
            Merchant okRejected = h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_rej_free_" + UUID.randomUUID(),
                    new Commands.MerchantReview(candidateA.id(), true, "通过", "free-rejected-payee", "MERCHANT"));
            assertEquals(MerchantState.ACTIVE.name(), okRejected.state());

            var candidateB = applyNewMerchant(uow, h, APPLICANT_B, "正常商家B");
            Merchant okApplied = h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_app_free_" + UUID.randomUUID(),
                    new Commands.MerchantReview(candidateB.id(), true, "通过", "free-applied-payee", "FACTORY"));
            assertEquals(MerchantState.ACTIVE.name(), okApplied.state());

            // 回填完成后，暂停商家即使仍处于 SUSPENDED，其唯一占位仍持久阻止后续复用
            var candidateC = applyNewMerchant(uow, h, APPLICANT_C, "二次抢占暂停商家收款户");
            assertConflict(() -> h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_sus_after_" + UUID.randomUUID(),
                    new Commands.MerchantReview(candidateC.id(), true, "通过", "mch_payee_1c310469", "MERCHANT")));
        }
    }

    @Test
    void legacyDuplicatePayeesMarkConflictWithoutBreakingUnrelatedApprovalsAndStillBlockThirdPartyReuse() {
        try (var uow = new MemoryUnitOfWork()) {
            // 场景 1：两家存量商家均无 unique_claim 但共享同一收款户（含大小写与空白差异）
            seedLegacyMerchant(
                    uow, "mer_dup_1", "usr_dup_1", MerchantState.ACTIVE, "legacy-shared-payee",
                    SellerType.SELF_OPERATED);
            seedLegacyMerchant(
                    uow, "mer_dup_2", "usr_dup_2", MerchantState.SUSPENDED, " LEGACY-SHARED-PAYEE ",
                    SellerType.MERCHANT);
            // 场景 2：修复前已发生一次越过冲突的审批（其中一家有 claim，另一家无 claim）
            seedLegacyMerchant(
                    uow, "mer_partial_legacy", "usr_part_1", MerchantState.ACTIVE, "partial-shared-payee",
                    SellerType.SELF_OPERATED);
            seedLegacyMerchant(
                    uow, "mer_partial_newer", "usr_part_2", MerchantState.ACTIVE, "partial-shared-payee",
                    SellerType.MERCHANT);

            var h = harness(uow, false);
            uow.transact(tx -> {
                tx.claim("merchantPayee", payeeKey(h.security(), "partial-shared-payee"), "mer_partial_newer");
                return null;
            });

            // 1. 审批无关收款户商家必须顺畅成功（不被历史重复数据拖垮）
            var unrelated = applyNewMerchant(uow, h, APPLICANT_A, "无关合规商家");
            Merchant approved = h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_unrelated_" + UUID.randomUUID(),
                    new Commands.MerchantReview(unrelated.id(), true, "通过", "clean-unique-payee", "MERCHANT"));
            assertEquals(MerchantState.ACTIVE.name(), approved.state());

            // 两处历史冲突均被升级/标记为冲突占位，且不冒充单一归属
            assertEquals(
                    Optional.of("!ambiguous"),
                    uow.readOnly(tx -> tx.claimOwner("merchantPayee", payeeKey(h.security(), "legacy-shared-payee"))));
            assertEquals(
                    Optional.of("!ambiguous"),
                    uow.readOnly(tx -> tx.claimOwner("merchantPayee", payeeKey(h.security(), "partial-shared-payee"))));

            // 2. 第三家商家尝试绑定任一历史冲突收款户，必须仍被 409 UNIQUE_CLAIM_CONFLICT 拒绝
            var intruder1 = applyNewMerchant(uow, h, APPLICANT_B, "第三家冲突商家1");
            assertConflict(() -> h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_conflict_1_" + UUID.randomUUID(),
                    new Commands.MerchantReview(intruder1.id(), true, "通过", "legacy-shared-payee", "MERCHANT")));
            assertEquals(MerchantState.APPLIED.name(),
                    uow.readOnly(tx -> tx.get(Merchant.class, intruder1.id())).state());

            var intruder2 = applyNewMerchant(uow, h, APPLICANT_C, "第三家冲突商家2");
            assertConflict(() -> h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_conflict_2_" + UUID.randomUUID(),
                    new Commands.MerchantReview(intruder2.id(), true, "通过", "  PARTIAL-SHARED-PAYEE  ", "MERCHANT")));
            assertEquals(MerchantState.APPLIED.name(),
                    uow.readOnly(tx -> tx.get(Merchant.class, intruder2.id())).state());
        }
    }

    @Test
    void backfillPaginatesBeyondSingleQueryPageOf200LegacyMerchants() {
        try (var uow = new MemoryUnitOfWork()) {
            for (int i = 0; i < 205; i++) {
                String id = String.format("mer_page_%03d", i);
                MerchantState state = i == 204 ? MerchantState.SUSPENDED : MerchantState.ACTIVE;
                seedLegacyMerchant(uow, id, "usr_page_" + i, state, "paged-payee-" + i, SellerType.MERCHANT);
            }
            var h = harness(uow, false);
            var intruder = applyNewMerchant(uow, h, APPLICANT_A, "撞击第205家存量收款户");
            assertConflict(() -> h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_page_204_" + UUID.randomUUID(),
                    new Commands.MerchantReview(intruder.id(), true, "通过", "PAGED-PAYEE-204", "MERCHANT")));
        }
    }

    @Test
    void runtimeWiringBackfillsLegacyDemoPayeesAtStartupPersistsAcrossRestartAndSkipsEmptyDbWrite(
            @TempDir Path tempDir) throws Exception {
        // 1. 空白目录启动 RuntimeWiring 不产生无谓磁盘写事务
        Path emptyDir = tempDir.resolve("empty");
        Files.createDirectories(emptyDir);
        try (var emptyRt = new RuntimeWiring(Map.of(
                "STORE_BACKEND", "file",
                "DATA_DIR", emptyDir.toString(),
                "PICKUP_SECRET", TEST_SECRET))) {
            assertFalse(
                    Files.exists(emptyDir.resolve("local-database.json")),
                    "Empty DB startup should perform zero write transactions");
        }

        // 2. 构造预置存量 local-database.json（含三大演示在营商家，零 merchantPayee 占位）
        Path legacyDir = tempDir.resolve("legacy");
        Files.createDirectories(legacyDir);
        Path dbFile = legacyDir.resolve("local-database.json");
        var codec = new RecordJsonCodec();
        var security = new SecurityAdapter(TEST_SECRET);
        var cipher = AggregateEnvelopeCipher.fromEnvironment(Map.of(), false, TEST_SECRET, codec);
        try (var seedStore = new FileUnitOfWork(dbFile, codec, cipher)) {
            seedLegacyMerchant(
                    seedStore, "mer_demo_self", "usr_demo_self", MerchantState.ACTIVE,
                    "demo-payee-yifulu-self", SellerType.SELF_OPERATED);
            seedLegacyMerchant(
                    seedStore, "mer_demo_factory", "usr_demo_factory", MerchantState.ACTIVE,
                    "demo-payee-jinggong-factory", SellerType.FACTORY);
            seedLegacyMerchant(
                    seedStore, "mer_demo_merchant", "usr_demo_merchant", MerchantState.SUSPENDED,
                    "demo-payee-huanan-merchant", SellerType.MERCHANT);
            assertEquals(Optional.empty(), seedStore.readOnly(
                    tx -> tx.claimOwner("merchantPayee", payeeKey(security, "demo-payee-yifulu-self"))));
        }

        // 3. 启动 RuntimeWiring 自动回填，并在重启后依然持久生效，HTTP merchant.review 返回 409 UNIQUE_CLAIM_CONFLICT
        try (var rt = new RuntimeWiring(Map.of(
                "STORE_BACKEND", "file",
                "DATA_DIR", legacyDir.toString(),
                "PICKUP_SECRET", TEST_SECRET,
                "BOOTSTRAP_ADMIN_LOGIN", "admin_176",
                "BOOTSTRAP_ADMIN_PASSWORD", "Admin#176StrongPass!"))) {
            assertEquals(
                    Optional.of("mer_demo_self"),
                    rt.support.uow.readOnly(
                            tx -> tx.claimOwner("merchantPayee", payeeKey(security, "demo-payee-yifulu-self"))));
            assertEquals(
                    Optional.of("mer_demo_factory"),
                    rt.support.uow.readOnly(
                            tx -> tx.claimOwner("merchantPayee", payeeKey(security, "demo-payee-jinggong-factory"))));
            assertEquals(
                    Optional.of("mer_demo_merchant"),
                    rt.support.uow.readOnly(
                            tx -> tx.claimOwner("merchantPayee", payeeKey(security, "demo-payee-huanan-merchant"))));
        }

        // 重启后验证：通过真实 HTTP ApiRouter 提交新商家申请并尝试绑定 demo-payee-yifulu-self -> 409 UNIQUE_CLAIM_CONFLICT
        try (var restarted = new RuntimeWiring(Map.of(
                "STORE_BACKEND", "file",
                "DATA_DIR", legacyDir.toString(),
                "PICKUP_SECRET", TEST_SECRET))) {
            var adminLogin = restarted.identity.login("admin_176", "Admin#176StrongPass!");
            var reviewerReg = restarted.identity.register("rev_http_176", "Reviewer#176Pass!");
            var applicantReg = restarted.identity.register("app_http_176", "Applicant#176Pass!");

            Response grantRes = postCmd(
                    restarted, adminLogin.token(), "platform.roles",
                    new ScalarRequests.RoleChange(reviewerReg.userId(), Set.of("REVIEWER")));
            assertEquals(200, grantRes.status(), bodyText(grantRes));

            Response evRes = postCmd(
                    restarted, applicantReg.token(), "evidence.upload",
                    new ScalarRequests.EvidenceUpload("image/png", PNG_BASE64, "QUALIFICATION"));
            assertEquals(200, evRes.status(), bodyText(evRes));
            @SuppressWarnings("unchecked")
            Map<String, Object> evBody = (Map<String, Object>) codec.parse(bodyText(evRes));
            @SuppressWarnings("unchecked")
            String qualId = ((Map<String, Object>) evBody.get("data")).get("id").toString();

            Response applyRes = postCmd(
                    restarted, applicantReg.token(), "merchant.apply",
                    new ScalarRequests.MerchantApply("三方冒名收款商行", qualId, Set.of("GENERAL")));
            assertEquals(200, applyRes.status(), bodyText(applyRes));
            @SuppressWarnings("unchecked")
            Map<String, Object> applyBody = (Map<String, Object>) codec.parse(bodyText(applyRes));
            @SuppressWarnings("unchecked")
            String newMerchantId = ((Map<String, Object>) applyBody.get("data")).get("id").toString();

            Response reviewConflict = postCmd(
                    restarted, reviewerReg.token(), "merchant.review",
                    new Commands.MerchantReview(newMerchantId, true, "通过", "  DEMO-PAYEE-YIFULU-SELF  ", "MERCHANT"));
            assertEquals(409, reviewConflict.status(), bodyText(reviewConflict));
            assertTrue(bodyText(reviewConflict).contains("\"code\":\"UNIQUE_CLAIM_CONFLICT\""),
                    bodyText(reviewConflict));
            assertEquals(
                    MerchantState.APPLIED.name(),
                    restarted.support.uow.readOnly(tx -> tx.get(Merchant.class, newMerchantId)).state());
        }
    }

    @Test
    void runtimeWiringStartsCleanlyWithLegacyDuplicatesAllowsUnrelatedAndBlocksConflictedPayee(@TempDir Path tempDir)
            throws Exception {
        Path dupDir = tempDir.resolve("legacy-dups");
        Files.createDirectories(dupDir);
        Path dbFile = dupDir.resolve("local-database.json");
        var codec = new RecordJsonCodec();
        var security = new SecurityAdapter(TEST_SECRET);
        var cipher = AggregateEnvelopeCipher.fromEnvironment(Map.of(), false, TEST_SECRET, codec);
        try (var seedStore = new FileUnitOfWork(dbFile, codec, cipher)) {
            seedLegacyMerchant(
                    seedStore, "mer_dup_self", "usr_dup_self", MerchantState.ACTIVE,
                    "demo-payee-yifulu-self", SellerType.SELF_OPERATED);
            seedLegacyMerchant(
                    seedStore, "mer_dup_third", "usr_dup_third", MerchantState.SUSPENDED,
                    "  DEMO-PAYEE-YIFULU-SELF  ", SellerType.MERCHANT);
        }

        var startupLog = new RecordingDiagnosticLog();
        try (var rt = new RuntimeWiring(
                Map.of(
                        "STORE_BACKEND", "file",
                        "DATA_DIR", dupDir.toString(),
                        "PICKUP_SECRET", TEST_SECRET,
                        "BOOTSTRAP_ADMIN_LOGIN", "admin_dup_176",
                        "BOOTSTRAP_ADMIN_PASSWORD", "Admin#Dup176Strong!"),
                null,
                null,
                startupLog)) {
            String expectedKey = payeeKey(security, "demo-payee-yifulu-self");
            assertEquals(
                    Optional.of("!ambiguous"),
                    rt.support.uow.readOnly(
                            tx -> tx.claimOwner("merchantPayee", expectedKey)));
            List<LogEntry> dupWarnings = startupLog.warningsFor("merchant.payee_backfill.duplicate_detected");
            assertEquals(1, dupWarnings.size());
            assertEquals(expectedKey, dupWarnings.get(0).fields().get("claimKey"));
            assertEquals(List.of("mer_dup_self", "mer_dup_third"), dupWarnings.get(0).fields().get("merchantIds"));
            assertFalse(dupWarnings.toString().toLowerCase(Locale.ROOT).contains("demo-payee-yifulu-self"));

            var adminLogin = rt.identity.login("admin_dup_176", "Admin#Dup176Strong!");
            var reviewerReg = rt.identity.register("rev_dup_176", "Reviewer#Dup176!");
            var app1Reg = rt.identity.register("app1_dup_176", "Applicant1#Dup176!");
            var app2Reg = rt.identity.register("app2_dup_176", "Applicant2#Dup176!");

            assertEquals(200, postCmd(rt, adminLogin.token(), "platform.roles",
                    new ScalarRequests.RoleChange(reviewerReg.userId(), Set.of("REVIEWER"))).status());

            String m1Id = applyViaHttp(rt, codec, app1Reg.token(), "独立合规商行");
            Response okRes = postCmd(rt, reviewerReg.token(), "merchant.review",
                    new Commands.MerchantReview(m1Id, true, "通过", "independent-payee-176", "MERCHANT"));
            assertEquals(200, okRes.status(), bodyText(okRes));

            String m2Id = applyViaHttp(rt, codec, app2Reg.token(), "冒充冲突收款户商行");
            Response conflictRes = postCmd(rt, reviewerReg.token(), "merchant.review",
                    new Commands.MerchantReview(m2Id, true, "通过", "demo-payee-yifulu-self", "MERCHANT"));
            assertEquals(409, conflictRes.status(), bodyText(conflictRes));
            assertTrue(bodyText(conflictRes).contains("\"code\":\"UNIQUE_CLAIM_CONFLICT\""), bodyText(conflictRes));
        }
    }

    @Test
    void steadyStateReviewAndRestartBackfillRunInConstantTimeWithZeroMerchantTableScans() {
        var merchantQueries = new AtomicInteger();
        var writeTransactions = new AtomicInteger();
        try (var raw = new MemoryUnitOfWork()) {
            var countingUow = new CountingMerchantQueryUnitOfWork(raw, merchantQueries, writeTransactions);
            for (int i = 0; i < 205; i++) {
                seedLegacyMerchant(
                        raw,
                        String.format("mer_perf_%03d", i),
                        "usr_perf_" + i,
                        i % 2 == 0 ? MerchantState.ACTIVE : MerchantState.SUSPENDED,
                        "perf-payee-" + i,
                        SellerType.MERCHANT);
            }
            var h = harness(countingUow, true);
            var m1 = applyNewMerchant(countingUow, h, APPLICANT_A, "稳态测试商家1");
            var m2 = applyNewMerchant(countingUow, h, APPLICANT_B, "稳态测试商家2");

            // 首次审批触发一次性主键分页回填（205 存量 + 2 待审 = 207 条 -> 2 次 200 页查询）
            merchantQueries.set(0);
            h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_perf_1_" + UUID.randomUUID(),
                    new Commands.MerchantReview(m1.id(), true, "通过", "steady-payee-1", "MERCHANT"));
            assertEquals(2, merchantQueries.get(), "One-time backfill should scan exactly ceil(207/200) = 2 PK pages");

            // 稳态后续审批：O(1) 单次索引标记查询，零 Merchant 表扫描
            merchantQueries.set(0);
            h.merchantCases().reviewMerchant(
                    REVIEWER,
                    "rev_perf_2_" + UUID.randomUUID(),
                    new Commands.MerchantReview(m2.id(), true, "通过", "steady-payee-2", "FACTORY"));
            assertEquals(0, merchantQueries.get(),
                    "Steady-state reviewMerchant must perform zero Merchant table scans");

            // 稳态重启执行 backfillLegacyPayeeClaims：零 Merchant 表扫描且零写事务
            merchantQueries.set(0);
            writeTransactions.set(0);
            h.merchantCases().backfillLegacyPayeeClaims();
            assertEquals(0, merchantQueries.get(), "Steady-state startup backfill must perform zero Merchant scans");
            assertEquals(0, writeTransactions.get(), "Steady-state startup backfill must open zero write transactions");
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
    void backfillReportAndOnDemandInspectionIdentifyCollidingMerchantsWithoutExposingRawPayeePii() {
        try (var uow = new MemoryUnitOfWork()) {
            seedLegacyMerchant(
                    uow, "mer_clean_active", "usr_clean_1", MerchantState.ACTIVE,
                    "clean-secret-payee-01", SellerType.SELF_OPERATED);
            seedLegacyMerchant(
                    uow, "mer_clean_suspended", "usr_clean_2", MerchantState.SUSPENDED,
                    "clean-secret-payee-02", SellerType.MERCHANT);
            // 故意乱序写入两家占户态重复商家，以及两家非占户态（APPLIED / REJECTED）同收款户记录
            seedLegacyMerchant(
                    uow, "mer_dup_z", "usr_dup_z", MerchantState.ACTIVE,
                    "raw-pii-dup-account-7788", SellerType.MERCHANT);
            seedLegacyMerchant(
                    uow, "mer_dup_a", "usr_dup_a", MerchantState.SUSPENDED,
                    "  RAW-PII-DUP-ACCOUNT-7788  ", SellerType.FACTORY);
            seedLegacyMerchant(
                    uow, "mer_ignored_applied", "usr_ign_app", MerchantState.APPLIED,
                    "raw-pii-dup-account-7788", SellerType.MERCHANT);
            seedLegacyMerchant(
                    uow, "mer_ignored_rejected", "usr_ign_rej", MerchantState.REJECTED,
                    "raw-pii-dup-account-7788", SellerType.MERCHANT);

            var h = harness(uow, true);
            String dupKey = payeeKey(h.security(), "raw-pii-dup-account-7788");

            // 回填前只读巡检即可精确识别冲突商家列表（升序且排除 APPLIED / REJECTED）
            assertEquals(
                    Map.of(dupKey, List.of("mer_dup_a", "mer_dup_z")),
                    h.merchantCases().inspectDuplicatePayeeGroups());

            PayeeBackfillReport report = h.merchantCases().backfillLegacyPayeeClaims();
            assertEquals(2, report.backfilledClaims());
            assertEquals(1, report.quarantinedConflicts());
            assertEquals(Map.of(dupKey, List.of("mer_dup_a", "mer_dup_z")), report.duplicateMerchantGroups());
            assertThrows(
                    UnsupportedOperationException.class,
                    () -> report.duplicateMerchantGroups().put("tamper", List.of("m1", "m2")));
            assertThrows(
                    UnsupportedOperationException.class,
                    () -> report.duplicateMerchantGroups().get(dupKey).add("tamper"));

            // 结构化告警日志只含 SHA-256 claimKey 与升序 merchantIds，绝不泄露明文收款户 PII
            List<LogEntry> warnings = h.log().warningsFor("merchant.payee_backfill.duplicate_detected");
            assertEquals(1, warnings.size());
            assertEquals(dupKey, warnings.get(0).fields().get("claimKey"));
            assertEquals(List.of("mer_dup_a", "mer_dup_z"), warnings.get(0).fields().get("merchantIds"));
            for (LogEntry entry : h.log().allEntries()) {
                assertFalse(entry.toString().toLowerCase(Locale.ROOT).contains("raw-pii-dup-account-7788"));
            }

            // 重复调用 backfillLegacyPayeeClaims 为 O(1) 空报告，不重复刷告警
            assertEquals(PayeeBackfillReport.EMPTY, h.merchantCases().backfillLegacyPayeeClaims());
            assertEquals(1, h.log().warningsFor("merchant.payee_backfill.duplicate_detected").size());

            // 即使 merchantPayeeArchive:merchants-v1 已标记完成，按需只读巡检仍可定位存量冲突商家
            assertEquals(
                    Map.of(dupKey, List.of("mer_dup_a", "mer_dup_z")),
                    h.merchantCases().inspectDuplicatePayeeGroups());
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
                return null;
            });
            h.authorization().migrateLegacyRoles();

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
                            uow.readOnly(tx -> tx.query(
                                    ReviewRecord.class, new Repository.Query(null, loserId, null, null, 20))).size());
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

    @Test
    void concurrentReviewMerchantRacingAgainstBackfillSerializesViaArchiveMarkerWithZeroLostLegacyClaims()
            throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            // 1) 独立新收款户首次审批 vs 启动回填并发竞态：零丢失历史 claim、零重复冲突告警
            try (var uow = new MemoryUnitOfWork()) {
                seedLegacyMerchant(
                        uow, "mer_bf_race_1", "usr_bf_1", MerchantState.ACTIVE, "bf-race-payee-1",
                        SellerType.SELF_OPERATED);
                seedLegacyMerchant(
                        uow, "mer_bf_race_2", "usr_bf_2", MerchantState.SUSPENDED, "bf-race-payee-2",
                        SellerType.MERCHANT);
                seedLegacyMerchant(
                        uow, "mer_bf_dup_1", "usr_bf_d1", MerchantState.ACTIVE, "bf-race-dup",
                        SellerType.MERCHANT);
                seedLegacyMerchant(
                        uow, "mer_bf_dup_2", "usr_bf_d2", MerchantState.SUSPENDED, " BF-RACE-DUP ",
                        SellerType.FACTORY);

                var h = harness(uow, true);
                Merchant candidateOk = applyNewMerchant(uow, h, APPLICANT_A, "并发回填期间合规商家");

                var barrier = new CyclicBarrier(2);
                Future<PayeeBackfillReport> backfillFuture = pool.submit(() -> {
                    barrier.await(5, TimeUnit.SECONDS);
                    return h.merchantCases().backfillLegacyPayeeClaims();
                });
                Future<Merchant> reviewFuture = pool.submit(() -> {
                    barrier.await(5, TimeUnit.SECONDS);
                    return h.merchantCases().reviewMerchant(
                            REVIEWER,
                            "idem_bf_race_ok_" + UUID.randomUUID(),
                            new Commands.MerchantReview(
                                    candidateOk.id(), true, "通过", "bf-race-new-payee", "MERCHANT"));
                });

                backfillFuture.get(5, TimeUnit.SECONDS);
                Merchant approved = reviewFuture.get(5, TimeUnit.SECONDS);
                assertEquals(MerchantState.ACTIVE.name(), approved.state());

                assertEquals(
                        Optional.of("merchants-v1"),
                        uow.readOnly(tx -> tx.claimOwner("merchantPayeeArchive", "merchants-v1")));
                assertEquals(
                        Optional.of("mer_bf_race_1"),
                        uow.readOnly(tx -> tx.claimOwner("merchantPayee", payeeKey(h.security(), "bf-race-payee-1"))));
                assertEquals(
                        Optional.of("mer_bf_race_2"),
                        uow.readOnly(tx -> tx.claimOwner("merchantPayee", payeeKey(h.security(), "bf-race-payee-2"))));
                assertEquals(
                        Optional.of("!ambiguous"),
                        uow.readOnly(tx -> tx.claimOwner("merchantPayee", payeeKey(h.security(), "bf-race-dup"))));
                assertEquals(
                        Optional.of(candidateOk.id()),
                        uow.readOnly(
                                tx -> tx.claimOwner("merchantPayee", payeeKey(h.security(), "bf-race-new-payee"))));
                assertEquals(
                        1,
                        h.log().warningsFor("merchant.payee_backfill.duplicate_detected").size(),
                        "Duplicate group must emit structured warning exactly once under race");
            }

            // 2) 撞击存量收款户的首次审批 vs 启动回填并发竞态：回填成功、冲突审批确定性 409 回滚
            try (var uow = new MemoryUnitOfWork()) {
                seedLegacyMerchant(
                        uow, "mer_bf_protected", "usr_bf_prot", MerchantState.ACTIVE,
                        "legacy-protected-race-payee", SellerType.SELF_OPERATED);
                var h = harness(uow, true);
                Merchant intruder = applyNewMerchant(uow, h, APPLICANT_B, "并发抢占存量收款户商家");

                var barrier = new CyclicBarrier(2);
                Future<PayeeBackfillReport> backfillFuture = pool.submit(() -> {
                    barrier.await(5, TimeUnit.SECONDS);
                    return h.merchantCases().backfillLegacyPayeeClaims();
                });
                Future<BusinessException> reviewConflictFuture = pool.submit(() -> {
                    barrier.await(5, TimeUnit.SECONDS);
                    return assertThrows(
                            BusinessException.class,
                            () -> h.merchantCases().reviewMerchant(
                                    REVIEWER,
                                    "idem_bf_race_conflict_" + UUID.randomUUID(),
                                    new Commands.MerchantReview(
                                            intruder.id(),
                                            true,
                                            "通过",
                                            "  LEGACY-PROTECTED-RACE-PAYEE  ",
                                            "MERCHANT")));
                });

                backfillFuture.get(5, TimeUnit.SECONDS);
                BusinessException ex = reviewConflictFuture.get(5, TimeUnit.SECONDS);
                assertEquals(Optional.of(CommonErrorCode.UNIQUE_CLAIM_CONFLICT), ex.errorCode());
                assertEquals(
                        Optional.of("mer_bf_protected"),
                        uow.readOnly(tx -> tx.claimOwner(
                                "merchantPayee", payeeKey(h.security(), "legacy-protected-race-payee"))));
                assertEquals(MerchantState.APPLIED.name(),
                        uow.readOnly(tx -> tx.get(Merchant.class, intruder.id())).state());
                assertTrue(uow.readOnly(tx -> tx.find(Storefront.class, intruder.id())).isEmpty());
            }
        } finally {
            pool.shutdownNow();
        }
    }

    private static String applyViaHttp(RuntimeWiring rt, RecordJsonCodec codec, String token, String legalName) {
        Response evRes = postCmd(
                rt, token, "evidence.upload",
                new ScalarRequests.EvidenceUpload("image/png", PNG_BASE64, "QUALIFICATION"));
        assertEquals(200, evRes.status(), bodyText(evRes));
        @SuppressWarnings("unchecked")
        Map<String, Object> evBody = (Map<String, Object>) codec.parse(bodyText(evRes));
        @SuppressWarnings("unchecked")
        String qualId = ((Map<String, Object>) evBody.get("data")).get("id").toString();

        Response applyRes = postCmd(
                rt, token, "merchant.apply",
                new ScalarRequests.MerchantApply(legalName, qualId, Set.of("GENERAL")));
        assertEquals(200, applyRes.status(), bodyText(applyRes));
        @SuppressWarnings("unchecked")
        Map<String, Object> applyBody = (Map<String, Object>) codec.parse(bodyText(applyRes));
        @SuppressWarnings("unchecked")
        Map<String, Object> data = (Map<String, Object>) applyBody.get("data");
        return data.get("id").toString();
    }

    private static final class CountingMerchantQueryUnitOfWork implements UnitOfWork {
        private final UnitOfWork delegate;
        private final AtomicInteger merchantQueries;
        private final AtomicInteger writeTransactions;

        private CountingMerchantQueryUnitOfWork(
                UnitOfWork delegate, AtomicInteger merchantQueries, AtomicInteger writeTransactions) {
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

    private static String bodyText(Response response) {
        return new String(response.body(), StandardCharsets.UTF_8);
    }

    private static Response postCmd(RuntimeWiring rt, String token, String command, Object payload) {
        var codec = new RecordJsonCodec();
        return rt.router.handle(new Request(
                "POST",
                "/api/commands/" + command,
                Map.of(),
                Map.of(
                        "authorization", "Bearer " + token,
                        "idempotency-key", "idem-" + UUID.randomUUID()),
                codec.encode(payload),
                "127.0.0.1"));
    }
}
