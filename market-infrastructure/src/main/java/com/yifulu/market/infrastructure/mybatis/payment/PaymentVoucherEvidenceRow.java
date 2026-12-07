package com.yifulu.market.infrastructure.mybatis.payment;

/** 水单凭证附件关联子表（{@code payment_voucher_evidence}）受控 MyBatis 只读行记录。 */
public record PaymentVoucherEvidenceRow(
        String voucherId,
        int seqNo,
        String evidenceId) {}
