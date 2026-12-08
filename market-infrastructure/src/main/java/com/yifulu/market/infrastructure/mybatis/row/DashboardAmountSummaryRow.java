package com.yifulu.market.infrastructure.mybatis.row;

/** 7 日经营看板金额汇总行对象（全整数分）。 */
public record DashboardAmountSummaryRow(
        long recordCount,
        long totalAmountCents,
        long secondaryAmountCents) {}
