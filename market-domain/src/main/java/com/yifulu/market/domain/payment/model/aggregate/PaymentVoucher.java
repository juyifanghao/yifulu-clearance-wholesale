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
        Instant submittedAt,
        String preVerifiedBy, Long preVerifiedAmountCents, Instant preVerifiedReceivedAt) implements Aggregate {
    public PaymentVoucher(String id, long version, String ownerId, String merchantId, String paymentId,
            List<String> evidenceIds,
            String payerNote, String state, String reviewedBy, String bankReference,
            Instant submittedAt) {
        this(id, version, ownerId, merchantId, paymentId, evidenceIds, payerNote, state, reviewedBy, bankReference,
                submittedAt, null, null, null);
    }
    public PaymentVoucher {
        evidenceIds = List.copyOf(evidenceIds);
        BusinessException.require(!evidenceIds.isEmpty() && evidenceIds.size() <= 5,
                SharedDomainErrorCode.EVIDENCE_REQUIRED);
        Checks.text(payerNote, "PAYER_NOTE", 500);
        state = PaymentVoucherState.parse(state).name();
        if (preVerifiedBy != null && preVerifiedBy.isBlank()) {
            preVerifiedBy = null;
        }
    }
    public PaymentVoucherState stateEnum() {
        return PaymentVoucherState.parse(state);
    }
    public boolean isSubmitted() {
        return stateEnum().isSubmitted();
    }
    public boolean isPreVerified() {
        return stateEnum().isPreVerified();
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
                nextState.name(), financeUser, normalizedRef, submittedAt,
                preVerifiedBy, preVerifiedAmountCents, preVerifiedReceivedAt);
    }
    public PaymentVoucher preVerify(String firstFinanceUser, String ref, long amountCents, Instant receivedAt) {
        BusinessException.require(!ownerId.equals(firstFinanceUser), CommonErrorCode.MAKER_CHECKER_REQUIRED);
        BusinessException.require(isSubmitted() || isClosed(), PaymentErrorCode.VOUCHER_ALREADY_REVIEWED);
        String normalizedRef = Checks.text(ref, "BANK_REFERENCE", 160);
        Checks.amount(amountCents);
        Checks.notNull(receivedAt, "RECEIVED_AT");
        return new PaymentVoucher(id, version + 1, ownerId, merchantId, paymentId, evidenceIds, payerNote,
                PaymentVoucherState.PRE_VERIFIED.name(), reviewedBy, normalizedRef, submittedAt,
                firstFinanceUser, amountCents, receivedAt);
    }
    public PaymentVoucher confirmPreVerified(String secondFinanceUser, String ref, long amountCents) {
        BusinessException.require(!ownerId.equals(secondFinanceUser)
                && preVerifiedBy != null && !preVerifiedBy.equals(secondFinanceUser),
                CommonErrorCode.MAKER_CHECKER_REQUIRED);
        BusinessException.require(isPreVerified(), PaymentErrorCode.VOUCHER_ALREADY_REVIEWED);
        String normalizedRef = Checks.text(ref, "BANK_REFERENCE", 160);
        BusinessException.require(preVerifiedAmountCents != null && preVerifiedAmountCents == amountCents
                && bankReference != null && bankReference.equalsIgnoreCase(normalizedRef),
                PaymentErrorCode.PAYMENT_FACT_MISMATCH);
        return new PaymentVoucher(id, version + 1, ownerId, merchantId, paymentId, evidenceIds, payerNote,
                PaymentVoucherState.VERIFIED.name(), secondFinanceUser, normalizedRef, submittedAt,
                preVerifiedBy, preVerifiedAmountCents, preVerifiedReceivedAt);
    }
    public PaymentVoucher close(String financeUser, String reasonRef) {
        BusinessException.require(!ownerId.equals(financeUser), CommonErrorCode.MAKER_CHECKER_REQUIRED);
        BusinessException.require(isSubmitted() || isPreVerified(), PaymentErrorCode.VOUCHER_ALREADY_REVIEWED);
        String normalizedRef = Checks.text(reasonRef, "BANK_REFERENCE", 160);
        return new PaymentVoucher(id, version + 1, ownerId, merchantId, paymentId, evidenceIds, payerNote,
                PaymentVoucherState.CLOSED.name(), financeUser, normalizedRef, submittedAt,
                preVerifiedBy, preVerifiedAmountCents, preVerifiedReceivedAt);
    }
}
