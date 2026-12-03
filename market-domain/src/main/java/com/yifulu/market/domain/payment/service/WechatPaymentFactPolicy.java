package com.yifulu.market.domain.payment.service;

import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort.PaymentFact;
import static com.yifulu.market.types.BusinessException.require;

public final class WechatPaymentFactPolicy {
    private WechatPaymentFactPolicy() {
    }

    public static void requireMatchingOrder(PaymentOrder payment, PaymentFact fact, String expectedTradeNo) {
        require(payment.isWechat() && payment.merchantId().equals(fact.merchantId())
                && payment.payeeRef().equals(fact.payeeRef()) && expectedTradeNo.equals(fact.outTradeNo())
                && fact.tradeState() != null && !fact.tradeState().isBlank(), PaymentErrorCode.PAYMENT_FACT_MISMATCH);
        if ("SUCCESS".equals(fact.tradeState())) {
            require(payment.amountCents() == fact.totalCents() && "CNY".equals(fact.currency()),
                    PaymentErrorCode.PAYMENT_FACT_MISMATCH);
        } else {
            if (fact.totalCents() > 0)
                require(payment.amountCents() == fact.totalCents(), PaymentErrorCode.PAYMENT_FACT_MISMATCH);
            if (fact.currency() != null && !fact.currency().isBlank())
                require("CNY".equals(fact.currency()), PaymentErrorCode.PAYMENT_FACT_MISMATCH);
        }
    }
}
