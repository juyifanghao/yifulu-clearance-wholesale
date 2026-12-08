package com.yifulu.market.app.mybatis.operations;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.operations.adapter.repository.AuditLogRelationalRepository;
import com.yifulu.market.domain.operations.adapter.repository.CommandReceiptRelationalRepository;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceRelationalRepository;
import com.yifulu.market.domain.operations.adapter.repository.InboxEntryRelationalRepository;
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
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventState;
import com.yifulu.market.domain.operations.model.valobj.ReconciliationStatus;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate;
import com.yifulu.market.infrastructure.mybatis.operations.AuditLogMapper;
import com.yifulu.market.infrastructure.mybatis.operations.CommandReceiptMapper;
import com.yifulu.market.infrastructure.mybatis.operations.EvidenceMapper;
import com.yifulu.market.infrastructure.mybatis.operations.InboxEntryMapper;
import com.yifulu.market.infrastructure.mybatis.operations.OutboxEventMapper;
import com.yifulu.market.infrastructure.mybatis.operations.ReconciliationMapper;
import com.yifulu.market.infrastructure.mybatis.operations.ReviewRecordMapper;
import com.yifulu.market.infrastructure.mybatis.operations.SchedulerLeaseMapper;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 运维与对账域高基数种子数据灌装与全量 {@link MyBatisExplainGate} 校验夹具。
 *
 * <p>在 9 张 V4 运维表中写入多用户/多商家/多状态/多时间分布的高基数样本并执行 {@code ANALYZE TABLE}，
 * 随后对全部 8 个 Mapper 的所有非 INSERT 语句执行真实 MySQL {@code EXPLAIN FORMAT=JSON} 门禁检查。
 */
public final class OperationsExplainFixture {
    private static final int SEED_COUNT = 80;
    private static final Instant SEED_BASE = OperationsMysqlTestEnv.BASE_TIME.minusSeconds(3600);
    private static final LocalDateTime AUDIT_FIRST_PAGE_CURSOR = LocalDateTime.of(9999, 12, 31, 23, 59, 59,
            999_000_000);

    private OperationsExplainFixture() {
    }

    /** 灌入覆盖 9 张表的高基数样本，确保 MySQL 优化器统计信息真实反映索引选择性。 */
    public static void seedHighCardinalityData(
            EvidenceRelationalRepository evidenceRepo,
            ReviewRecordRelationalRepository reviewRepo,
            ReconciliationRelationalRepository reconciliationRepo,
            CommandReceiptRelationalRepository receiptRepo,
            OutboxEventRelationalRepository outboxRepo,
            InboxEntryRelationalRepository inboxRepo,
            AuditLogRelationalRepository auditRepo,
            SchedulerLeaseRelationalRepository leaseRepo) {
        EvidencePurpose[] purposes = EvidencePurpose.values();
        OutboxEventState[] outboxStates = OutboxEventState.values();
        for (int i = 1; i <= SEED_COUNT; i++) {
            Instant ts = SEED_BASE.plusSeconds(i * 10L);
            String ownerId = String.format(Locale.ROOT, "u_ops_%03d", (i % 20) + 1);
            String merchantId = String.format(Locale.ROOT, "m_ops_%02d", (i % 10) + 1);
            String sha = String.format(Locale.ROOT, "%064x", i);
            EvidencePurpose purpose = purposes[i % purposes.length];

            evidenceRepo.insert(new Evidence(
                    String.format(Locale.ROOT, "ev_seed_%03d", i),
                    0L,
                    ownerId,
                    "image/png",
                    sha,
                    1024L + i,
                    String.format(Locale.ROOT, "private/seed/%03d.png", i),
                    purpose.name(),
                    ts));

            reviewRepo.insert(new ReviewRecord(
                    String.format(Locale.ROOT, "rev_seed_%03d", i),
                    0L,
                    ownerId,
                    merchantId,
                    (i % 2 == 0) ? "MERCHANT" : "LISTING",
                    String.format(Locale.ROOT, "tgt_%03d", (i % 15) + 1),
                    i,
                    (i % 3 == 0) ? "REJECTED" : "APPROVED",
                    "高基数审核样本 #" + i,
                    "{\"seed\":" + i + ",\"merchant\":\"" + merchantId + "\"}",
                    ts));

            boolean hasMismatch = (i % 4 == 0);
            List<String> mismatches = hasMismatch
                    ? List.of("差异#" + i + "-A", "差异#" + i + "-B")
                    : List.of();
            reconciliationRepo.insert(new Reconciliation(
                    String.format(Locale.ROOT, "rec_seed_%03d", i),
                    0L,
                    ownerId,
                    merchantId,
                    ts,
                    "wx-bill-seed-" + i,
                    mismatches,
                    20 + i,
                    ts.minusSeconds(1800),
                    ts,
                    "WECHAT",
                    "PAYEE-SEED-" + ((i % 10) + 1),
                    15 + i,
                    5,
                    hasMismatch ? ReconciliationStatus.MISMATCH_DETECTED.name() : ReconciliationStatus.MATCHED.name()));

            receiptRepo.insertIfAbsent(new CommandReceipt(
                    String.format(Locale.ROOT, "rcpt_seed_%03d", i),
                    0L,
                    ownerId,
                    "OrderPlace",
                    sha,
                    "TradeOrder",
                    "{\"orderId\":\"ord_" + i + "\"}",
                    ts));

            OutboxEventState state = outboxStates[i % outboxStates.length];
            Instant nextAttempt = state == OutboxEventState.NEW && i <= 15
                    ? SEED_BASE.plusSeconds(i * 5L)
                    : ts.plusSeconds(7200);
            outboxRepo.insert(new OutboxEvent(
                    String.format(Locale.ROOT, "ob_seed_%03d", i),
                    0L,
                    merchantId,
                    "OrderPaid",
                    "TradeOrder",
                    String.format(Locale.ROOT, "ord_seed_%03d", (i % 20) + 1),
                    i,
                    ownerId,
                    ts,
                    Map.of("orderId", "ord_" + i, "merchantId", merchantId),
                    state.name(),
                    state == OutboxEventState.DEAD ? 8 : 0,
                    nextAttempt));

            inboxRepo.insert(new InboxEntry(
                    String.format(Locale.ROOT, "inb_seed_%03d", i),
                    0L,
                    ownerId,
                    merchantId,
                    "OrderPaid",
                    String.format(Locale.ROOT, "ord_seed_%03d", i),
                    ts));

            auditRepo.insert(new AuditEntry(
                    String.format(Locale.ROOT, "aud_seed_%03d", i),
                    0L,
                    ownerId,
                    merchantId,
                    "MERCHANT_REVIEW",
                    (i % 2 == 0) ? "Merchant" : "Listing",
                    String.format(Locale.ROOT, "tgt_%03d", (i % 15) + 1),
                    String.format(Locale.ROOT, "req_seed_%03d", i),
                    ts));

            if (i <= 25) {
                leaseRepo.tryAcquireOrRenew(
                        String.format(Locale.ROOT, "lease_seed_%03d", i),
                        "node-seed-" + i,
                        ts,
                        ts.plusSeconds(60));
            }
        }
    }

    /** 执行全量 MyBatis EXPLAIN 门禁校验，断言 0 条 ALL、0 条 index 且全量命中预期索引。 */
    public static MyBatisExplainGate.ExplainReport verifyFullExplainGate(
            SqlSessionFactory sessionFactory,
            DataSource rawDataSource) {
        LocalDateTime midCursor = OperationsMysqlTestEnv.toUtcLocalDateTime(SEED_BASE.plusSeconds(200));
        LocalDateTime earlyCutoff = OperationsMysqlTestEnv.toUtcLocalDateTime(SEED_BASE.plusSeconds(80));
        var params = new LinkedHashMap<String, Object>();

        registerEvidenceExplainParams(params, midCursor);
        registerReviewExplainParams(params, midCursor);
        registerReconciliationExplainParams(params, midCursor);
        registerCommandReceiptExplainParams(params, midCursor, earlyCutoff);
        registerOutboxExplainParams(params, earlyCutoff);
        registerInboxExplainParams(params, midCursor);
        registerAuditExplainParams(params, midCursor);
        registerSchedulerLeaseExplainParams(params, midCursor);

        MyBatisExplainGate.ExplainReport report = MyBatisExplainGate.verifyAll(sessionFactory, rawDataSource, params);
        assertFalse(report.statements().isEmpty(), "EXPLAIN 门禁报告不能为空");
        for (MyBatisExplainGate.StatementExplainResult stmt : report.statements()) {
            assertFalse(stmt.tablePlans().isEmpty(), "语句必须包含表访问计划: " + stmt.statementId());
            for (MyBatisExplainGate.TableAccessPlan plan : stmt.tablePlans()) {
                assertTrue(plan.key() != null && !plan.key().isBlank(),
                        "语句未命中任何索引: " + stmt.statementId() + " -> " + plan);
            }
        }
        assertAuditAllKeysetUsesTimeIndexRange(report, "首页哨兵游标");

        // 同步校验全局审计日志中游标翻页（非首页场景）同样稳定命中 ix_audit_log_time 范围扫描且无 filesort
        params.put(AuditLogMapper.class.getName() + ".selectAllKeyset",
                Map.of("cursorOccurredAt", midCursor, "cursorId", "aud_seed_020", "limit", 11));
        MyBatisExplainGate.ExplainReport nextPageReport = MyBatisExplainGate.verifyAll(
                sessionFactory, rawDataSource, params);
        assertAuditAllKeysetUsesTimeIndexRange(nextPageReport, "中游标翻页");
        return report;
    }

    private static void assertAuditAllKeysetUsesTimeIndexRange(
            MyBatisExplainGate.ExplainReport report,
            String scenarioLabel) {
        String stmtId = AuditLogMapper.class.getName() + ".selectAllKeyset";
        MyBatisExplainGate.StatementExplainResult result = report.requireStatement(stmtId);
        assertEquals(1, result.tablePlans().size(), scenarioLabel + " 应仅访问 audit_log 单表");
        MyBatisExplainGate.TableAccessPlan plan = result.tablePlans().get(0);
        assertEquals("ix_audit_log_time", plan.key(), scenarioLabel + " 必须命中 ix_audit_log_time");
        assertEquals("range", plan.accessType(), scenarioLabel + " 必须为 range 范围扫描");
        assertFalse(result.rawJson().contains("\"using_filesort\": true")
                || result.rawJson().contains("\"using_filesort\":true"),
                scenarioLabel + " 禁止出现 Using filesort: " + result.rawJson());
    }

    private static void registerEvidenceExplainParams(Map<String, Object> params, LocalDateTime cursor) {
        String p = EvidenceMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", "ev_seed_001"));
        params.put(p + "selectByIdAndOwnerId", Map.of("id", "ev_seed_001", "ownerId", "u_ops_002"));
        params.put(p + "selectByStorageKey", Map.of("storageKey", "private/seed/001.png"));
        params.put(p + "selectBySha256", Map.of("sha256", String.format(Locale.ROOT, "%064x", 1), "limit", 10));
        params.put(p + "selectByOwnerAndPurposeFirstPage",
                Map.of("ownerId", "u_ops_002", "purpose", EvidencePurpose.PRODUCT.name(), "limit", 10));
        params.put(p + "selectByOwnerAndPurposeNextPage", Map.of(
                "ownerId", "u_ops_002",
                "purpose", EvidencePurpose.PRODUCT.name(),
                "cursorCreatedAt", cursor,
                "cursorId", "ev_seed_020",
                "limit", 10));
    }

    private static void registerReviewExplainParams(Map<String, Object> params, LocalDateTime cursor) {
        String p = ReviewRecordMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", "rev_seed_001"));
        params.put(p + "selectByTarget", Map.of("targetType", "MERCHANT", "targetId", "tgt_002", "limit", 10));
        params.put(p + "selectByMerchantFirstPage", Map.of("merchantId", "m_ops_02", "limit", 10));
        params.put(p + "selectByMerchantNextPage", Map.of(
                "merchantId", "m_ops_02", "cursorReviewedAt", cursor, "cursorId", "rev_seed_020", "limit", 10));
    }

    private static void registerReconciliationExplainParams(Map<String, Object> params, LocalDateTime cursor) {
        String p = ReconciliationMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", "rec_seed_004"));
        params.put(p + "selectByIdAndMerchantId", Map.of("id", "rec_seed_004", "merchantId", "m_ops_05"));
        params.put(p + "selectByStatusFirstPage",
                Map.of("status", ReconciliationStatus.MISMATCH_DETECTED.name(), "limit", 10));
        params.put(p + "selectByStatusNextPage", Map.of(
                "status", ReconciliationStatus.MISMATCH_DETECTED.name(),
                "cursorCreatedAt", cursor,
                "cursorId", "rec_seed_020",
                "limit", 10));
        params.put(p + "selectByMerchantFirstPage", Map.of("merchantId", "m_ops_05", "limit", 10));
        params.put(p + "selectByMerchantNextPage", Map.of(
                "merchantId", "m_ops_05", "cursorCreatedAt", cursor, "cursorId", "rec_seed_020", "limit", 10));
        params.put(p + "selectMismatchesByReconciliationId", Map.of("reconciliationId", "rec_seed_004"));
        params.put(p + "selectMismatchesByReconciliationIds",
                Map.of("reconciliationIds", List.of("rec_seed_004", "rec_seed_008")));
    }

    private static void registerCommandReceiptExplainParams(
            Map<String, Object> params,
            LocalDateTime cursor,
            LocalDateTime cutoff) {
        String p = CommandReceiptMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", "rcpt_seed_001"));
        params.put(p + "selectByIdAndOwnerId", Map.of("id", "rcpt_seed_001", "ownerId", "u_ops_002"));
        params.put(p + "selectByOwnerFirstPage", Map.of("ownerId", "u_ops_002", "limit", 10));
        params.put(p + "selectByOwnerNextPage", Map.of(
                "ownerId", "u_ops_002", "cursorCreatedAt", cursor, "cursorId", "rcpt_seed_020", "limit", 10));
        params.put(p + "updateOptimistic", Map.of(
                "id", "rcpt_seed_001",
                "ownerId", "u_ops_002",
                "resultType", "WaybillResult",
                "resultEnc", "v2:k2:dummy",
                "expectedVersion", 0L));
        params.put(p + "deleteCreatedBefore", Map.of("cutoff", cutoff, "limit", 10));
    }

    private static void registerOutboxExplainParams(Map<String, Object> params, LocalDateTime pollNow) {
        String p = OutboxEventMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", "ob_seed_001"));
        params.put(p + "selectByIdForUpdate", Map.of("id", "ob_seed_001"));
        params.put(p + "selectByAggregate", Map.of("aggregateType", "TradeOrder", "aggregateId", "ord_seed_002"));
        params.put(p + "selectDueForDispatch", Map.of("now", pollNow, "limit", 10));
        params.put(p + "updateOptimistic", Map.of(
                "id", "ob_seed_001",
                "state", OutboxEventState.SENT.name(),
                "attempts", 0,
                "nextAttemptAt", pollNow,
                "expectedVersion", 0L));
    }

    private static void registerInboxExplainParams(Map<String, Object> params, LocalDateTime cursor) {
        String p = InboxEntryMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", "inb_seed_001"));
        params.put(p + "selectByOwnerFirstPage", Map.of("ownerId", "u_ops_002", "limit", 10));
        params.put(p + "selectByOwnerNextPage", Map.of(
                "ownerId", "u_ops_002", "cursorOccurredAt", cursor, "cursorId", "inb_seed_020", "limit", 10));
        params.put(p + "selectByMerchantFirstPage", Map.of("merchantId", "m_ops_02", "limit", 10));
        params.put(p + "selectByMerchantNextPage", Map.of(
                "merchantId", "m_ops_02", "cursorOccurredAt", cursor, "cursorId", "inb_seed_020", "limit", 10));
    }

    private static void registerAuditExplainParams(Map<String, Object> params, LocalDateTime cursor) {
        String p = AuditLogMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", "aud_seed_001"));
        params.put(p + "selectByMerchantFirstPage", Map.of("merchantId", "m_ops_02", "limit", 10));
        params.put(p + "selectByMerchantNextPage", Map.of(
                "merchantId", "m_ops_02", "cursorOccurredAt", cursor, "cursorId", "aud_seed_020", "limit", 10));
        params.put(p + "selectByTarget", Map.of("targetType", "Merchant", "targetId", "tgt_002", "limit", 10));
        params.put(p + "selectAllKeyset",
                Map.of("cursorOccurredAt", AUDIT_FIRST_PAGE_CURSOR, "cursorId", "", "limit", 11));
    }

    private static void registerSchedulerLeaseExplainParams(Map<String, Object> params, LocalDateTime now) {
        String p = SchedulerLeaseMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", "lease_seed_001"));
        params.put(p + "tryRenewOrTakeover", Map.of(
                "id", "lease_seed_001",
                "holderId", "node-seed-1",
                "now", now,
                "leasedUntil", now.plusSeconds(60)));
        params.put(p + "releaseOwnedLease", Map.of(
                "id", "lease_seed_001",
                "holderId", "node-seed-1",
                "now", now));
    }
}
