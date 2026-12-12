package com.yifulu.market.domain.aftersales.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;

/** 售后赔付结算模式：按数量退货/仅退款、定额协商折价赔偿（不退货）、清仓部分子资产退回定额赔付。 */
public enum AfterSalesResolutionMode implements CodedEnum {
    QUANTITY_REFUND, NEGOTIATED_COMPENSATION, PARTIAL_ASSET_RETURN;

    @Override
    public ErrorCode invalidError() {
        return AfterSalesErrorCode.INVALID_RESOLUTION_MODE;
    }

    public static AfterSalesResolutionMode parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(AfterSalesErrorCode.INVALID_RESOLUTION_MODE);
        }
        String normalized = raw.strip();
        for (AfterSalesResolutionMode value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(AfterSalesErrorCode.INVALID_RESOLUTION_MODE);
    }

    public static AfterSalesResolutionMode parseOrDefault(String raw) {
        if (raw == null || raw.isBlank()) {
            return QUANTITY_REFUND;
        }
        return parse(raw);
    }

    public boolean isQuantityRefund() {
        return this == QUANTITY_REFUND;
    }

    public boolean isNegotiatedCompensation() {
        return this == NEGOTIATED_COMPENSATION;
    }

    public boolean isPartialAssetReturn() {
        return this == PARTIAL_ASSET_RETURN;
    }

    public boolean isAmountBased() {
        return this == NEGOTIATED_COMPENSATION || this == PARTIAL_ASSET_RETURN;
    }
}
