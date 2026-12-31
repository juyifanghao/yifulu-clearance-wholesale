package com.yifulu.market.infrastructure.mybatis.operations.query;

import com.yifulu.market.infrastructure.mybatis.tx.RelationalAggregateTable;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/**
 * 经营看板与聚合状态统计读侧受控 MyBatis Mapper。
 *
 * <p>全部语句直查 V1 透明基线关系表覆盖/二级索引，并通过 {@code MyBatisExplainGate} 验证零 {@code ALL}、零 {@code index}。
 */
public interface DashboardQueryMapper {

    /** 按商家 ID 集合与状态分组统计聚合行数（命中商家维度索引）。 */
    List<MerchantCountRow> countByMerchantFiltered(
            @Param("table") RelationalAggregateTable table,
            @Param("merchantIds") List<String> merchantIds,
            @Param("state") String state);

    /** 按聚合状态分组统计行数（可选商家范围，命中主键或商家二级索引）。 */
    List<StateCountRow> countByStateFiltered(
            @Param("table") RelationalAggregateTable table,
            @Param("merchantId") String merchantId);

    /** 按显式活跃状态白名单分组统计行数（避免扫描大表历史终态行，命中状态或商家+状态二级索引）。 */
    List<StateCountRow> countByStatesFiltered(
            @Param("table") RelationalAggregateTable table,
            @Param("merchantId") String merchantId,
            @Param("states") List<String> states);

    /** 平台自营开票与红冲待办队列计数聚合（排除商家直开并下推 RED_FLUSHED 未核验判断，零 JVM scanAll）。 */
    PlatformInvoiceQueueRow summarizePlatformInvoiceQueues();

    /** 平台对账未解决差异域聚合（命中 ix_reconciliation_status_created，零 JVM scanAll 与 JSON 解码）。 */
    List<Integer> selectUnresolvedReconciliationMismatchScopes();

    /** 看板平台维度：统计窗口内新建订单数（覆盖索引 ix_trade_order_state_created）。 */
    long countOrdersCreatedPlatform(
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 看板商家维度：统计窗口内新建订单数（覆盖索引 ix_trade_order_merchant_state_created）。 */
    long countOrdersCreatedByMerchant(
            @Param("merchantId") String merchantId,
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 看板平台维度：按订单状态汇总全量订单数（按状态常量走 ix_trade_order_state_created 覆盖索引 ref 计数）。 */
    List<StateCountRow> countOrdersByStatePlatform();

    /** 看板商家维度：按订单状态汇总商家订单数（覆盖索引 ix_trade_order_merchant_state_created）。 */
    List<StateCountRow> countOrdersByStateByMerchant(@Param("merchantId") String merchantId);

    /** 看板平台维度：统计公司仓待发货 ACTIVE 订单数（命中 ix_trade_order_state_freight_held 与 ix_order_line_pending_ship）。 */
    long countPendingShipmentsPlatform();

    /** 看板商家维度：统计公司仓待发货 ACTIVE 订单数（命中 ix_trade_order_merchant_state_freight_held 与 ix_order_line_pending_ship）。 */
    long countPendingShipmentsByMerchant(@Param("merchantId") String merchantId);

    /** 看板平台维度：统计窗口内确认成功收款总额（覆盖索引 ix_payment_order_state_paid）。 */
    long sumConfirmedPaymentsPlatform(
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 看板商家维度：统计窗口内确认成功收款总额（覆盖索引 ix_payment_order_merchant_state_paid）。 */
    long sumConfirmedPaymentsByMerchant(
            @Param("merchantId") String merchantId,
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 看板平台维度：按北京时间自然日汇总归属已付款订单的支付笔数与 GMV（双覆盖索引免回表）。 */
    List<DailyPaidTotalRow> selectAcceptedPaymentsByDayPlatform(
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 看板商家维度：按北京时间自然日汇总归属已付款订单的支付笔数与 GMV（双覆盖索引免回表）。 */
    List<DailyPaidTotalRow> selectAcceptedPaymentsByDayByMerchant(
            @Param("merchantId") String merchantId,
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 看板平台维度：汇总窗口内成功退款总额与归属已付款订单的净扣减退款额（双覆盖索引免回表）。 */
    RefundSummaryRow sumSucceededRefundsPlatform(
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 看板商家维度：汇总窗口内成功退款总额与归属已付款订单的净扣减退款额（双覆盖索引免回表）。 */
    RefundSummaryRow sumSucceededRefundsByMerchant(
            @Param("merchantId") String merchantId,
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 目录看板平台维度：按单状态覆盖索引 ref 点查统计清仓与批发各态商品数与有效清仓数（杜绝全索引扫描）。 */
    List<CatalogSceneStateRow> selectCatalogDashboardPlatform(@Param("activeAt") LocalDateTime activeAt);

    /** 目录看板平台维度：按覆盖索引汇总清仓与批发各在售类目款数（零回表、零全表扫描）。 */
    List<CatalogCategoryCountRow> selectPublishedCategoryCountsPlatform(@Param("activeAt") LocalDateTime activeAt);

    /** 目录看板商家维度：直查 clearance_lot 与 wholesale_offer 按商家与状态统计商品数与有效清仓数。 */
    List<CatalogSceneStateRow> selectCatalogDashboardByMerchant(
            @Param("merchantId") String merchantId,
            @Param("activeAt") LocalDateTime activeAt);

    /** 目录看板商家维度：按 #330/#483/#686 统一口径分场景统计在售低库存项数量（仅 PUBLISHED、排除 TAKE_ALL 与已过期清仓，批发按 max(5, min_order_qty)）。 */
    MerchantLowStockRow countMerchantLowStockItems(
            @Param("merchantId") String merchantId,
            @Param("activeAt") LocalDateTime activeAt);

    /** 商家经营看板：统计当前仍可响应的待处理清仓议价单数（命中 ix_quotation_merchant_state_lot 与主键，含实时库存 >= 议价数量校验）。 */
    long countActionablePendingQuotes(
            @Param("merchantId") String merchantId,
            @Param("activeAt") LocalDateTime activeAt);

    /** 商家经营看板：统计当前仍可接待的待处理清仓看货预约单数（命中 ix_appointment_merchant_state 与主键，排除已过期/批次不可售/无库存预约）。 */
    long countActionablePendingAppointments(
            @Param("merchantId") String merchantId,
            @Param("activeAt") LocalDateTime activeAt);

    /** 买家个人中心看板：按订单状态汇总买家在窗口内的订单数量（覆盖索引 ix_trade_order_owner_state_created）。 */
    List<StateCountRow> countOrdersByStateByBuyer(
            @Param("buyerId") String buyerId,
            @Param("windowStart") LocalDateTime windowStart,
            @Param("windowEnd") LocalDateTime windowEnd);

    /** 买家个人中心看板：统计买家待响应/已报价/已确认且仍有效的清仓议价单数（命中 ix_quotation_owner_state 与主键，对齐 countsAsPendingInquiry）。 */
    long countBuyerPendingQuotes(
            @Param("buyerId") String buyerId,
            @Param("activeAt") LocalDateTime activeAt);

    /** 买家个人中心看板：统计买家当前仍有效的看货预约数（命中 ix_appointment_owner_state 与主键，排除已过期/批次不可售/无库存预约）。 */
    long countBuyerPendingAppointments(
            @Param("buyerId") String buyerId,
            @Param("activeAt") LocalDateTime activeAt);

    /** 买家个人中心看板：统计买家进行中售后工单数（覆盖索引 ix_after_sales_owner_state_created，含待买家申诉的 REJECTED，排除 REFUNDED/CLOSED/WITHDRAWN）。 */
    long countBuyerPendingAfterSales(@Param("buyerId") String buyerId);

    /** 买家个人中心看板：按交付方式统计买家进行中（ACTIVE）订单数（命中 ix_trade_order_owner_state_created）。 */
    List<StateCountRow> countBuyerActiveOrdersByDelivery(@Param("buyerId") String buyerId);

    /** 买家个人中心看板：统计买家有效开票申请数（排除 REJECTED，覆盖索引 ix_invoice_request_owner_state）。 */
    long countBuyerValidInvoices(@Param("buyerId") String buyerId);
}
