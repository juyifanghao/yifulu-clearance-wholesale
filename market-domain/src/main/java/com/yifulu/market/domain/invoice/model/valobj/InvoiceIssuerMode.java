package com.yifulu.market.domain.invoice.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;

/**
 * 开票义务主体模式：严守“销售主体 = 收款主体 = 开票义务主体”。
 * <ul>
 *   <li>{@link #PLATFORM_SELF_OPERATED}：Mode-A 平台自营订单，由平台财务开具与核验红冲；</li>
 *   <li>{@link #MERCHANT_DIRECT}：Mode-C 独立收款入驻商家/工厂订单，由归属店铺授权成员自行开具与红冲。</li>
 * </ul>
 */
public enum InvoiceIssuerMode implements CodedEnum {
    PLATFORM_SELF_OPERATED, MERCHANT_DIRECT;

    @Override
    public ErrorCode invalidError() {
        return InvoiceErrorCode.INVALID_INVOICE_ISSUER_MODE;
    }

    public static InvoiceIssuerMode parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(InvoiceErrorCode.INVALID_INVOICE_ISSUER_MODE);
        }
        String normalized = raw.strip();
        for (InvoiceIssuerMode value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(InvoiceErrorCode.INVALID_INVOICE_ISSUER_MODE);
    }

    public boolean isPlatformSelfOperated() {
        return this == PLATFORM_SELF_OPERATED;
    }

    public boolean isMerchantDirect() {
        return this == MERCHANT_DIRECT;
    }
}
