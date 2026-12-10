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
 * 退款单表（{@code refund_order}）受控原生 MyBatis Mapper。
 */
public interface RefundOrderMapper {

    /** 按退款单主键点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   payment_id,
                   after_sales_id,
                   amount_cents,
                   state,
                   provider_refund_no,
                   provider_claim_key,
                   wx_out_refund_no,
                   confirmed_at,
                   requested_by,
                   authorized_by,
                   authorized_at,
                   provider_refunded_at,
                   settlement_channel,
                   provider_status,
                   created_at
            FROM refund_order
            WHERE id = #{id}
            """)
    RefundOrderRow selectById(@Param("id") String id);

    /** 按退款单主键执行悲观行锁当前读（命中 PRIMARY）。 */
    @Options(flushCache = FlushCachePolicy.TRUE)
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   payment_id,
                   after_sales_id,
                   amount_cents,
                   state,
                   provider_refund_no,
                   provider_claim_key,
                   wx_out_refund_no,
                   confirmed_at,
                   requested_by,
                   authorized_by,
                   authorized_at,
                   provider_refunded_at,
                   settlement_channel,
                   provider_status,
                   created_at
            FROM refund_order
            WHERE id = #{id}
            FOR UPDATE
            """)
    RefundOrderRow selectByIdForUpdate(@Param("id") String id);

    /** 按退款单主键与归属商家 ID 点查（命中 PRIMARY，防跨商家越权）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   payment_id,
                   after_sales_id,
                   amount_cents,
                   state,
                   provider_refund_no,
                   provider_claim_key,
                   wx_out_refund_no,
                   confirmed_at,
                   requested_by,
                   authorized_by,
                   authorized_at,
                   provider_refunded_at,
                   settlement_channel,
                   provider_status,
                   created_at
            FROM refund_order
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    RefundOrderRow selectByIdAndMerchantId(
            @Param("id") String id, @Param("merchantId") String merchantId);

    /** 按退款单主键与买方用户 ID 点查（命中 PRIMARY，防跨买家越权）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   payment_id,
                   after_sales_id,
                   amount_cents,
                   state,
                   provider_refund_no,
                   provider_claim_key,
                   wx_out_refund_no,
                   confirmed_at,
                   requested_by,
                   authorized_by,
                   authorized_at,
                   provider_refunded_at,
                   settlement_channel,
                   provider_status,
                   created_at
            FROM refund_order
            WHERE id = #{id}
              AND owner_id = #{ownerId}
            """)
    RefundOrderRow selectByIdAndOwnerId(
            @Param("id") String id, @Param("ownerId") String ownerId);

    /** 按关联交易订单 ID 倒序查询全部退款单（命中 ix_refund_order_order_id）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   payment_id,
                   after_sales_id,
                   amount_cents,
                   state,
                   provider_refund_no,
                   provider_claim_key,
                   wx_out_refund_no,
                   confirmed_at,
                   requested_by,
                   authorized_by,
                   authorized_at,
                   provider_refunded_at,
                   settlement_channel,
                   provider_status,
                   created_at
            FROM refund_order
            WHERE order_id = #{orderId}
            ORDER BY created_at DESC, id DESC
            """)
    List<RefundOrderRow> selectByOrderId(@Param("orderId") String orderId);

    /** 按关联支付单 ID 与退款状态查询退款单（命中 ix_refund_order_payment_state）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   payment_id,
                   after_sales_id,
                   amount_cents,
                   state,
                   provider_refund_no,
                   provider_claim_key,
                   wx_out_refund_no,
                   confirmed_at,
                   requested_by,
                   authorized_by,
                   authorized_at,
                   provider_refunded_at,
                   settlement_channel,
                   provider_status,
                   created_at
            FROM refund_order
            WHERE payment_id = #{paymentId}
              AND state = #{state}
            ORDER BY id ASC
            """)
    List<RefundOrderRow> selectByPaymentIdAndState(
            @Param("paymentId") String paymentId, @Param("state") String state);

    /** 按微信外部商户退款单号精确点查（命中 uk_refund_wx_out_refund_no）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   payment_id,
                   after_sales_id,
                   amount_cents,
                   state,
                   provider_refund_no,
                   provider_claim_key,
                   wx_out_refund_no,
                   confirmed_at,
                   requested_by,
                   authorized_by,
                   authorized_at,
                   provider_refunded_at,
                   settlement_channel,
                   provider_status,
                   created_at
            FROM refund_order
            WHERE wx_out_refund_no = #{wxOutRefundNo}
            """)
    RefundOrderRow selectByWxOutRefundNo(@Param("wxOutRefundNo") String wxOutRefundNo);

    /** 按微信外部商户退款单号点查退款单主键（覆盖命中 uk_refund_wx_out_refund_no）。 */
    @Select("""
            SELECT id
            FROM refund_order
            WHERE wx_out_refund_no = #{wxOutRefundNo}
            """)
    String selectIdByWxOutRefundNo(@Param("wxOutRefundNo") String wxOutRefundNo);

    /** 按外部退款流水全局防重摘要精确点查（命中 uk_refund_provider_claim）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   payment_id,
                   after_sales_id,
                   amount_cents,
                   state,
                   provider_refund_no,
                   provider_claim_key,
                   wx_out_refund_no,
                   confirmed_at,
                   requested_by,
                   authorized_by,
                   authorized_at,
                   provider_refunded_at,
                   settlement_channel,
                   provider_status,
                   created_at
            FROM refund_order
            WHERE provider_claim_key = #{providerClaimKey}
            """)
    RefundOrderRow selectByProviderClaimKey(@Param("providerClaimKey") String providerClaimKey);

    /** 按外部退款流水全局防重摘要点查退款单主键（覆盖命中 uk_refund_provider_claim）。 */
    @Select("""
            SELECT id
            FROM refund_order
            WHERE provider_claim_key = #{providerClaimKey}
            """)
    String selectIdByProviderClaimKey(@Param("providerClaimKey") String providerClaimKey);

    /** 商家视角按状态分页首页（命中 ix_refund_order_merchant_state_created）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   payment_id,
                   after_sales_id,
                   amount_cents,
                   state,
                   provider_refund_no,
                   provider_claim_key,
                   wx_out_refund_no,
                   confirmed_at,
                   requested_by,
                   authorized_by,
                   authorized_at,
                   provider_refunded_at,
                   settlement_channel,
                   provider_status,
                   created_at
            FROM refund_order
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<RefundOrderRow> selectByMerchantFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角按状态游标翻页（命中 ix_refund_order_merchant_state_created）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   payment_id,
                   after_sales_id,
                   amount_cents,
                   state,
                   provider_refund_no,
                   provider_claim_key,
                   wx_out_refund_no,
                   confirmed_at,
                   requested_by,
                   authorized_by,
                   authorized_at,
                   provider_refunded_at,
                   settlement_channel,
                   provider_status,
                   created_at
            FROM refund_order
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
              AND (created_at < #{cursorCreatedAt}
                   OR (created_at = #{cursorCreatedAt} AND id < #{cursorId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<RefundOrderRow> selectByMerchantAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角按状态分页首页（命中 ix_refund_order_owner_state_created）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   payment_id,
                   after_sales_id,
                   amount_cents,
                   state,
                   provider_refund_no,
                   provider_claim_key,
                   wx_out_refund_no,
                   confirmed_at,
                   requested_by,
                   authorized_by,
                   authorized_at,
                   provider_refunded_at,
                   settlement_channel,
                   provider_status,
                   created_at
            FROM refund_order
            WHERE owner_id = #{ownerId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<RefundOrderRow> selectByOwnerFirstPage(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 买家视角按状态游标翻页（命中 ix_refund_order_owner_state_created）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   order_id,
                   payment_id,
                   after_sales_id,
                   amount_cents,
                   state,
                   provider_refund_no,
                   provider_claim_key,
                   wx_out_refund_no,
                   confirmed_at,
                   requested_by,
                   authorized_by,
                   authorized_at,
                   provider_refunded_at,
                   settlement_channel,
                   provider_status,
                   created_at
            FROM refund_order
            WHERE owner_id = #{ownerId}
              AND state = #{state}
              AND (created_at < #{cursorCreatedAt}
                   OR (created_at = #{cursorCreatedAt} AND id < #{cursorId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<RefundOrderRow> selectByOwnerAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家 7 日成功退款看板聚合（命中覆盖索引 ix_refund_order_merchant_state_confirmed，零回表）。 */
    @Select("""
            SELECT COUNT(*) AS record_count,
                   COALESCE(SUM(amount_cents), 0) AS total_amount_cents
            FROM refund_order
            WHERE merchant_id = #{merchantId}
              AND CAST(merchant_id AS BINARY) = CAST(#{merchantId} AS BINARY)
              AND state = #{state}
              AND confirmed_at >= #{fromInclusive}
              AND confirmed_at < #{toExclusive}
            """)
    RefundWindowSummaryRow summarizeMerchantSucceededByWindow(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("fromInclusive") LocalDateTime fromInclusive,
            @Param("toExclusive") LocalDateTime toExclusive);

    /** 平台 7 日成功退款看板聚合（命中覆盖索引 ix_refund_order_state_confirmed，零回表）。 */
    @Select("""
            SELECT COUNT(*) AS record_count,
                   COALESCE(SUM(amount_cents), 0) AS total_amount_cents
            FROM refund_order
            WHERE state = #{state}
              AND confirmed_at >= #{fromInclusive}
              AND confirmed_at < #{toExclusive}
            """)
    RefundWindowSummaryRow summarizePlatformSucceededByWindow(
            @Param("state") String state,
            @Param("fromInclusive") LocalDateTime fromInclusive,
            @Param("toExclusive") LocalDateTime toExclusive);

    /** P1-5：仅按退款状态联合支付渠道索引直查待补偿退款单主键（限定 WECHAT 渠道；驱动表 r 覆盖命中 ix_refund_order_state_id_payment）。 */
    @Select("""
            SELECT r.id
            FROM refund_order r USE INDEX (ix_refund_order_state_id_payment)
            STRAIGHT_JOIN payment_order p ON p.id = r.payment_id
            WHERE r.state = #{state}
              AND r.id > #{afterId}
              AND p.channel = #{channel}
            ORDER BY r.id ASC
            LIMIT #{limit}
            """)
    List<String> selectIdsByPaymentChannelAndState(
            @Param("channel") String channel,
            @Param("state") String state,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** P1-5：单条原生 SQL JOIN COUNT(*) 统计指定渠道与状态的退款单数量（彻底消除 countAbnormal() N+1）。 */
    @Select("""
            SELECT COUNT(*)
            FROM refund_order r USE INDEX (ix_refund_order_state_id_payment)
            STRAIGHT_JOIN payment_order p ON p.id = r.payment_id
            WHERE r.state = #{state}
              AND p.channel = #{channel}
            """)
    int countByPaymentChannelAndState(
            @Param("channel") String channel,
            @Param("state") String state);

    /** 写入新退款单记录。 */
    @Insert("""
            INSERT INTO refund_order (
                id,
                version,
                owner_id,
                merchant_id,
                order_id,
                payment_id,
                after_sales_id,
                amount_cents,
                state,
                provider_refund_no,
                provider_claim_key,
                wx_out_refund_no,
                confirmed_at,
                requested_by,
                authorized_by,
                authorized_at,
                provider_refunded_at,
                settlement_channel,
                provider_status,
                created_at,
                updated_at
            ) VALUES (
                #{id},
                #{version},
                #{ownerId},
                #{merchantId},
                #{orderId},
                #{paymentId},
                #{afterSalesId},
                #{amountCents},
                #{state},
                #{providerRefundNo},
                #{providerClaimKey},
                #{wxOutRefundNo},
                #{confirmedAt},
                #{requestedBy},
                #{authorizedBy},
                #{authorizedAt},
                #{providerRefundedAt},
                #{settlementChannel},
                #{providerStatus},
                UTC_TIMESTAMP(3),
                UTC_TIMESTAMP(3)
            )
            """)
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
    @Update("""
            UPDATE refund_order
            SET version = version + 1,
                state = #{state},
                provider_refund_no = #{providerRefundNo},
                provider_claim_key = #{providerClaimKey},
                confirmed_at = #{confirmedAt},
                authorized_by = #{authorizedBy},
                authorized_at = #{authorizedAt},
                provider_refunded_at = #{providerRefundedAt},
                settlement_channel = #{settlementChannel},
                provider_status = #{providerStatus},
                updated_at = UTC_TIMESTAMP(3)
            WHERE id = #{id}
              AND CAST(id AS BINARY) = CAST(#{id} AS BINARY)
              AND version = #{expectedVersion}
            """)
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
    @Update("""
            UPDATE refund_order
            SET version = version + 1,
                state = #{state},
                provider_refund_no = #{providerRefundNo},
                provider_claim_key = #{providerClaimKey},
                wx_out_refund_no = #{wxOutRefundNo},
                confirmed_at = #{confirmedAt},
                authorized_by = #{authorizedBy},
                authorized_at = #{authorizedAt},
                provider_refunded_at = #{providerRefundedAt},
                settlement_channel = #{settlementChannel},
                provider_status = #{providerStatus},
                updated_at = UTC_TIMESTAMP(3)
            WHERE id = #{id}
              AND CAST(id AS BINARY) = CAST(#{id} AS BINARY)
              AND version = #{expectedVersion}
              AND ((wx_out_refund_no IS NULL AND state <> 'UNKNOWN' AND #{state} <> 'UNKNOWN')
                   OR CAST(wx_out_refund_no AS BINARY) = CAST(#{wxOutRefundNo} AS BINARY))
            """)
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
