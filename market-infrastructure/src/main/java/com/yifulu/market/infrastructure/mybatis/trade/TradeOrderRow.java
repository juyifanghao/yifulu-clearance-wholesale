package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;

/** 交易订单主表只读行模型（对应 trade_order）。 */
public record TradeOrderRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String scene,
        String sellerType,
        String sourceQuoteId,
        long goodsCents,
        long freightCents,
        long totalCents,
        long freightHeldCents,
        long freightPaidCents,
        String deliveryMethod,
        String receiverEnc,
        String phoneEnc,
        String phoneBidx,
        String addressEnc,
        String pickupPointId,
        String pickupPointName,
        String pickupPointPhoneEnc,
        String pickupPointHours,
        String payeeRefEnc,
        String state,
        String paymentState,
        LocalDateTime paidAt,
        LocalDateTime createdAt,
        LocalDateTime expiresAt,
        LocalDateTime updatedAt) {}
