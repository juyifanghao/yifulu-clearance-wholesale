package com.yifulu.market.infrastructure.mybatis.payment;

import java.time.LocalDateTime;

/** 退款单表（{@code refund_order}）受控 MyBatis 只读行记录。 */
public record RefundOrderRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String orderId,
        String paymentId,
        String afterSalesId,
        long amountCents,
        String state,
        String providerRefundNo,
        String providerClaimBidx,
        String wxOutRefundNo,
        LocalDateTime confirmedAt,
        String requestedBy,
        String authorizedBy,
        LocalDateTime authorizedAt,
        LocalDateTime providerRefundedAt,
        String settlementChannel,
        String providerStatus,
        LocalDateTime createdAt) {}
