package com.yifulu.market.infrastructure.mybatis.operations.query;

/** 看板按北京时间日历日汇总支付订单数与成交额的结果行对象。 */
public record DailyPaidTotalRow(String paidDay, long paidOrders, long paidGmvCents) {}
