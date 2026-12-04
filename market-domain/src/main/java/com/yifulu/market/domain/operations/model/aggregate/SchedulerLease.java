package com.yifulu.market.domain.operations.model.aggregate;

import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import java.time.Instant;
import java.util.Objects;

/** 数据库持久化分布式调度租约聚合，协调多实例后台任务与单笔外呼互斥，无外部中间件依赖。 */
@AggregateCode("SchedulerLease")
public record SchedulerLease(
        String id,
        long version,
        String holderId,
        Instant leasedUntil,
        Instant updatedAt) implements Aggregate {

    public SchedulerLease {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(holderId, "holderId");
        Objects.requireNonNull(leasedUntil, "leasedUntil");
        Objects.requireNonNull(updatedAt, "updatedAt");
        if (id.isBlank()) {
            throw new IllegalArgumentException("lease id must not be blank");
        }
        if (holderId.isBlank()) {
            throw new IllegalArgumentException("holderId must not be blank");
        }
        if (version < 0) {
            throw new IllegalArgumentException("version must be >= 0");
        }
    }

    public static SchedulerLease initial(String leaseName, String holderToken, Instant leasedUntil, Instant now) {
        return new SchedulerLease(leaseName, 0L, holderToken, leasedUntil, now);
    }

    @Override
    public String state() {
        return leasedUntil.isAfter(updatedAt) ? "LEASED" : "IDLE";
    }

    public boolean isIdle() {
        return !leasedUntil.isAfter(updatedAt);
    }

    public boolean isHeldAt(Instant now) {
        Objects.requireNonNull(now, "now");
        return leasedUntil.isAfter(now);
    }

    public boolean isHeldByOtherAt(String candidateHolderId, Instant now) {
        Objects.requireNonNull(candidateHolderId, "candidateHolderId");
        return isHeldAt(now) && !holderId.equals(candidateHolderId);
    }

    public boolean isOwnedBy(String candidateHolderId) {
        return holderId.equals(candidateHolderId);
    }

    public SchedulerLease acquire(String nextHolderId, Instant nextLeasedUntil, Instant now) {
        return new SchedulerLease(id, version + 1, nextHolderId, nextLeasedUntil, now);
    }

    public SchedulerLease release(Instant now) {
        return new SchedulerLease(id, version + 1, holderId, now, now);
    }
}
