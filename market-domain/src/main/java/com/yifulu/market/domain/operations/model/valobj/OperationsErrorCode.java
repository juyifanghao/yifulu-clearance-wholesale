package com.yifulu.market.domain.operations.model.valobj;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 看货预约、凭证上传、财务对账与运营治理领域错误码。 */
public enum OperationsErrorCode implements ErrorCode {
    APPOINTMENT_ALREADY_REPLIED, FILE_SIZE_LIMIT, INVALID_APPOINTMENT_STATE, INVALID_APPOINTMENT_TIME, INVALID_ATTRIBUTION_EVIDENCE, INVALID_DASHBOARD_SCOPE, INVALID_DASHBOARD_WINDOW, INVALID_EVIDENCE_PURPOSE, INVALID_FILE_ENCODING, INVALID_RECONCILE_REQUEST, INVALID_RECONCILIATION_WINDOW, INVALID_STATEMENT_ENTRY_TYPE, INVALID_STATEMENT_ROW, STATEMENT_AMOUNT_INVALID, STATEMENT_CHANNEL_MISMATCH, STATEMENT_PAYEE_MISMATCH, STATEMENT_ROW_LIMIT, STATEMENT_ROW_OUT_OF_WINDOW, UNSUPPORTED_FILE_TYPE, WRONG_EVIDENCE_PURPOSE;

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    OperationsErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    OperationsErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    OperationsErrorCode(ErrorCategory category, boolean definiteRejection) {
        this.category = category;
        this.definiteRejection = definiteRejection;
    }

    @Override
    public String code() {
        return name();
    }

    @Override
    public ErrorCategory category() {
        return category;
    }

    @Override
    public boolean definiteRejection() {
        return definiteRejection;
    }
}
