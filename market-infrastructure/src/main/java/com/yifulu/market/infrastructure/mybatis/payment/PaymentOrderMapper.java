package com.yifulu.market.infrastructure.mybatis.payment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/**
 * 支付单表（{@code payment_order}）受控原生 MyBatis Mapper。
 */
public interface PaymentOrderMapper {

    /** 按支付单主键点查（命中 PRIMARY）。 */
    PaymentOrderRow selectById(@Param("id") String id);

    /** 按支付单主键执行 InnoDB 悲观行锁当前读（命中 PRIMARY）。 */
    PaymentOrderRow selectByIdForUpdate(@Param("id") String id);

    /** 按主键与商家 ID 点查（命中 PRIMARY，防跨商家越权）。 */
    PaymentOrderRow selectByIdAndMerchantId(
            @Param("id") String id, @Param("merchantId") String merchantId);

    /** 按主键与买方用户 ID 点查（命中 PRIMARY，防跨买家越权）。 */
    PaymentOrderRow selectByIdAndOwnerId(
            @Param("id") String id, @Param("ownerId") String ownerId);

    /** 按关联交易订单 ID 精准点查最新支付单（命中 ix_payment_order_order_id）。 */
    PaymentOrderRow selectByOrderId(@Param("orderId") String orderId);

    /** 按外部流水全局防重摘要精确点查（命中 uk_payment_provider_claim）。 */
    PaymentOrderRow selectByProviderClaimKey(@Param("providerClaimKey") String providerClaimKey);

    /** 按外部流水全局防重摘要点查支付单主键（覆盖命中 uk_payment_provider_claim）。 */
    String selectIdByProviderClaimKey(@Param("providerClaimKey") String providerClaimKey);

    /** 按微信外部商户单号精确点查（命中 uk_payment_wx_out_trade_no）。 */
    PaymentOrderRow selectByWxOutTradeNo(@Param("wxOutTradeNo") String wxOutTradeNo);

    /** 按微信外部商户单号点查支付单主键（覆盖命中 uk_payment_wx_out_trade_no）。 */
    String selectIdByWxOutTradeNo(@Param("wxOutTradeNo") String wxOutTradeNo);

    /** 商家视角按状态分页首页（命中 ix_payment_order_merchant_state_created）。 */
    List<PaymentOrderRow> selectByMerchantFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角按状态游标翻页（命中 ix_payment_order_merchant_state_created）。 */
    List<PaymentOrderRow> selectByMerchantAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角按状态分页首页（命中 ix_payment_order_owner_state_created）。 */
    List<PaymentOrderRow> selectByOwnerFirstPage(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 买家视角按状态游标翻页（命中 ix_payment_order_owner_state_created）。 */
    List<PaymentOrderRow> selectByOwnerAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家 7 日成功支付看板聚合（命中覆盖索引 ix_payment_order_merchant_state_paid，零回表）。 */
    PaymentWindowSummaryRow summarizeMerchantSucceededByWindow(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("fromInclusive") LocalDateTime fromInclusive,
            @Param("toExclusive") LocalDateTime toExclusive);

    /** 平台 7 日成功支付看板聚合（命中覆盖索引 ix_payment_order_state_paid，零回表）。 */
    PaymentWindowSummaryRow summarizePlatformSucceededByWindow(
            @Param("state") String state,
            @Param("fromInclusive") LocalDateTime fromInclusive,
            @Param("toExclusive") LocalDateTime toExclusive);

    /** P1-5：仅按支付渠道与状态复合索引直查待补偿支付单主键（严禁扫描银行转账单；覆盖命中 ix_payment_order_channel_state_id）。 */
    List<String> selectIdsByChannelAndState(
            @Param("channel") String channel,
            @Param("state") String state,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 写入新支付单记录。 */
    int insertPaymentOrder(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("orderId") String orderId,
            @Param("channel") String channel,
            @Param("payeeRef") String payeeRef,
            @Param("amountCents") long amountCents,
            @Param("refundedCents") long refundedCents,
            @Param("state") String state,
            @Param("providerTradeNo") String providerTradeNo,
            @Param("providerClaimKey") String providerClaimKey,
            @Param("wxOutTradeNo") String wxOutTradeNo,
            @Param("paidAt") LocalDateTime paidAt,
            @Param("voucherDeadlineAt") LocalDateTime voucherDeadlineAt,
            @Param("verificationDeadlineAt") LocalDateTime verificationDeadlineAt,
            @Param("prepayRequestedAt") LocalDateTime prepayRequestedAt,
            @Param("payerOpenId") String payerOpenId,
            @Param("claimMakerBy") String claimMakerBy,
            @Param("claimMakerRef") String claimMakerRef,
            @Param("claimMakerReceivedAt") LocalDateTime claimMakerReceivedAt);

    /** 基于显式版本号执行支付单乐观锁更新（保留已绑定的 wx_out_trade_no，命中 PRIMARY）。 */
    int updatePaymentOrderOptimistic(
            @Param("id") String id,
            @Param("channel") String channel,
            @Param("payeeRef") String payeeRef,
            @Param("refundedCents") long refundedCents,
            @Param("state") String state,
            @Param("providerTradeNo") String providerTradeNo,
            @Param("providerClaimKey") String providerClaimKey,
            @Param("paidAt") LocalDateTime paidAt,
            @Param("voucherDeadlineAt") LocalDateTime voucherDeadlineAt,
            @Param("verificationDeadlineAt") LocalDateTime verificationDeadlineAt,
            @Param("prepayRequestedAt") LocalDateTime prepayRequestedAt,
            @Param("payerOpenId") String payerOpenId,
            @Param("claimMakerBy") String claimMakerBy,
            @Param("claimMakerRef") String claimMakerRef,
            @Param("claimMakerReceivedAt") LocalDateTime claimMakerReceivedAt,
            @Param("expectedVersion") long expectedVersion);

    /** 基于显式版本号执行支付单乐观锁更新并首次绑定 wx_out_trade_no（已绑定时禁止替换为异值，命中 PRIMARY）。 */
    int updatePaymentOrderOptimisticWithWxOutTradeNo(
            @Param("id") String id,
            @Param("channel") String channel,
            @Param("payeeRef") String payeeRef,
            @Param("refundedCents") long refundedCents,
            @Param("state") String state,
            @Param("providerTradeNo") String providerTradeNo,
            @Param("providerClaimKey") String providerClaimKey,
            @Param("wxOutTradeNo") String wxOutTradeNo,
            @Param("paidAt") LocalDateTime paidAt,
            @Param("voucherDeadlineAt") LocalDateTime voucherDeadlineAt,
            @Param("verificationDeadlineAt") LocalDateTime verificationDeadlineAt,
            @Param("prepayRequestedAt") LocalDateTime prepayRequestedAt,
            @Param("payerOpenId") String payerOpenId,
            @Param("claimMakerBy") String claimMakerBy,
            @Param("claimMakerRef") String claimMakerRef,
            @Param("claimMakerReceivedAt") LocalDateTime claimMakerReceivedAt,
            @Param("expectedVersion") long expectedVersion);
}
