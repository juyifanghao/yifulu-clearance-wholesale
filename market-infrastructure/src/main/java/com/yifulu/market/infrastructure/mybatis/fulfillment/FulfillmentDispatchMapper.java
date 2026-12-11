package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 供应商代发派单主表（{@code fulfillment_dispatch}）与明细表（{@code fulfillment_dispatch_line}）受控 MyBatis Mapper。 */
public interface FulfillmentDispatchMapper {

    /** 按派单主键点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   order_id,
                   supplier_id,
                   scene,
                   receiver,
                   phone_enc,
                   address,
                   state,
                   created_at,
                   updated_at
            FROM fulfillment_dispatch
            WHERE id = #{id}
            """)
    FulfillmentDispatchRow selectById(@Param("id") String id);

    /** 按派单主键悲观当前读锁定（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   order_id,
                   supplier_id,
                   scene,
                   receiver,
                   phone_enc,
                   address,
                   state,
                   created_at,
                   updated_at
            FROM fulfillment_dispatch
            WHERE id = #{id}
            FOR UPDATE
            """)
    FulfillmentDispatchRow selectByIdForUpdate(@Param("id") String id);

    /** 按派单主键与所属商家联合点查，阻断跨商家访问（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   order_id,
                   supplier_id,
                   scene,
                   receiver,
                   phone_enc,
                   address,
                   state,
                   created_at,
                   updated_at
            FROM fulfillment_dispatch
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    FulfillmentDispatchRow selectByIdAndMerchantId(@Param("id") String id, @Param("merchantId") String merchantId);

    /** 按派单主键与代发供应商联合点查，阻断跨供应商访问（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   order_id,
                   supplier_id,
                   scene,
                   receiver,
                   phone_enc,
                   address,
                   state,
                   created_at,
                   updated_at
            FROM fulfillment_dispatch
            WHERE id = #{id}
              AND supplier_id = #{supplierId}
            """)
    FulfillmentDispatchRow selectByIdAndSupplierId(@Param("id") String id, @Param("supplierId") String supplierId);

    /** 按订单与供应商唯一键精确反查（命中 uk_dispatch_order_supplier）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   order_id,
                   supplier_id,
                   scene,
                   receiver,
                   phone_enc,
                   address,
                   state,
                   created_at,
                   updated_at
            FROM fulfillment_dispatch
            WHERE order_id = #{orderId}
              AND supplier_id = #{supplierId}
            """)
    FulfillmentDispatchRow selectByOrderIdAndSupplierId(
            @Param("orderId") String orderId, @Param("supplierId") String supplierId);

    /** 按订单与供应商唯一键点查派单主键（覆盖命中 uk_dispatch_order_supplier）。 */
    @Select("""
            SELECT id
            FROM fulfillment_dispatch
            WHERE order_id = #{orderId}
              AND supplier_id = #{supplierId}
            """)
    String selectIdByOrderIdAndSupplierId(
            @Param("orderId") String orderId, @Param("supplierId") String supplierId);

    /** 供应商视角指定状态首页查询（命中 ix_dispatch_supplier_state_updated）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   order_id,
                   supplier_id,
                   scene,
                   receiver,
                   phone_enc,
                   address,
                   state,
                   created_at,
                   updated_at
            FROM fulfillment_dispatch USE INDEX (ix_dispatch_supplier_state_updated)
            WHERE supplier_id = #{supplierId}
              AND state = #{state}
            ORDER BY updated_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<FulfillmentDispatchRow> selectBySupplierAndStateFirstPage(
            @Param("supplierId") String supplierId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 供应商视角指定状态游标翻页（命中 ix_dispatch_supplier_state_updated）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   order_id,
                   supplier_id,
                   scene,
                   receiver,
                   phone_enc,
                   address,
                   state,
                   created_at,
                   updated_at
            FROM fulfillment_dispatch USE INDEX (ix_dispatch_supplier_state_updated)
            WHERE supplier_id = #{supplierId}
              AND state = #{state}
              AND updated_at <= #{cursorUpdatedAt}
              AND (updated_at < #{cursorUpdatedAt} OR id < #{cursorId})
            ORDER BY updated_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<FulfillmentDispatchRow> selectBySupplierAndStateAfterCursor(
            @Param("supplierId") String supplierId,
            @Param("state") String state,
            @Param("cursorUpdatedAt") LocalDateTime cursorUpdatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 供应商视角全状态首页查询（命中 ix_dispatch_supplier_state_updated 前缀）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   order_id,
                   supplier_id,
                   scene,
                   receiver,
                   phone_enc,
                   address,
                   state,
                   created_at,
                   updated_at
            FROM fulfillment_dispatch USE INDEX (ix_dispatch_supplier_state_updated)
            WHERE supplier_id = #{supplierId}
            ORDER BY updated_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<FulfillmentDispatchRow> selectBySupplierAllStatesFirstPage(
            @Param("supplierId") String supplierId,
            @Param("limit") int limit);

    /** 供应商视角全状态游标翻页（命中 ix_dispatch_supplier_state_updated 前缀）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   order_id,
                   supplier_id,
                   scene,
                   receiver,
                   phone_enc,
                   address,
                   state,
                   created_at,
                   updated_at
            FROM fulfillment_dispatch USE INDEX (ix_dispatch_supplier_state_updated)
            WHERE supplier_id = #{supplierId}
              AND (updated_at < #{cursorUpdatedAt} OR (updated_at = #{cursorUpdatedAt} AND id < #{cursorId}))
            ORDER BY updated_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<FulfillmentDispatchRow> selectBySupplierAllStatesAfterCursor(
            @Param("supplierId") String supplierId,
            @Param("cursorUpdatedAt") LocalDateTime cursorUpdatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家视角指定状态首页查询（命中 ix_dispatch_merchant_state_created）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   order_id,
                   supplier_id,
                   scene,
                   receiver,
                   phone_enc,
                   address,
                   state,
                   created_at,
                   updated_at
            FROM fulfillment_dispatch USE INDEX (ix_dispatch_merchant_state_created)
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<FulfillmentDispatchRow> selectByMerchantAndStateFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角指定状态游标翻页（命中 ix_dispatch_merchant_state_created）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   order_id,
                   supplier_id,
                   scene,
                   receiver,
                   phone_enc,
                   address,
                   state,
                   created_at,
                   updated_at
            FROM fulfillment_dispatch USE INDEX (ix_dispatch_merchant_state_created)
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
              AND created_at <= #{cursorCreatedAt}
              AND (created_at < #{cursorCreatedAt} OR id < #{cursorId})
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<FulfillmentDispatchRow> selectByMerchantAndStateAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家视角全状态首页查询（命中 ix_dispatch_merchant_state_created 前缀）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   order_id,
                   supplier_id,
                   scene,
                   receiver,
                   phone_enc,
                   address,
                   state,
                   created_at,
                   updated_at
            FROM fulfillment_dispatch USE INDEX (ix_dispatch_merchant_state_created)
            WHERE merchant_id = #{merchantId}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<FulfillmentDispatchRow> selectByMerchantAllStatesFirstPage(
            @Param("merchantId") String merchantId,
            @Param("limit") int limit);

    /** 商家视角全状态游标翻页（命中 ix_dispatch_merchant_state_created 前缀）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   order_id,
                   supplier_id,
                   scene,
                   receiver,
                   phone_enc,
                   address,
                   state,
                   created_at,
                   updated_at
            FROM fulfillment_dispatch USE INDEX (ix_dispatch_merchant_state_created)
            WHERE merchant_id = #{merchantId}
              AND (created_at < #{cursorCreatedAt} OR (created_at = #{cursorCreatedAt} AND id < #{cursorId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<FulfillmentDispatchRow> selectByMerchantAllStatesAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 查询单个派单的全部明细行（命中 PRIMARY）。 */
    @Select("""
            SELECT dispatch_id,
                   line_id,
                   listing_id,
                   title,
                   supplier_sku_code,
                   quantity,
                   supplier_cost_cents,
                   shipped_qty,
                   refunded_qty
            FROM fulfillment_dispatch_line
            WHERE dispatch_id = #{dispatchId}
            ORDER BY line_id ASC
            """)
    List<FulfillmentDispatchLineRow> selectLinesByDispatchId(@Param("dispatchId") String dispatchId);

    /** 悲观当前读锁定单个派单的全部明细行（命中 PRIMARY）。 */
    @Select("""
            SELECT dispatch_id,
                   line_id,
                   listing_id,
                   title,
                   supplier_sku_code,
                   quantity,
                   supplier_cost_cents,
                   shipped_qty,
                   refunded_qty
            FROM fulfillment_dispatch_line
            WHERE dispatch_id = #{dispatchId}
            ORDER BY line_id ASC
            FOR UPDATE
            """)
    List<FulfillmentDispatchLineRow> selectLinesByDispatchIdForUpdate(@Param("dispatchId") String dispatchId);

    /** 按派单 ID 集合批量查询明细行，消除 N+1（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT dispatch_id,
                   line_id,
                   listing_id,
                   title,
                   supplier_sku_code,
                   quantity,
                   supplier_cost_cents,
                   shipped_qty,
                   refunded_qty
            FROM fulfillment_dispatch_line
            WHERE dispatch_id IN
            <foreach collection="dispatchIds" item="did" open="(" separator="," close=")">
                #{did}
            </foreach>
            ORDER BY dispatch_id ASC, line_id ASC
            </script>
            """)
    List<FulfillmentDispatchLineRow> selectLinesByDispatchIds(@Param("dispatchIds") List<String> dispatchIds);

    /** 写入代发派单主表记录。 */
    @Insert("""
            INSERT INTO fulfillment_dispatch (
                id,
                version,
                merchant_id,
                order_id,
                supplier_id,
                scene,
                receiver,
                phone_enc,
                address,
                state,
                created_at,
                updated_at
            ) VALUES (
                #{id},
                #{version},
                #{merchantId},
                #{orderId},
                #{supplierId},
                #{scene},
                #{receiver},
                #{phoneEnc},
                #{address},
                #{state},
                #{createdAt},
                #{updatedAt}
            )
            """)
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
    @Insert("""
            INSERT INTO fulfillment_dispatch_line (
                dispatch_id,
                line_id,
                listing_id,
                title,
                supplier_sku_code,
                quantity,
                supplier_cost_cents,
                shipped_qty,
                refunded_qty
            ) VALUES (
                #{dispatchId},
                #{lineId},
                #{listingId},
                #{title},
                #{supplierSkuCode},
                #{quantity},
                #{supplierCostCents},
                #{shippedQty},
                #{refundedQty}
            )
            """)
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
    @Update("""
            UPDATE fulfillment_dispatch
            SET version = version + 1,
                receiver = #{receiver},
                phone_enc = #{phoneEnc},
                address = #{address},
                state = #{state},
                updated_at = UTC_TIMESTAMP(3)
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
              AND version = #{expectedVersion}
            """)
    int updateDispatchOptimistic(
            @Param("id") String id,
            @Param("merchantId") String merchantId,
            @Param("receiver") String receiver,
            @Param("phoneEnc") String phoneEnc,
            @Param("address") String address,
            @Param("state") String state,
            @Param("expectedVersion") long expectedVersion);

    /** 按复合主键增量更新单条代发派单明细行（命中 PRIMARY (dispatch_id, line_id)）。 */
    @Update("""
            UPDATE fulfillment_dispatch_line
            SET listing_id = #{listingId},
                title = #{title},
                supplier_sku_code = #{supplierSkuCode},
                quantity = #{quantity},
                supplier_cost_cents = #{supplierCostCents},
                shipped_qty = #{shippedQty},
                refunded_qty = #{refundedQty}
            WHERE dispatch_id = #{dispatchId}
              AND line_id = #{lineId}
            """)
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
    @Delete("""
            DELETE FROM fulfillment_dispatch_line
            WHERE dispatch_id = #{dispatchId}
              AND line_id = #{lineId}
            """)
    int deleteDispatchLine(@Param("dispatchId") String dispatchId, @Param("lineId") String lineId);
}
