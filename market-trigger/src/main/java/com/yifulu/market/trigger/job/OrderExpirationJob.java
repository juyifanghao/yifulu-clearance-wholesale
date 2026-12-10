package com.yifulu.market.trigger.job;

import com.yifulu.market.cases.operations.ReliabilityJobs;
import java.util.Objects;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 订单/预占超时关闭与售后/履约自动推进定时触发器（薄适配器，带 P0-3 租约围栏由 {@link ReliabilityJobs} 执行）。
 */
@Component
public class OrderExpirationJob {
    private final ReliabilityJobs reliabilityJobs;
    private final SchedulerHeartbeat heartbeat;

    public OrderExpirationJob(ReliabilityJobs reliabilityJobs, SchedulerHeartbeat heartbeat) {
        this.reliabilityJobs = Objects.requireNonNull(reliabilityJobs, "reliabilityJobs");
        this.heartbeat = Objects.requireNonNull(heartbeat, "heartbeat");
    }

    @Scheduled(fixedDelayString = "${market.jobs.delay:30000}")
    public void run() {
        heartbeat.runIsolated("expire", reliabilityJobs::expire);
    }
}
