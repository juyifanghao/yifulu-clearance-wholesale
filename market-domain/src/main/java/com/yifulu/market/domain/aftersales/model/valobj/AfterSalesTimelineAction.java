package com.yifulu.market.domain.aftersales.model.valobj;

import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;

/** 售后时间线规范动作枚举（与前端/小程序时间线标签契约强对齐）。 */
public enum AfterSalesTimelineAction implements CodedEnum {
    OPENED, MERCHANT_APPROVED, MERCHANT_REJECTED, MERCHANT_COUNTER_OFFERED, BUYER_ACCEPTED_COUNTER, BUYER_REJECTED_COUNTER, BUYER_DISPUTED, PLATFORM_ARBITRATED_APPROVE, PLATFORM_ARBITRATED_REJECT, PLATFORM_ACCEPTED_RETURN, PLATFORM_REQUIRED_RESHIP, RETURN_SHIPPED, RETURN_INSPECTED, RETURN_INSPECT_REJECTED, REFUND_REQUESTED, REFUND_CONFIRMED, REFUND_CANCELLED, REFUND_SOURCE_ATTRIBUTED, BUYER_WITHDREW, APPEAL_TIMEOUT_CLOSED, RETURN_TIMEOUT_CLOSED;

    private static final Set<String> CODES = Arrays.stream(values())
            .map(Enum::name)
            .collect(Collectors.toUnmodifiableSet());

    @Override
    public ErrorCode invalidError() {
        return AfterSalesErrorCode.INVALID_AFTERSALES_ACTION;
    }

    public static AfterSalesTimelineAction parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(AfterSalesErrorCode.INVALID_AFTERSALES_ACTION);
        }
        String normalized = raw.strip();
        for (AfterSalesTimelineAction value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(AfterSalesErrorCode.INVALID_AFTERSALES_ACTION);
    }

    public static Set<String> codes() {
        return CODES;
    }
}
