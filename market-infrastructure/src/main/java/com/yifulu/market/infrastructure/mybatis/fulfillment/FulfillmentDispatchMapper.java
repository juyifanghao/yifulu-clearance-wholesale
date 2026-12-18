package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 供应商代发派单主表（{@code fulfillment_dispatch}）与明细表（{@code fulfillment_dispatch_line}）受控 MyBatis Mapper。 */
public interface FulfillmentDispatchMapper {

    /** 按派单主键点查（命中 PRIMARY）。 */
    FulfillmentDispatchRow selectById(@Param("id") String id);

    /** 按派单主键悲观当前读锁定（命中 PRIMARY）。 */
    FulfillmentDispatchRow selectByIdForUpdate(@Param("id") String id);

    /** 按派单主键与所属商家联合点查，阻断跨商家访问（命中 PRIMARY）。 */
    FulfillmentDispatchRow selectByIdAndMerchantId(@Param("id") String id, @Param("merchantId") String merchantId);

    /** 按派单主键与代发供应商联合点查，阻断跨供应商访问（命中 PRIMARY）。 */
    FulfillmentDispatchRow selectByIdAndSupplierId(@Param("id") String id, @Param("supplierId") String supplierId);

    /** 按订单与供应商唯一键精确反查（命中 uk_dispatch_order_supplier）。 */
    FulfillmentDispatchRow selectByOrderIdAndSupplierId(
            @Param("orderId") String orderId, @Param("supplierId") String supplierId);

    /** 按订单与供应商唯一键点查派单主键（覆盖命中 uk_dispatch_order_supplier）。 */
    String selectIdByOrderIdAndSupplierId(
            @Param("orderId") String orderId, @Param("supplierId") String supplierId);

    /** 供应商视角指定状态首页查询（命中 ix_dispatch_supplier_state_updated）。 */
    List<FulfillmentDispatchRow> selectBySupplierAndStateFirstPage(
            @Param("supplierId") String supplierId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 供应商视角指定状态游标翻页（命中 ix_dispatch_supplier_state_updated）。 */
    List<FulfillmentDispatchRow> selectBySupplierAndStateAfterCursor(
            @Param("supplierId") String supplierId,
            @Param("state") String state,
            @Param("cursorUpdatedAt") LocalDateTime cursorUpdatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 供应商视角全状态首页查询（命中 ix_dispatch_supplier_state_updated 前缀）。 */
    List<FulfillmentDispatchRow> selectBySupplierAllStatesFirstPage(
            @Param("supplierId") String supplierId,
            @Param("limit") int limit);

    /** 供应商视角全状态游标翻页（命中 ix_dispatch_supplier_state_updated 前缀）。 */
    List<FulfillmentDispatchRow> selectBySupplierAllStatesAfterCursor(
            @Param("supplierId") String supplierId,
            @Param("cursorUpdatedAt") LocalDateTime cursorUpdatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家视角指定状态首页查询（命中 ix_dispatch_merchant_state_created）。 */
    List<FulfillmentDispatchRow> selectByMerchantAndStateFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角指定状态游标翻页（命中 ix_dispatch_merchant_state_created）。 */
    List<FulfillmentDispatchRow> selectByMerchantAndStateAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家视角全状态首页查询（命中 ix_dispatch_merchant_state_created 前缀）。 */
    List<FulfillmentDispatchRow> selectByMerchantAllStatesFirstPage(
            @Param("merchantId") String merchantId,
            @Param("limit") int limit);

    /** 商家视角全状态游标翻页（命中 ix_dispatch_merchant_state_created 前缀）。 */
    List<FulfillmentDispatchRow> selectByMerchantAllStatesAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 查询单个派单的全部明细行（命中 PRIMARY）。 */
    List<FulfillmentDispatchLineRow> selectLinesByDispatchId(@Param("dispatchId") String dispatchId);

    /** 悲观当前读锁定单个派单的全部明细行（命中 PRIMARY）。 */
    List<FulfillmentDispatchLineRow> selectLinesByDispatchIdForUpdate(@Param("dispatchId") String dispatchId);

    /** 按派单 ID 集合批量查询明细行，消除 N+1（命中 PRIMARY）。 */
    List<FulfillmentDispatchLineRow> selectLinesByDispatchIds(@Param("dispatchIds") List<String> dispatchIds);

    /** 写入代发派单主表记录。 */
    int insertDispatch(
            @Param("id") String id,
            @Param("version") long version,
            @Param("merchantId") String merchantId,
            @Param("orderId") String orderId,
            @Param("supplierId") String supplierId,
            @Param("scene") String scene,
            @Param("receiver") String receiver,
            @Param("phoneEnc") String phoneEnc,
            @Param("address") String address,
            @Param("state") String state,
            @Param("createdAt") LocalDateTime createdAt,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 写入单条代发派单商品明细行。 */
    int insertDispatchLine(
            @Param("dispatchId") String dispatchId,
            @Param("lineId") String lineId,
            @Param("listingId") String listingId,
            @Param("title") String title,
            @Param("supplierSkuCode") String supplierSkuCode,
            @Param("quantity") int quantity,
            @Param("supplierCostCents") Long supplierCostCents,
            @Param("shippedQty") int shippedQty,
            @Param("refundedQty") int refundedQty);

    /** 基于主键、所属商家与显式版本号执行乐观锁更新（命中 PRIMARY）。 */
    int updateDispatchOptimistic(
            @Param("id") String id,
            @Param("merchantId") String merchantId,
            @Param("receiver") String receiver,
            @Param("phoneEnc") String phoneEnc,
            @Param("address") String address,
            @Param("state") String state,
            @Param("expectedVersion") long expectedVersion);

    /** 按复合主键增量更新单条代发派单明细行（命中 PRIMARY (dispatch_id, line_id)）。 */
    int updateDispatchLine(
            @Param("dispatchId") String dispatchId,
            @Param("lineId") String lineId,
            @Param("listingId") String listingId,
            @Param("title") String title,
            @Param("supplierSkuCode") String supplierSkuCode,
            @Param("quantity") int quantity,
            @Param("supplierCostCents") Long supplierCostCents,
            @Param("shippedQty") int shippedQty,
            @Param("refundedQty") int refundedQty);

    /** 按复合主键删除单条被移除的代发派单明细行（命中 PRIMARY (dispatch_id, line_id)）。 */
    int deleteDispatchLine(@Param("dispatchId") String dispatchId, @Param("lineId") String lineId);
}
