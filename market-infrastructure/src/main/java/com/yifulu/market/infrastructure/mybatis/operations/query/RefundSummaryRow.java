package com.yifulu.market.infrastructure.mybatis.operations.query;

/** 看板成功退款总额与归属已付款订单退款额汇总结果行对象。 */
public record RefundSummaryRow(long totalRefundedCents, long acceptedRefundedCents) {}
