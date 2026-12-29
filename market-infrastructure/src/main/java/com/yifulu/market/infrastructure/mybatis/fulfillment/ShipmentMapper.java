package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 物流/自提包裹主表（{@code shipment}）与明细表（{@code shipment_line}）受控 MyBatis Mapper（含 P0-4 自提码索引点查）。 */
public interface ShipmentMapper {

    /** 按包裹主键点查（命中 PRIMARY）。 */
    ShipmentRow selectById(@Param("id") String id);

    /** 按包裹主键悲观当前读锁定（命中 PRIMARY）。 */
    ShipmentRow selectByIdForUpdate(@Param("id") String id);

    /** 按包裹主键与所属商家联合点查（命中 PRIMARY）。 */
    ShipmentRow selectByIdAndMerchantId(@Param("id") String id, @Param("merchantId") String merchantId);

    /** 按包裹主键与买方用户联合点查（命中 PRIMARY）。 */
    ShipmentRow selectByIdAndOwnerId(@Param("id") String id, @Param("ownerId") String ownerId);

    /** 按包裹主键与代发供应商联合点查（命中 PRIMARY）。 */
    ShipmentRow selectByIdAndSupplierId(@Param("id") String id, @Param("supplierId") String supplierId);

    /** P0-4 门店自提核销 O(1) 复合索引点查：命中 ix_shipment_merchant_pickup (merchant_id, state, pickup_code_hash)。 */
    ShipmentRow selectReadyPickupByCodeHash(
            @Param("merchantId") String merchantId,
            @Param("pickupCodeHash") String pickupCodeHash);

    /** P1-5：仅查达到自动确认收货截止线的快递包裹主键（覆盖命中 ix_shipment_state_method_created，支持 keyset 游标防饥饿）。 */
    List<String> selectDueExpressAutoConfirmIds(
            @Param("state") String state,
            @Param("shippedBefore") LocalDateTime shippedBefore,
            @Param("afterTime") LocalDateTime afterTime,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** P1-5：仅查已超过提货截止时间的待核销自提单主键（覆盖命中 ix_shipment_state_method_pickup_expires，支持 keyset 游标防饥饿）。 */
    List<String> selectDueReadyPickupIds(
            @Param("now") LocalDateTime now,
            @Param("afterTime") LocalDateTime afterTime,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 按订单 ID 查询关联包裹（命中 ix_shipment_order_id）。 */
    List<ShipmentRow> selectByOrderId(@Param("orderId") String orderId);

    /** 按代发派单 ID 查询关联包裹（命中 ix_shipment_dispatch_id）。 */
    List<ShipmentRow> selectByDispatchId(@Param("dispatchId") String dispatchId);

    /** 供应商视角指定状态首页查询（命中 ix_shipment_supplier_state_updated）。 */
    List<ShipmentRow> selectBySupplierAndStateFirstPage(
            @Param("supplierId") String supplierId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 供应商视角指定状态游标翻页（命中 ix_shipment_supplier_state_updated）。 */
    List<ShipmentRow> selectBySupplierAndStateAfterCursor(
            @Param("supplierId") String supplierId,
            @Param("state") String state,
            @Param("cursorUpdatedAt") LocalDateTime cursorUpdatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 供应商视角全状态首页查询（命中 ix_shipment_supplier_state_updated 前缀）。 */
    List<ShipmentRow> selectBySupplierAllStatesFirstPage(
            @Param("supplierId") String supplierId, @Param("limit") int limit);

    /** 供应商视角全状态游标翻页（命中 ix_shipment_supplier_state_updated 前缀）。 */
    List<ShipmentRow> selectBySupplierAllStatesAfterCursor(
            @Param("supplierId") String supplierId,
            @Param("cursorUpdatedAt") LocalDateTime cursorUpdatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家视角指定状态首页查询（命中 ix_shipment_merchant_state_created）。 */
    List<ShipmentRow> selectByMerchantAndStateFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角指定状态游标翻页（命中 ix_shipment_merchant_state_created）。 */
    List<ShipmentRow> selectByMerchantAndStateAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家视角全状态首页查询（命中 ix_shipment_merchant_state_created 前缀）。 */
    List<ShipmentRow> selectByMerchantAllStatesFirstPage(
            @Param("merchantId") String merchantId, @Param("limit") int limit);

    /** 商家视角全状态游标翻页（命中 ix_shipment_merchant_state_created 前缀）。 */
    List<ShipmentRow> selectByMerchantAllStatesAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角指定状态首页查询（命中 ix_shipment_owner_state_created）。 */
    List<ShipmentRow> selectByOwnerAndStateFirstPage(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 买家视角指定状态游标翻页（命中 ix_shipment_owner_state_created）。 */
    List<ShipmentRow> selectByOwnerAndStateAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角全状态首页查询（命中 ix_shipment_owner_state_created 前缀）。 */
    List<ShipmentRow> selectByOwnerAllStatesFirstPage(
            @Param("ownerId") String ownerId, @Param("limit") int limit);

    /** 买家视角全状态游标翻页（命中 ix_shipment_owner_state_created 前缀）。 */
    List<ShipmentRow> selectByOwnerAllStatesAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 查询单个包裹的全部明细行（命中 PRIMARY）。 */
    List<ShipmentLineRow> selectLinesByShipmentId(@Param("shipmentId") String shipmentId);

    /** 悲观当前读锁定单个包裹的全部明细行（命中 PRIMARY）。 */
    List<ShipmentLineRow> selectLinesByShipmentIdForUpdate(@Param("shipmentId") String shipmentId);

    /** 批量查询包裹明细行，消除 N+1（命中 PRIMARY）。 */
    List<ShipmentLineRow> selectLinesByShipmentIds(@Param("shipmentIds") List<String> shipmentIds);

    /** 写入新包裹主表记录。 */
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
    int insertShipmentLine(
            @Param("shipmentId") String shipmentId,
            @Param("lineId") String lineId,
            @Param("quantity") int quantity,
            @Param("receivedQty") int receivedQty,
            @Param("inTransitRefundedQty") int inTransitRefundedQty);

    /** 基于主键、所属商家与显式版本号执行乐观锁更新（命中 PRIMARY）。 */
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
    int updateShipmentLine(
            @Param("shipmentId") String shipmentId,
            @Param("lineId") String lineId,
            @Param("quantity") int quantity,
            @Param("receivedQty") int receivedQty,
            @Param("inTransitRefundedQty") int inTransitRefundedQty);

    /** 按复合主键删除单条被移除的包裹商品明细行（命中 PRIMARY (shipment_id, line_id)）。 */
    int deleteShipmentLine(@Param("shipmentId") String shipmentId, @Param("lineId") String lineId);
}
