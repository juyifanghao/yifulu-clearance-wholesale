package com.yifulu.market.infrastructure.mybatis.engine;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.SelectProvider;

/**
 * 关系型主引擎统一索引查询、公开目录检索、经营看板汇总与窗口对账受控 MyBatis Mapper。
 *
 * <p>全部语句直查 V1 透明基线关系表索引，并通过 {@code MyBatisExplainGate} 验证零 {@code ALL}、零 {@code index}。
 */
public interface RelationalEngineQueryMapper {

    /** 通用条件筛选并按主键升序分页返回聚合 ID（命中主键或二级索引）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "selectAggregateIdsByFilter")
    List<String> selectAggregateIdsByFilter(
            @Param("table") RelationalAggregateTable table,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 通用条件筛选并按最新时间戳倒序、主键升序返回游标分页行。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "selectAggregateNewestKeysByFilter")
    List<KeyTimestampRow> selectAggregateNewestKeysByFilter(
            @Param("table") RelationalAggregateTable table,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("hasCursor") boolean hasCursor,
            @Param("cursorTime") LocalDateTime cursorTime,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 按主键解析单条聚合的排序时间戳（供裸 ID 游标转换，命中 PRIMARY）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "selectAggregateSortTimeById")
    LocalDateTime selectAggregateSortTimeById(
            @Param("table") RelationalAggregateTable table,
            @Param("id") String id,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("state") String state);

    /** 按关联订单 ID 下推筛选并按最新时间戳倒序、主键升序返回游标分页行（命中 order_id 索引）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "selectAggregateNewestKeysByOrderId")
    List<KeyTimestampRow> selectAggregateNewestKeysByOrderId(
            @Param("table") RelationalAggregateTable table,
            @Param("orderId") String orderId,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("hasCursor") boolean hasCursor,
            @Param("cursorTime") LocalDateTime cursorTime,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 按主键与关联订单 ID 解析单条聚合的排序时间戳（供裸 ID 游标转换，命中 PRIMARY）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "selectAggregateSortTimeByIdAndOrderId")
    LocalDateTime selectAggregateSortTimeByIdAndOrderId(
            @Param("table") RelationalAggregateTable table,
            @Param("id") String id,
            @Param("orderId") String orderId,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("state") String state);

    /** 按代发供应商集合下推查询代发包裹最新倒序游标分页键（命中 ix_shipment_supplier_mode_*）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "selectSupplierShipmentNewestKeys")
    List<KeyTimestampRow> selectSupplierShipmentNewestKeys(
            @Param("supplierIds") List<String> supplierIds,
            @Param("orderId") String orderId,
            @Param("state") String state,
            @Param("hasCursor") boolean hasCursor,
            @Param("cursorTime") LocalDateTime cursorTime,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 按主键解析单条代发包裹的排序时间戳（命中 PRIMARY）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "selectSupplierShipmentSortTimeById")
    LocalDateTime selectSupplierShipmentSortTimeById(
            @Param("id") String id,
            @Param("supplierIds") List<String> supplierIds,
            @Param("orderId") String orderId,
            @Param("state") String state);

    /** 按代发供应商集合下推查询代发派单最新倒序游标分页键（命中 ix_dispatch_supplier_*）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "selectSupplierDispatchNewestKeys")
    List<KeyTimestampRow> selectSupplierDispatchNewestKeys(
            @Param("supplierIds") List<String> supplierIds,
            @Param("orderId") String orderId,
            @Param("state") String state,
            @Param("hasCursor") boolean hasCursor,
            @Param("cursorTime") LocalDateTime cursorTime,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 按主键解析单条代发派单的排序时间戳（命中 PRIMARY）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "selectSupplierDispatchSortTimeById")
    LocalDateTime selectSupplierDispatchSortTimeById(
            @Param("id") String id,
            @Param("supplierIds") List<String> supplierIds,
            @Param("orderId") String orderId,
            @Param("state") String state);

    /** 按商家 ID 集合与状态分组统计聚合行数（命中商家维度索引）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "countByMerchantFiltered")
    List<MerchantCountRow> countByMerchantFiltered(
            @Param("table") RelationalAggregateTable table,
            @Param("merchantIds") List<String> merchantIds,
            @Param("state") String state);

    /** 按聚合状态分组统计行数（可选商家范围，命中主键或商家二级索引）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "countByStateFiltered")
    List<StateCountRow> countByStateFiltered(
            @Param("table") RelationalAggregateTable table,
            @Param("merchantId") String merchantId);

    /** 公开清仓目录直查（clearance_lot + merchant）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "searchClearanceCatalogIds")
    List<String> searchClearanceCatalogIds(
            @Param("activeAt") LocalDateTime activeAt,
            @Param("category") String category,
            @Param("merchantId") String merchantId,
            @Param("saleMode") String saleMode,
            @Param("keywordLike") String keywordLike,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 公开批发目录直查（wholesale_offer + merchant）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "searchWholesaleCatalogIds")
    List<String> searchWholesaleCatalogIds(
            @Param("category") String category,
            @Param("merchantId") String merchantId,
            @Param("spuId") String spuId,
            @Param("keywordLike") String keywordLike,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 看板平台维度：统计窗口内新建订单数（覆盖索引 ix_trade_order_state_created）。 */
    @Select("""
            SELECT COUNT(*)
            FROM trade_order FORCE INDEX (ix_trade_order_state_created)
            WHERE state IN (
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
                   COUNT(*) AS active_count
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

    /** 目录看板商家维度：统计低库存项数量（available = on_hand - reserved <= 5，命中 ix_inventory_merchant_avail）。 */
    @Select("""
            SELECT COUNT(*)
            FROM inventory_item
            WHERE merchant_id = #{merchantId}
              AND (on_hand - reserved) <= 5
            """)
    long countMerchantLowStockItems(@Param("merchantId") String merchantId);

    /** 商家经营看板：统计当前仍可响应的待处理清仓议价单数（命中 ix_quotation_merchant_state_lot 与主键）。 */
    @Select("""
            SELECT COUNT(*)
            FROM quotation q FORCE INDEX (ix_quotation_merchant_state_lot)
            INNER JOIN clearance_lot cl
                    ON cl.id = q.lot_id
                   AND cl.version = q.lot_version
                   AND cl.state = 'PUBLISHED'
                   AND cl.expires_at > #{activeAt}
            WHERE q.merchant_id = #{merchantId}
              AND q.state = 'REQUESTED'
              AND (q.expires_at IS NULL OR q.expires_at > #{activeAt})
            """)
    long countActionablePendingQuotes(
            @Param("merchantId") String merchantId,
            @Param("activeAt") LocalDateTime activeAt);

    /** 窗口对账预筛：按商家与支付时间区间返回成功支付单 ID（覆盖索引 ix_payment_order_merchant_state_paid）。 */
    @Select("""
            SELECT id
            FROM payment_order
            WHERE merchant_id = #{merchantId}
              AND state = 'SUCCEEDED'
              AND paid_at BETWEEN #{periodStart} AND #{periodEnd}
            ORDER BY id ASC
            """)
    List<String> selectSucceededPaymentIdsInWindow(
            @Param("merchantId") String merchantId,
            @Param("periodStart") LocalDateTime periodStart,
            @Param("periodEnd") LocalDateTime periodEnd);

    /** 窗口对账预筛：按商家与退款生效时间区间返回成功退款单 ID（命中 ix_refund_order_merchant_state_confirmed）。 */
    @Select("""
            SELECT id
            FROM refund_order
            WHERE merchant_id = #{merchantId}
              AND state = 'SUCCEEDED'
              AND COALESCE(provider_refunded_at, confirmed_at) BETWEEN #{periodStart} AND #{periodEnd}
            ORDER BY id ASC
            """)
    List<String> selectSucceededRefundIdsInWindow(
            @Param("merchantId") String merchantId,
            @Param("periodStart") LocalDateTime periodStart,
            @Param("periodEnd") LocalDateTime periodEnd);

    /** 窗口对账预筛：按未结异常订单集合补充截至期末前的成功冲正退款单 ID（命中 ix_refund_order_order_id）。 */
    @Select("""
            <script>
            SELECT id
            FROM refund_order
            WHERE order_id IN
            <foreach collection="orderIds" item="orderId" open="(" separator="," close=")">
                #{orderId}
            </foreach>
              AND merchant_id = #{merchantId}
              AND state = 'SUCCEEDED'
              AND COALESCE(provider_refunded_at, confirmed_at) &lt;= #{periodEnd}
            ORDER BY id ASC
            </script>
            """)
    List<String> selectSucceededRefundIdsByOrders(
            @Param("merchantId") String merchantId,
            @Param("periodEnd") LocalDateTime periodEnd,
            @Param("orderIds") List<String> orderIds);
}
