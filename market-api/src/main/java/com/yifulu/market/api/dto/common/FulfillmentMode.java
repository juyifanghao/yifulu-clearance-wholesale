package com.yifulu.market.api.dto.common;

import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;

public enum FulfillmentMode implements CodedEnum {
    COMPANY_WAREHOUSE, SUPPLIER_DROPSHIP;

    @Override
    public ErrorCode invalidError() {
        return CommonErrorCode.INVALID_FULFILLMENT_MODE;
    }
}
