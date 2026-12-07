package com.yifulu.market.domain.payment.adapter.repository;

/**
 * 资金看板已成功退款时间窗汇总只读值对象（全整数分，严禁浮点）。
 *
 * <p>直接对应 {@code refund_order} 覆盖索引聚合结果，包含退款成功笔数与累计退款总额。
 */
public record RefundWindowSummary(long refundCount, long totalRefundedAmountCents) {
    public RefundWindowSummary {
        if (refundCount < 0 || totalRefundedAmountCents < 0) {
            throw new IllegalArgumentException("退款时间窗汇总笔数与金额不能为负数");
        }
    }

    /** 返回零值汇总。 */
    public static RefundWindowSummary zero() {
        return new RefundWindowSummary(0L, 0L);
    }
}
