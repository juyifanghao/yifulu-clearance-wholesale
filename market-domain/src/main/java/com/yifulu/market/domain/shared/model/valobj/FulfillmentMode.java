package com.yifulu.market.domain.shared.model.valobj;

import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 商品与订单行的备货履约归属方式：公司仓直发 vs 合作供应商一件代发。 */
public enum FulfillmentMode implements CodedEnum {
    COMPANY_WAREHOUSE, SUPPLIER_DROPSHIP;

    @Override
    public ErrorCode invalidError() {
        return CommonErrorCode.INVALID_FULFILLMENT_MODE;
    }

    public static FulfillmentMode parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(CommonErrorCode.INVALID_FULFILLMENT_MODE);
        }
        String normalized = raw.strip();
        for (FulfillmentMode value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(CommonErrorCode.INVALID_FULFILLMENT_MODE);
    }

    public static FulfillmentMode fromNullable(String raw) {
        return raw == null || raw.isBlank() ? null : parse(raw);
    }
}
