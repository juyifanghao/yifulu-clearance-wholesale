package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;

/** 结算预览快照主表只读行模型（对应 checkout_quote）。 */
public record CheckoutQuoteRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String scene,
        String sellerType,
        long goodsCents,
        long freightCents,
        long totalCents,
        String deliveryMethod,
        String receiverEnc,
        String phoneEnc,
        String addressEnc,
        String pickupPointId,
        String pickupPointName,
        String pickupPointPhoneEnc,
        String pickupPointHours,
        String payeeRefEnc,
        LocalDateTime expiresAt,
        boolean fromCart,
        String consumedOrderId,
        LocalDateTime createdAt) {}
