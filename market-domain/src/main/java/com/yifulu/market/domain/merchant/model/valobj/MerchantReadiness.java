package com.yifulu.market.domain.merchant.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;
import java.util.Optional;

/**
 * 商家经营就绪状态机：在准入生命周期（{@link MerchantState}）基础上叠加真实收款通道可用性与熔断门禁。
 */
public enum MerchantReadiness implements CodedEnum {
    APPLIED, REJECTED, APPROVED_PENDING_PAYEE, READY_FOR_TRADE, PAYEE_SUSPENDED, SUSPENDED;

    @Override
    public ErrorCode invalidError() {
        return MerchantErrorCode.INVALID_MERCHANT_READINESS;
    }

    public static MerchantReadiness parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(MerchantErrorCode.INVALID_MERCHANT_READINESS);
        }
        String normalized = raw.strip();
        for (MerchantReadiness value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(MerchantErrorCode.INVALID_MERCHANT_READINESS);
    }

    public static Optional<MerchantReadiness> tryParse(String raw) {
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        String normalized = raw.strip();
        for (MerchantReadiness value : values()) {
            if (value.name().equals(normalized)) {
                return Optional.of(value);
            }
        }
        return Optional.empty();
    }

    public boolean isReadyForTrade() {
        return this == READY_FOR_TRADE;
    }

    public boolean isPendingPayee() {
        return this == APPROVED_PENDING_PAYEE;
    }

    public boolean isPayeeSuspended() {
        return this == PAYEE_SUSPENDED;
    }
}
