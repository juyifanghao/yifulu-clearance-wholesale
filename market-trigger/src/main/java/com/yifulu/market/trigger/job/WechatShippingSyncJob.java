package com.yifulu.market.trigger.job;

import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import java.util.LinkedHashMap;
import java.util.Objects;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 微信小程序发货信息异步同步定时触发器（由 {@link WechatShippingSyncCases#sweepScheduled()} 持有 P0-3 租约围栏）。
 */
@Component
public class WechatShippingSyncJob {
    private final WechatShippingSyncCases wechatShipping;
    private final SchedulerHeartbeat heartbeat;
    private final DiagnosticLogPort log;

    @Autowired
    public WechatShippingSyncJob(
            ObjectProvider<WechatShippingSyncCases> wechatShippingProvider,
            SchedulerHeartbeat heartbeat,
            DiagnosticLogPort log) {
        this(wechatShippingProvider == null ? null : wechatShippingProvider.getIfAvailable(), heartbeat, log);
    }

    public WechatShippingSyncJob(
            WechatShippingSyncCases wechatShipping,
            SchedulerHeartbeat heartbeat,
            DiagnosticLogPort log) {
        this.wechatShipping = wechatShipping;
        this.heartbeat = Objects.requireNonNull(heartbeat, "heartbeat");
        this.log = Objects.requireNonNull(log, "log");
    }

    @Scheduled(fixedDelayString = "${market.jobs.wechat-shipping-delay:${market.jobs.delay:30000}}")
    public void run() {
        if (wechatShipping == null) {
            heartbeat.beat("wechatShipping.sweep");
            return;
        }
        heartbeat.runIsolated("wechatShipping.sweep", () -> {
            var shipRes = wechatShipping.sweepScheduled();
            if (shipRes.getOrDefault("failed", 0) > 0) {
                log.warn("job.wechat_shipping.attention", new LinkedHashMap<>(shipRes));
            }
        });
    }
}
