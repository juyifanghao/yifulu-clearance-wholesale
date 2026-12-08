package com.yifulu.market.domain.payment.adapter.repository;

/**
 * 资金看板已成功支付时间窗汇总只读值对象（全整数分，严禁浮点）。
 *
 * <p>直接对应 {@code payment_order} 覆盖索引聚合结果，包含支付成功笔数、实收总额与累计已退总额。
 */
public record PaymentWindowSummary(
        long paymentCount,
        long totalPaidAmountCents,
        long totalRefundedAmountCents) {
    public PaymentWindowSummary {
        if (paymentCount < 0 || totalPaidAmountCents < 0 || totalRefundedAmountCents < 0) {
            throw new IllegalArgumentException("支付时间窗汇总笔数与金额不能为负数");
        }
        if (totalRefundedAmountCents > totalPaidAmountCents) {
            throw new IllegalArgumentException("支付时间窗汇总中累计退款总额不能超过实收总额");
        }
    }

    /** 返回零值汇总。 */
    public static PaymentWindowSummary zero() {
        return new PaymentWindowSummary(0L, 0L, 0L);
    }
}
