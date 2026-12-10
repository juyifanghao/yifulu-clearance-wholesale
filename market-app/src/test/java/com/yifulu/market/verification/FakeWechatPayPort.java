package com.yifulu.market.verification;

import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.types.BusinessException;
import java.util.Map;

/**
 * 可控微信支付端口测试替身，供单测驱动查询、关单、退款与异常分支。
 */
public class FakeWechatPayPort implements WechatPayPort {
    public PaymentFact fact;
    public RefundFact refund;
    public boolean unknown;

    @Override
    public boolean configured(String merchantId, String payeeRef) {
        return true;
    }

    @Override
    public Prepay prepay(PayRequest r) {
        if (unknown) {
            throw new BusinessException("WECHAT_RESULT_UNKNOWN");
        }
        return new Prepay("1", "nonce", "prepay_id=test", "RSA", "test-not-real");
    }

    @Override
    public PaymentFact query(String merchantId, String payeeRef, String outTradeNo) {
        return fact;
    }

    @Override
    public void close(String merchantId, String payeeRef, String outTradeNo) {
        fact = new PaymentFact(merchantId, payeeRef, outTradeNo, null, null, fact.totalCents(), "CNY", "CLOSED", null);
    }

    @Override
    public RefundFact refund(RefundRequest r) {
        return refund == null
                ? new RefundFact(r.merchantId(), r.payeeRef(), r.outTradeNo(), r.outRefundNo(), r.transactionId(),
                        "wx-ref", r.totalCents(), r.refundCents(), "CNY", "PROCESSING")
                : refund;
    }

    @Override
    public RefundFact queryRefund(String merchantId, String payeeRef, String outRefundNo) {
        return refund;
    }

    @Override
    public Notification notification(String accountKey, Map<String, String> headers, String body) {
        return new Notification("event", refund == null ? "TRANSACTION.SUCCESS" : "REFUND.SUCCESS",
                refund == null ? fact : null, refund);
    }
}
