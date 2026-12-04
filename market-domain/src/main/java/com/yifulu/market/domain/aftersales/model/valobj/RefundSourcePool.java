package com.yifulu.market.domain.aftersales.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;

/** 售后退款资金/履约来源池：签收前（未发/在途） vs 签收后。 */
public enum RefundSourcePool implements CodedEnum {
    PRE_RECEIPT, POST_RECEIPT;

    @Override
    public ErrorCode invalidError() {
        return AfterSalesErrorCode.INVALID_REFUND_POOL;
    }

    /** 兼容可选入参：null 保持未指定，非空字符串必须精确匹配受控池编码。 */
    public static RefundSourcePool parseNullable(String raw) {
        if (raw == null) {
            return null;
        }
        for (RefundSourcePool value : values()) {
            if (value.name().equals(raw)) {
                return value;
            }
        }
        throw new BusinessException(AfterSalesErrorCode.INVALID_REFUND_POOL);
    }
}
