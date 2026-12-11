package com.yifulu.market.trigger.job;

import com.yifulu.market.cases.shared.JobProgress;
import com.yifulu.market.cases.shared.LeaseLostException;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 后台定时任务调度心跳与隔离执行器（归位于 {@code market-trigger/job}）。
 *
 * <p>集中维护调度器心跳探针供 {@code MarketHealthMonitor} 与 Actuator {@code /actuator/health/readiness}
 * 查询，并通过 {@link JobProgress} 在长批次执行期间持续续跳，同时对 {@link LeaseLostException}
 * 与普通运行期异常进行隔离日志记录。
 */
@Component
public class SchedulerHeartbeat {
    private static final long MAX_SAFE_DELAY_MS = (Long.MAX_VALUE - 60_000L) / 3L;

    private final DiagnosticLogPort log;
    private final long maxStaleMs;
    private final AtomicLong lastHeartbeatMs = new AtomicLong(System.currentTimeMillis());

    @Autowired
    public SchedulerHeartbeat(
            DiagnosticLogPort log,
            @Value("${market.jobs.delay:30000}") long jobDelayMs) {
        this.log = Objects.requireNonNull(log, "log");
        long clamped = Math.min(Math.max(1_000L, jobDelayMs), MAX_SAFE_DELAY_MS);
        this.maxStaleMs = Math.max(clamped * 3L + 60_000L, 120_000L);
    }

    /** 刷新调度心跳时间戳。 */
    public void beat() {
        lastHeartbeatMs.set(System.currentTimeMillis());
    }

    /** 判断后台调度器是否在允许心跳窗口内保持活跃。 */
    public boolean healthy() {
        return (System.currentTimeMillis() - lastHeartbeatMs.get()) <= maxStaleMs;
    }

    /** 仅用于测试验证心跳超时降级探针，禁止在业务代码中调用。 */
    public void recordHeartbeatForTest(long epochMillis) {
        lastHeartbeatMs.set(epochMillis);
    }

    /** 以统一心跳续跳与异常隔离边界执行单项定时任务。 */
    public void runIsolated(String jobName, Runnable task) {
        Objects.requireNonNull(jobName, "jobName");
        Objects.requireNonNull(task, "task");
        beat();
        try {
            JobProgress.run(task, this::beat);
        } catch (LeaseLostException lost) {
            log.warn("job.scheduled_lease_lost", Map.of(
                    "job", jobName,
                    "lease", lost.leaseName(),
                    "holder", lost.holderToken()));
        } catch (RuntimeException error) {
            log.error("job.scheduled_failed", Map.of("job", jobName), error);
        } finally {
            beat();
        }
    }
}
