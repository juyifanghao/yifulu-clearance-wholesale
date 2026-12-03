package com.yifulu.market.domain.operations.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;
import java.util.Locale;

/** 财务资金流水对账明细行类型：历史汇总行（SUMMARY）、实收流水（PAYMENT）、退款流水（REFUND）。 */
public enum StatementEntryType implements CodedEnum {
    SUMMARY, PAYMENT, REFUND;

    @Override
    public ErrorCode invalidError() {
        return OperationsErrorCode.INVALID_STATEMENT_ENTRY_TYPE;
    }

    public static StatementEntryType parseOrDefaultSummary(String raw) {
        if (raw == null || raw.isBlank()) {
            return SUMMARY;
        }
        String normalized = raw.strip().toUpperCase(Locale.ROOT);
        for (StatementEntryType value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(OperationsErrorCode.INVALID_STATEMENT_ENTRY_TYPE);
    }

    public boolean isSummary() {
        return this == SUMMARY;
    }

    public boolean isPayment() {
        return this == PAYMENT;
    }

    public boolean isRefund() {
        return this == REFUND;
    }
}
