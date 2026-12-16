package com.yifulu.market.domain.payment.adapter.port;
import java.time.Instant;
import java.util.Map;
/** 微信接入端口。只有经过签名校验和账户匹配的事实能进入用例；密钥不进入领域对象。 */
public interface WechatPayPort {
    default boolean enabled() {
        return true;
    }
    default boolean payeeSuspended(String merchantId, String payeeRef) {
        return false;
    }
    boolean configured(String merchantId, String payeeRef);
    record PayRequest(String merchantId, String payeeRef, String outTradeNo, long amountCents, String openId,
            String description, Instant expiresAt) {}
    record NativePayRequest(String merchantId, String payeeRef, String outTradeNo, long amountCents,
            String description, Instant expiresAt) {}
    record Prepay(String timeStamp, String nonceStr, String packageValue, String signType, String paySign) {}
    record NativePrepay(String codeUrl, String outTradeNo) {
        public NativePrepay(String codeUrl) {
            this(codeUrl, null);
        }
    }
    record PaymentFact(String merchantId, String payeeRef, String outTradeNo, String transactionId, String payerOpenId,
            long totalCents, String currency, String tradeState, Instant paidAt) {}
    record RefundRequest(String merchantId, String payeeRef, String outTradeNo, String outRefundNo, long totalCents,
            long refundCents, String transactionId) {}
    record RefundFact(String merchantId, String payeeRef, String outTradeNo, String outRefundNo, String transactionId,
            String refundId, long totalCents, long refundCents, String currency, String status, Instant refundedAt) {
        public RefundFact(String merchantId, String payeeRef, String outTradeNo, String outRefundNo,
                String transactionId, String refundId, long totalCents, long refundCents, String currency,
                String status) {
            this(merchantId, payeeRef, outTradeNo, outRefundNo, transactionId, refundId, totalCents, refundCents,
                    currency, status, null);
        }
    }
    record Notification(String eventId, String eventType, PaymentFact payment, RefundFact refund) {}
    Prepay prepay(PayRequest request);
    default NativePrepay prepayNative(NativePayRequest request) {
        throw new UnsupportedOperationException("WeChat Native prepay is not supported by this WechatPayPort");
    }
    PaymentFact query(String merchantId, String payeeRef, String outTradeNo);
    void close(String merchantId, String payeeRef, String outTradeNo);
    RefundFact refund(RefundRequest request);
    RefundFact queryRefund(String merchantId, String payeeRef, String outRefundNo);
    Notification notification(String accountKey, Map<String, String> headers, String rawBody);
}
