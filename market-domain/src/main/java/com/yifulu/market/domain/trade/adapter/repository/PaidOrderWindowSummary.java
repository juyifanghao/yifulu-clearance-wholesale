package com.yifulu.market.domain.trade.adapter.repository;

import com.yifulu.market.types.Checks;

/** 经营看板窗口内已支付订单汇总只读值对象（全整数分，零浮点）。 */
public record PaidOrderWindowSummary(long paidOrderCount, long paidGmvCents) {
    public PaidOrderWindowSummary {
        Checks.amount(paidOrderCount);
        Checks.amount(paidGmvCents);
    }

    /** 返回零值汇总。 */
    public static PaidOrderWindowSummary zero() {
        return new PaidOrderWindowSummary(0L, 0L);
    }
}
