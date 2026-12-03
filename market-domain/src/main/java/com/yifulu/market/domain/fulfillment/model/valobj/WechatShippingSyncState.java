package com.yifulu.market.domain.fulfillment.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;

/** 微信小程序发货信息异步同步状态。 */
public enum WechatShippingSyncState implements CodedEnum {
    PENDING, SYNCED, SKIPPED_NON_WECHAT, SKIPPED_NOT_CONFIGURED, FAILED, DEAD;

    @Override
    public ErrorCode invalidError() {
        return FulfillmentErrorCode.INVALID_WECHAT_SHIPPING_STATE;
    }

    public static WechatShippingSyncState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(FulfillmentErrorCode.INVALID_WECHAT_SHIPPING_STATE);
        }
        String normalized = raw.strip();
        for (WechatShippingSyncState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(FulfillmentErrorCode.INVALID_WECHAT_SHIPPING_STATE);
    }

    public boolean isPending() {
        return this == PENDING;
    }

    public boolean isSynced() {
        return this == SYNCED;
    }

    public boolean isSkippedNonWechat() {
        return this == SKIPPED_NON_WECHAT;
    }

    public boolean isSkippedNotConfigured() {
        return this == SKIPPED_NOT_CONFIGURED;
    }

    public boolean isSkipped() {
        return this == SKIPPED_NON_WECHAT || this == SKIPPED_NOT_CONFIGURED;
    }

    public boolean isFailed() {
        return this == FAILED;
    }

    public boolean isDead() {
        return this == DEAD;
    }

    /** 仍可进入自动定时 sweep 上报/重试队列的状态。 */
    public boolean isDeliverable() {
        return this == PENDING || this == FAILED;
    }

    /** 运维或财务可通过手工重试命令重置回 PENDING 的状态。 */
    public boolean isManuallyResettable() {
        return this == FAILED || this == DEAD || this == SKIPPED_NOT_CONFIGURED;
    }

    /** 发生改单、并发过期结果或退款触发终态刷新时允许重新排队的状态。 */
    public boolean canRefreshReport() {
        return this == PENDING || this == FAILED || this == SYNCED;
    }

    /** 不再进入自动定时 sweep 队列的状态（含已同步、跳过态与死信态）。 */
    public boolean isTerminal() {
        return !isDeliverable();
    }
}
