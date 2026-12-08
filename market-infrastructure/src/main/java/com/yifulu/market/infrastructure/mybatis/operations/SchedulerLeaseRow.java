package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;

/** 分布式调度租约表（{@code scheduler_lease}）只读映射行记录。 */
public record SchedulerLeaseRow(
        String id,
        long version,
        String holderId,
        LocalDateTime leasedUntil,
        LocalDateTime updatedAt) {}
