package com.yifulu.market.infrastructure.mybatis.payment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/**
 * 退款单表（{@code refund_order}）受控原生 MyBatis Mapper。
 */
public interface RefundOrderMapper {

    /** 按退款单主键点查（命中 PRIMARY）。 */
    RefundOrderRow selectById(@Param("id") String id);

    /** 按退款单主键执行悲观行锁当前读（命中 PRIMARY）。 */
    RefundOrderRow selectByIdForUpdate(@Param("id") String id);

    /** 按退款单主键与归属商家 ID 点查（命中 PRIMARY，防跨商家越权）。 */
    RefundOrderRow selectByIdAndMerchantId(
            @Param("id") String id, @Param("merchantId") String merchantId);

    /** 按退款单主键与买方用户 ID 点查（命中 PRIMARY，防跨买家越权）。 */
    RefundOrderRow selectByIdAndOwnerId(
            @Param("id") String id, @Param("ownerId") String ownerId);

    /** 按关联交易订单 ID 倒序查询全部退款单（命中 ix_refund_order_order_id）。 */
    List<RefundOrderRow> selectByOrderId(@Param("orderId") String orderId);

    /** 按关联支付单 ID 与退款状态查询退款单（命中 ix_refund_order_payment_state）。 */
    List<RefundOrderRow> selectByPaymentIdAndState(
            @Param("paymentId") String paymentId, @Param("state") String state);

    /** 按微信外部商户退款单号精确点查（命中 uk_refund_wx_out_refund_no）。 */
    RefundOrderRow selectByWxOutRefundNo(@Param("wxOutRefundNo") String wxOutRefundNo);

    /** 按微信外部商户退款单号点查退款单主键（覆盖命中 uk_refund_wx_out_refund_no）。 */
    String selectIdByWxOutRefundNo(@Param("wxOutRefundNo") String wxOutRefundNo);

    /** 按外部退款流水全局防重摘要精确点查（命中 uk_refund_provider_claim）。 */
    RefundOrderRow selectByProviderClaimKey(@Param("providerClaimKey") String providerClaimKey);

    /** 按外部退款流水全局防重摘要点查退款单主键（覆盖命中 uk_refund_provider_claim）。 */
    String selectIdByProviderClaimKey(@Param("providerClaimKey") String providerClaimKey);

    /** 商家视角按状态分页首页（命中 ix_refund_order_merchant_state_created）。 */
    List<RefundOrderRow> selectByMerchantFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角按状态游标翻页（命中 ix_refund_order_merchant_state_created）。 */
    List<RefundOrderRow> selectByMerchantAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角按状态分页首页（命中 ix_refund_order_owner_state_created）。 */
    List<RefundOrderRow> selectByOwnerFirstPage(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 买家视角按状态游标翻页（命中 ix_refund_order_owner_state_created）。 */
    List<RefundOrderRow> selectByOwnerAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家 7 日成功退款看板聚合（命中覆盖索引 ix_refund_order_merchant_state_confirmed，零回表）。 */
    RefundWindowSummaryRow summarizeMerchantSucceededByWindow(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("fromInclusive") LocalDateTime fromInclusive,
            @Param("toExclusive") LocalDateTime toExclusive);

    /** 平台 7 日成功退款看板聚合（命中覆盖索引 ix_refund_order_state_confirmed，零回表）。 */
    RefundWindowSummaryRow summarizePlatformSucceededByWindow(
            @Param("state") String state,
            @Param("fromInclusive") LocalDateTime fromInclusive,
            @Param("toExclusive") LocalDateTime toExclusive);

    /** P1-5：仅按退款状态联合支付渠道索引直查待补偿退款单主键（限定 WECHAT 渠道；驱动表 r 覆盖命中 ix_refund_order_state_id_payment）。 */
    List<String> selectIdsByPaymentChannelAndState(
            @Param("channel") String channel,
            @Param("state") String state,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** P1-5：单条原生 SQL JOIN COUNT(*) 统计指定渠道与状态的退款单数量（彻底消除 countAbnormal() N+1）。 */
    int countByPaymentChannelAndState(
            @Param("channel") String channel,
            @Param("state") String state);

    /** 写入新退款单记录。 */
    int insertRefundOrder(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("orderId") String orderId,
            @Param("paymentId") String paymentId,
            @Param("afterSalesId") String afterSalesId,
            @Param("amountCents") long amountCents,
            @Param("state") String state,
            @Param("providerRefundNo") String providerRefundNo,
            @Param("providerClaimKey") String providerClaimKey,
            @Param("wxOutRefundNo") String wxOutRefundNo,
            @Param("confirmedAt") LocalDateTime confirmedAt,
            @Param("requestedBy") String requestedBy,
            @Param("authorizedBy") String authorizedBy,
            @Param("authorizedAt") LocalDateTime authorizedAt,
            @Param("providerRefundedAt") LocalDateTime providerRefundedAt,
            @Param("settlementChannel") String settlementChannel,
            @Param("providerStatus") String providerStatus);

    /** 基于显式预期版本执行退款单乐观锁更新（不改写 wx_out_refund_no，命中 PRIMARY）。 */
    int updateRefundOrderOptimistic(
            @Param("id") String id,
            @Param("state") String state,
            @Param("providerRefundNo") String providerRefundNo,
            @Param("providerClaimKey") String providerClaimKey,
            @Param("confirmedAt") LocalDateTime confirmedAt,
            @Param("authorizedBy") String authorizedBy,
            @Param("authorizedAt") LocalDateTime authorizedAt,
            @Param("providerRefundedAt") LocalDateTime providerRefundedAt,
            @Param("settlementChannel") String settlementChannel,
            @Param("providerStatus") String providerStatus,
            @Param("expectedVersion") long expectedVersion);

    /**
     * 基于显式预期版本执行退款单乐观锁更新并首次绑定 wx_out_refund_no（命中 PRIMARY）。
     */
    int updateRefundOrderOptimisticWithWxOutRefundNo(
            @Param("id") String id,
            @Param("state") String state,
            @Param("providerRefundNo") String providerRefundNo,
            @Param("providerClaimKey") String providerClaimKey,
            @Param("wxOutRefundNo") String wxOutRefundNo,
            @Param("confirmedAt") LocalDateTime confirmedAt,
            @Param("authorizedBy") String authorizedBy,
            @Param("authorizedAt") LocalDateTime authorizedAt,
            @Param("providerRefundedAt") LocalDateTime providerRefundedAt,
            @Param("settlementChannel") String settlementChannel,
            @Param("providerStatus") String providerStatus,
            @Param("expectedVersion") long expectedVersion);
}
