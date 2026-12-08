package com.yifulu.market.infrastructure.mybatis.payment;

/** 支付单 7 日时间窗覆盖索引汇总只读行记录（使用包装类型杜绝空拆箱 NPE）。 */
public record PaymentWindowSummaryRow(
        Long recordCount,
        Long totalAmountCents,
        Long totalRefundedCents) {}
