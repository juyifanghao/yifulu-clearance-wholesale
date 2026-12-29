package com.yifulu.market.cases.shared;

import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.DatabaseRetryableConflict;
import com.yifulu.market.types.ErrorCode;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

/**
 * 基于数据库行级锁 + 版本 CAS + 围栏令牌（fencing holderToken）的多实例后台任务协调器。
 * 不依赖 Redis 或外部调度中间件；长分页扫描通过 {@link JobProgress} 自动续租，结束时仅归属一致才早释放。
 */
// shortcut: MySQL row-lock + CAS fencing coordinator handles the current 4 low-frequency @Scheduled jobs (30s interval); move to a dedicated scheduler worker pool or ShedLock/Redisson if job count exceeds ~20 or sub-second cadence is required.
public final class JobLeaseCoordinator {
    public static final Duration DEFAULT_TTL = Duration.ofSeconds(60);
    public static final String LEASE_NAMESPACE = "schedulerLease";

    private final CaseRuntime runtime;
    private final String instanceHolderId;
    private final AtomicLong tokenSequence = new AtomicLong();

    public JobLeaseCoordinator(CaseRuntime runtime) {
        this(runtime, "holder_" + UUID.randomUUID().toString().replace("-", ""));
    }

    public JobLeaseCoordinator(CaseRuntime runtime, String instanceHolderId) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        Objects.requireNonNull(instanceHolderId, "instanceHolderId");
        if (instanceHolderId.isBlank()) {
            throw new IllegalArgumentException("instanceHolderId must not be blank");
        }
        this.instanceHolderId = instanceHolderId;
    }

    public String instanceHolderId() {
        return instanceHolderId;
    }

    public String nextHolderToken() {
        return instanceHolderId + "#" + tokenSequence.incrementAndGet();
    }

    public <T> T tryRunWithLease(
            String leaseName,
            Duration ttl,
            Supplier<T> action,
            Supplier<T> skippedFallback) {
        return tryRunWithLease(leaseName, nextHolderToken(), ttl, action, skippedFallback);
    }

    public <T> T tryRunWithLease(
            String leaseName,
            String holderToken,
            Duration ttl,
            Supplier<T> action,
            Supplier<T> skippedFallback) {
        Objects.requireNonNull(action, "action");
        Objects.requireNonNull(skippedFallback, "skippedFallback");
        if (!tryAcquire(leaseName, holderToken, ttl)) {
            return skippedFallback.get();
        }
        Duration renewInterval = Duration.ofMillis(Math.max(1L, ttl.toMillis() / 2L));
        var nextRenewAt = new AtomicReference<>(runtime.now().plus(renewInterval));
        var leaseLost = new AtomicBoolean(false);
        try {
            return JobProgress.call(action, () -> renewIfDue(
                    leaseName, holderToken, ttl, renewInterval, nextRenewAt, leaseLost));
        } finally {
            if (!leaseLost.get()) {
                releaseIfOwned(leaseName, holderToken);
            }
        }
    }

    public boolean tryAcquire(String leaseName, String holderToken, Duration ttl) {
        validateLeaseArgs(leaseName, holderToken, ttl);
        try {
            return runtime.uow().transact(tx -> tryAcquireInTransaction(tx, leaseName, holderToken, ttl));
        } catch (BusinessException conflict) {
            if (isLeaseContention(conflict)) {
                return false;
            }
            throw conflict;
        }
    }

    public boolean tryAcquireInTransaction(Repository tx, String leaseName, String holderToken, Duration ttl) {
        Objects.requireNonNull(tx, "tx");
        validateLeaseArgs(leaseName, holderToken, ttl);
        Instant now = runtime.now();
        Instant leasedUntil = now.plus(ttl);
        var existingOpt = tx.findForUpdate(SchedulerLease.class, leaseName);
        if (existingOpt.isEmpty()) {
            tx.save(SchedulerLease.initial(leaseName, holderToken, leasedUntil, now), -1);
            return true;
        }
        SchedulerLease existing = existingOpt.get();
        if (existing.isHeldByOtherAt(holderToken, now)) {
            return false;
        }
        tx.save(existing.acquire(holderToken, leasedUntil, now), existing.version());
        return true;
    }

    public boolean renewIfOwned(String leaseName, String holderToken, Duration ttl) {
        validateLeaseArgs(leaseName, holderToken, ttl);
        return runtime.uow().transact(tx -> {
            var currentOpt = tx.findForUpdate(SchedulerLease.class, leaseName);
            if (currentOpt.isEmpty() || !currentOpt.get().isOwnedBy(holderToken)) {
                return false;
            }
            SchedulerLease current = currentOpt.get();
            Instant refreshedAt = runtime.now();
            tx.save(current.acquire(holderToken, refreshedAt.plus(ttl), refreshedAt), current.version());
            return true;
        });
    }

    public boolean releaseIfOwned(String leaseName, String holderToken) {
        Objects.requireNonNull(leaseName, "leaseName");
        Objects.requireNonNull(holderToken, "holderToken");
        try {
            return runtime.uow().transact(tx -> {
                var currentOpt = tx.findForUpdate(SchedulerLease.class, leaseName);
                if (currentOpt.isEmpty() || !currentOpt.get().isOwnedBy(holderToken)) {
                    return false;
                }
                SchedulerLease current = currentOpt.get();
                if (current.isIdle()) {
                    return false;
                }
                Instant now = runtime.now();
                tx.save(current.release(now), current.version());
                return true;
            });
        } catch (RuntimeException releaseFailure) {
            runtime.log().warn("job.lease.release_failed", Map.of("lease", leaseName), releaseFailure);
            return false;
        }
    }

    public static boolean isLeaseContention(BusinessException conflict) {
        if (conflict == null) {
            return false;
        }
        if (conflict instanceof DatabaseRetryableConflict) {
            return true;
        }
        String code = conflict.code();
        return CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code().equals(code)
                || CommonErrorCode.VERSION_CONFLICT.code().equals(code)
                || CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT.code().equals(code)
                || CommonErrorCode.DATABASE_RETRYABLE_CONFLICT.code().equals(code)
                || conflict.errorCode().map(ErrorCode::isPersistenceContention).orElse(false);
    }

    private void renewIfDue(
            String leaseName,
            String holderToken,
            Duration ttl,
            Duration renewInterval,
            AtomicReference<Instant> nextRenewAt,
            AtomicBoolean leaseLost) {
        if (leaseLost.get()) {
            throw new LeaseLostException(leaseName, holderToken);
        }
        Instant now = runtime.now();
        if (now.isBefore(nextRenewAt.get())) {
            return;
        }
        boolean renewed;
        try {
            renewed = renewIfOwned(leaseName, holderToken, ttl);
        } catch (RuntimeException renewFailure) {
            runtime.log().warn("job.lease.renew_failed", Map.of("lease", leaseName), renewFailure);
            return;
        }
        if (renewed) {
            nextRenewAt.set(runtime.now().plus(renewInterval));
        } else {
            leaseLost.set(true);
            runtime.log().warn("job.lease.lost", Map.of("lease", leaseName, "holder", holderToken));
            throw new LeaseLostException(leaseName, holderToken);
        }
    }

    private static void validateLeaseArgs(String leaseName, String holderToken, Duration ttl) {
        Objects.requireNonNull(leaseName, "leaseName");
        Objects.requireNonNull(holderToken, "holderToken");
        Objects.requireNonNull(ttl, "ttl");
        if (leaseName.isBlank()) {
            throw new IllegalArgumentException("leaseName must not be blank");
        }
        if (holderToken.isBlank()) {
            throw new IllegalArgumentException("holderToken must not be blank");
        }
        if (ttl.isZero() || ttl.isNegative()) {
            throw new IllegalArgumentException("ttl must be positive");
        }
    }
}
