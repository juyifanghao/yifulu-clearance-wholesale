package com.yifulu.market.domain.payment.model.aggregate;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
/** 文件引用与银行到账事实分离。图片提交只能产生 SUBMITTED 状态。 */
@AggregateCode("PaymentVoucher")
public record PaymentVoucher(String id, long version, String ownerId, String merchantId, String paymentId,
        List<String> evidenceIds,
        String payerNote, String state, String reviewedBy, String bankReference,
        Instant submittedAt) implements Aggregate {
    public PaymentVoucher {
        evidenceIds = List.copyOf(evidenceIds);
        BusinessException.require(!evidenceIds.isEmpty() && evidenceIds.size() <= 5, "EVIDENCE_REQUIRED");
        Checks.text(payerNote, "PAYER_NOTE", 500);
    }
    public PaymentVoucher review(String financeUser, String ref, boolean approved) {
        BusinessException.require(!ownerId.equals(financeUser), "MAKER_CHECKER_REQUIRED");
        BusinessException.require(
                state.equals("SUBMITTED") || (approved && state.equals("CLOSED")), "VOUCHER_ALREADY_REVIEWED");
        String normalizedRef = Checks.text(ref, "BANK_REFERENCE", 160);
        return new PaymentVoucher(id, version + 1, ownerId, merchantId, paymentId, evidenceIds, payerNote,
                approved ? "VERIFIED" : "REJECTED", financeUser, normalizedRef, submittedAt);
    }
    public PaymentVoucher close(String financeUser, String reasonRef) {
        BusinessException.require(!ownerId.equals(financeUser), "MAKER_CHECKER_REQUIRED");
        BusinessException.require(state.equals("SUBMITTED"), "VOUCHER_ALREADY_REVIEWED");
        String normalizedRef = Checks.text(reasonRef, "BANK_REFERENCE", 160);
        return new PaymentVoucher(id, version + 1, ownerId, merchantId, paymentId, evidenceIds, payerNote, "CLOSED",
                financeUser, normalizedRef, submittedAt);
    }
}
