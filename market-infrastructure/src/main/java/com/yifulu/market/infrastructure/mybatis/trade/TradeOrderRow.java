package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;

/** 交易订单主表只读行模型（对应 trade_order；仅收货手机号加密 phone_enc + phone_bidx）。 */
public record TradeOrderRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String scene,
        String sellerType,
        long goodsCents,
        long freightCents,
        long totalCents,
        long freightHeldCents,
        long freightPaidCents,
        String deliveryMethod,
        String receiver,
        String phoneEnc,
        String phoneBidx,
        String address,
        String pickupPointId,
        String pickupPointName,
        String pickupPointPhone,
        String pickupPointHours,
        String payeeRef,
        String state,
        String paymentState,
        LocalDateTime paidAt,
        LocalDateTime createdAt,
        LocalDateTime expiresAt,
        LocalDateTime updatedAt,
        String freightMode,
        String freightSettlement,
        String freightNote,
        String purchasePurpose,
        String disclosureAckDigest,
        LocalDateTime disclosureAckAt) {}
