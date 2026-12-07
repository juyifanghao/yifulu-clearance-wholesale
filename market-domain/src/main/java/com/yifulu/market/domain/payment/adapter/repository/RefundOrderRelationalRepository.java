package com.yifulu.market.domain.payment.adapter.repository;

import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * 退款单（{@link RefundOrder}）关系型仓储端口。
 *
 * <p>纯领域契约，零 Spring / MyBatis / SQL 依赖；实现层强制约束 {@code UNKNOWN} 状态禁止换号重退、
 * 已绑定 {@code wx_out_refund_no} 不可篡改、外部退款流水与商户退款单号全局唯一，以及覆盖索引 7 日汇总。
 */
public interface RefundOrderRelationalRepository {

    /** 按退款单主键查询完整聚合。 */
    Optional<RefundOrder> findById(String refundId);

    /** 按退款单主键执行 InnoDB 悲观行锁当前读（{@code FOR UPDATE}）。 */
    Optional<RefundOrder> findByIdForUpdate(String refundId);

    /** 按退款单主键与归属商家 ID 点查（防跨商家越权）。 */
    Optional<RefundOrder> findByIdAndMerchantId(String refundId, String merchantId);

    /** 按退款单主键与买方用户 ID 点查（防跨买家越权）。 */
    Optional<RefundOrder> findByIdAndOwnerId(String refundId, String ownerId);

    /** 按关联交易订单 ID 倒序查询全部退款单（命中 {@code ix_refund_order_order_id}）。 */
    List<RefundOrder> listByOrderId(String orderId);

    /** 按关联支付单 ID 与退款状态查询退款单列表（命中 {@code ix_refund_order_payment_state}）。 */
    List<RefundOrder> listByPaymentIdAndState(String paymentId, RefundOrderState state);

    /** 按微信外部商户退款单号经 {@code uk_refund_wx_out_refund_no} 精确点查。 */
    Optional<RefundOrder> findByWxOutRefundNo(String wxOutRefundNo);

    /** 按外部退款流水全局防重盲索引经 {@code uk_refund_provider_claim} 精确点查。 */
    Optional<RefundOrder> findByProviderClaim(String providerClaimBidx);

    /** 新增退款单（不绑定微信外部退款单号，若存在外部退款流水号则自动计算防重盲索引）。 */
    default void insert(RefundOrder refund) {
        insert(refund, null, null);
    }

    /** 新增退款单并可选绑定微信外部退款单号与显式外部退款防重盲索引。 */
    void insert(RefundOrder refund, String wxOutRefundNo, String providerClaimBidx);

    /** 基于显式预期版本执行乐观锁更新（保留已绑定的 {@code wx_out_refund_no}）。 */
    default void updateWithOptimisticLock(RefundOrder refund, long expectedVersion) {
        updateWithOptimisticLock(refund, expectedVersion, null, null);
    }

    /**
     * 基于显式预期版本执行乐观锁更新并可选首次绑定微信外部退款单号与外部退款防重盲索引。
     *
     * <p>强约束：{@code UNKNOWN} 状态下绝不允许换 {@code wx_out_refund_no} 或新绑外部退款单号，
     * 任意状态下均严禁篡改已绑定的 {@code wx_out_refund_no}。
     */
    void updateWithOptimisticLock(
            RefundOrder refund, long expectedVersion, String wxOutRefundNo, String providerClaimBidx);

    /** 商家视角按状态执行创建时间倒序游标分页（命中 {@code ix_refund_order_merchant_state_created}）。 */
    PaymentKeysetPage<RefundOrder> listByMerchantKeyset(
            String merchantId, RefundOrderState state, PaymentKeysetCursor cursor, int limit);

    /** 买家视角按状态执行创建时间倒序游标分页（命中 {@code ix_refund_order_owner_state_created}）。 */
    PaymentKeysetPage<RefundOrder> listByOwnerKeyset(
            String ownerId, RefundOrderState state, PaymentKeysetCursor cursor, int limit);

    /**
     * 按时间窗汇总已成功（{@code SUCCEEDED}）退款笔数与退款总额。
     *
     * <p>{@code merchantIdOrNull} 非空时走商家覆盖索引 {@code ix_refund_order_merchant_state_confirmed}，
     * 为空时走平台覆盖索引 {@code ix_refund_order_state_confirmed}，单条 SQL 零回表完成统计。
     */
    RefundWindowSummary summarizeSucceededRefundsByWindow(
            String merchantIdOrNull, Instant fromInclusive, Instant toExclusive);
}
