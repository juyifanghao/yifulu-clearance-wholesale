package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 微信小程序发货信息同步表（{@code wechat_shipping_sync}）受控 MyBatis Mapper。 */
public interface WechatShippingSyncMapper {

    /** 按同步任务主键点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, buyer_user_id, merchant_id, order_id, shipment_id,
                   payment_id, transaction_id, logistics_type, express_company, tracking_no,
                   state, attempts, last_error, provider_trace_id, next_attempt_at, synced_at,
                   updated_at, payer_open_id_enc, reported_split_delivery,
                   last_upload_all_delivered, final_report_only
            FROM wechat_shipping_sync
            WHERE id = #{id}
            """)
    WechatShippingSyncRow selectById(@Param("id") String id);

    /** 按同步任务主键悲观当前读锁定（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, buyer_user_id, merchant_id, order_id, shipment_id,
                   payment_id, transaction_id, logistics_type, express_company, tracking_no,
                   state, attempts, last_error, provider_trace_id, next_attempt_at, synced_at,
                   updated_at, payer_open_id_enc, reported_split_delivery,
                   last_upload_all_delivered, final_report_only
            FROM wechat_shipping_sync
            WHERE id = #{id}
            FOR UPDATE
            """)
    WechatShippingSyncRow selectByIdForUpdate(@Param("id") String id);

    /** 按包裹 ID 唯一反查（命中 uk_wx_ship_sync_shipment）。 */
    @Select("""
            SELECT id, version, buyer_user_id, merchant_id, order_id, shipment_id,
                   payment_id, transaction_id, logistics_type, express_company, tracking_no,
                   state, attempts, last_error, provider_trace_id, next_attempt_at, synced_at,
                   updated_at, payer_open_id_enc, reported_split_delivery,
                   last_upload_all_delivered, final_report_only
            FROM wechat_shipping_sync
            WHERE shipment_id = #{shipmentId}
            """)
    WechatShippingSyncRow selectByShipmentId(@Param("shipmentId") String shipmentId);

    /** 按订单 ID 查询全部同步任务（命中 ix_wx_ship_sync_order）。 */
    @Select("""
            SELECT id, version, buyer_user_id, merchant_id, order_id, shipment_id,
                   payment_id, transaction_id, logistics_type, express_company, tracking_no,
                   state, attempts, last_error, provider_trace_id, next_attempt_at, synced_at,
                   updated_at, payer_open_id_enc, reported_split_delivery,
                   last_upload_all_delivered, final_report_only
            FROM wechat_shipping_sync USE INDEX (ix_wx_ship_sync_order)
            WHERE order_id = #{orderId}
            ORDER BY id ASC
            """)
    List<WechatShippingSyncRow> selectByOrderId(@Param("orderId") String orderId);

    /** 按状态与下次执行时间轮询到期同步任务（命中 ix_wx_ship_sync_poll）。 */
    @Select("""
            SELECT id, version, buyer_user_id, merchant_id, order_id, shipment_id,
                   payment_id, transaction_id, logistics_type, express_company, tracking_no,
                   state, attempts, last_error, provider_trace_id, next_attempt_at, synced_at,
                   updated_at, payer_open_id_enc, reported_split_delivery,
                   last_upload_all_delivered, final_report_only
            FROM wechat_shipping_sync USE INDEX (ix_wx_ship_sync_poll)
            WHERE state = #{state}
              AND next_attempt_at <= #{now}
            ORDER BY next_attempt_at ASC, id ASC
            LIMIT #{limit}
            """)
    List<WechatShippingSyncRow> selectDueForSync(
            @Param("state") String state,
            @Param("now") LocalDateTime now,
            @Param("limit") int limit);

    /** 写入微信发货同步记录。 */
    @Insert("""
            INSERT INTO wechat_shipping_sync (
                id, version, buyer_user_id, merchant_id, order_id, shipment_id,
                payment_id, transaction_id, logistics_type, express_company, tracking_no,
                state, attempts, last_error, provider_trace_id, next_attempt_at, synced_at,
                updated_at, payer_open_id_enc, reported_split_delivery,
                last_upload_all_delivered, final_report_only
            ) VALUES (
                #{id}, #{version}, #{buyerUserId}, #{merchantId}, #{orderId}, #{shipmentId},
                #{paymentId}, #{transactionId}, #{logisticsType}, #{expressCompany}, #{trackingNo},
                #{state}, #{attempts}, #{lastError}, #{providerTraceId}, #{nextAttemptAt}, #{syncedAt},
                #{updatedAt}, #{payerOpenIdEnc}, #{reportedSplitDelivery},
                #{lastUploadAllDelivered}, #{finalReportOnly}
            )
            """)
    int insertSync(
            @Param("id") String id,
            @Param("version") long version,
            @Param("buyerUserId") String buyerUserId,
            @Param("merchantId") String merchantId,
            @Param("orderId") String orderId,
            @Param("shipmentId") String shipmentId,
            @Param("paymentId") String paymentId,
            @Param("transactionId") String transactionId,
            @Param("logisticsType") int logisticsType,
            @Param("expressCompany") String expressCompany,
            @Param("trackingNo") String trackingNo,
            @Param("state") String state,
            @Param("attempts") int attempts,
            @Param("lastError") String lastError,
            @Param("providerTraceId") String providerTraceId,
            @Param("nextAttemptAt") LocalDateTime nextAttemptAt,
            @Param("syncedAt") LocalDateTime syncedAt,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("payerOpenIdEnc") String payerOpenIdEnc,
            @Param("reportedSplitDelivery") boolean reportedSplitDelivery,
            @Param("lastUploadAllDelivered") Integer lastUploadAllDelivered,
            @Param("finalReportOnly") boolean finalReportOnly);

    /** 基于主键与显式版本号执行乐观锁更新（命中 PRIMARY）。 */
    @Update("""
            UPDATE wechat_shipping_sync
            SET version = version + 1,
                payment_id = #{paymentId},
                transaction_id = #{transactionId},
                logistics_type = #{logisticsType},
                express_company = #{expressCompany},
                tracking_no = #{trackingNo},
                state = #{state},
                attempts = #{attempts},
                last_error = #{lastError},
                provider_trace_id = #{providerTraceId},
                next_attempt_at = #{nextAttemptAt},
                synced_at = #{syncedAt},
                updated_at = #{updatedAt},
                payer_open_id_enc = #{payerOpenIdEnc},
                reported_split_delivery = #{reportedSplitDelivery},
                last_upload_all_delivered = #{lastUploadAllDelivered},
                final_report_only = #{finalReportOnly}
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateSyncOptimistic(
            @Param("id") String id,
            @Param("paymentId") String paymentId,
            @Param("transactionId") String transactionId,
            @Param("logisticsType") int logisticsType,
            @Param("expressCompany") String expressCompany,
            @Param("trackingNo") String trackingNo,
            @Param("state") String state,
            @Param("attempts") int attempts,
            @Param("lastError") String lastError,
            @Param("providerTraceId") String providerTraceId,
            @Param("nextAttemptAt") LocalDateTime nextAttemptAt,
            @Param("syncedAt") LocalDateTime syncedAt,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("payerOpenIdEnc") String payerOpenIdEnc,
            @Param("reportedSplitDelivery") boolean reportedSplitDelivery,
            @Param("lastUploadAllDelivered") Integer lastUploadAllDelivered,
            @Param("finalReportOnly") boolean finalReportOnly,
            @Param("expectedVersion") long expectedVersion);
}
