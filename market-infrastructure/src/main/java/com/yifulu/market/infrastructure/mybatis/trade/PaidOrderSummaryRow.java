package com.yifulu.market.infrastructure.mybatis.trade;

/** 经营看板窗口内已支付订单覆盖索引汇总行模型。 */
public record PaidOrderSummaryRow(
        long paidOrderCount,
        long paidGmvCents) {}
