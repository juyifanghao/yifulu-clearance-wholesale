package com.yifulu.market.cases;

import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.shared.Repository;
import java.util.*;
import java.util.function.BiConsumer;
import java.util.function.Consumer;

final class WechatCompensationJob {
    private final CaseSupport support;
    private final WechatPayPort port;
    private final Consumer<PaymentOrder> reconcilePayment;
    private final BiConsumer<RefundOrder, PaymentOrder> reconcileRefund;

    WechatCompensationJob(CaseSupport support, WechatPayPort port, Consumer<PaymentOrder> reconcilePayment,
            BiConsumer<RefundOrder, PaymentOrder> reconcileRefund) {
        this.support = support;
        this.port = port;
        this.reconcilePayment = reconcilePayment;
        this.reconcileRefund = reconcileRefund;
    }
    private String paymentCursor;
    private final Map<String, String> refundCursors = new HashMap<>();
    /** 持久化意图扫描，可被多实例重复执行；外部原单号幂等、本地事务/CAS去重。只扫描已获财务授权(EXECUTING/UNKNOWN)的微信退款，绝不绕过审批触发 REQUESTED 退款。 */
    synchronized Map<String, Integer> sweep() {
        int checked = 0, failures = 0;
        var payments = support.uow.readOnly(
                tx -> tx.query(PaymentOrder.class, new Repository.Query(null, null, "PENDING", paymentCursor, 20)));
        paymentCursor = payments.size() == 20 ? payments.get(payments.size() - 1).id() : null;
        for (var payment : payments)
            if (payment.channel().equals("WECHAT") && port.configured(payment.merchantId(), payment.payeeRef())) {
                try {
                    reconcilePayment.accept(payment);
                    checked++;
                } catch (RuntimeException e) {
                    failures++;
                }
            }
        for (String state : List.of("EXECUTING", "UNKNOWN")) {
            var refunds = support.uow.readOnly(tx -> tx.query(RefundOrder.class,
                    new Repository.Query(null, null, state, refundCursors.get(state), 20)));
            refundCursors.put(state, refunds.size() == 20 ? refunds.get(refunds.size() - 1).id() : null);
            for (var refund : refunds) {
                var payment = support.uow.readOnly(tx -> tx.get(PaymentOrder.class, refund.paymentId()));
                if (!payment.channel().equals("WECHAT") || !port.configured(payment.merchantId(), payment.payeeRef()))
                    continue;
                try {
                    reconcileRefund.accept(refund, payment);
                    checked++;
                } catch (RuntimeException e) {
                    failures++;
                }
            }
        }
        int abnormalRefunds = support.uow.readOnly(tx -> tx
                .query(RefundOrder.class, new Repository.Query(null, null, "ABNORMAL", null, 20))
                .stream()
                .filter(ab -> tx.find(PaymentOrder.class, ab.paymentId())
                        .map(payment -> payment.channel().equals("WECHAT"))
                        .orElse(false))
                .mapToInt(ab -> 1)
                .sum());
        if (abnormalRefunds > 0)
            support.log.warn("wechat.refund.abnormal_pending", Map.of("abnormalRefunds", abnormalRefunds));
        return Map.of("checked", checked, "failures", failures, "abnormalRefunds", abnormalRefunds);
    }
}
