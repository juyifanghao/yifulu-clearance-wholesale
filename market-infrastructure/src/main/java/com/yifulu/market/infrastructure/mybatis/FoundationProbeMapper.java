package com.yifulu.market.infrastructure.mybatis;

import com.yifulu.market.infrastructure.mybatis.row.DashboardAmountSummaryRow;
import com.yifulu.market.infrastructure.mybatis.row.MeRoleBindingRow;
import com.yifulu.market.infrastructure.mybatis.row.MeSupplierRow;
import com.yifulu.market.infrastructure.mybatis.row.PaymentOrderRow;
import com.yifulu.market.infrastructure.mybatis.row.PickupPointRow;
import com.yifulu.market.infrastructure.mybatis.row.ShipmentSummaryRow;
import com.yifulu.market.infrastructure.mybatis.row.SupplierReconciliationRow;
import com.yifulu.market.infrastructure.mybatis.row.TradeOrderSummaryRow;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/**
 * 阶段 2 数据层底座代表性基准 Mapper。
 *
 * <p>覆盖 W6 100k 基线暴露的全部高危查询与写入路径（/api/me 角色与供应商反查、商家订单分页、
 * 按 order_id 查支付与包裹、供应商包裹分页、自提点游标分页、7 日看板覆盖索引聚合、代发对账 JOIN、
 * 盲索引检索、乐观锁版本更新与会话清理），并接受 {@link MyBatisExplainGate} 的全量真实 MySQL EXPLAIN 校验。
 */
public interface FoundationProbeMapper {

    /** /api/me：按用户 ID 走 ix_role_binding_user_enabled_scope 点查有效角色绑定。 */
    @Select("""
            SELECT rb.id AS binding_id,
                   rb.scope_type,
                   rb.scope_id,
                   rb.role_id,
                   rd.code AS role_code,
                   rd.name AS role_name
            FROM role_binding rb
            INNER JOIN role_definition rd ON rd.id = rb.role_id
            WHERE rb.user_id = #{userId}
              AND rb.enabled = 1
              AND rd.enabled = 1
            ORDER BY rb.scope_type ASC, rb.scope_id ASC, rb.role_id ASC
            """)
    List<MeRoleBindingRow> selectActiveRoleBindingsByUserId(@Param("userId") String userId);

    /** /api/me：按用户 ID 走 ix_supplier_member_user 反查启用中的供应商归属。 */
    @Select("""
            SELECT sup.id AS supplier_id,
                   sup.merchant_id,
                   sup.name AS supplier_name,
                   sup.state
            FROM supplier_member sm
            INNER JOIN supplier sup ON sup.id = sm.supplier_id
            WHERE sm.user_id = #{userId}
              AND sup.state = 'ACTIVE'
            ORDER BY sm.supplier_id ASC
            """)
    List<MeSupplierRow> selectActiveSuppliersByUserId(@Param("userId") String userId);

    /** 商家视角订单分页：走 ix_trade_order_merchant_state_created 复合索引。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   state,
                   payment_state,
                   total_cents,
                   receiver_enc,
                   phone_enc,
                   address_enc,
                   created_at
            FROM trade_order
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit} OFFSET #{offset}
            """)
    List<TradeOrderSummaryRow> selectMerchantOrdersPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit,
            @Param("offset") int offset);

    /** 按订单 ID 查支付单：走 ix_payment_order_order_id 二级索引。 */
    @Select("""
            SELECT id,
                   version,
                   order_id,
                   merchant_id,
                   channel,
                   amount_cents,
                   refunded_cents,
                   state,
                   paid_at
            FROM payment_order
            WHERE order_id = #{orderId}
            ORDER BY created_at DESC, id DESC
            """)
    List<PaymentOrderRow> selectPaymentsByOrderId(@Param("orderId") String orderId);

    /** 按订单 ID 查包裹：走 ix_shipment_order_id 二级索引。 */
    @Select("""
            SELECT id,
                   version,
                   order_id,
                   merchant_id,
                   supplier_id,
                   method,
                   carrier,
                   tracking_no,
                   state,
                   updated_at
            FROM shipment
            WHERE order_id = #{orderId}
            ORDER BY created_at DESC, id DESC
            """)
    List<ShipmentSummaryRow> selectShipmentsByOrderId(@Param("orderId") String orderId);

    /** 供应商视角包裹分页：走 ix_shipment_supplier_state_updated 复合索引，杜绝全库扫包裹。 */
    @Select("""
            SELECT id,
                   version,
                   order_id,
                   merchant_id,
                   supplier_id,
                   method,
                   carrier,
                   tracking_no,
                   state,
                   updated_at
            FROM shipment
            WHERE supplier_id = #{supplierId}
              AND state = #{state}
            ORDER BY updated_at DESC, id DESC
            LIMIT #{limit} OFFSET #{offset}
            """)
    List<ShipmentSummaryRow> selectSupplierShipmentsPage(
            @Param("supplierId") String supplierId,
            @Param("state") String state,
            @Param("limit") int limit,
            @Param("offset") int offset);

    /** 商家自提点游标分页：走 ix_pickup_point_merchant_enabled，告别 9 万自提点一次全拉。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   name,
                   address_enc,
                   contact_phone_enc,
                   business_hours,
                   enabled
            FROM pickup_point
            WHERE merchant_id = #{merchantId}
              AND enabled = 1
              AND id > #{afterId}
            ORDER BY id ASC
            LIMIT #{limit}
            """)
    List<PickupPointRow> selectMerchantPickupPointsPage(
            @Param("merchantId") String merchantId,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 商家 7 日订单看板聚合：直接命中 ix_trade_order_merchant_state_paid 覆盖索引。 */
    @Select("""
            SELECT COUNT(*) AS record_count,
                   COALESCE(SUM(total_cents), 0) AS total_amount_cents,
                   0 AS secondary_amount_cents
            FROM trade_order
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
              AND paid_at >= #{sincePaidAt}
            """)
    DashboardAmountSummaryRow selectMerchantDashboard7dOrders(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("sincePaidAt") LocalDateTime sincePaidAt);

    /** 商家 7 日支付看板聚合：直接命中 ix_payment_order_merchant_state_paid 覆盖索引。 */
    @Select("""
            SELECT COUNT(*) AS record_count,
                   COALESCE(SUM(amount_cents), 0) AS total_amount_cents,
                   COALESCE(SUM(refunded_cents), 0) AS secondary_amount_cents
            FROM payment_order
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
              AND paid_at >= #{sincePaidAt}
            """)
    DashboardAmountSummaryRow selectMerchantDashboard7dPayments(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("sincePaidAt") LocalDateTime sincePaidAt);

    /** 平台 7 日支付看板聚合：直接命中 ix_payment_order_state_paid 覆盖索引。 */
    @Select("""
            SELECT COUNT(*) AS record_count,
                   COALESCE(SUM(amount_cents), 0) AS total_amount_cents,
                   COALESCE(SUM(refunded_cents), 0) AS secondary_amount_cents
            FROM payment_order
            WHERE state = #{state}
              AND paid_at >= #{sincePaidAt}
            """)
    DashboardAmountSummaryRow selectPlatformDashboard7dPayments(
            @Param("state") String state,
            @Param("sincePaidAt") LocalDateTime sincePaidAt);

    /** 供应商代发对账明细：通过关系表 JOIN 消除全扫包裹与逐单 N+1 查询。 */
    @Select("""
            SELECT fd.id AS dispatch_id,
                   fd.order_id,
                   fd.supplier_id,
                   fd.state AS dispatch_state,
                   ord.state AS order_state,
                   fdl.line_id,
                   fdl.supplier_sku_code,
                   fdl.quantity,
                   fdl.shipped_qty,
                   fdl.refunded_qty,
                   fdl.supplier_cost_cents
            FROM fulfillment_dispatch fd FORCE INDEX (ix_dispatch_merchant_supplier_created)
            INNER JOIN fulfillment_dispatch_line fdl ON fdl.dispatch_id = fd.id
            INNER JOIN trade_order ord ON ord.id = fd.order_id
            WHERE fd.merchant_id = #{merchantId}
              AND fd.supplier_id = #{supplierId}
              AND fd.state = #{state}
              AND fd.created_at >= #{sinceCreatedAt}
            ORDER BY fd.created_at DESC, fd.id DESC
            LIMIT #{limit}
            """)
    List<SupplierReconciliationRow> selectSupplierReconciliation(
            @Param("merchantId") String merchantId,
            @Param("supplierId") String supplierId,
            @Param("state") String state,
            @Param("sinceCreatedAt") LocalDateTime sinceCreatedAt,
            @Param("limit") int limit);

    /** 订单主键点查：供字段级加密解密闭环核验。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   state,
                   payment_state,
                   total_cents,
                   receiver_enc,
                   phone_enc,
                   address_enc,
                   created_at
            FROM trade_order
            WHERE id = #{id}
            """)
    TradeOrderSummaryRow selectTradeOrderById(@Param("id") String id);

    /** 收货手机号盲索引精确检索订单：命中 ix_trade_order_phone_bidx 覆盖索引。 */
    @Select("""
            SELECT id
            FROM trade_order
            WHERE phone_bidx = #{phoneBidx}
            LIMIT #{limit}
            """)
    List<String> selectTradeOrderIdsByPhoneBlindIndex(
            @Param("phoneBidx") String phoneBidx,
            @Param("limit") int limit);

    /** 显式乐观锁更新：WHERE id = #{id} AND version = #{expectedVersion}，并发冲突返回影响行数 0。 */
    @Update("""
            UPDATE trade_order
            SET state = #{nextState},
                version = version + 1,
                updated_at = #{updatedAt}
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateTradeOrderStateOptimistic(
            @Param("id") String id,
            @Param("nextState") String nextState,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);

    /** 已吊销会话按主键显式清理：供 EXPLAIN 门禁验证 DELETE 语句索引命中。 */
    @Delete("""
            DELETE FROM user_session
            WHERE id = #{id}
              AND revoked = 1
            """)
    int deleteRevokedSessionById(@Param("id") String id);
}
