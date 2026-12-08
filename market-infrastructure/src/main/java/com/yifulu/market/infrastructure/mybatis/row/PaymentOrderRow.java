package com.yifulu.market.infrastructure.mybatis.row;

import java.time.LocalDateTime;

/** 支付单查询行对象。 */
public record PaymentOrderRow(
        String id,
        long version,
        String orderId,
        String merchantId,
        String channel,
        long amountCents,
        long refundedCents,
        String state,
        LocalDateTime paidAt) {}
