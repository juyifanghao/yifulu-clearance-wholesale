package com.yifulu.market.infrastructure.mybatis.operations.query;

import com.yifulu.market.infrastructure.mybatis.tx.RelationalAggregateTable;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.SelectProvider;

/**
 * 经营看板与聚合状态统计读侧受控 MyBatis Mapper。
 *
 * <p>全部语句直查 V1 透明基线关系表覆盖/二级索引，并通过 {@code MyBatisExplainGate} 验证零 {@code ALL}、零 {@code index}。
 */
public interface DashboardQueryMapper {

    /** 按商家 ID 集合与状态分组统计聚合行数（命中商家维度索引）。 */
    @SelectProvider(type = DashboardQuerySqlProvider.class, method = "countByMerchantFiltered")
    List<MerchantCountRow> countByMerchantFiltered(
            @Param("table") RelationalAggregateTable table,
            @Param("merchantIds") List<String> merchantIds,
            @Param("state") String state);

    /** 按聚合状态分组统计行数（可选商家范围，命中主键或商家二级索引）。 */
    @SelectProvider(type = DashboardQuerySqlProvider.class, method = "countByStateFiltered")
    List<StateCountRow> countByStateFiltered(
            @Param("table") RelationalAggregateTable table,
            @Param("merchantId") String merchantId);

    /** 看板平台维度：统计窗口内新建订单数（覆盖索引 ix_trade_order_state_created）。 */
    @Select("""
            SELECT COUNT(*)
            FROM trade_order FORCE INDEX (ix_trade_order_state_created)
            WHERE state IN (
                'AWAITING_FREIGHT_QUOTE', 'AWAITING_FREIGHT_CONFIRM',
                'PENDING_PAYMENT', 'CLOSING', 'ACTIVE', 'COMPLETED', 'CLOSED', 'CANCELLED', 'PAYMENT_EXCEPTION'
            )
              AND created_at BETWEEN #{windowStart} AND #{windowEnd}
            """)
    long countOrdersCreatedPlatform(
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 看板商家维度：统计窗口内新建订单数（覆盖索引 ix_trade_order_merchant_state_created）。 */
    @Select("""
            SELECT COUNT(*)
            FROM trade_order FORCE INDEX (ix_trade_order_merchant_state_created)
            WHERE merchant_id = #{merchantId}
              AND state IN (
                  'AWAITING_FREIGHT_QUOTE', 'AWAITING_FREIGHT_CONFIRM',
                  'PENDING_PAYMENT', 'CLOSING', 'ACTIVE', 'COMPLETED', 'CLOSED', 'CANCELLED', 'PAYMENT_EXCEPTION'
              )
              AND created_at BETWEEN #{windowStart} AND #{windowEnd}
            """)
    long countOrdersCreatedByMerchant(
            @Param("merchantId") String merchantId,
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 看板平台维度：按订单状态汇总全量订单数（按状态常量走 ix_trade_order_state_created 覆盖索引 ref 计数）。 */
    @Select("""
            SELECT 'AWAITING_FREIGHT_QUOTE' AS state_key, COUNT(*) AS row_count
            FROM trade_order FORCE INDEX (ix_trade_order_state_created)
            WHERE state = 'AWAITING_FREIGHT_QUOTE'
            UNION ALL
            SELECT 'AWAITING_FREIGHT_CONFIRM' AS state_key, COUNT(*) AS row_count
            FROM trade_order FORCE INDEX (ix_trade_order_state_created)
            WHERE state = 'AWAITING_FREIGHT_CONFIRM'
            UNION ALL
            SELECT 'PENDING_PAYMENT' AS state_key, COUNT(*) AS row_count
            FROM trade_order FORCE INDEX (ix_trade_order_state_created)
            WHERE state = 'PENDING_PAYMENT'
            UNION ALL
            SELECT 'CLOSING' AS state_key, COUNT(*) AS row_count
            FROM trade_order FORCE INDEX (ix_trade_order_state_created)
            WHERE state = 'CLOSING'
            UNION ALL
            SELECT 'ACTIVE' AS state_key, COUNT(*) AS row_count
            FROM trade_order FORCE INDEX (ix_trade_order_state_created)
            WHERE state = 'ACTIVE'
            UNION ALL
            SELECT 'COMPLETED' AS state_key, COUNT(*) AS row_count
            FROM trade_order FORCE INDEX (ix_trade_order_state_created)
            WHERE state = 'COMPLETED'
            UNION ALL
            SELECT 'CLOSED' AS state_key, COUNT(*) AS row_count
            FROM trade_order FORCE INDEX (ix_trade_order_state_created)
            WHERE state = 'CLOSED'
            UNION ALL
            SELECT 'CANCELLED' AS state_key, COUNT(*) AS row_count
            FROM trade_order FORCE INDEX (ix_trade_order_state_created)
            WHERE state = 'CANCELLED'
            UNION ALL
            SELECT 'PAYMENT_EXCEPTION' AS state_key, COUNT(*) AS row_count
            FROM trade_order FORCE INDEX (ix_trade_order_state_created)
            WHERE state = 'PAYMENT_EXCEPTION'
            """)
    List<StateCountRow> countOrdersByStatePlatform();

    /** 看板商家维度：按订单状态汇总商家订单数（覆盖索引 ix_trade_order_merchant_state_created）。 */
    @Select("""
            SELECT state AS state_key, COUNT(*) AS row_count
            FROM trade_order
            WHERE merchant_id = #{merchantId}
            GROUP BY state
            """)
    List<StateCountRow> countOrdersByStateByMerchant(@Param("merchantId") String merchantId);

    /** 看板平台维度：统计公司仓待发货 ACTIVE 订单数（命中 ix_trade_order_state_freight_held 与 ix_order_line_pending_ship）。 */
    @Select("""
            SELECT COUNT(DISTINCT o.id)
            FROM trade_order o FORCE INDEX (ix_trade_order_state_freight_held)
            STRAIGHT_JOIN trade_order_line l FORCE INDEX (ix_order_line_pending_ship) ON l.order_id = o.id
            WHERE o.state = 'ACTIVE'
              AND o.freight_held_cents = 0
              AND l.fulfillment_mode = 'COMPANY_WAREHOUSE'
              AND l.quantity > l.shipped_qty + l.unshipped_refunded_qty
              AND NOT EXISTS (
                  SELECT 1
                  FROM trade_order_line l2 FORCE INDEX (ix_order_line_pending_ship)
                  WHERE l2.order_id = o.id
                    AND l2.held_cents > 0
              )
            """)
    long countPendingShipmentsPlatform();

    /** 看板商家维度：统计公司仓待发货 ACTIVE 订单数（命中 ix_trade_order_merchant_state_freight_held 与 ix_order_line_pending_ship）。 */
    @Select("""
            SELECT COUNT(DISTINCT o.id)
            FROM trade_order o FORCE INDEX (ix_trade_order_merchant_state_freight_held)
            STRAIGHT_JOIN trade_order_line l FORCE INDEX (ix_order_line_pending_ship) ON l.order_id = o.id
            WHERE o.merchant_id = #{merchantId}
              AND o.state = 'ACTIVE'
              AND o.freight_held_cents = 0
              AND l.fulfillment_mode = 'COMPANY_WAREHOUSE'
              AND l.quantity > l.shipped_qty + l.unshipped_refunded_qty
              AND NOT EXISTS (
                  SELECT 1
                  FROM trade_order_line l2 FORCE INDEX (ix_order_line_pending_ship)
                  WHERE l2.order_id = o.id
                    AND l2.held_cents > 0
              )
            """)
    long countPendingShipmentsByMerchant(@Param("merchantId") String merchantId);

    /** 看板平台维度：统计窗口内确认成功收款总额（覆盖索引 ix_payment_order_state_paid）。 */
    @Select("""
            SELECT COALESCE(SUM(amount_cents), 0)
            FROM payment_order FORCE INDEX (ix_payment_order_state_paid)
            WHERE state = 'SUCCEEDED'
              AND paid_at BETWEEN #{windowStart} AND #{windowEnd}
            """)
    long sumConfirmedPaymentsPlatform(
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 看板商家维度：统计窗口内确认成功收款总额（覆盖索引 ix_payment_order_merchant_state_paid）。 */
    @Select("""
            SELECT COALESCE(SUM(amount_cents), 0)
            FROM payment_order FORCE INDEX (ix_payment_order_merchant_state_paid)
            WHERE merchant_id = #{merchantId}
              AND state = 'SUCCEEDED'
              AND paid_at BETWEEN #{windowStart} AND #{windowEnd}
            """)
    long sumConfirmedPaymentsByMerchant(
            @Param("merchantId") String merchantId,
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 看板平台维度：按北京时间自然日汇总归属已付款订单的支付笔数与 GMV（双覆盖索引免回表）。 */
    @Select("""
            SELECT DATE_FORMAT(DATE_ADD(p.paid_at, INTERVAL 8 HOUR), '%Y-%m-%d') AS paid_day,
                   COUNT(*) AS paid_orders,
                   COALESCE(SUM(p.amount_cents), 0) AS paid_gmv_cents
            FROM payment_order p FORCE INDEX (ix_payment_order_state_paid_cover)
            STRAIGHT_JOIN trade_order o FORCE INDEX (ix_trade_order_id_merchant_paystate)
                    ON o.id = p.order_id
                   AND o.merchant_id = p.merchant_id
                   AND o.payment_state = 'PAID'
            WHERE p.state = 'SUCCEEDED'
              AND p.paid_at BETWEEN #{windowStart} AND #{windowEnd}
            GROUP BY DATE_FORMAT(DATE_ADD(p.paid_at, INTERVAL 8 HOUR), '%Y-%m-%d')
            ORDER BY paid_day ASC
            """)
    List<DailyPaidTotalRow> selectAcceptedPaymentsByDayPlatform(
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 看板商家维度：按北京时间自然日汇总归属已付款订单的支付笔数与 GMV（双覆盖索引免回表）。 */
    @Select("""
            SELECT DATE_FORMAT(DATE_ADD(p.paid_at, INTERVAL 8 HOUR), '%Y-%m-%d') AS paid_day,
                   COUNT(*) AS paid_orders,
                   COALESCE(SUM(p.amount_cents), 0) AS paid_gmv_cents
            FROM payment_order p FORCE INDEX (ix_payment_order_merchant_state_paid_cover)
            STRAIGHT_JOIN trade_order o FORCE INDEX (ix_trade_order_id_merchant_paystate)
                    ON o.id = p.order_id
                   AND o.merchant_id = p.merchant_id
                   AND o.payment_state = 'PAID'
            WHERE p.merchant_id = #{merchantId}
              AND p.state = 'SUCCEEDED'
              AND p.paid_at BETWEEN #{windowStart} AND #{windowEnd}
            GROUP BY DATE_FORMAT(DATE_ADD(p.paid_at, INTERVAL 8 HOUR), '%Y-%m-%d')
            ORDER BY paid_day ASC
            """)
    List<DailyPaidTotalRow> selectAcceptedPaymentsByDayByMerchant(
            @Param("merchantId") String merchantId,
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 看板平台维度：汇总窗口内成功退款总额与归属已付款订单的净扣减退款额（双覆盖索引免回表）。 */
    @Select("""
            SELECT COALESCE(SUM(r.amount_cents), 0) AS total_refunded_cents,
                   COALESCE(SUM(CASE WHEN o.id IS NOT NULL THEN r.amount_cents ELSE 0 END), 0)
                       AS accepted_refunded_cents
            FROM refund_order r FORCE INDEX (ix_refund_order_state_eff_cover)
            LEFT JOIN trade_order o FORCE INDEX (ix_trade_order_id_merchant_paystate)
                   ON o.id = r.order_id
                  AND o.merchant_id = r.merchant_id
                  AND o.payment_state = 'PAID'
            WHERE r.state = 'SUCCEEDED'
              AND COALESCE(r.provider_refunded_at, r.confirmed_at) BETWEEN #{windowStart} AND #{windowEnd}
            """)
    RefundSummaryRow sumSucceededRefundsPlatform(
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 看板商家维度：汇总窗口内成功退款总额与归属已付款订单的净扣减退款额（双覆盖索引免回表）。 */
    @Select("""
            SELECT COALESCE(SUM(r.amount_cents), 0) AS total_refunded_cents,
                   COALESCE(SUM(CASE WHEN o.id IS NOT NULL THEN r.amount_cents ELSE 0 END), 0)
                       AS accepted_refunded_cents
            FROM refund_order r FORCE INDEX (ix_refund_order_merchant_state_eff_cover)
            LEFT JOIN trade_order o FORCE INDEX (ix_trade_order_id_merchant_paystate)
                   ON o.id = r.order_id
                  AND o.merchant_id = r.merchant_id
                  AND o.payment_state = 'PAID'
            WHERE r.merchant_id = #{merchantId}
              AND r.state = 'SUCCEEDED'
              AND COALESCE(r.provider_refunded_at, r.confirmed_at) BETWEEN #{windowStart} AND #{windowEnd}
            """)
    RefundSummaryRow sumSucceededRefundsByMerchant(
            @Param("merchantId") String merchantId,
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 目录看板平台维度：按单状态覆盖索引 ref 点查统计清仓与批发各态商品数与有效清仓数（杜绝全索引扫描）。 */
    @Select("""
            SELECT 'CLEARANCE' AS scene,
                   'PENDING_REVIEW' AS state,
                   COUNT(*) AS total_count,
                   COALESCE(SUM(CASE WHEN expires_at > #{activeAt} THEN 1 ELSE 0 END), 0) AS active_count
            FROM clearance_lot FORCE INDEX (ix_clearance_lot_state_expires)
            WHERE state = 'PENDING_REVIEW'
            UNION ALL
            SELECT 'CLEARANCE' AS scene,
                   'PUBLISHED' AS state,
                   COUNT(*) AS total_count,
                   COALESCE(SUM(CASE WHEN expires_at > #{activeAt} THEN 1 ELSE 0 END), 0) AS active_count
            FROM clearance_lot FORCE INDEX (ix_clearance_lot_state_expires)
            WHERE state = 'PUBLISHED'
            UNION ALL
            SELECT 'CLEARANCE' AS scene,
                   'SUSPENDED' AS state,
                   COUNT(*) AS total_count,
                   COUNT(*) AS active_count
            FROM clearance_lot FORCE INDEX (ix_clearance_lot_state_expires)
            WHERE state = 'SUSPENDED'
            UNION ALL
            SELECT 'WHOLESALE' AS scene,
                   'PENDING_REVIEW' AS state,
                   COUNT(*) AS total_count,
                   COUNT(*) AS active_count
            FROM wholesale_offer FORCE INDEX (ix_wholesale_offer_public_browse)
            WHERE state = 'PENDING_REVIEW'
            UNION ALL
            SELECT 'WHOLESALE' AS scene,
                   'PUBLISHED' AS state,
                   COUNT(*) AS total_count,
                   COUNT(*) AS active_count
            FROM wholesale_offer FORCE INDEX (ix_wholesale_offer_public_browse)
            WHERE state = 'PUBLISHED'
            UNION ALL
            SELECT 'WHOLESALE' AS scene,
                   'SUSPENDED' AS state,
                   COUNT(*) AS total_count,
                   COUNT(*) AS active_count
            FROM wholesale_offer FORCE INDEX (ix_wholesale_offer_public_browse)
            WHERE state = 'SUSPENDED'
            """)
    List<CatalogSceneStateRow> selectCatalogDashboardPlatform(@Param("activeAt") LocalDateTime activeAt);

    /** 目录看板商家维度：直查 clearance_lot 与 wholesale_offer 按商家与状态统计商品数与有效清仓数。 */
    @Select("""
            SELECT 'CLEARANCE' AS scene,
                   state AS state,
                   COUNT(*) AS total_count,
                   COALESCE(SUM(CASE WHEN expires_at > #{activeAt} THEN 1 ELSE 0 END), 0) AS active_count
            FROM clearance_lot FORCE INDEX (ix_clearance_lot_merchant_state)
            WHERE merchant_id = #{merchantId}
              AND state IN ('PENDING_REVIEW', 'PUBLISHED', 'REJECTED', 'SUSPENDED')
            GROUP BY state
            UNION ALL
            SELECT 'WHOLESALE' AS scene,
                   state AS state,
                   COUNT(*) AS total_count,
                   COUNT(*) AS active_count
            FROM wholesale_offer FORCE INDEX (ix_wholesale_offer_merchant_state)
            WHERE merchant_id = #{merchantId}
              AND state IN ('PENDING_REVIEW', 'PUBLISHED', 'REJECTED', 'SUSPENDED')
            GROUP BY state
            """)
    List<CatalogSceneStateRow> selectCatalogDashboardByMerchant(
            @Param("merchantId") String merchantId,
            @Param("activeAt") LocalDateTime activeAt);

    /** 目录看板商家维度：按 #330/#483/#686 统一口径分场景统计在售低库存项数量（仅 PUBLISHED、排除 TAKE_ALL 与已过期清仓，批发按 max(5, min_order_qty)）。 */
    @Select("""
            SELECT (
                SELECT COUNT(*)
                FROM wholesale_offer wo FORCE INDEX (ix_wholesale_offer_merchant_state)
                INNER JOIN inventory_item inv
                        ON inv.id = wo.stock_id
                WHERE wo.merchant_id = #{merchantId}
                  AND wo.state = 'PUBLISHED'
                  AND ((inv.on_hand - inv.reserved) <= 5 OR (inv.on_hand - inv.reserved) <= wo.min_order_qty)
            ) AS wholesale_low_stock,
            (
                SELECT COUNT(*)
                FROM clearance_lot cl FORCE INDEX (ix_clearance_lot_merchant_state)
                INNER JOIN inventory_item inv
                        ON inv.id = cl.stock_id
                WHERE cl.merchant_id = #{merchantId}
                  AND cl.state = 'PUBLISHED'
                  AND cl.sale_mode <> 'TAKE_ALL'
                  AND cl.expires_at > #{activeAt}
                  AND (inv.on_hand - inv.reserved) <= 5
            ) AS clearance_low_stock
            """)
    MerchantLowStockRow countMerchantLowStockItems(
            @Param("merchantId") String merchantId,
            @Param("activeAt") LocalDateTime activeAt);

    /** 商家经营看板：统计当前仍可响应的待处理清仓议价单数（命中 ix_quotation_merchant_state_lot 与主键，含实时库存 >= 议价数量校验）。 */
    @Select("""
            SELECT COUNT(*)
            FROM quotation q FORCE INDEX (ix_quotation_merchant_state_lot)
            INNER JOIN clearance_lot cl
                    ON cl.id = q.lot_id
                   AND cl.version = q.lot_version
                   AND cl.state = 'PUBLISHED'
                   AND cl.expires_at > #{activeAt}
            INNER JOIN inventory_item inv
                    ON inv.id = cl.stock_id
                   AND (inv.on_hand - inv.reserved) >= q.quantity
            WHERE q.merchant_id = #{merchantId}
              AND q.state = 'REQUESTED'
              AND (q.expires_at IS NULL OR q.expires_at > #{activeAt})
            """)
    long countActionablePendingQuotes(
            @Param("merchantId") String merchantId,
            @Param("activeAt") LocalDateTime activeAt);

    /** 商家经营看板：统计当前仍可接待的待处理清仓看货预约单数（命中 ix_appointment_merchant_state 与主键，排除已过期/批次不可售/无库存预约）。 */
    @Select("""
            SELECT COUNT(*)
            FROM appointment a FORCE INDEX (ix_appointment_merchant_state)
            INNER JOIN clearance_lot cl
                    ON cl.id = a.lot_id
                   AND cl.state = 'PUBLISHED'
                   AND cl.expires_at > #{activeAt}
            INNER JOIN inventory_item inv
                    ON inv.id = cl.stock_id
                   AND (inv.on_hand - inv.reserved) > 0
            WHERE a.merchant_id = #{merchantId}
              AND a.state = 'REQUESTED'
              AND a.requested_at > #{activeAt}
            """)
    long countActionablePendingAppointments(
            @Param("merchantId") String merchantId,
            @Param("activeAt") LocalDateTime activeAt);

    /** 买家个人中心看板：按订单状态汇总买家在窗口内的订单数量（覆盖索引 ix_trade_order_owner_state_created）。 */
    @Select("""
            SELECT state AS state_key, COUNT(*) AS row_count
            FROM trade_order FORCE INDEX (ix_trade_order_owner_state_created)
            WHERE owner_id = #{buyerId}
              AND state IN (
                  'AWAITING_FREIGHT_QUOTE', 'AWAITING_FREIGHT_CONFIRM',
                  'PENDING_PAYMENT', 'CLOSING', 'ACTIVE', 'COMPLETED', 'CLOSED', 'CANCELLED', 'PAYMENT_EXCEPTION'
              )
              AND created_at BETWEEN #{windowStart} AND #{windowEnd}
            GROUP BY state
            """)
    List<StateCountRow> countOrdersByStateByBuyer(
            @Param("buyerId") String buyerId,
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 买家个人中心看板：统计买家待响应/已报价/已确认且仍有效的清仓议价单数（命中 ix_quotation_owner_state 与主键，对齐 countsAsPendingInquiry）。 */
    @Select("""
            SELECT COUNT(*)
            FROM quotation q FORCE INDEX (ix_quotation_owner_state)
            STRAIGHT_JOIN clearance_lot cl
                    ON cl.id = q.lot_id
                   AND cl.version = q.lot_version
                   AND cl.state = 'PUBLISHED'
                   AND cl.expires_at > #{activeAt}
            STRAIGHT_JOIN inventory_item inv
                    ON inv.id = cl.stock_id
                   AND (inv.on_hand - inv.reserved) >= q.quantity
            WHERE q.owner_id = #{buyerId}
              AND q.state IN ('REQUESTED', 'ISSUED', 'ACCEPTED')
              AND (q.expires_at IS NULL OR q.expires_at > #{activeAt})
            """)
    long countBuyerPendingQuotes(
            @Param("buyerId") String buyerId,
            @Param("activeAt") LocalDateTime activeAt);

    /** 买家个人中心看板：统计买家当前仍有效的看货预约数（命中 ix_appointment_owner_state 与主键，排除已过期/批次不可售/无库存预约）。 */
    @Select("""
            SELECT COUNT(*)
            FROM appointment a FORCE INDEX (ix_appointment_owner_state)
            STRAIGHT_JOIN clearance_lot cl
                    ON cl.id = a.lot_id
                   AND cl.state = 'PUBLISHED'
                   AND cl.expires_at > #{activeAt}
            STRAIGHT_JOIN inventory_item inv
                    ON inv.id = cl.stock_id
                   AND (inv.on_hand - inv.reserved) > 0
            WHERE a.owner_id = #{buyerId}
              AND a.state IN ('REQUESTED', 'ACCEPTED')
              AND a.requested_at > #{activeAt}
            """)
    long countBuyerPendingAppointments(
            @Param("buyerId") String buyerId,
            @Param("activeAt") LocalDateTime activeAt);

    /** 买家个人中心看板：统计买家进行中售后工单数（覆盖索引 ix_after_sales_owner_state_created，含待买家申诉的 REJECTED，排除 REFUNDED/CLOSED/WITHDRAWN）。 */
    @Select("""
            SELECT COUNT(*)
            FROM after_sales_case FORCE INDEX (ix_after_sales_owner_state_created)
            WHERE owner_id = #{buyerId}
              AND state NOT IN ('REFUNDED', 'CLOSED', 'WITHDRAWN')
            """)
    long countBuyerPendingAfterSales(@Param("buyerId") String buyerId);
}
