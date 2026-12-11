package com.yifulu.market.trigger.job;

import com.yifulu.market.cases.operations.RetentionCleanupCases;
import java.util.Objects;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * P1-7 高频流水表（{@code user_session} / 超过 30 天 {@code command_receipt}）每小时分批清理定时触发器。
 */
@Component
public class RetentionCleanupJob {
    private final RetentionCleanupCases retentionCleanupCases;
    private final SchedulerHeartbeat heartbeat;

    public RetentionCleanupJob(RetentionCleanupCases retentionCleanupCases, SchedulerHeartbeat heartbeat) {
        this.retentionCleanupCases = Objects.requireNonNull(retentionCleanupCases, "retentionCleanupCases");
        this.heartbeat = Objects.requireNonNull(heartbeat, "heartbeat");
    }

    @Scheduled(fixedDelayString = "${market.jobs.cleanup-delay:3600000}")
    public void run() {
        heartbeat.runIsolated("retention.cleanup", retentionCleanupCases::cleanupExpired);
    }
}
