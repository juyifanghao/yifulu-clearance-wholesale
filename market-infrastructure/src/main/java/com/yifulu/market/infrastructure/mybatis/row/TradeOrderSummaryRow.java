package com.yifulu.market.infrastructure.mybatis.row;

import java.time.LocalDateTime;

/** 交易订单列表/点查行对象（含加密收货字段，须经 FieldCryptoSupport 显式绑定主键解密）。 */
public record TradeOrderSummaryRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String state,
        String paymentState,
        long totalCents,
        String receiverEnc,
        String phoneEnc,
        String addressEnc,
        LocalDateTime createdAt) {}
