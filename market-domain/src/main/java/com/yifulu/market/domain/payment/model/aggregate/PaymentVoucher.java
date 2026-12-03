package com.yifulu.market.domain.payment.model.aggregate;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentVoucherState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.List;
import java.time.Instant;
/** 文件引用与银行到账事实分离。图片提交只能产生 SUBMITTED 状态。 */
@AggregateCode("PaymentVoucher")
public record PaymentVoucher(String id, long version, String ownerId, String merchantId, String paymentId,
        List<String> evidenceIds,
        String payerNote, String state, String reviewedBy, String bankReference,
        Instant submittedAt) implements Aggregate {
    public PaymentVoucher {
        evidenceIds = List.copyOf(evidenceIds);
        BusinessException.require(!evidenceIds.isEmpty() && evidenceIds.size() <= 5,
                SharedDomainErrorCode.EVIDENCE_REQUIRED);
        Checks.text(payerNote, "PAYER_NOTE", 500);
        state = PaymentVoucherState.parse(state).name();
    }
    public PaymentVoucherState stateEnum() {
        return PaymentVoucherState.parse(state);
    }
    public boolean isSubmitted() {
        return stateEnum().isSubmitted();
    }
    public boolean isVerified() {
        return stateEnum().isVerified();
    }
    public boolean isRejected() {
        return stateEnum().isRejected();
    }
    public boolean isClosed() {
        return stateEnum().isClosed();
    }
    public PaymentVoucher review(String financeUser, String ref, boolean approved) {
        BusinessException.require(!ownerId.equals(financeUser), CommonErrorCode.MAKER_CHECKER_REQUIRED);
        BusinessException.require(stateEnum().canReview(approved), PaymentErrorCode.VOUCHER_ALREADY_REVIEWED);
        String normalizedRef = Checks.text(ref, "BANK_REFERENCE", 160);
        PaymentVoucherState nextState = approved ? PaymentVoucherState.VERIFIED : PaymentVoucherState.REJECTED;
        return new PaymentVoucher(id, version + 1, ownerId, merchantId, paymentId, evidenceIds, payerNote,
                nextState.name(), financeUser, normalizedRef, submittedAt);
    }
    public PaymentVoucher close(String financeUser, String reasonRef) {
        BusinessException.require(!ownerId.equals(financeUser), CommonErrorCode.MAKER_CHECKER_REQUIRED);
        BusinessException.require(isSubmitted(), PaymentErrorCode.VOUCHER_ALREADY_REVIEWED);
        String normalizedRef = Checks.text(reasonRef, "BANK_REFERENCE", 160);
        return new PaymentVoucher(id, version + 1, ownerId, merchantId, paymentId, evidenceIds, payerNote,
                PaymentVoucherState.CLOSED.name(), financeUser, normalizedRef, submittedAt);
    }
}
