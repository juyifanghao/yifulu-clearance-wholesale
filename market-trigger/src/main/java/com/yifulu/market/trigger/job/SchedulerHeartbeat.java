package com.yifulu.market.trigger.job;

import com.yifulu.market.cases.shared.JobProgress;
import com.yifulu.market.cases.shared.LeaseLostException;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 后台定时任务调度心跳与隔离执行器（归位于 {@code market-trigger/job}）。
 *
 * <p>按 {@code jobName} 维护各定时作业独立最近活跃时间（同时保留全局最近心跳以兼容旧调用），
 * 任一已启动作业超时未续跳时 {@link #healthy()} 即降级，供 {@code MarketHealthMonitor}
 * 与 Actuator {@code /actuator/health/readiness} 探针感知。
 */
@Component
public class SchedulerHeartbeat {
    public static final String JOB_RETENTION_CLEANUP = "retention.cleanup";
    public static final String JOB_WECHAT_RECONCILE = "wechat.sweep";
    public static final String JOB_WECHAT_SHIPPING = "wechatShipping.sweep";
    private static final long MAX_SAFE_DELAY_MS = (Long.MAX_VALUE - 60_000L) / 3L;
    private static final long DEFAULT_CLEANUP_DELAY_MS = 3_600_000L;

    private final DiagnosticLogPort log;
    private final long maxStaleMs;
    private final long cleanupMaxStaleMs;
    private final long wechatReconcileMaxStaleMs;
    private final long wechatShippingMaxStaleMs;
    private final AtomicLong lastHeartbeatMs = new AtomicLong(System.currentTimeMillis());
    private final ConcurrentHashMap<String, AtomicLong> jobHeartbeats = new ConcurrentHashMap<>();

    public SchedulerHeartbeat(DiagnosticLogPort log, long jobDelayMs) {
        this(log, jobDelayMs, DEFAULT_CLEANUP_DELAY_MS, jobDelayMs, jobDelayMs);
    }

    public SchedulerHeartbeat(DiagnosticLogPort log, long jobDelayMs, long cleanupDelayMs) {
        this(log, jobDelayMs, cleanupDelayMs, jobDelayMs, jobDelayMs);
    }

    @Autowired
    public SchedulerHeartbeat(
            DiagnosticLogPort log,
            @Value("${market.jobs.delay:30000}") long jobDelayMs,
            @Value("${market.jobs.cleanup-delay:3600000}") long cleanupDelayMs,
            @Value("${market.jobs.wechat-reconcile-delay:${market.jobs.delay:30000}}") long wechatReconcileDelayMs,
            @Value("${market.jobs.wechat-shipping-delay:${market.jobs.delay:30000}}") long wechatShippingDelayMs) {
        this.log = Objects.requireNonNull(log, "log");
        this.maxStaleMs = computeMaxStaleMs(jobDelayMs);
        this.cleanupMaxStaleMs = Math.max(this.maxStaleMs, computeMaxStaleMs(cleanupDelayMs));
        this.wechatReconcileMaxStaleMs = Math.max(this.maxStaleMs, computeMaxStaleMs(wechatReconcileDelayMs));
        this.wechatShippingMaxStaleMs = Math.max(this.maxStaleMs, computeMaxStaleMs(wechatShippingDelayMs));
    }

    private static long computeMaxStaleMs(long delayMs) {
        long clamped = Math.min(Math.max(1_000L, delayMs), MAX_SAFE_DELAY_MS);
        return Math.max(clamped * 3L + 60_000L, 120_000L);
    }

    /** 刷新全局调度心跳时间戳。 */
    public void beat() {
        lastHeartbeatMs.set(System.currentTimeMillis());
    }

    /** 刷新指定作业独立心跳时间戳，同时推进全局心跳。 */
    public void beat(String jobName) {
        Objects.requireNonNull(jobName, "jobName");
        long now = System.currentTimeMillis();
        lastHeartbeatMs.set(now);
        jobHeartbeats.computeIfAbsent(jobName, ignored -> new AtomicLong(now)).set(now);
    }

    /** 判断后台调度器及全部已运行作业是否均在各自允许心跳窗口内保持活跃。 */
    public boolean healthy() {
        long now = System.currentTimeMillis();
        if ((now - lastHeartbeatMs.get()) > maxStaleMs) {
            return false;
        }
        for (Map.Entry<String, AtomicLong> entry : jobHeartbeats.entrySet()) {
            if ((now - entry.getValue().get()) > maxStaleFor(entry.getKey())) {
                return false;
            }
        }
        return true;
    }

    /** 判断单个作业是否在允许心跳窗口内保持活跃（尚未运行过则回退全局心跳）。 */
    public boolean healthy(String jobName) {
        Objects.requireNonNull(jobName, "jobName");
        long now = System.currentTimeMillis();
        AtomicLong jobBeat = jobHeartbeats.get(jobName);
        if (jobBeat == null) {
            return (now - lastHeartbeatMs.get()) <= maxStaleFor(jobName);
        }
        return (now - jobBeat.get()) <= maxStaleFor(jobName);
    }

    /** 返回各作业最近活跃时间戳只读快照（用于诊断与回归测试）。 */
    public Map<String, Long> jobHeartbeatsSnapshot() {
        var out = new LinkedHashMap<String, Long>(jobHeartbeats.size());
        jobHeartbeats.forEach((name, ts) -> out.put(name, ts.get()));
        return Map.copyOf(out);
    }

    /** 仅用于测试验证全局心跳超时降级探针，禁止在业务代码中调用。 */
    public void recordHeartbeatForTest(long epochMillis) {
        jobHeartbeats.clear();
        lastHeartbeatMs.set(epochMillis);
    }

    /** 仅用于测试验证单项作业心跳超时降级探针，禁止在业务代码中调用。 */
    public void recordHeartbeatForTest(String jobName, long epochMillis) {
        Objects.requireNonNull(jobName, "jobName");
        jobHeartbeats.computeIfAbsent(jobName, ignored -> new AtomicLong(epochMillis)).set(epochMillis);
    }

    /** 以统一作业级心跳续跳与异常隔离边界执行单项定时任务。 */
    public void runIsolated(String jobName, Runnable task) {
        Objects.requireNonNull(jobName, "jobName");
        Objects.requireNonNull(task, "task");
        beat(jobName);
        try {
            JobProgress.run(task, () -> beat(jobName));
        } catch (LeaseLostException lost) {
            log.warn("job.scheduled_lease_lost", Map.of(
                    "job", jobName,
                    "lease", lost.leaseName(),
                    "holder", lost.holderToken()));
        } catch (RuntimeException error) {
            log.error("job.scheduled_failed", Map.of("job", jobName), error);
        } finally {
            beat(jobName);
        }
    }

    private long maxStaleFor(String jobName) {
        return switch (jobName) {
            case JOB_RETENTION_CLEANUP -> cleanupMaxStaleMs;
            case JOB_WECHAT_RECONCILE -> wechatReconcileMaxStaleMs;
            case JOB_WECHAT_SHIPPING -> wechatShippingMaxStaleMs;
            default -> maxStaleMs;
        };
    }
}
