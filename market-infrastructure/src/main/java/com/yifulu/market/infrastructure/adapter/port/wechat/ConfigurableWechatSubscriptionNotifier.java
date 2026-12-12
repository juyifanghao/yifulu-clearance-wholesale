package com.yifulu.market.infrastructure.adapter.port.wechat;

import com.yifulu.market.domain.operations.adapter.port.WechatSubscriptionNotifyPort;
import com.yifulu.market.domain.operations.model.valobj.WechatSubscriptionTemplate;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentLinkedDeque;

/**
 * 可配置的微信订阅消息默认安全投递实现。
 *
 * <ul>
 *   <li>默认未开启外部微信网关时（零外部网络依赖、零 {@code LIVE_MODE} 假成功），作为受控内存诊断投递器记录待发摘要，绝不抛出阻塞主业务事务；</li>
 *   <li>开启沙箱模拟投递（{@code WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED=true} 且 {@code LIVE_MODE=false}）后，
 *       当接收人已绑定有效微信 {@code openId} 时，输出状态 {@code SIMULATED_DELIVERED} 并保留可精确断言的结构化投递载荷；</li>
 *   <li>严禁在 {@code LIVE_MODE=true} 下启动模拟器，启动即 fail-closed 拒绝。</li>
 * </ul>
 */
public final class ConfigurableWechatSubscriptionNotifier implements WechatSubscriptionNotifyPort {
    private static final int MAX_RECORDED_DELIVERIES = 500;
    private static final String SUMMARY_OPEN_ID_KEY = "openId";

    private final boolean simulatorEnabled;
    private final boolean gatewayEnabled;
    private final Map<WechatSubscriptionTemplate, String> templateIds;
    private final Clock clock;
    private final DiagnosticLogPort diagnosticLog;
    private final Deque<DeliveryRecord> deliveries = new ConcurrentLinkedDeque<>();

    public ConfigurableWechatSubscriptionNotifier(
            boolean simulatorEnabled,
            boolean gatewayEnabled,
            Map<WechatSubscriptionTemplate, String> templateIds,
            Clock clock,
            DiagnosticLogPort diagnosticLog) {
        this.simulatorEnabled = simulatorEnabled;
        this.gatewayEnabled = gatewayEnabled;
        this.templateIds = templateIds == null ? Map.of() : Map.copyOf(templateIds);
        this.clock = Objects.requireNonNull(clock, "clock");
        this.diagnosticLog = diagnosticLog != null ? diagnosticLog : DiagnosticLogPort.NOOP;
    }

    public static ConfigurableWechatSubscriptionNotifier disabled(Clock clock) {
        return new ConfigurableWechatSubscriptionNotifier(false, false, Map.of(), clock, DiagnosticLogPort.NOOP);
    }

    public static ConfigurableWechatSubscriptionNotifier simulator(Clock clock) {
        return new ConfigurableWechatSubscriptionNotifier(true, false, Map.of(), clock, DiagnosticLogPort.NOOP);
    }

    public static ConfigurableWechatSubscriptionNotifier fromEnvironment(
            Map<String, String> env,
            boolean liveMode,
            Clock clock) {
        return fromEnvironment(env, liveMode, clock, DiagnosticLogPort.NOOP);
    }

    public static ConfigurableWechatSubscriptionNotifier fromEnvironment(
            Map<String, String> env,
            boolean liveMode,
            Clock clock,
            DiagnosticLogPort diagnosticLog) {
        Map<String, String> safeEnv = env == null ? Map.of() : env;
        boolean simEnabled = Boolean.parseBoolean(
                safeEnv.getOrDefault("WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED", "false"));
        boolean realEnabled = Boolean.parseBoolean(
                safeEnv.getOrDefault("WECHAT_SUBSCRIBE_NOTIFY_ENABLED", "false"));
        if (simEnabled && liveMode) {
            throw new IllegalArgumentException(
                    "WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED is a sandbox-only tool and cannot start with LIVE_MODE=true");
        }
        if (simEnabled && realEnabled) {
            throw new IllegalArgumentException(
                    "WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED cannot be combined with WECHAT_SUBSCRIBE_NOTIFY_ENABLED");
        }
        var customTemplates = new LinkedHashMap<WechatSubscriptionTemplate, String>();
        for (WechatSubscriptionTemplate template : WechatSubscriptionTemplate.values()) {
            String configured = safeEnv.getOrDefault(template.envTemplateIdKey(), "").strip();
            if (!configured.isEmpty()) {
                customTemplates.put(template, configured);
            }
        }
        return new ConfigurableWechatSubscriptionNotifier(
                simEnabled, realEnabled, customTemplates, clock, diagnosticLog);
    }

    public boolean simulatorEnabled() {
        return simulatorEnabled;
    }

    public boolean gatewayEnabled() {
        return gatewayEnabled;
    }

    public List<DeliveryRecord> recordedDeliveries() {
        return List.copyOf(new ArrayList<>(deliveries));
    }

    public void clearRecordedDeliveries() {
        deliveries.clear();
    }

    @Override
    public DeliveryResult notifyEvent(
            String recipientUserId,
            String eventCode,
            String targetType,
            String targetId,
            Map<String, String> summaryFields) {
        String openId = summaryFields == null ? "" : safeText(summaryFields.get(SUMMARY_OPEN_ID_KEY));
        return notifyEvent(recipientUserId, openId, eventCode, targetType, targetId, summaryFields);
    }

    @Override
    public DeliveryResult notifyEvent(
            String recipientUserId,
            String openId,
            String eventCode,
            String targetType,
            String targetId,
            Map<String, String> summaryFields) {
        var templateOpt = WechatSubscriptionTemplate.resolve(eventCode);
        if (templateOpt.isEmpty()) {
            return new DeliveryResult(false, "IGNORED_UNMAPPED_EVENT", "", "");
        }
        WechatSubscriptionTemplate template = templateOpt.get();
        String templateId = templateIds.getOrDefault(template, template.defaultTemplateId());
        String safeUserId = safeText(recipientUserId);
        if (safeUserId.isEmpty()) {
            return new DeliveryResult(false, "SKIPPED_NO_RECIPIENT", template.templateKey(), templateId);
        }
        String safeOpenId = safeText(openId);
        String safeTargetType = safeText(targetType);
        String safeTargetId = safeText(targetId);
        Map<String, String> sanitizedSummary = sanitizeSummary(summaryFields);
        Instant now = clock.instant();

        String status;
        boolean dispatched;
        if (simulatorEnabled) {
            if (safeOpenId.isEmpty()) {
                status = "SKIPPED_NO_OPENID";
                dispatched = false;
            } else {
                status = "SIMULATED_DELIVERED";
                dispatched = true;
            }
        } else if (gatewayEnabled) {
            // 外部微信订阅消息直连通道尚未配置凭据/模板签名时，绝不伪造发送成功，降级记录受控诊断摘要。
            status = "DEFERRED_GATEWAY_UNIMPLEMENTED";
            dispatched = false;
        } else {
            status = "LOGGED_DISABLED";
            dispatched = false;
        }

        var record = new DeliveryRecord(
                safeUserId,
                safeOpenId,
                template.templateKey(),
                templateId,
                safeText(eventCode),
                safeTargetType,
                safeTargetId,
                sanitizedSummary,
                status,
                now);
        appendBounded(record);
        diagnosticLog.info("wechat.subscribe.notify", Map.of(
                "status", status,
                "templateKey", template.templateKey(),
                "templateId", templateId,
                "eventCode", record.eventCode(),
                "recipientUserId", safeUserId,
                "openIdBound", !safeOpenId.isEmpty(),
                "targetType", safeTargetType,
                "targetId", safeTargetId));
        return new DeliveryResult(dispatched, status, template.templateKey(), templateId);
    }

    private void appendBounded(DeliveryRecord record) {
        deliveries.addLast(record);
        while (deliveries.size() > MAX_RECORDED_DELIVERIES) {
            deliveries.pollFirst();
        }
    }

    private static Map<String, String> sanitizeSummary(Map<String, String> summaryFields) {
        if (summaryFields == null || summaryFields.isEmpty()) {
            return Map.of();
        }
        var clean = new LinkedHashMap<String, String>();
        summaryFields.forEach((k, v) -> {
            if (k == null || k.isBlank() || SUMMARY_OPEN_ID_KEY.equals(k)) {
                return;
            }
            clean.put(k.strip(), v == null ? "" : v.strip());
        });
        return Collections.unmodifiableMap(clean);
    }

    private static String safeText(String raw) {
        return raw == null ? "" : raw.strip();
    }
}
