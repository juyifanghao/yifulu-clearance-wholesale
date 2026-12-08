package com.yifulu.market.domain.payment.adapter.repository;

import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import java.time.Instant;
import java.util.Optional;

/**
 * 支付单（{@link PaymentOrder}）关系型仓储端口。
 *
 * <p>纯领域契约，零 Spring / MyBatis / SQL 依赖；实现层负责字段级 AAD 加解密、
 * 外部流水号与微信商户单号唯一防重、悲观行锁保护并发支付确认与退款累扣，以及覆盖索引看板汇总。
 */
public interface PaymentOrderRelationalRepository {

    /** 按支付单主键查询完整聚合。 */
    Optional<PaymentOrder> findById(String paymentId);

    /** 按支付单主键执行 InnoDB 悲观行锁当前读（{@code FOR UPDATE}），保护并发确认与退款累扣防超退。 */
    Optional<PaymentOrder> findByIdForUpdate(String paymentId);

    /** 按支付单主键与归属商家 ID 点查（防混淆代理人跨商家越权）。 */
    Optional<PaymentOrder> findByIdAndMerchantId(String paymentId, String merchantId);

    /** 按支付单主键与买方用户 ID 点查（防混淆代理人跨买家越权）。 */
    Optional<PaymentOrder> findByIdAndOwnerId(String paymentId, String ownerId);

    /** 按关联交易订单 ID 精准点查最新支付单（命中 {@code ix_payment_order_order_id}）。 */
    Optional<PaymentOrder> findByOrderId(String orderId);

    /** 按支付渠道、规范化收款主体与外部交易流水号经 {@code uk_payment_provider_claim} 精确查重。 */
    Optional<PaymentOrder> findByProviderClaim(
            PaymentChannel channel, String normalizedPayeeRef, String providerTradeNo);

    /** 按微信外部商户单号经 {@code uk_payment_wx_out_trade_no} 精确点查。 */
    Optional<PaymentOrder> findByWxOutTradeNo(String wxOutTradeNo);

    /** 新增支付单（不绑定微信外部商户单号）。 */
    default void insert(PaymentOrder payment) {
        insert(payment, null);
    }

    /** 新增支付单并可选绑定微信外部商户单号，唯一键冲突映射为受控业务错误码。 */
    void insert(PaymentOrder payment, String wxOutTradeNo);

    /** 基于显式预期版本执行乐观锁更新（保留已绑定的 {@code wx_out_trade_no}），版本不匹配抛 {@code VERSION_CONFLICT}。 */
    default void updateWithOptimisticLock(PaymentOrder payment, long expectedVersion) {
        updateWithOptimisticLock(payment, expectedVersion, null);
    }

    /** 基于显式预期版本执行乐观锁更新并可选首次绑定微信外部商户单号（已绑定单号禁止篡改）。 */
    void updateWithOptimisticLock(PaymentOrder payment, long expectedVersion, String wxOutTradeNo);

    /** 商家视角按状态执行时间与主键倒序游标分页（命中 {@code ix_payment_order_merchant_state_created}）。 */
    PaymentKeysetPage<PaymentOrder> listByMerchantKeyset(
            String merchantId, PaymentOrderState state, PaymentKeysetCursor cursor, int limit);

    /** 买家视角按状态执行时间与主键倒序游标分页（命中 {@code ix_payment_order_owner_state_created}）。 */
    PaymentKeysetPage<PaymentOrder> listByOwnerKeyset(
            String ownerId, PaymentOrderState state, PaymentKeysetCursor cursor, int limit);

    /**
     * 按时间窗汇总已成功（{@code SUCCEEDED}）支付笔数、实收总额与累计已退总额。
     *
     * <p>{@code merchantIdOrNull} 非空时走商家覆盖索引 {@code ix_payment_order_merchant_state_paid}，
     * 为空时走平台覆盖索引 {@code ix_payment_order_state_paid}，单条 SQL 完成零回表统计。
     */
    PaymentWindowSummary summarizeSucceededPaymentsByWindow(
            String merchantIdOrNull, Instant fromInclusive, Instant toExclusive);
}
