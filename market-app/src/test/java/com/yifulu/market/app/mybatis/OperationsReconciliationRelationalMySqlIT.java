package com.yifulu.market.app.mybatis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.mybatis.operations.OperationsExplainFixture;
import com.yifulu.market.app.mybatis.operations.OperationsMysqlTestEnv;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogRelationalRepository;
import com.yifulu.market.domain.operations.adapter.repository.CommandReceiptRelationalRepository;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceRelationalRepository;
import com.yifulu.market.domain.operations.adapter.repository.InboxEntryRelationalRepository;
import com.yifulu.market.domain.operations.adapter.repository.OperationsKeysetPage;
import com.yifulu.market.domain.operations.adapter.repository.OutboxEventRelationalRepository;
import com.yifulu.market.domain.operations.adapter.repository.ReconciliationRelationalRepository;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordRelationalRepository;
import com.yifulu.market.domain.operations.adapter.repository.SchedulerLeaseRelationalRepository;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventState;
import com.yifulu.market.domain.operations.model.valobj.ReconciliationStatus;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.crypto.FieldCryptoErrorCode;
import com.yifulu.market.infrastructure.crypto.FieldCryptoException;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisAuditLogRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisCommandReceiptRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisEvidenceRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisInboxEntryRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisOutboxEventRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisReconciliationRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisReviewRecordRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisSchedulerLeaseRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.OperationsMyBatisMappers;
import com.yifulu.market.infrastructure.mybatis.operations.OperationsWriteTx;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.IntPredicate;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.output.MigrateResult;
import org.junit.jupiter.api.Test;

/**
 * 业务域 #7（凭证、审核快照、对账报告、幂等回执、Outbox/Inbox、审计日志与调度租约）
 * 关系型 MyBatis 仓储真实 MySQL 8.0.31 集成测试。
 *
 * <p>自动创建并在 {@code finally} 彻底清理专属临时库 {@code yifulu_phase2_ops_<uuid>_test}，覆盖：
 * <ol>
 *   <li>Flyway {@code db/migration-v2} V1–V4 建表与 {@link MyBatisConfigurationGuard#verify(SqlSessionFactory)}；</li>
 *   <li>全部 8 大聚合全字段往返、满长中文密文、{@code reconciliation_mismatch} 顺序还原、跨行/跨列 AAD 搬运拦截、
 *       {@code outbox_event.payload_json} JSON 往返、跨操作人/跨商家与大小写严格隔离；</li>
 *   <li>8 线程 {@code CyclicBarrier} 并发分布式调度租约抢占（未初始化与已过期两轮均精确 1 胜 7 败、零死锁）；</li>
 *   <li>8 线程 {@code CyclicBarrier} 并发幂等回执 {@code insertIfAbsent} 占位（精确 1 胜 7 冲突、零原始 SQL 异常泄漏）；</li>
 *   <li>{@code useAffectedRows=true} 兼容与 {@code OutboxEvent.findByIdForUpdate} 无写事务 fail-fast 验证；</li>
 *   <li>高基数种子 + {@code ANALYZE TABLE} + 全量 {@link MyBatisExplainGate#verifyAll}（0 条 ALL、0 条 index）。</li>
 * </ol>
 */
class OperationsReconciliationRelationalMySqlIT {
    private static final Instant BASE_TIME = OperationsMysqlTestEnv.BASE_TIME;

    @Test
    void operationsAndReconciliationRepositoriesRoundTripConcurrencyAndExplainGateOnRealMysql() throws Exception {
        OperationsMysqlTestEnv.MysqlTarget target = OperationsMysqlTestEnv.resolveMysqlTarget();
        String tempDb = OperationsMysqlTestEnv.nextTempDbName();

        try (Connection admin = OperationsMysqlTestEnv.openAdminConnection(target)) {
            OperationsMysqlTestEnv.recreateTempDatabase(admin, tempDb);
            try (HikariDataSource rawPool = OperationsMysqlTestEnv.createPool(target, tempDb, 16, false);
                    HikariDataSource affectedRowsPool = OperationsMysqlTestEnv.createPool(target, tempDb, 6, true)) {
                // 1) Flyway V1-V4 建表与 MyBatis 安全配置守卫
                MigrateResult migrateResult = Flyway.configure()
                        .dataSource(rawPool)
                        .locations("classpath:db/migration-v2")
                        .load()
                        .migrate();
                assertEquals(4, migrateResult.migrationsExecuted);
                assertEquals("4", migrateResult.targetSchemaVersion);

                FieldCryptoSupport crypto = OperationsMysqlTestEnv.createCryptoSupport();
                SqlSessionFactory sessionFactory = OperationsMyBatisMappers.buildGuardedSessionFactory(rawPool);
                MyBatisConfigurationGuard.verify(sessionFactory);

                EvidenceRelationalRepository evidenceRepo = new MyBatisEvidenceRelationalRepository(sessionFactory);
                ReviewRecordRelationalRepository reviewRepo = new MyBatisReviewRecordRelationalRepository(
                        sessionFactory, crypto);
                ReconciliationRelationalRepository reconciliationRepo = new MyBatisReconciliationRelationalRepository(
                        sessionFactory, crypto);
                CommandReceiptRelationalRepository receiptRepo = new MyBatisCommandReceiptRelationalRepository(
                        sessionFactory, crypto);
                OutboxEventRelationalRepository outboxRepo = new MyBatisOutboxEventRelationalRepository(sessionFactory);
                InboxEntryRelationalRepository inboxRepo = new MyBatisInboxEntryRelationalRepository(sessionFactory);
                AuditLogRelationalRepository auditRepo = new MyBatisAuditLogRelationalRepository(sessionFactory);
                SchedulerLeaseRelationalRepository leaseRepo = new MyBatisSchedulerLeaseRelationalRepository(
                        sessionFactory);

                OperationsMysqlTestEnv.seedUsers(rawPool, crypto, 30);

                // 2) 全部 8 大聚合全字段往返、密文 AAD 防篡改与跨主体/大小写隔离
                verifyEvidenceRoundTripKeysetAndUniqueKey(evidenceRepo);
                verifyReviewRecordRoundTripChineseCipherAndAadTamper(rawPool, reviewRepo);
                verifyReconciliationRoundTripMismatchesIsolationAndRowAadTamper(rawPool, crypto, reconciliationRepo);
                verifyCommandReceiptRoundTripIsolationOptimisticCleanupAndAadTamper(rawPool, receiptRepo);
                verifyOutboxRoundTripPayloadJsonForUpdateGuardAndOptimisticLock(sessionFactory, outboxRepo);
                verifyInboxAndAuditRoundTripAndKeysetPagination(inboxRepo, auditRepo);

                // 3) 8 线程并发分布式调度租约抢占（未初始化 + 已过期两轮精确 1 胜 7 败、零死锁）
                verifySchedulerLeaseEightThreadConcurrencyAndOwnership(leaseRepo);

                // 4) 8 线程并发幂等回执占位压测（精确 1 胜 7 冲突、零原始 SQL 异常泄漏）
                verifyCommandReceiptEightThreadConcurrentInsertIfAbsent(receiptRepo);

                // 5) useAffectedRows=true 兼容实测
                verifyUseAffectedRowsCompatibility(affectedRowsPool, crypto);

                // 6) 高基数种子 + ANALYZE TABLE + 全量 MyBatisExplainGate 零全表/全索引扫描门禁
                OperationsExplainFixture.seedHighCardinalityData(
                        evidenceRepo, reviewRepo, reconciliationRepo, receiptRepo,
                        outboxRepo, inboxRepo, auditRepo, leaseRepo);
                OperationsMysqlTestEnv.analyzeOperationsTables(rawPool);
                MyBatisExplainGate.ExplainReport explainReport = OperationsExplainFixture
                        .verifyFullExplainGate(sessionFactory, rawPool);
                assertTrue(explainReport.statements().size() >= 35,
                        "EXPLAIN 门禁必须覆盖 operations/ 全部非 INSERT 语句，实际覆盖: "
                                + explainReport.statements().size());
            } finally {
                OperationsMysqlTestEnv.dropTempDatabaseQuietly(admin, tempDb);
            }
        }
    }

    private static void verifyEvidenceRoundTripKeysetAndUniqueKey(EvidenceRelationalRepository evidenceRepo) {
        String sha = "a".repeat(64);
        Instant t1 = BASE_TIME.plusSeconds(1);
        Instant t2 = BASE_TIME.plusSeconds(2);
        Evidence ev1 = new Evidence(
                "ev_001", 0L, "u_ops_001", "image/png", sha, 4096L,
                "private/2026/12/ev_001.png", EvidencePurpose.PAYMENT.name(), t1);
        Evidence ev2 = new Evidence(
                "ev_002", 0L, "u_ops_001", "image/png", sha, 8192L,
                "private/2026/12/ev_002.png", EvidencePurpose.PAYMENT.name(), t2);
        Evidence ev3 = new Evidence(
                "ev_003", 0L, "u_ops_001", "application/pdf", "b".repeat(64), 16384L,
                "private/2026/12/ev_003.pdf", EvidencePurpose.PAYMENT.name(), t2);
        evidenceRepo.insert(ev1);
        evidenceRepo.insert(ev2);
        evidenceRepo.insert(ev3);

        assertEquals(ev1, evidenceRepo.findById("ev_001").orElseThrow());
        assertTrue(evidenceRepo.findById("EV_001").isEmpty(), "大小写严格主键校验必须拒绝 EV_001");
        assertEquals(ev1, evidenceRepo.findByIdAndOwnerId("ev_001", "u_ops_001").orElseThrow());
        assertTrue(evidenceRepo.findByIdAndOwnerId("ev_001", "u_ops_002").isEmpty(), "跨用户凭证查询必须返回空");
        assertEquals(ev2, evidenceRepo.findByStorageKey("private/2026/12/ev_002.png").orElseThrow());
        assertTrue(evidenceRepo.findByStorageKey("PRIVATE/2026/12/EV_002.PNG").isEmpty());
        assertEquals(List.of("ev_001", "ev_002"),
                evidenceRepo.listBySha256(sha, 10).stream().map(Evidence::id).toList());

        // 同毫秒时间按 (created_at DESC, id DESC) 稳定翻页：ev_003 -> ev_002 -> ev_001
        OperationsKeysetPage<Evidence> page1 = evidenceRepo.listByOwnerAndPurposeKeyset("u_ops_001",
                EvidencePurpose.PAYMENT, null, null, 2);
        assertEquals(List.of("ev_003", "ev_002"), page1.items().stream().map(Evidence::id).toList());
        assertTrue(page1.hasMore());

        OperationsKeysetPage<Evidence> page2 = evidenceRepo.listByOwnerAndPurposeKeyset(
                "u_ops_001", EvidencePurpose.PAYMENT.name(), page1.nextCursorTime(), page1.nextCursorId(), 2);
        assertEquals(List.of("ev_001"), page2.items().stream().map(Evidence::id).toList());
        assertFalse(page2.hasMore());

        // storage_key 唯一键冲突必须映射为受控 UNIQUE_CLAIM_CONFLICT
        Evidence duplicateKey = new Evidence(
                "ev_dup_key", 0L, "u_ops_002", "image/jpeg", "c".repeat(64), 2048L,
                "private/2026/12/ev_001.png", EvidencePurpose.QUALIFICATION.name(), t2);
        BusinessException dupEx = assertThrows(BusinessException.class, () -> evidenceRepo.insert(duplicateKey));
        assertEquals(CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code(), dupEx.code());
    }

    private static void verifyReviewRecordRoundTripChineseCipherAndAadTamper(
            DataSource rawPool,
            ReviewRecordRelationalRepository reviewRepo) throws Exception {
        String longChineseSnapshot = "{\"legalName\":\""
                + OperationsMysqlTestEnv.repeatChinese("宁波慈溪清仓供应链有限公司审核快照", 600) + "\"}";
        ReviewRecord rev1 = new ReviewRecord(
                "rev_001", 0L, "u_ops_001", "m_rev_01", "MERCHANT", "m_rev_01",
                1L, "APPROVED", "资质与收款主体核验通过", longChineseSnapshot, BASE_TIME.plusSeconds(10));
        ReviewRecord rev2 = new ReviewRecord(
                "rev_002", 0L, "u_ops_002", "m_rev_01", "MERCHANT", "m_rev_01",
                2L, "SUSPENDED", "阶段性巡检暂停", "{\"note\":\"暂停快照\"}", BASE_TIME.plusSeconds(20));
        reviewRepo.insert(rev1);
        reviewRepo.insert(rev2);

        assertEquals(rev1, reviewRepo.findById("rev_001").orElseThrow());
        assertTrue(reviewRepo.findById("REV_001").isEmpty());
        assertEquals(List.of("rev_002", "rev_001"),
                reviewRepo.listByTarget("MERCHANT", "m_rev_01", 10).stream().map(ReviewRecord::id).toList());

        OperationsKeysetPage<ReviewRecord> p1 = reviewRepo.listByMerchantKeyset("m_rev_01", null, null, 1);
        assertEquals(List.of("rev_002"), p1.items().stream().map(ReviewRecord::id).toList());
        assertTrue(p1.hasMore());
        OperationsKeysetPage<ReviewRecord> p2 = reviewRepo.listByMerchantKeyset("m_rev_01", p1.nextCursorTime(),
                p1.nextCursorId(), 1);
        assertEquals(List.of("rev_001"), p2.items().stream().map(ReviewRecord::id).toList());
        assertFalse(p2.hasMore());

        // 跨行密文搬运攻击：把 rev_001 的 snapshot_enc 搬运到 rev_002 必须触发 AAD 解密失败
        String origRev2Cipher = OperationsMysqlTestEnv.readRawStringColumn(
                rawPool, "review_record", "id", "rev_002", "snapshot_enc");
        String rev1Cipher = OperationsMysqlTestEnv.readRawStringColumn(
                rawPool, "review_record", "id", "rev_001", "snapshot_enc");
        OperationsMysqlTestEnv.updateRawStringColumn(
                rawPool, "review_record", "id", "rev_002", "snapshot_enc", rev1Cipher);
        try {
            FieldCryptoException tamperEx = assertThrows(FieldCryptoException.class,
                    () -> reviewRepo.findById("rev_002"));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, tamperEx.errorCode());
        } finally {
            OperationsMysqlTestEnv.updateRawStringColumn(
                    rawPool, "review_record", "id", "rev_002", "snapshot_enc", origRev2Cipher);
        }
    }

    private static void verifyReconciliationRoundTripMismatchesIsolationAndRowAadTamper(
            DataSource rawPool,
            FieldCryptoSupport crypto,
            ReconciliationRelationalRepository reconciliationRepo) throws Exception {
        String longPayeeRef = OperationsMysqlTestEnv.repeatChinese("宁波慈溪对公收款专户", 120);
        List<String> mismatches1 = List.of(
                "第1条差异：微信支付流水号 WX-1001 本地缺失 12800 分",
                "第2条差异：退款单 RF-2002 通道状态与本地入账金额不一致",
                "第3条差异：对公银行转入 BN-3003 超出对账时间窗");
        Reconciliation recon1 = new Reconciliation(
                "rec_001", 0L, "u_ops_001", "m_rec_01", BASE_TIME.plusSeconds(30),
                "wechat-statement-2026-12-07.csv", mismatches1, 128,
                BASE_TIME.minusSeconds(7200), BASE_TIME, "WECHAT", longPayeeRef,
                100, 28, ReconciliationStatus.MISMATCH_DETECTED.name());
        Reconciliation recon2 = new Reconciliation(
                "rec_002", 0L, "u_ops_002", "m_rec_02", BASE_TIME.plusSeconds(40),
                "bank-statement-2026-12-07.csv", List.of("第1条差异：商家2对账尾差 1 分"), 50,
                BASE_TIME.minusSeconds(3600), BASE_TIME, "BANK", "PAYEE-M2-001",
                45, 5, ReconciliationStatus.MISMATCH_DETECTED.name());
        String fullLenSourceRef = OperationsMysqlTestEnv.repeatChinese("微信对账单来源路径-20261207/", 300);
        Reconciliation recon3 = new Reconciliation(
                "rec_003", 0L, "u_ops_001", "m_rec_01", BASE_TIME.plusSeconds(50),
                fullLenSourceRef, List.of(), 64);

        reconciliationRepo.insert(recon1);
        reconciliationRepo.insert(recon2);
        reconciliationRepo.insert(recon3);
        Reconciliation tooLongSourceRef = new Reconciliation(
                "rec_too_long", 0L, "u_ops_001", "m_rec_01", BASE_TIME.plusSeconds(51),
                fullLenSourceRef + "x", List.of(), 1);
        assertThrows(IllegalArgumentException.class, () -> reconciliationRepo.insert(tooLongSourceRef),
                "超过 300 字的 sourceReference 必须被仓储前置校验拒绝");

        Reconciliation loaded1 = reconciliationRepo.findById("rec_001").orElseThrow();
        assertEquals(recon1, loaded1);
        assertEquals(mismatches1, loaded1.mismatches(), "多条差异明细必须严格按 seq_no 还原顺序");
        Reconciliation loaded3 = reconciliationRepo.findById("rec_003").orElseThrow();
        assertEquals(recon3, loaded3);
        assertNull(loaded3.payeeRef());
        assertEquals(
                crypto.blindIndex(BlindIndexScope.PAYEE_REF, longPayeeRef),
                OperationsMysqlTestEnv.readRawStringColumn(rawPool, "reconciliation", "id", "rec_001",
                        "payee_ref_bidx"),
                "reconciliation.payee_ref_bidx 必须与 BlindIndexScope.PAYEE_REF 盲索引一致");
        assertNull(OperationsMysqlTestEnv.readRawStringColumn(
                rawPool, "reconciliation", "id", "rec_003", "payee_ref_bidx"));

        // 跨商家隔离与大小写严格校验
        assertTrue(reconciliationRepo.findById("REC_001").isEmpty());
        assertEquals(recon1, reconciliationRepo.findByIdAndMerchantId("rec_001", "m_rec_01").orElseThrow());
        assertTrue(reconciliationRepo.findByIdAndMerchantId("rec_001", "m_rec_02").isEmpty(),
                "跨商家对账报告隔离必须返回空");
        assertTrue(reconciliationRepo.findByIdAndMerchantId("rec_001", "M_REC_01").isEmpty());

        // 按状态与按商家复合游标分页（含批量差异明细加载）
        OperationsKeysetPage<Reconciliation> byStatusP1 = reconciliationRepo.listByStatusKeyset(
                ReconciliationStatus.MISMATCH_DETECTED, null, null, 1);
        assertEquals(List.of("rec_002"), byStatusP1.items().stream().map(Reconciliation::id).toList());
        assertEquals(List.of("第1条差异：商家2对账尾差 1 分"), byStatusP1.items().get(0).mismatches());
        assertTrue(byStatusP1.hasMore());
        OperationsKeysetPage<Reconciliation> byStatusP2 = reconciliationRepo.listByStatusKeyset(
                ReconciliationStatus.MISMATCH_DETECTED.name(),
                byStatusP1.nextCursorTime(), byStatusP1.nextCursorId(), 2);
        assertEquals(List.of("rec_001"), byStatusP2.items().stream().map(Reconciliation::id).toList());
        assertEquals(mismatches1, byStatusP2.items().get(0).mismatches());
        assertFalse(byStatusP2.hasMore());

        OperationsKeysetPage<Reconciliation> byMerchant = reconciliationRepo.listByMerchantKeyset("m_rec_01", null,
                null, 10);
        assertEquals(List.of("rec_003", "rec_001"), byMerchant.items().stream().map(Reconciliation::id).toList());

        // 1) 主表 payee_ref_enc 跨行搬运攻击必须被 AAD 拒绝
        String origPayee2 = OperationsMysqlTestEnv.readRawStringColumn(
                rawPool, "reconciliation", "id", "rec_002", "payee_ref_enc");
        String payee1 = OperationsMysqlTestEnv.readRawStringColumn(
                rawPool, "reconciliation", "id", "rec_001", "payee_ref_enc");
        OperationsMysqlTestEnv.updateRawStringColumn(
                rawPool, "reconciliation", "id", "rec_002", "payee_ref_enc", payee1);
        try {
            FieldCryptoException ex = assertThrows(FieldCryptoException.class,
                    () -> reconciliationRepo.findById("rec_002"));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, ex.errorCode());
        } finally {
            OperationsMysqlTestEnv.updateRawStringColumn(
                    rawPool, "reconciliation", "id", "rec_002", "payee_ref_enc", origPayee2);
        }

        // 2) 同报告差异子表跨序号（seq_no=0 <-> seq_no=1）搬运必须被行级 AAD 拒绝
        String origSeq0 = OperationsMysqlTestEnv.readMismatchCipher(rawPool, "rec_001", 0);
        String origSeq1 = OperationsMysqlTestEnv.readMismatchCipher(rawPool, "rec_001", 1);
        OperationsMysqlTestEnv.updateMismatchCipher(rawPool, "rec_001", 0, origSeq1);
        try {
            FieldCryptoException ex = assertThrows(FieldCryptoException.class,
                    () -> reconciliationRepo.findById("rec_001"));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, ex.errorCode());
        } finally {
            OperationsMysqlTestEnv.updateMismatchCipher(rawPool, "rec_001", 0, origSeq0);
        }

        // 3) 跨报告同序号（rec_001:0 -> rec_002:0）搬运必须被行级 AAD 拒绝
        String origRec2Seq0 = OperationsMysqlTestEnv.readMismatchCipher(rawPool, "rec_002", 0);
        OperationsMysqlTestEnv.updateMismatchCipher(rawPool, "rec_002", 0, origSeq0);
        try {
            FieldCryptoException ex = assertThrows(FieldCryptoException.class,
                    () -> reconciliationRepo.findById("rec_002"));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, ex.errorCode());
        } finally {
            OperationsMysqlTestEnv.updateMismatchCipher(rawPool, "rec_002", 0, origRec2Seq0);
        }
    }

    private static void verifyCommandReceiptRoundTripIsolationOptimisticCleanupAndAadTamper(
            DataSource rawPool,
            CommandReceiptRelationalRepository receiptRepo) throws Exception {
        String longResultJson = "{\"waybillNo\":\"SF20261207001\",\"note\":\""
                + OperationsMysqlTestEnv.repeatChinese("电子面单回执密文载荷", 400) + "\"}";
        CommandReceipt pending = new CommandReceipt(
                "rcpt_001", 0L, "u_ops_001", "IssueWaybill", "f".repeat(64),
                "WaybillPending", "{\"status\":\"PENDING\"}", BASE_TIME.minusSeconds(600));
        CommandReceipt second = new CommandReceipt(
                "rcpt_002", 0L, "u_ops_001", "OrderPlace", "e".repeat(64),
                "TradeOrder", "{\"orderId\":\"ord_002\"}", BASE_TIME.plusSeconds(10));
        assertTrue(receiptRepo.insertIfAbsent(pending));
        assertFalse(receiptRepo.insertIfAbsent(pending), "重复主键 insertIfAbsent 必须返回 false 而非抛原始 SQL 异常");
        assertTrue(receiptRepo.insertIfAbsent(second));

        // 显式跨操作人重放隔离与大小写校验
        assertEquals(pending, receiptRepo.findByIdAndOwnerId("rcpt_001", "u_ops_001").orElseThrow());
        assertTrue(receiptRepo.findByIdAndOwnerId("rcpt_001", "u_ops_002").isEmpty(),
                "跨操作人回执重放查询必须返回空");
        assertTrue(receiptRepo.findByIdAndOwnerId("rcpt_001", "U_OPS_001").isEmpty());
        assertTrue(receiptRepo.findById("RCPT_001").isEmpty());

        // 两阶段待定态回执经乐观锁升级为终态 WaybillResult
        CommandReceipt committed = new CommandReceipt(
                "rcpt_001", 1L, "u_ops_001", "IssueWaybill", "f".repeat(64),
                "WaybillResult", longResultJson, pending.createdAt());
        receiptRepo.updateWithOptimisticLock(committed, 0L);
        assertEquals(committed, receiptRepo.findById("rcpt_001").orElseThrow());

        // 过期版本号或非归属操作人更新必须抛 VERSION_CONFLICT
        CommandReceipt stale = new CommandReceipt(
                "rcpt_001", 1L, "u_ops_001", "IssueWaybill", "f".repeat(64),
                "WaybillResult", "{}", pending.createdAt());
        BusinessException staleEx = assertThrows(
                BusinessException.class, () -> receiptRepo.updateWithOptimisticLock(stale, 0L));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), staleEx.code());

        CommandReceipt wrongOwner = new CommandReceipt(
                "rcpt_001", 2L, "u_ops_002", "IssueWaybill", "f".repeat(64),
                "WaybillResult", "{}", pending.createdAt());
        BusinessException ownerEx = assertThrows(
                BusinessException.class, () -> receiptRepo.updateWithOptimisticLock(wrongOwner, 1L));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), ownerEx.code());

        // 按操作人分页
        OperationsKeysetPage<CommandReceipt> p1 = receiptRepo.listByOwnerKeyset("u_ops_001", null, null, 1);
        assertEquals(List.of("rcpt_002"), p1.items().stream().map(CommandReceipt::id).toList());
        assertTrue(p1.hasMore());
        OperationsKeysetPage<CommandReceipt> p2 = receiptRepo.listByOwnerKeyset("u_ops_001", p1.nextCursorTime(),
                p1.nextCursorId(), 1);
        assertEquals(List.of("rcpt_001"), p2.items().stream().map(CommandReceipt::id).toList());
        assertFalse(p2.hasMore());

        // 跨行 result_enc AAD 篡改校验
        String origEnc2 = OperationsMysqlTestEnv.readRawStringColumn(
                rawPool, "command_receipt", "id", "rcpt_002", "result_enc");
        String enc1 = OperationsMysqlTestEnv.readRawStringColumn(
                rawPool, "command_receipt", "id", "rcpt_001", "result_enc");
        OperationsMysqlTestEnv.updateRawStringColumn(
                rawPool, "command_receipt", "id", "rcpt_002", "result_enc", enc1);
        try {
            FieldCryptoException ex = assertThrows(FieldCryptoException.class, () -> receiptRepo.findById("rcpt_002"));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, ex.errorCode());
        } finally {
            OperationsMysqlTestEnv.updateRawStringColumn(
                    rawPool, "command_receipt", "id", "rcpt_002", "result_enc", origEnc2);
        }

        // 定期清理过期回执（仅删除 cutoff 之前的 rcpt_001，保留 rcpt_002）
        int deleted = receiptRepo.deleteCreatedBefore(BASE_TIME.minusSeconds(100), 10);
        assertEquals(1, deleted);
        assertTrue(receiptRepo.findById("rcpt_001").isEmpty());
        assertTrue(receiptRepo.findById("rcpt_002").isPresent());
    }

    private static void verifyOutboxRoundTripPayloadJsonForUpdateGuardAndOptimisticLock(
            SqlSessionFactory sessionFactory,
            OutboxEventRelationalRepository outboxRepo) {
        Map<String, String> payload = new LinkedHashMap<>();
        payload.put("ownerId", "u_ops_001");
        payload.put("merchantId", "m_ob_01");
        payload.put("summary", "清仓订单支付完成：\"引号\"与换行\n校验");

        OutboxEvent due1 = new OutboxEvent(
                "ob_001", 0L, "m_ob_01", "OrderPaid", "TradeOrder", "ord_100", 1L,
                "u_ops_001", BASE_TIME, payload, OutboxEventState.NEW.name(), 0, BASE_TIME.plusSeconds(5));
        OutboxEvent due2 = new OutboxEvent(
                "ob_002", 0L, "m_ob_01", "GoodsShipped", "TradeOrder", "ord_100", 2L,
                "u_ops_001", BASE_TIME.plusSeconds(1), Map.of("orderId", "ord_100"),
                OutboxEventState.NEW.name(), 0, BASE_TIME.plusSeconds(5));
        OutboxEvent futureNew = new OutboxEvent(
                "ob_003", 0L, "m_ob_01", "OrderPaid", "TradeOrder", "ord_101", 1L,
                "u_ops_001", BASE_TIME.plusSeconds(2), Map.of("orderId", "ord_101"),
                OutboxEventState.NEW.name(), 0, BASE_TIME.plusSeconds(300));
        OutboxEvent deadEvent = new OutboxEvent(
                "ob_004", 0L, "m_ob_01", "OrderPaid", "TradeOrder", "ord_102", 1L,
                "u_ops_001", BASE_TIME.plusSeconds(2), Map.of("orderId", "ord_102"),
                OutboxEventState.DEAD.name(), 8, BASE_TIME.plusSeconds(1));

        outboxRepo.insert(due1);
        outboxRepo.insert(due2);
        outboxRepo.insert(futureNew);
        outboxRepo.insert(deadEvent);

        OutboxEvent loaded = outboxRepo.findById("ob_001").orElseThrow();
        assertEquals(due1, loaded);
        assertEquals(payload, loaded.payload(), "outbox_event.payload_json 必须精确无损往返");
        assertTrue(outboxRepo.findById("OB_001").isEmpty());
        assertEquals(List.of("ob_001", "ob_002"),
                outboxRepo.listByAggregate("TradeOrder", "ord_100").stream().map(OutboxEvent::id).toList());
        assertEquals(List.of("ob_001", "ob_002"),
                outboxRepo.listDueForDispatch(BASE_TIME.plusSeconds(10), 10).stream().map(OutboxEvent::id).toList());

        // 无活跃写事务调用 findByIdForUpdate 必须立即 fail-fast 抛 IllegalStateException
        assertThrows(IllegalStateException.class, () -> outboxRepo.findByIdForUpdate("ob_001"));
        assertThrows(IllegalStateException.class, () -> outboxRepo.findByIdForUpdate(""));

        // 活跃写事务内调用 findByIdForUpdate 正常加行锁并完成乐观锁流转
        OutboxEvent locked = OperationsWriteTx.inWriteTransaction(sessionFactory, () -> {
            OutboxEvent current = outboxRepo.findByIdForUpdate("ob_001").orElseThrow();
            OutboxEvent sent = current.sent();
            outboxRepo.updateWithOptimisticLock(sent, current.version());
            return outboxRepo.findById("ob_001").orElseThrow();
        });
        assertEquals(OutboxEventState.SENT.name(), locked.state());
        assertEquals(1L, locked.version());

        // 过期版本更新抛 VERSION_CONFLICT
        BusinessException conflict = assertThrows(
                BusinessException.class, () -> outboxRepo.updateWithOptimisticLock(due1.sent(), 0L));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), conflict.code());

        // 失败退避流转
        OutboxEvent retried = due2.failed(BASE_TIME.plusSeconds(10));
        outboxRepo.updateWithOptimisticLock(retried, 0L);
        OutboxEvent loadedRetried = outboxRepo.findById("ob_002").orElseThrow();
        assertEquals(1, loadedRetried.attempts());
        assertEquals(OutboxEventState.NEW.name(), loadedRetried.state());
    }

    private static void verifyInboxAndAuditRoundTripAndKeysetPagination(
            InboxEntryRelationalRepository inboxRepo,
            AuditLogRelationalRepository auditRepo) {
        Instant t1 = BASE_TIME.plusSeconds(100);
        Instant t2 = BASE_TIME.plusSeconds(101);
        InboxEntry i1 = new InboxEntry("inb_001", 0L, "u_ops_001", "m_inb_01", "OrderPaid", "ord_1", t1);
        InboxEntry i2 = new InboxEntry("inb_002", 0L, "u_ops_001", "m_inb_01", "GoodsShipped", "ord_2", t2);
        InboxEntry i3 = new InboxEntry("inb_003", 0L, "u_ops_001", "", "PlatformNotice", "sys_1", t2);
        inboxRepo.insert(i1);
        inboxRepo.insert(i2);
        inboxRepo.insert(i3);

        assertEquals(i1, inboxRepo.findById("inb_001").orElseThrow());
        assertTrue(inboxRepo.findById("INB_001").isEmpty());
        OperationsKeysetPage<InboxEntry> ownerP1 = inboxRepo.listByOwnerKeyset("u_ops_001", null, null, 2);
        assertEquals(List.of("inb_003", "inb_002"), ownerP1.items().stream().map(InboxEntry::id).toList());
        assertTrue(ownerP1.hasMore());
        OperationsKeysetPage<InboxEntry> ownerP2 = inboxRepo.listByOwnerKeyset("u_ops_001", ownerP1.nextCursorTime(),
                ownerP1.nextCursorId(), 2);
        assertEquals(List.of("inb_001"), ownerP2.items().stream().map(InboxEntry::id).toList());
        assertFalse(ownerP2.hasMore());

        OperationsKeysetPage<InboxEntry> mPage = inboxRepo.listByMerchantKeyset("m_inb_01", null, null, 10);
        assertEquals(List.of("inb_002", "inb_001"), mPage.items().stream().map(InboxEntry::id).toList());
        OperationsKeysetPage<InboxEntry> platformPage = inboxRepo.listByMerchantKeyset("", null, null, 10);
        assertEquals(List.of("inb_003"), platformPage.items().stream().map(InboxEntry::id).toList());

        AuditEntry a1 = new AuditEntry(
                "aud_001", 0L, "u_ops_001", "m_aud_01", "MERCHANT_APPROVE", "Merchant", "m_aud_01", "rk_1", t1);
        AuditEntry a2 = new AuditEntry(
                "aud_002", 0L, "u_ops_002", "m_aud_01", "MERCHANT_SUSPEND", "Merchant", "m_aud_01", "rk_2", t2);
        AuditEntry a3 = new AuditEntry(
                "aud_003", 0L, "u_ops_003", "", "REENCRYPT_PII", "Platform", "global", "rk_3", t2);
        auditRepo.insert(a1);
        auditRepo.insert(a2);
        auditRepo.insert(a3);

        assertEquals(a1, auditRepo.findById("aud_001").orElseThrow());
        assertTrue(auditRepo.findById("AUD_001").isEmpty());
        assertEquals(List.of("aud_002", "aud_001"),
                auditRepo.listByTarget("Merchant", "m_aud_01", 10).stream().map(AuditEntry::id).toList());
        OperationsKeysetPage<AuditEntry> mAudit = auditRepo.listByMerchantKeyset("m_aud_01", null, null, 1);
        assertEquals(List.of("aud_002"), mAudit.items().stream().map(AuditEntry::id).toList());
        assertTrue(mAudit.hasMore());
        OperationsKeysetPage<AuditEntry> mAudit2 = auditRepo.listByMerchantKeyset("m_aud_01", mAudit.nextCursorTime(),
                mAudit.nextCursorId(), 1);
        assertEquals(List.of("aud_001"), mAudit2.items().stream().map(AuditEntry::id).toList());
        assertFalse(mAudit2.hasMore());

        OperationsKeysetPage<AuditEntry> allP1 = auditRepo.listAllKeyset(null, null, 2);
        assertEquals(List.of("aud_003", "aud_002"), allP1.items().stream().map(AuditEntry::id).toList());
        assertTrue(allP1.hasMore());
        OperationsKeysetPage<AuditEntry> allP2 = auditRepo.listAllKeyset(allP1.nextCursorTime(), allP1.nextCursorId(),
                2);
        assertEquals(List.of("aud_001"), allP2.items().stream().map(AuditEntry::id).toList());
        assertFalse(allP2.hasMore());
    }

    private static void verifySchedulerLeaseEightThreadConcurrencyAndOwnership(
            SchedulerLeaseRelationalRepository leaseRepo) throws Exception {
        // 第 1 轮：8 线程同时抢占未初始化租约 -> 必精确 1 胜 7 败、零死锁
        String uninitLeaseId = "job:outbox-dispatch-uninit";
        Instant t0 = BASE_TIME.plusSeconds(200);
        Instant t0Until = t0.plusSeconds(60);
        // 亚毫秒截断边界：leasedUntil 与 now 截断至毫秒后相等必须被拒绝
        assertThrows(IllegalArgumentException.class,
                () -> leaseRepo.tryAcquireOrRenew("job:sub-ms-boundary", "holder-sub-ms", t0, t0.plusNanos(500_000)));
        int winner1Idx = runEightThreadRace("uninit-lease",
                idx -> leaseRepo.tryAcquireOrRenew(uninitLeaseId, "holder-r1-" + idx, t0, t0Until));
        String winner1 = "holder-r1-" + winner1Idx;

        SchedulerLease afterRound1 = leaseRepo.findById(uninitLeaseId).orElseThrow();
        assertEquals(winner1, afterRound1.holderId());
        assertEquals(0L, afterRound1.version());
        assertEquals(t0Until, afterRound1.leasedUntil());

        // 同持有者本人续约成功且 version 递增
        Instant tRenew = t0.plusSeconds(20);
        Instant tRenewUntil = tRenew.plusSeconds(60);
        assertTrue(leaseRepo.tryAcquireOrRenew(uninitLeaseId, winner1, tRenew, tRenewUntil));
        SchedulerLease afterRenew = leaseRepo.findById(uninitLeaseId).orElseThrow();
        assertEquals(winner1, afterRenew.holderId());
        assertEquals(1L, afterRenew.version());
        assertEquals(tRenewUntil, afterRenew.leasedUntil());

        // 非持有者与大小写不同伪造者均无法抢释或抢占未到期租约
        assertFalse(leaseRepo.release(uninitLeaseId, "intruder-node", tRenew));
        assertFalse(leaseRepo.release(uninitLeaseId, winner1.toUpperCase(Locale.ROOT), tRenew));
        assertFalse(leaseRepo.tryAcquireOrRenew(uninitLeaseId, "intruder-node", tRenew, tRenewUntil));

        // 持有者本人释放成功
        assertTrue(leaseRepo.release(uninitLeaseId, winner1, tRenew));
        SchedulerLease afterRelease = leaseRepo.findById(uninitLeaseId).orElseThrow();
        assertTrue(afterRelease.isIdle());
        assertEquals(2L, afterRelease.version());

        // 第 2 轮：8 线程同时抢占已过期租约 -> 必精确 1 胜 7 败、零死锁
        String expiredLeaseId = "job:reconciliation-expired";
        Instant tSetup = BASE_TIME.plusSeconds(300);
        assertTrue(leaseRepo.tryAcquireOrRenew(
                expiredLeaseId, "crashed-holder", tSetup, tSetup.plusSeconds(10)));

        Instant tTakeover = tSetup.plusSeconds(30);
        Instant tTakeoverUntil = tTakeover.plusSeconds(60);
        int winner2Idx = runEightThreadRace("expired-lease",
                idx -> leaseRepo.tryAcquireOrRenew(expiredLeaseId, "holder-r2-" + idx, tTakeover, tTakeoverUntil));
        String winner2 = "holder-r2-" + winner2Idx;

        SchedulerLease afterRound2 = leaseRepo.findById(expiredLeaseId).orElseThrow();
        assertEquals(winner2, afterRound2.holderId());
        assertEquals(1L, afterRound2.version());
        assertEquals(tTakeoverUntil, afterRound2.leasedUntil());
    }

    private static void verifyCommandReceiptEightThreadConcurrentInsertIfAbsent(
            CommandReceiptRelationalRepository receiptRepo) throws Exception {
        String sharedReceiptId = "rcpt_concurrent_race_001";
        Instant ts = BASE_TIME.plusSeconds(400);
        int winnerIdx = runEightThreadRace("receipt-insert-if-absent", idx -> receiptRepo.insertIfAbsent(
                new CommandReceipt(
                        sharedReceiptId,
                        0L,
                        "u_ops_00" + idx,
                        "OrderPlace",
                        String.format(Locale.ROOT, "%064x", idx),
                        "TradeOrder",
                        "{\"winner\":" + idx + "}",
                        ts)));
        CommandReceipt stored = receiptRepo.findById(sharedReceiptId).orElseThrow();
        assertEquals("u_ops_00" + winnerIdx, stored.ownerId());
        assertEquals("{\"winner\":" + winnerIdx + "}", stored.resultJson());
    }

    private static void verifyUseAffectedRowsCompatibility(
            DataSource affectedRowsPool,
            FieldCryptoSupport crypto) {
        SqlSessionFactory affectedFactory = OperationsMyBatisMappers.buildGuardedSessionFactory(affectedRowsPool);
        SchedulerLeaseRelationalRepository leaseRepo = new MyBatisSchedulerLeaseRelationalRepository(affectedFactory);
        OutboxEventRelationalRepository outboxRepo = new MyBatisOutboxEventRelationalRepository(affectedFactory);
        CommandReceiptRelationalRepository receiptRepo = new MyBatisCommandReceiptRelationalRepository(affectedFactory,
                crypto);

        // 1) SchedulerLease：相同时间重复续约与相同时间释放仍因 version=version+1 返回 true
        Instant now = BASE_TIME.plusSeconds(500);
        Instant until = now.plusSeconds(60);
        assertTrue(leaseRepo.tryAcquireOrRenew("lease_affected_rows", "node-aff-1", now, until));
        assertTrue(leaseRepo.tryAcquireOrRenew("lease_affected_rows", "node-aff-1", now, until),
                "useAffectedRows=true 下同参数续约必须仍返回 true");
        assertTrue(leaseRepo.release("lease_affected_rows", "node-aff-1", now));
        assertTrue(leaseRepo.release("lease_affected_rows", "node-aff-1", now),
                "useAffectedRows=true 下同时间幂等释放仍应因 version 递增返回 true");
        assertEquals(3L, leaseRepo.findById("lease_affected_rows").orElseThrow().version());

        // 2) OutboxEvent：同字段值仅递增 version 的乐观锁更新不误报 VERSION_CONFLICT
        OutboxEvent ev = new OutboxEvent(
                "ob_aff_001", 0L, "m_aff", "OrderPaid", "TradeOrder", "ord_aff", 1L,
                "u_ops_001", now, Map.of("k", "v"), OutboxEventState.NEW.name(), 0, now);
        outboxRepo.insert(ev);
        OutboxEvent sameFieldsNextVer = new OutboxEvent(
                ev.id(), 1L, ev.merchantId(), ev.eventType(), ev.aggregateType(), ev.aggregateId(),
                ev.aggregateVersion(), ev.actorId(), ev.occurredAt(), ev.payload(),
                ev.state(), ev.attempts(), ev.nextAttemptAt());
        outboxRepo.updateWithOptimisticLock(sameFieldsNextVer, 0L);
        assertEquals(1L, outboxRepo.findById("ob_aff_001").orElseThrow().version());

        // 3) CommandReceipt：同 resultType/resultJson 仅递增 version 的乐观锁更新不误报 VERSION_CONFLICT
        CommandReceipt rcpt = new CommandReceipt(
                "rcpt_aff_001", 0L, "u_ops_001", "IssueWaybill", "d".repeat(64),
                "WaybillPending", "{\"same\":true}", now);
        assertTrue(receiptRepo.insertIfAbsent(rcpt));
        CommandReceipt nextVer = new CommandReceipt(
                rcpt.id(), 1L, rcpt.ownerId(), rcpt.command(), rcpt.fingerprint(),
                rcpt.resultType(), rcpt.resultJson(), rcpt.createdAt());
        receiptRepo.updateWithOptimisticLock(nextVer, 0L);
        assertEquals(1L, receiptRepo.findById("rcpt_aff_001").orElseThrow().version());
    }

    /** 通用 8 线程 CyclicBarrier 并发竞争执行器，严格断言精确 1 胜 7 败、零异常、零死锁，返回胜出线程编号（1..8）。 */
    private static int runEightThreadRace(String label, IntPredicate contender) throws Exception {
        int threads = 8;
        var barrier = new CyclicBarrier(threads);
        ExecutorService executor = Executors.newFixedThreadPool(threads);
        try {
            var futures = new ArrayList<Future<Boolean>>(threads);
            for (int i = 1; i <= threads; i++) {
                final int idx = i;
                Callable<Boolean> task = () -> {
                    barrier.await();
                    return contender.test(idx);
                };
                futures.add(executor.submit(task));
            }
            var winners = new ArrayList<Integer>();
            int losers = 0;
            for (int i = 0; i < threads; i++) {
                boolean won = futures.get(i).get();
                if (won) {
                    winners.add(i + 1);
                } else {
                    losers++;
                }
            }
            assertEquals(1, winners.size(), label + " 8 线程并发抢占必须精确 1 胜，实际胜者: " + winners);
            assertEquals(threads - 1, losers, label + " 8 线程并发抢占必须精确 7 败，实际败者数: " + losers);
            return winners.get(0);
        } finally {
            executor.shutdownNow();
        }
    }
}
