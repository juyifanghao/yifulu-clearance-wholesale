package com.yifulu.market.domain.fulfillment.model.valobj;

import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;

/** 发货包裹与门店自提单履约状态。 */
public enum ShipmentState implements CodedEnum {
    SHIPPED, READY, PARTIALLY_RECEIVED, RECEIVED, REFUNDED, CANCELLED;

    @Override
    public ErrorCode invalidError() {
        return SharedDomainErrorCode.FULFILLMENT_INVARIANT;
    }

    public static ShipmentState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(SharedDomainErrorCode.FULFILLMENT_INVARIANT);
        }
        String normalized = raw.strip();
        for (ShipmentState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(SharedDomainErrorCode.FULFILLMENT_INVARIANT);
    }

    public boolean isShipped() {
        return this == SHIPPED;
    }

    public boolean isReady() {
        return this == READY;
    }

    public boolean isPartiallyReceived() {
        return this == PARTIALLY_RECEIVED;
    }

    public boolean isReceived() {
        return this == RECEIVED;
    }

    public boolean isRefunded() {
        return this == REFUNDED;
    }

    public boolean isCancelled() {
        return this == CANCELLED;
    }

    public boolean isTerminal() {
        return this == RECEIVED || this == REFUNDED || this == CANCELLED;
    }

    /** 仅未发生签收/退款完结的在途快递包裹允许更正物流单号。 */
    public boolean isTrackingEditable() {
        return this == SHIPPED;
    }
}
