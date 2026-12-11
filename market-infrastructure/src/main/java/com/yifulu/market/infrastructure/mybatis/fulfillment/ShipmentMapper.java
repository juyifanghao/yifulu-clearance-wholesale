package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 物流/自提包裹主表（{@code shipment}）与明细表（{@code shipment_line}）受控 MyBatis Mapper（含 P0-4 自提码索引点查）。 */
public interface ShipmentMapper {

    /** 按包裹主键点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment
            WHERE id = #{id}
            """)
    ShipmentRow selectById(@Param("id") String id);

    /** 按包裹主键悲观当前读锁定（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment
            WHERE id = #{id}
            FOR UPDATE
            """)
    ShipmentRow selectByIdForUpdate(@Param("id") String id);

    /** 按包裹主键与所属商家联合点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    ShipmentRow selectByIdAndMerchantId(@Param("id") String id, @Param("merchantId") String merchantId);

    /** 按包裹主键与买方用户联合点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment
            WHERE id = #{id}
              AND owner_id = #{ownerId}
            """)
    ShipmentRow selectByIdAndOwnerId(@Param("id") String id, @Param("ownerId") String ownerId);

    /** 按包裹主键与代发供应商联合点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment
            WHERE id = #{id}
              AND supplier_id = #{supplierId}
            """)
    ShipmentRow selectByIdAndSupplierId(@Param("id") String id, @Param("supplierId") String supplierId);

    /** P0-4 门店自提核销 O(1) 复合索引点查：命中 ix_shipment_merchant_pickup (merchant_id, state, pickup_code_hash)。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_merchant_pickup)
            WHERE merchant_id = #{merchantId}
              AND state = 'READY'
              AND pickup_code_hash = #{pickupCodeHash}
            LIMIT 1
            """)
    ShipmentRow selectReadyPickupByCodeHash(
            @Param("merchantId") String merchantId,
            @Param("pickupCodeHash") String pickupCodeHash);

    /** P1-5：仅查达到自动确认收货截止线的快递包裹主键（覆盖命中 ix_shipment_state_method_created，零回表）。 */
    @Select("""
            SELECT id
            FROM shipment USE INDEX (ix_shipment_state_method_created)
            WHERE state = #{state}
              AND method = 'SHIP'
              AND created_at <= #{shippedBefore}
            ORDER BY created_at ASC, id ASC
            LIMIT #{limit}
            """)
    List<String> selectDueExpressAutoConfirmIds(
            @Param("state") String state,
            @Param("shippedBefore") LocalDateTime shippedBefore,
            @Param("limit") int limit);

    /** P1-5：仅查已超过提货截止时间的待核销自提单主键（覆盖命中 ix_shipment_state_method_pickup_expires，零回表）。 */
    @Select("""
            SELECT id
            FROM shipment USE INDEX (ix_shipment_state_method_pickup_expires)
            WHERE state = 'READY'
              AND method = 'PICKUP'
              AND pickup_expires_at IS NOT NULL
              AND pickup_expires_at <= #{now}
            ORDER BY pickup_expires_at ASC, id ASC
            LIMIT #{limit}
            """)
    List<String> selectDueReadyPickupIds(
            @Param("now") LocalDateTime now,
            @Param("limit") int limit);

    /** 按订单 ID 查询关联包裹（命中 ix_shipment_order_id）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_order_id)
            WHERE order_id = #{orderId}
            ORDER BY created_at DESC, id DESC
            """)
    List<ShipmentRow> selectByOrderId(@Param("orderId") String orderId);

    /** 按代发派单 ID 查询关联包裹（命中 ix_shipment_dispatch_id）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_dispatch_id)
            WHERE dispatch_id = #{dispatchId}
            ORDER BY created_at DESC, id DESC
            """)
    List<ShipmentRow> selectByDispatchId(@Param("dispatchId") String dispatchId);

    /** 供应商视角指定状态首页查询（命中 ix_shipment_supplier_state_updated）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_supplier_state_updated)
            WHERE supplier_id = #{supplierId}
              AND state = #{state}
            ORDER BY updated_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ShipmentRow> selectBySupplierAndStateFirstPage(
            @Param("supplierId") String supplierId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 供应商视角指定状态游标翻页（命中 ix_shipment_supplier_state_updated）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_supplier_state_updated)
            WHERE supplier_id = #{supplierId}
              AND state = #{state}
              AND updated_at <= #{cursorUpdatedAt}
              AND (updated_at < #{cursorUpdatedAt} OR id < #{cursorId})
            ORDER BY updated_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ShipmentRow> selectBySupplierAndStateAfterCursor(
            @Param("supplierId") String supplierId,
            @Param("state") String state,
            @Param("cursorUpdatedAt") LocalDateTime cursorUpdatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 供应商视角全状态首页查询（命中 ix_shipment_supplier_state_updated 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_supplier_state_updated)
            WHERE supplier_id = #{supplierId}
            ORDER BY updated_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ShipmentRow> selectBySupplierAllStatesFirstPage(
            @Param("supplierId") String supplierId, @Param("limit") int limit);

    /** 供应商视角全状态游标翻页（命中 ix_shipment_supplier_state_updated 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_supplier_state_updated)
            WHERE supplier_id = #{supplierId}
              AND (updated_at < #{cursorUpdatedAt} OR (updated_at = #{cursorUpdatedAt} AND id < #{cursorId}))
            ORDER BY updated_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ShipmentRow> selectBySupplierAllStatesAfterCursor(
            @Param("supplierId") String supplierId,
            @Param("cursorUpdatedAt") LocalDateTime cursorUpdatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家视角指定状态首页查询（命中 ix_shipment_merchant_state_created）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_merchant_state_created)
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ShipmentRow> selectByMerchantAndStateFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角指定状态游标翻页（命中 ix_shipment_merchant_state_created）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_merchant_state_created)
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
              AND created_at <= #{cursorCreatedAt}
              AND (created_at < #{cursorCreatedAt} OR id < #{cursorId})
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ShipmentRow> selectByMerchantAndStateAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家视角全状态首页查询（命中 ix_shipment_merchant_state_created 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_merchant_state_created)
            WHERE merchant_id = #{merchantId}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ShipmentRow> selectByMerchantAllStatesFirstPage(
            @Param("merchantId") String merchantId, @Param("limit") int limit);

    /** 商家视角全状态游标翻页（命中 ix_shipment_merchant_state_created 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_merchant_state_created)
            WHERE merchant_id = #{merchantId}
              AND (created_at < #{cursorCreatedAt} OR (created_at = #{cursorCreatedAt} AND id < #{cursorId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ShipmentRow> selectByMerchantAllStatesAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角指定状态首页查询（命中 ix_shipment_owner_state_created）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_owner_state_created)
            WHERE owner_id = #{ownerId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ShipmentRow> selectByOwnerAndStateFirstPage(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 买家视角指定状态游标翻页（命中 ix_shipment_owner_state_created）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_owner_state_created)
            WHERE owner_id = #{ownerId}
              AND state = #{state}
              AND created_at <= #{cursorCreatedAt}
              AND (created_at < #{cursorCreatedAt} OR id < #{cursorId})
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ShipmentRow> selectByOwnerAndStateAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角全状态首页查询（命中 ix_shipment_owner_state_created 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_owner_state_created)
            WHERE owner_id = #{ownerId}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ShipmentRow> selectByOwnerAllStatesFirstPage(
            @Param("ownerId") String ownerId, @Param("limit") int limit);

    /** 买家视角全状态游标翻页（命中 ix_shipment_owner_state_created 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_owner_state_created)
            WHERE owner_id = #{ownerId}
              AND (created_at < #{cursorCreatedAt} OR (created_at = #{cursorCreatedAt} AND id < #{cursorId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ShipmentRow> selectByOwnerAllStatesAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 查询单个包裹的全部明细行（命中 PRIMARY）。 */
    @Select("""
            SELECT shipment_id,
                   line_id,
                   quantity,
                   received_qty,
                   in_transit_refunded_qty
            FROM shipment_line
            WHERE shipment_id = #{shipmentId}
            ORDER BY line_id ASC
            """)
    List<ShipmentLineRow> selectLinesByShipmentId(@Param("shipmentId") String shipmentId);

    /** 悲观当前读锁定单个包裹的全部明细行（命中 PRIMARY）。 */
    @Select("""
            SELECT shipment_id,
                   line_id,
                   quantity,
                   received_qty,
                   in_transit_refunded_qty
            FROM shipment_line
            WHERE shipment_id = #{shipmentId}
            ORDER BY line_id ASC
            FOR UPDATE
            """)
    List<ShipmentLineRow> selectLinesByShipmentIdForUpdate(@Param("shipmentId") String shipmentId);

    /** 批量查询包裹明细行，消除 N+1（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT shipment_id,
                   line_id,
                   quantity,
                   received_qty,
                   in_transit_refunded_qty
            FROM shipment_line
            WHERE shipment_id IN
            <foreach collection="shipmentIds" item="sid" open="(" separator="," close=")">
                #{sid}
            </foreach>
            ORDER BY shipment_id ASC, line_id ASC
            </script>
            """)
    List<ShipmentLineRow> selectLinesByShipmentIds(@Param("shipmentIds") List<String> shipmentIds);

    /** 写入新包裹主表记录。 */
    @Insert("""
            INSERT INTO shipment (
                id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            ) VALUES (
                #{id}, #{version}, #{ownerId}, #{merchantId}, #{orderId}, #{method}, #{carrier}, #{trackingNo},
                #{pickupLocation}, #{pickupExpiresAt}, #{pickupCodeEnc}, #{pickupCodeHash}, #{state}, #{fulfillmentMode},
                #{supplierId}, #{dispatchId}, #{trackingSource}, #{carrierCode}, #{externalShipmentNo},
                #{trackingCorrectionCount}, #{previousCarrier}, #{previousTrackingNo},
                COALESCE(#{createdAt}, UTC_TIMESTAMP(3)), UTC_TIMESTAMP(3)
            )
            """)
    int insertShipment(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("orderId") String orderId,
            @Param("method") String method,
            @Param("carrier") String carrier,
            @Param("trackingNo") String trackingNo,
            @Param("pickupLocation") String pickupLocation,
            @Param("pickupExpiresAt") LocalDateTime pickupExpiresAt,
            @Param("pickupCodeEnc") String pickupCodeEnc,
            @Param("pickupCodeHash") String pickupCodeHash,
            @Param("state") String state,
            @Param("fulfillmentMode") String fulfillmentMode,
            @Param("supplierId") String supplierId,
            @Param("dispatchId") String dispatchId,
            @Param("trackingSource") String trackingSource,
            @Param("carrierCode") String carrierCode,
            @Param("externalShipmentNo") String externalShipmentNo,
            @Param("trackingCorrectionCount") int trackingCorrectionCount,
            @Param("previousCarrier") String previousCarrier,
            @Param("previousTrackingNo") String previousTrackingNo,
            @Param("createdAt") LocalDateTime createdAt);

    /** 写入单条包裹商品明细行。 */
    @Insert("""
            INSERT INTO shipment_line (
                shipment_id,
                line_id,
                quantity,
                received_qty,
                in_transit_refunded_qty
            ) VALUES (
                #{shipmentId},
                #{lineId},
                #{quantity},
                #{receivedQty},
                #{inTransitRefundedQty}
            )
            """)
    int insertShipmentLine(
            @Param("shipmentId") String shipmentId,
            @Param("lineId") String lineId,
            @Param("quantity") int quantity,
            @Param("receivedQty") int receivedQty,
            @Param("inTransitRefundedQty") int inTransitRefundedQty);

    /** 基于主键、所属商家与显式版本号执行乐观锁更新（命中 PRIMARY）。 */
    @Update("""
            UPDATE shipment
            SET version = version + 1,
                carrier = #{carrier},
                tracking_no = #{trackingNo},
                pickup_location = #{pickupLocation},
                pickup_expires_at = #{pickupExpiresAt},
                pickup_code_enc = #{pickupCodeEnc},
                pickup_code_hash = #{pickupCodeHash},
                state = #{state},
                carrier_code = #{carrierCode},
                external_shipment_no = #{externalShipmentNo},
                tracking_correction_count = #{trackingCorrectionCount},
                previous_carrier = #{previousCarrier},
                previous_tracking_no = #{previousTrackingNo},
                updated_at = UTC_TIMESTAMP(3)
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
              AND version = #{expectedVersion}
            """)
    int updateShipmentOptimistic(
            @Param("id") String id,
            @Param("merchantId") String merchantId,
            @Param("carrier") String carrier,
            @Param("trackingNo") String trackingNo,
            @Param("pickupLocation") String pickupLocation,
            @Param("pickupExpiresAt") LocalDateTime pickupExpiresAt,
            @Param("pickupCodeEnc") String pickupCodeEnc,
            @Param("pickupCodeHash") String pickupCodeHash,
            @Param("state") String state,
            @Param("carrierCode") String carrierCode,
            @Param("externalShipmentNo") String externalShipmentNo,
            @Param("trackingCorrectionCount") int trackingCorrectionCount,
            @Param("previousCarrier") String previousCarrier,
            @Param("previousTrackingNo") String previousTrackingNo,
            @Param("expectedVersion") long expectedVersion);

    /** 按复合主键增量更新单条包裹商品明细行（命中 PRIMARY (shipment_id, line_id)）。 */
    @Update("""
            UPDATE shipment_line
            SET quantity = #{quantity},
                received_qty = #{receivedQty},
                in_transit_refunded_qty = #{inTransitRefundedQty}
            WHERE shipment_id = #{shipmentId}
              AND line_id = #{lineId}
            """)
    int updateShipmentLine(
            @Param("shipmentId") String shipmentId,
            @Param("lineId") String lineId,
            @Param("quantity") int quantity,
            @Param("receivedQty") int receivedQty,
            @Param("inTransitRefundedQty") int inTransitRefundedQty);

    /** 按复合主键删除单条被移除的包裹商品明细行（命中 PRIMARY (shipment_id, line_id)）。 */
    @Delete("""
            DELETE FROM shipment_line
            WHERE shipment_id = #{shipmentId}
              AND line_id = #{lineId}
            """)
    int deleteShipmentLine(@Param("shipmentId") String shipmentId, @Param("lineId") String lineId);
}
