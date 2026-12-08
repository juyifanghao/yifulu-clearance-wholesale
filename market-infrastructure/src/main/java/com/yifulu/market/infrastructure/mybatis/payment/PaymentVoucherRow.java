package com.yifulu.market.infrastructure.mybatis.payment;

import java.time.LocalDateTime;

/** 对公银行转账水单表（{@code payment_voucher}）受控 MyBatis 只读行记录。 */
public record PaymentVoucherRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String paymentId,
        String payerNoteEnc,
        String state,
        String reviewedBy,
        String bankReferenceEnc,
        String bankReferenceBidx,
        LocalDateTime submittedAt) {}
