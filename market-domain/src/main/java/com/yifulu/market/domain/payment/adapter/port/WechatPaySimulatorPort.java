package com.yifulu.market.domain.payment.adapter.port;
/**
 * 仅演示：模拟微信支付渠道端口。只在 LIVE_MODE=false 且显式开启时装配，永远不是实付证据。
 * 模拟器只改变渠道侧状态；本地订单仍须经 WechatPaymentCases 查单与事实校验后提交本地事务。
 */
public interface WechatPaySimulatorPort extends WechatPayPort {
    /** 模拟渠道侧结果：SUCCESS | CLOSED | FAIL | PAYERROR（须先 prepay）。 */
    void simulatePayment(String merchantId, String payeeRef, String outTradeNo, String outcome);
    /** 订单尚未 prepay 即进入关单时，在模拟渠道侧封存为 CLOSED，防止后续并发 prepay。 */
    void sealUncreatedClosed(String merchantId, String payeeRef, String outTradeNo, long amountCents);
}
