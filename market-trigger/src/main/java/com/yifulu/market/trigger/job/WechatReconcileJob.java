package com.yifulu.market.trigger.job;

import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import java.util.LinkedHashMap;
import java.util.Objects;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 微信支付与退款异常补偿定时触发器（仅处理 {@code channel = 'WECHAT'}，由 {@link WechatPaymentCases} 持有 P0-3 租约围栏）。
 */
@Component
public class WechatReconcileJob {
    private final WechatPaymentCases wechat;
    private final SchedulerHeartbeat heartbeat;
    private final DiagnosticLogPort log;

    @Autowired
    public WechatReconcileJob(
            ObjectProvider<WechatPaymentCases> wechatProvider,
            SchedulerHeartbeat heartbeat,
            DiagnosticLogPort log) {
        this(wechatProvider == null ? null : wechatProvider.getIfAvailable(), heartbeat, log);
    }

    public WechatReconcileJob(
            WechatPaymentCases wechat,
            SchedulerHeartbeat heartbeat,
            DiagnosticLogPort log) {
        this.wechat = wechat;
        this.heartbeat = Objects.requireNonNull(heartbeat, "heartbeat");
        this.log = Objects.requireNonNull(log, "log");
    }

    @Scheduled(fixedDelayString = "${market.jobs.wechat-reconcile-delay:${market.jobs.delay:30000}}")
    public void run() {
        if (wechat == null || !wechat.enabled()) {
            heartbeat.beat("wechat.sweep");
            return;
        }
        heartbeat.runIsolated("wechat.sweep", () -> {
            var result = wechat.sweep();
            if (result.getOrDefault("failures", 0) > 0 || result.getOrDefault("abnormalRefunds", 0) > 0) {
                log.warn("job.wechat_reconcile.attention", new LinkedHashMap<>(result));
            }
        });
    }
}
