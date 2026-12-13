package com.yifulu.market.domain.operations.adapter.port;

import java.time.Instant;
import java.util.Map;

/**
 * 微信订阅消息通知领域端口。
 *
 * <p>核心契约：通知投递为异步旁路增强能力，默认未开启外部网关时记录受控诊断摘要，绝不阻断或回滚主业务事务，
 * 且禁止在 {@code LIVE_MODE=true} 下以模拟器伪造真实发送成功。
 */
public interface WechatSubscriptionNotifyPort {

    record DeliveryResult(
            boolean dispatched,
            String status,
            String templateKey,
            String templateId) {}

    record DeliveryRecord(
            String recipientUserId,
            String openId,
            String templateKey,
            String templateId,
            String eventCode,
            String targetType,
            String targetId,
            Map<String, String> summaryFields,
            String status,
            Instant recordedAt) {}

    /**
     * 向指定业务接收人投递微信订阅通知（若 {@code summaryFields} 中包含 {@code openId}，实现可自动识别）。
     */
    DeliveryResult notifyEvent(
            String recipientUserId,
            String eventCode,
            String targetType,
            String targetId,
            Map<String, String> summaryFields);

    /**
     * 带显式微信 {@code openId} 的重载，供事件中心在已加载 {@code UserAccount} 时直接透传绑定关系。
     */
    default DeliveryResult notifyEvent(
            String recipientUserId,
            String openId,
            String eventCode,
            String targetType,
            String targetId,
            Map<String, String> summaryFields) {
        return notifyEvent(recipientUserId, eventCode, targetType, targetId, summaryFields);
    }

    WechatSubscriptionNotifyPort NOOP = (recipientUserId, eventCode, targetType, targetId,
            summaryFields) -> new DeliveryResult(false, "NOOP", "", "");
}
