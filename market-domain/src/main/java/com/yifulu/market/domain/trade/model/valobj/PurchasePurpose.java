package com.yifulu.market.domain.trade.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;

/** 统一账号多场景购买用途声明（个人自用 / 个体门店进货 / 企业采购）。 */
public enum PurchasePurpose implements CodedEnum {
    PERSONAL_USE, STORE_RESTOCK, ENTERPRISE_PROCUREMENT;

    @Override
    public ErrorCode invalidError() {
        return TradeErrorCode.INVALID_PURCHASE_PURPOSE;
    }

    public static PurchasePurpose parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(TradeErrorCode.INVALID_PURCHASE_PURPOSE);
        }
        String normalized = raw.strip();
        for (PurchasePurpose value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(TradeErrorCode.INVALID_PURCHASE_PURPOSE);
    }

    public static PurchasePurpose fromNullable(String raw) {
        if (raw == null || raw.isBlank()) {
            return ENTERPRISE_PROCUREMENT;
        }
        return parse(raw);
    }
}
