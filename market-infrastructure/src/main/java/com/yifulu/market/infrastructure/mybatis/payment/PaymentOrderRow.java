package com.yifulu.market.infrastructure.mybatis.payment;

import java.time.LocalDateTime;

/** 支付单表（{@code payment_order}）受控 MyBatis 只读行记录。 */
public record PaymentOrderRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String orderId,
        String channel,
        String payeeRef,
        long amountCents,
        long refundedCents,
        String state,
        String providerTradeNo,
        String providerClaimKey,
        String wxOutTradeNo,
        LocalDateTime paidAt,
        LocalDateTime voucherDeadlineAt,
        LocalDateTime verificationDeadlineAt,
        LocalDateTime prepayRequestedAt,
        String payerOpenId,
        LocalDateTime createdAt,
        String claimMakerBy,
        String claimMakerRef,
        LocalDateTime claimMakerReceivedAt) {}
