package com.yifulu.market.infrastructure.mybatis.payment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Options;
import org.apache.ibatis.annotations.Options.FlushCachePolicy;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/**
 * 支付单表（{@code payment_order}）受控原生 MyBatis Mapper。
 */
public interface PaymentOrderMapper {

    /** 按支付单主键点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   channel,
                   payee_ref,
                   amount_cents,
                   refunded_cents,
                   state,
                   provider_trade_no,
                   provider_claim_key,
                   wx_out_trade_no,
                   paid_at,
                   voucher_deadline_at,
                   verification_deadline_at,
                   prepay_requested_at,
                   payer_open_id,
                   created_at,
                   claim_maker_by,
                   claim_maker_ref,
                   claim_maker_received_at
            FROM payment_order
            WHERE id = #{id}
            """)
    PaymentOrderRow selectById(@Param("id") String id);

    /** 按支付单主键执行 InnoDB 悲观行锁当前读（命中 PRIMARY）。 */
    @Options(flushCache = FlushCachePolicy.TRUE)
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   channel,
                   payee_ref,
                   amount_cents,
                   refunded_cents,
                   state,
                   provider_trade_no,
                   provider_claim_key,
                   wx_out_trade_no,
                   paid_at,
                   voucher_deadline_at,
                   verification_deadline_at,
                   prepay_requested_at,
                   payer_open_id,
                   created_at,
                   claim_maker_by,
                   claim_maker_ref,
                   claim_maker_received_at
            FROM payment_order
            WHERE id = #{id}
            FOR UPDATE
            """)
    PaymentOrderRow selectByIdForUpdate(@Param("id") String id);

    /** 按主键与商家 ID 点查（命中 PRIMARY，防跨商家越权）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   channel,
                   payee_ref,
                   amount_cents,
                   refunded_cents,
                   state,
                   provider_trade_no,
                   provider_claim_key,
                   wx_out_trade_no,
                   paid_at,
                   voucher_deadline_at,
                   verification_deadline_at,
                   prepay_requested_at,
                   payer_open_id,
                   created_at,
                   claim_maker_by,
                   claim_maker_ref,
                   claim_maker_received_at
            FROM payment_order
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    PaymentOrderRow selectByIdAndMerchantId(
            @Param("id") String id, @Param("merchantId") String merchantId);

    /** 按主键与买方用户 ID 点查（命中 PRIMARY，防跨买家越权）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   channel,
                   payee_ref,
                   amount_cents,
                   refunded_cents,
                   state,
                   provider_trade_no,
                   provider_claim_key,
                   wx_out_trade_no,
                   paid_at,
                   voucher_deadline_at,
                   verification_deadline_at,
                   prepay_requested_at,
                   payer_open_id,
                   created_at,
                   claim_maker_by,
                   claim_maker_ref,
                   claim_maker_received_at
            FROM payment_order
            WHERE id = #{id}
              AND owner_id = #{ownerId}
            """)
    PaymentOrderRow selectByIdAndOwnerId(
            @Param("id") String id, @Param("ownerId") String ownerId);

    /** 按关联交易订单 ID 精准点查最新支付单（命中 ix_payment_order_order_id）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   channel,
                   payee_ref,
                   amount_cents,
                   refunded_cents,
                   state,
                   provider_trade_no,
                   provider_claim_key,
                   wx_out_trade_no,
                   paid_at,
                   voucher_deadline_at,
                   verification_deadline_at,
                   prepay_requested_at,
                   payer_open_id,
                   created_at,
                   claim_maker_by,
                   claim_maker_ref,
                   claim_maker_received_at
            FROM payment_order
            WHERE order_id = #{orderId}
            ORDER BY created_at DESC, id DESC
            LIMIT 1
            """)
    PaymentOrderRow selectByOrderId(@Param("orderId") String orderId);

    /** 按外部流水全局防重摘要精确点查（命中 uk_payment_provider_claim）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   channel,
                   payee_ref,
                   amount_cents,
                   refunded_cents,
                   state,
                   provider_trade_no,
                   provider_claim_key,
                   wx_out_trade_no,
                   paid_at,
                   voucher_deadline_at,
                   verification_deadline_at,
                   prepay_requested_at,
                   payer_open_id,
                   created_at,
                   claim_maker_by,
                   claim_maker_ref,
                   claim_maker_received_at
            FROM payment_order
            WHERE provider_claim_key = #{providerClaimKey}
            """)
    PaymentOrderRow selectByProviderClaimKey(@Param("providerClaimKey") String providerClaimKey);

    /** 按外部流水全局防重摘要点查支付单主键（覆盖命中 uk_payment_provider_claim）。 */
    @Select("""
            SELECT id
            FROM payment_order
            WHERE provider_claim_key = #{providerClaimKey}
            """)
    String selectIdByProviderClaimKey(@Param("providerClaimKey") String providerClaimKey);

    /** 按微信外部商户单号精确点查（命中 uk_payment_wx_out_trade_no）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   channel,
                   payee_ref,
                   amount_cents,
                   refunded_cents,
                   state,
                   provider_trade_no,
                   provider_claim_key,
                   wx_out_trade_no,
                   paid_at,
                   voucher_deadline_at,
                   verification_deadline_at,
                   prepay_requested_at,
                   payer_open_id,
                   created_at,
                   claim_maker_by,
                   claim_maker_ref,
                   claim_maker_received_at
            FROM payment_order
            WHERE wx_out_trade_no = #{wxOutTradeNo}
            """)
    PaymentOrderRow selectByWxOutTradeNo(@Param("wxOutTradeNo") String wxOutTradeNo);

    /** 按微信外部商户单号点查支付单主键（覆盖命中 uk_payment_wx_out_trade_no）。 */
    @Select("""
            SELECT id
            FROM payment_order
            WHERE wx_out_trade_no = #{wxOutTradeNo}
            """)
    String selectIdByWxOutTradeNo(@Param("wxOutTradeNo") String wxOutTradeNo);

    /** 商家视角按状态分页首页（命中 ix_payment_order_merchant_state_created）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   channel,
                   payee_ref,
                   amount_cents,
                   refunded_cents,
                   state,
                   provider_trade_no,
                   provider_claim_key,
                   wx_out_trade_no,
                   paid_at,
                   voucher_deadline_at,
                   verification_deadline_at,
                   prepay_requested_at,
                   payer_open_id,
                   created_at,
                   claim_maker_by,
                   claim_maker_ref,
                   claim_maker_received_at
            FROM payment_order
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<PaymentOrderRow> selectByMerchantFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角按状态游标翻页（命中 ix_payment_order_merchant_state_created）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   channel,
                   payee_ref,
                   amount_cents,
                   refunded_cents,
                   state,
                   provider_trade_no,
                   provider_claim_key,
                   wx_out_trade_no,
                   paid_at,
                   voucher_deadline_at,
                   verification_deadline_at,
                   prepay_requested_at,
                   payer_open_id,
                   created_at,
                   claim_maker_by,
                   claim_maker_ref,
                   claim_maker_received_at
            FROM payment_order
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
              AND (created_at < #{cursorCreatedAt}
                   OR (created_at = #{cursorCreatedAt} AND id < #{cursorId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<PaymentOrderRow> selectByMerchantAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角按状态分页首页（命中 ix_payment_order_owner_state_created）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   channel,
                   payee_ref,
                   amount_cents,
                   refunded_cents,
                   state,
                   provider_trade_no,
                   provider_claim_key,
                   wx_out_trade_no,
                   paid_at,
                   voucher_deadline_at,
                   verification_deadline_at,
                   prepay_requested_at,
                   payer_open_id,
                   created_at,
                   claim_maker_by,
                   claim_maker_ref,
                   claim_maker_received_at
            FROM payment_order
            WHERE owner_id = #{ownerId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<PaymentOrderRow> selectByOwnerFirstPage(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 买家视角按状态游标翻页（命中 ix_payment_order_owner_state_created）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   channel,
                   payee_ref,
                   amount_cents,
                   refunded_cents,
                   state,
                   provider_trade_no,
                   provider_claim_key,
                   wx_out_trade_no,
                   paid_at,
                   voucher_deadline_at,
                   verification_deadline_at,
                   prepay_requested_at,
                   payer_open_id,
                   created_at,
                   claim_maker_by,
                   claim_maker_ref,
                   claim_maker_received_at
            FROM payment_order
            WHERE owner_id = #{ownerId}
              AND state = #{state}
              AND (created_at < #{cursorCreatedAt}
                   OR (created_at = #{cursorCreatedAt} AND id < #{cursorId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<PaymentOrderRow> selectByOwnerAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家 7 日成功支付看板聚合（命中覆盖索引 ix_payment_order_merchant_state_paid，零回表）。 */
    @Select("""
            SELECT COUNT(*) AS record_count,
                   COALESCE(SUM(amount_cents), 0) AS total_amount_cents,
                   COALESCE(SUM(refunded_cents), 0) AS total_refunded_cents
            FROM payment_order
            WHERE merchant_id = #{merchantId}
              AND CAST(merchant_id AS BINARY) = CAST(#{merchantId} AS BINARY)
              AND state = #{state}
              AND paid_at >= #{fromInclusive}
              AND paid_at < #{toExclusive}
            """)
    PaymentWindowSummaryRow summarizeMerchantSucceededByWindow(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("fromInclusive") LocalDateTime fromInclusive,
            @Param("toExclusive") LocalDateTime toExclusive);

    /** 平台 7 日成功支付看板聚合（命中覆盖索引 ix_payment_order_state_paid，零回表）。 */
    @Select("""
            SELECT COUNT(*) AS record_count,
                   COALESCE(SUM(amount_cents), 0) AS total_amount_cents,
                   COALESCE(SUM(refunded_cents), 0) AS total_refunded_cents
            FROM payment_order
            WHERE state = #{state}
              AND paid_at >= #{fromInclusive}
              AND paid_at < #{toExclusive}
            """)
    PaymentWindowSummaryRow summarizePlatformSucceededByWindow(
            @Param("state") String state,
            @Param("fromInclusive") LocalDateTime fromInclusive,
            @Param("toExclusive") LocalDateTime toExclusive);

    /** P1-5：仅按支付渠道与状态复合索引直查待补偿支付单主键（严禁扫描银行转账单；覆盖命中 ix_payment_order_channel_state_id）。 */
    @Select("""
            SELECT id
            FROM payment_order USE INDEX (ix_payment_order_channel_state_id)
            WHERE channel = #{channel}
              AND state = #{state}
              AND id > #{afterId}
            ORDER BY id ASC
            LIMIT #{limit}
            """)
    List<String> selectIdsByChannelAndState(
            @Param("channel") String channel,
            @Param("state") String state,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 写入新支付单记录。 */
    @Insert("""
            INSERT INTO payment_order (
                id,
                version,
                owner_id,
                merchant_id,
                order_id,
                channel,
                payee_ref,
                amount_cents,
                refunded_cents,
                state,
                provider_trade_no,
                provider_claim_key,
                wx_out_trade_no,
                paid_at,
                voucher_deadline_at,
                verification_deadline_at,
                prepay_requested_at,
                payer_open_id,
                claim_maker_by,
                claim_maker_ref,
                claim_maker_received_at,
                created_at,
                updated_at
            ) VALUES (
                #{id},
                #{version},
                #{ownerId},
                #{merchantId},
                #{orderId},
                #{channel},
                #{payeeRef},
                #{amountCents},
                #{refundedCents},
                #{state},
                #{providerTradeNo},
                #{providerClaimKey},
                #{wxOutTradeNo},
                #{paidAt},
                #{voucherDeadlineAt},
                #{verificationDeadlineAt},
                #{prepayRequestedAt},
                #{payerOpenId},
                #{claimMakerBy},
                #{claimMakerRef},
                #{claimMakerReceivedAt},
                UTC_TIMESTAMP(3),
                UTC_TIMESTAMP(3)
            )
            """)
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
    @Update("""
            UPDATE payment_order
            SET version = version + 1,
                channel = #{channel},
                payee_ref = #{payeeRef},
                refunded_cents = #{refundedCents},
                state = #{state},
                provider_trade_no = #{providerTradeNo},
                provider_claim_key = #{providerClaimKey},
                paid_at = #{paidAt},
                voucher_deadline_at = #{voucherDeadlineAt},
                verification_deadline_at = #{verificationDeadlineAt},
                prepay_requested_at = #{prepayRequestedAt},
                payer_open_id = #{payerOpenId},
                claim_maker_by = #{claimMakerBy},
                claim_maker_ref = #{claimMakerRef},
                claim_maker_received_at = #{claimMakerReceivedAt},
                updated_at = UTC_TIMESTAMP(3)
            WHERE id = #{id}
              AND CAST(id AS BINARY) = CAST(#{id} AS BINARY)
              AND version = #{expectedVersion}
            """)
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
    @Update("""
            UPDATE payment_order
            SET version = version + 1,
                channel = #{channel},
                payee_ref = #{payeeRef},
                refunded_cents = #{refundedCents},
                state = #{state},
                provider_trade_no = #{providerTradeNo},
                provider_claim_key = #{providerClaimKey},
                wx_out_trade_no = #{wxOutTradeNo},
                paid_at = #{paidAt},
                voucher_deadline_at = #{voucherDeadlineAt},
                verification_deadline_at = #{verificationDeadlineAt},
                prepay_requested_at = #{prepayRequestedAt},
                payer_open_id = #{payerOpenId},
                claim_maker_by = #{claimMakerBy},
                claim_maker_ref = #{claimMakerRef},
                claim_maker_received_at = #{claimMakerReceivedAt},
                updated_at = UTC_TIMESTAMP(3)
            WHERE id = #{id}
              AND CAST(id AS BINARY) = CAST(#{id} AS BINARY)
              AND version = #{expectedVersion}
              AND (wx_out_trade_no IS NULL OR CAST(wx_out_trade_no AS BINARY) = CAST(#{wxOutTradeNo} AS BINARY))
            """)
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
