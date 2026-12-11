package com.yifulu.market.cases.operations;

import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.JobLeaseCoordinator;
import com.yifulu.market.cases.shared.JobProgress;
import com.yifulu.market.cases.shared.LeaseLostException;
import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * P1-7 高频流水表分批清理用例：按 {@code LIMIT 500} 独立短事务循环清理已过期 {@code user_session}
 * 与超过 30 天的 {@code command_receipt}，每次循环检查 {@link JobLeaseCoordinator} 租约围栏，
 * 直至本批删除行数 {@code < 500} 或触达单轮安全上限，严防长锁表与历史数据无限膨胀。
 */
@Service
public class RetentionCleanupCases {
    public static final String LEASE_RETENTION_CLEANUP = "job:retention.cleanup";
    public static final int DEFAULT_BATCH_SIZE = 500;
    public static final int DEFAULT_MAX_BATCHES_PER_RUN = 100;
    public static final Duration DEFAULT_COMMAND_RECEIPT_RETENTION = Duration.ofDays(30);

    public record CleanupResult(
            int deletedSessions,
            int deletedCommandReceipts,
            int sessionBatches,
            int commandReceiptBatches,
            boolean leaseLost) {
        public static CleanupResult skipped() {
            return new CleanupResult(0, 0, 0, 0, false);
        }
    }

    private final CaseRuntime runtime;
    private final UserSessionStore userSessions;
    private final JobLeaseCoordinator leaseCoordinator;
    private final Duration leaseTtl;
    private final int batchSize;
    private final int maxBatchesPerRun;
    private final Duration commandReceiptRetention;

    public RetentionCleanupCases(CaseRuntime runtime) {
        this(
                runtime,
                Objects.requireNonNull(runtime, "runtime").userSessionStore(),
                JobLeaseCoordinator.DEFAULT_TTL,
                DEFAULT_BATCH_SIZE,
                DEFAULT_MAX_BATCHES_PER_RUN,
                DEFAULT_COMMAND_RECEIPT_RETENTION);
    }

    @Autowired
    public RetentionCleanupCases(CaseRuntime runtime, UserSessionStore userSessions) {
        this(
                runtime,
                userSessions,
                JobLeaseCoordinator.DEFAULT_TTL,
                DEFAULT_BATCH_SIZE,
                DEFAULT_MAX_BATCHES_PER_RUN,
                DEFAULT_COMMAND_RECEIPT_RETENTION);
    }

    public RetentionCleanupCases(
            CaseRuntime runtime,
            UserSessionStore userSessions,
            Duration leaseTtl,
            int batchSize,
            int maxBatchesPerRun,
            Duration commandReceiptRetention) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.userSessions = Objects.requireNonNull(userSessions, "userSessions");
        this.leaseCoordinator = new JobLeaseCoordinator(this.runtime);
        this.leaseTtl = Objects.requireNonNull(leaseTtl, "leaseTtl");
        if (batchSize < 1 || batchSize > DEFAULT_BATCH_SIZE) {
            throw new IllegalArgumentException("batchSize must be in [1, " + DEFAULT_BATCH_SIZE + "]");
        }
        if (maxBatchesPerRun < 1) {
            throw new IllegalArgumentException("maxBatchesPerRun must be positive");
        }
        Objects.requireNonNull(commandReceiptRetention, "commandReceiptRetention");
        if (commandReceiptRetention.isZero() || commandReceiptRetention.isNegative()) {
            throw new IllegalArgumentException("commandReceiptRetention must be positive");
        }
        this.batchSize = batchSize;
        this.maxBatchesPerRun = maxBatchesPerRun;
        this.commandReceiptRetention = commandReceiptRetention;
    }

    /** 在数据库租约围栏下分批清理过期会话与超期幂等回执；未抢到租约静默跳过，失锁立即中止。 */
    public synchronized CleanupResult cleanupExpired() {
        var deletedSessions = new AtomicInteger();
        var deletedReceipts = new AtomicInteger();
        var sessionBatches = new AtomicInteger();
        var receiptBatches = new AtomicInteger();
        try {
            return leaseCoordinator.tryRunWithLease(
                    LEASE_RETENTION_CLEANUP,
                    leaseTtl,
                    () -> cleanupUnderLease(deletedSessions, deletedReceipts, sessionBatches, receiptBatches),
                    CleanupResult::skipped);
        } catch (LeaseLostException lost) {
            runtime.log().warn("job.retention_cleanup.lease_lost", Map.of(
                    "lease", lost.leaseName(),
                    "holder", lost.holderToken(),
                    "deletedSessionsBeforeLoss", deletedSessions.get(),
                    "deletedCommandReceiptsBeforeLoss", deletedReceipts.get()));
            return new CleanupResult(
                    deletedSessions.get(),
                    deletedReceipts.get(),
                    sessionBatches.get(),
                    receiptBatches.get(),
                    true);
        }
    }

    private CleanupResult cleanupUnderLease(
            AtomicInteger deletedSessions,
            AtomicInteger deletedReceipts,
            AtomicInteger sessionBatches,
            AtomicInteger receiptBatches) {
        Instant now = runtime.now();
        Instant receiptCutoff = now.minus(commandReceiptRetention);

        for (int batch = 0; batch < maxBatchesPerRun; batch++) {
            JobProgress.advanced();
            int deleted = runtime.uow().transact(tx -> userSessions.deleteExpiredBefore(now, batchSize));
            deletedSessions.addAndGet(deleted);
            sessionBatches.incrementAndGet();
            if (deleted < batchSize) {
                break;
            }
        }

        for (int batch = 0; batch < maxBatchesPerRun; batch++) {
            JobProgress.advanced();
            int deleted = runtime.uow()
                    .transact(tx -> tx.deleteCommandReceiptsCreatedBefore(receiptCutoff, batchSize));
            deletedReceipts.addAndGet(deleted);
            receiptBatches.incrementAndGet();
            if (deleted < batchSize) {
                break;
            }
        }

        if (deletedSessions.get() > 0 || deletedReceipts.get() > 0) {
            runtime.log().info("job.retention_cleanup.summary", Map.of(
                    "deletedSessions", deletedSessions.get(),
                    "sessionBatches", sessionBatches.get(),
                    "deletedCommandReceipts", deletedReceipts.get(),
                    "commandReceiptBatches", receiptBatches.get()));
        }
        return new CleanupResult(
                deletedSessions.get(),
                deletedReceipts.get(),
                sessionBatches.get(),
                receiptBatches.get(),
                false);
    }
}
