package com.yifulu.market.domain.invoice.model.valobj;

import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/**
 * 自营订单开票申请与红冲核销生命周期状态。
 * <ul>
 * <li>进行中状态：{@link #REQUESTED}、{@link #RED_FLUSH_REQUIRED}、{@link #RED_FLUSH_PENDING_VERIFICATION}</li>
 * <li>本轮已完结状态：{@link #ISSUED}、{@link #REJECTED}、{@link #RED_FLUSHED}（旧快照未核验全额红冲时仍由聚合拦截）</li>
 * </ul>
 */
public enum InvoiceRequestState implements CodedEnum {
    REQUESTED, ISSUED, REJECTED, RED_FLUSH_REQUIRED, RED_FLUSH_PENDING_VERIFICATION, RED_FLUSHED;

    @Override
    public ErrorCode invalidError() {
        return InvoiceErrorCode.INVALID_INVOICE_STATE;
    }

    public static InvoiceRequestState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(InvoiceErrorCode.INVALID_INVOICE_STATE);
        }
        String normalized = raw.strip();
        for (InvoiceRequestState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(InvoiceErrorCode.INVALID_INVOICE_STATE);
    }

    public boolean isRequested() {
        return this == REQUESTED;
    }

    public boolean isIssued() {
        return this == ISSUED;
    }

    public boolean isRejected() {
        return this == REJECTED;
    }

    public boolean isRedFlushRequired() {
        return this == RED_FLUSH_REQUIRED;
    }

    public boolean isRedFlushPendingVerification() {
        return this == RED_FLUSH_PENDING_VERIFICATION;
    }

    public boolean isRedFlushed() {
        return this == RED_FLUSHED;
    }

    /** 本轮开票/红冲是否已处于无待办收口态（不含旧快照补核判断）。 */
    public boolean isTerminal() {
        return this == ISSUED || this == REJECTED || this == RED_FLUSHED;
    }

    /** 是否已存在有效蓝字发票开具记录。 */
    public boolean hasIssuedBlueInvoice() {
        return this == ISSUED
                || this == RED_FLUSH_REQUIRED
                || this == RED_FLUSH_PENDING_VERIFICATION
                || this == RED_FLUSHED;
    }

    /** 是否处于红字冲销链路（待红冲、红冲待核或已红冲）。 */
    public boolean isRedFlushPhase() {
        return this == RED_FLUSH_REQUIRED
                || this == RED_FLUSH_PENDING_VERIFICATION
                || this == RED_FLUSHED;
    }

    /** 是否已登记红字发票号码及操作留痕。 */
    public boolean hasRedFlushDocument() {
        return this == RED_FLUSH_PENDING_VERIFICATION || this == RED_FLUSHED;
    }

    /** 订单发生退款时是否允许标记或追加待红冲原因。 */
    public boolean canRequireRedFlush() {
        return this == ISSUED || this == RED_FLUSH_REQUIRED;
    }
}
