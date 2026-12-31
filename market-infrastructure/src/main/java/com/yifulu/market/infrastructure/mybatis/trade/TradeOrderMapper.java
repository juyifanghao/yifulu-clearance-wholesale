package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 交易订单受控原生 MyBatis Mapper（对应 trade_order 与 trade_order_line）。 */
public interface TradeOrderMapper {

    /** 按主键 ID 点查订单主表（命中 PRIMARY）。 */
    TradeOrderRow selectById(@Param("id") String id);

    /** 按主键 ID 加悲观行锁查询订单主表（命中 PRIMARY）。 */
    TradeOrderRow selectByIdForUpdate(@Param("id") String id);

    /** 按主键与商家 ID 联合点查订单主表，显式阻断跨商家越权（命中 PRIMARY）。 */
    TradeOrderRow selectByIdAndMerchantId(
            @Param("id") String id,
            @Param("merchantId") String merchantId);

    /** 按主键与买家 ID 联合点查订单主表，显式阻断跨买家越权（命中 PRIMARY）。 */
    TradeOrderRow selectByIdAndOwnerId(
            @Param("id") String id,
            @Param("ownerId") String ownerId);

    /** 按收货手机号盲索引精确检索订单主表（命中 ix_trade_order_phone_bidx）。 */
    List<TradeOrderRow> selectByPhoneBidx(
            @Param("phoneBidx") String phoneBidx,
            @Param("limit") int limit);

    /** 按单个订单 ID 查询全部订单行及预算账本（命中 PRIMARY 前缀）。 */
    List<TradeOrderLineRow> selectLinesByOrderId(@Param("orderId") String orderId);

    /** 仅查询订单行主键与 8 个账本列，免拉取 MEDIUMTEXT disclosure_snapshot（命中 PRIMARY 前缀）。 */
    List<TradeOrderLineLedgerRow> selectLineLedgersByOrderId(@Param("orderId") String orderId);

    /** 按订单 ID 集合批量查询全部订单行，保障分页恒定 ≤ 2 条 SQL（命中 PRIMARY 前缀）。 */
    List<TradeOrderLineRow> selectLinesByOrderIds(@Param("orderIds") List<String> orderIds);

    /** 写入订单主表。 */
    int insertOrder(@Param("row") TradeOrderRow row);

    /** 批量写入订单行及多池退款预算账本子表。 */
    int insertOrderLines(@Param("lines") List<TradeOrderLineRow> lines);

    /** 显式乐观锁更新订单主表状态、收货地址、运费核价、运费退款池与付款确认时间（命中 PRIMARY）。 */
    int updateOrderOptimistic(
            @Param("id") String id,
            @Param("receiver") String receiver,
            @Param("phoneEnc") String phoneEnc,
            @Param("phoneBidx") String phoneBidx,
            @Param("address") String address,
            @Param("freightCents") long freightCents,
            @Param("totalCents") long totalCents,
            @Param("freightNote") String freightNote,
            @Param("freightHeldCents") long freightHeldCents,
            @Param("freightPaidCents") long freightPaidCents,
            @Param("state") String state,
            @Param("paymentState") String paymentState,
            @Param("paidAt") LocalDateTime paidAt,
            @Param("expiresAt") LocalDateTime expiresAt,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);

    /** 按买家与结算试算 ID 唯一键查重（命中 uk_trade_order_owner_preview）。 */
    String selectIdByOwnerAndPreviewId(
            @Param("ownerId") String ownerId,
            @Param("previewId") String previewId);

    /** 检查商品是否存在任意历史交易订单行（命中 ix_order_line_listing）。 */
    String selectAnyOrderIdByListingId(@Param("listingId") String listingId);

    /** 按复合主键批量同步更新订单行履约与多池退款预算账本 8 个可变字段（命中 PRIMARY (order_id, line_id)）。 */
    int updateOrderLineLedgersBatch(
            @Param("orderId") String orderId,
            @Param("lines") List<TradeOrderLineRow> lines);

    /** 商家视角按状态游标分页首页（命中 ix_trade_order_merchant_state_created）。 */
    List<TradeOrderRow> selectByMerchantAndStateFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角按状态游标分页续页（命中 ix_trade_order_merchant_state_created）。 */
    List<TradeOrderRow> selectByMerchantAndStateAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("beforeCreatedAt") LocalDateTime beforeCreatedAt,
            @Param("beforeId") String beforeId,
            @Param("limit") int limit);

    /** 商家视角全状态游标分页首页（命中 ix_trade_order_merchant_state_created 前缀）。 */
    List<TradeOrderRow> selectByMerchantFirstPage(
            @Param("merchantId") String merchantId,
            @Param("limit") int limit);

    /** 商家视角全状态游标分页续页（命中 ix_trade_order_merchant_state_created 前缀）。 */
    List<TradeOrderRow> selectByMerchantAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("beforeCreatedAt") LocalDateTime beforeCreatedAt,
            @Param("beforeId") String beforeId,
            @Param("limit") int limit);

    /** 买家视角按状态游标分页首页（命中 ix_trade_order_owner_state_created）。 */
    List<TradeOrderRow> selectByOwnerAndStateFirstPage(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 买家视角按状态游标分页续页（命中 ix_trade_order_owner_state_created）。 */
    List<TradeOrderRow> selectByOwnerAndStateAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("beforeCreatedAt") LocalDateTime beforeCreatedAt,
            @Param("beforeId") String beforeId,
            @Param("limit") int limit);

    /** 买家视角全状态游标分页首页（命中 ix_trade_order_owner_state_created 前缀）。 */
    List<TradeOrderRow> selectByOwnerFirstPage(
            @Param("ownerId") String ownerId,
            @Param("limit") int limit);

    /** 买家视角全状态游标分页续页（命中 ix_trade_order_owner_state_created 前缀）。 */
    List<TradeOrderRow> selectByOwnerAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("beforeCreatedAt") LocalDateTime beforeCreatedAt,
            @Param("beforeId") String beforeId,
            @Param("limit") int limit);

    /** 平台按状态游标分页首页（命中 ix_trade_order_state_created）。 */
    List<TradeOrderRow> selectByStateFirstPage(
            @Param("state") String state,
            @Param("limit") int limit);

    /** 平台按状态游标分页续页（命中 ix_trade_order_state_created）。 */
    List<TradeOrderRow> selectByStateAfterCursor(
            @Param("state") String state,
            @Param("beforeCreatedAt") LocalDateTime beforeCreatedAt,
            @Param("beforeId") String beforeId,
            @Param("limit") int limit);

    /** 查询已超过未付款关闭截止时间的待支付订单（命中 ix_trade_order_state_expires）。 */
    List<TradeOrderRow> selectExpiredPendingOrders(
            @Param("state") String state,
            @Param("now") LocalDateTime now,
            @Param("limit") int limit);

    /** P1-5：仅查已超时的交易订单主键（覆盖命中 ix_trade_order_state_expires，支持可选 keyset 游标防饥饿）。 */
    List<String> selectDueIdsByState(
            @Param("state") String state,
            @Param("now") LocalDateTime now,
            @Param("afterTime") LocalDateTime afterTime,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 商家窗口内已支付订单看板汇总（单条 SQL 命中覆盖索引 ix_trade_order_merchant_state_paid）。 */
    PaidOrderSummaryRow selectMerchantPaidOrdersSummary(
            @Param("merchantId") String merchantId,
            @Param("fromInclusive") LocalDateTime fromInclusive,
            @Param("toExclusive") LocalDateTime toExclusive);

    /** 平台窗口内已支付订单看板汇总（单条 SQL 命中覆盖索引 ix_trade_order_state_paid）。 */
    PaidOrderSummaryRow selectPlatformPaidOrdersSummary(
            @Param("fromInclusive") LocalDateTime fromInclusive,
            @Param("toExclusive") LocalDateTime toExclusive);

    /** 买家常购清单零 PII SQL 聚合投影（命中 ix_trade_order_owner_state_created + trade_order_line PRIMARY）。 */
    List<BuyerFrequentListingRow> selectBuyerFrequentPurchaseListings(
            @Param("ownerId") String ownerId,
            @Param("scene") String scene,
            @Param("limit") int limit);

    /** 买家常购清单去重商品总数统计（仅当分页满页时调用，命中 ix_trade_order_owner_state_created + PRIMARY）。 */
    int countBuyerFrequentPurchaseListings(
            @Param("ownerId") String ownerId,
            @Param("scene") String scene);

    /** 按最近成交订单 ID 与商品 ID 集合批量读取零 PII 订单行单价/数量/标题快照（命中双方 PRIMARY）。 */
    List<OrderLineSnapshotRow> selectLatestPurchasedLineSnapshots(
            @Param("orderIds") List<String> orderIds,
            @Param("listingIds") List<String> listingIds);
}
