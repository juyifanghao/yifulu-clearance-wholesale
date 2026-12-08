package com.yifulu.market.domain.trade.adapter.repository;

import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/** 交易订单纯领域关系型仓储端口（对应 trade_order 与 trade_order_line 表）。 */
public interface TradeOrderRelationalRepository {
    /** 按主键 ID 查询完整订单聚合（单快照一致读拼装主表与订单行子表）。 */
    Optional<TradeOrder> findById(String orderId);

    /** 按主键 ID 加悲观行锁（SELECT ... FOR UPDATE）查询完整订单聚合。 */
    Optional<TradeOrder> findByIdForUpdate(String orderId);

    /** 按主键 ID 与商家 ID 联合查询，显式阻断跨商家越权访问。 */
    Optional<TradeOrder> findByIdAndMerchantId(String orderId, String merchantId);

    /** 按主键 ID 与买家 ID 联合查询，显式阻断跨买家越权访问。 */
    Optional<TradeOrder> findByIdAndOwnerId(String orderId, String ownerId);

    /** 按来源结算快照 ID 点查订单（命中 uk_trade_order_source_quote）。 */
    Optional<TradeOrder> findBySourceQuoteId(String sourceQuoteId);

    /** 经 trade_order.phone_bidx 盲索引精确检索匹配收货手机号的订单列表。 */
    List<TradeOrder> findByReceiverPhone(String normalizedPhone, int limit);

    /** 同事务原子写入订单主表与订单行子表（不绑定来源快照与支付时间）。 */
    void insert(TradeOrder order);

    /** 同事务原子写入订单主表与订单行子表，并绑定来源结算快照 ID（uk_trade_order_source_quote 防重转单）。 */
    void insert(TradeOrder order, String sourceQuoteId);

    /** 同事务原子写入订单主表与订单行子表，支持显式指定来源快照 ID 与 UTC 付款确认时间。 */
    void insert(TradeOrder order, String sourceQuoteId, Instant paidAt);

    /** 基于乐观锁更新订单主表及逐行履约/多池退款预算账本（保留已有 paid_at）。 */
    void updateWithOptimisticLock(TradeOrder order, long expectedVersion);

    /** 基于乐观锁更新订单主表及逐行履约/多池退款预算账本，并在首次支付确认时写入 UTC paid_at。 */
    void updateWithOptimisticLock(TradeOrder order, long expectedVersion, Instant paidAt);

    /** 商家视角游标分页（命中 ix_trade_order_merchant_state_created，单页恒定 ≤ 2 条 SQL）。 */
    KeysetPage<TradeOrder> listByMerchantKeyset(
            String merchantId, TradeOrderState state, Instant beforeCreatedAt, String beforeId, int limit);

    /** 买家视角游标分页（命中 ix_trade_order_owner_state_created，单页恒定 ≤ 2 条 SQL）。 */
    KeysetPage<TradeOrder> listByOwnerKeyset(
            String ownerId, TradeOrderState state, Instant beforeCreatedAt, String beforeId, int limit);

    /** 平台按状态游标分页（命中 ix_trade_order_state_created，单页恒定 ≤ 2 条 SQL）。 */
    KeysetPage<TradeOrder> listByStateKeyset(
            TradeOrderState state, Instant beforeCreatedAt, String beforeId, int limit);

    /** 查询已超过未付款关闭截止时间的待支付订单（命中 ix_trade_order_state_expires）。 */
    List<TradeOrder> listExpiredPendingOrders(Instant now, int limit);

    /**
     * 按半开时间窗口 [fromInclusive, toExclusive) 汇总已支付订单笔数与 GMV（全整数分）。
     * 单条 SQL 命中覆盖索引 ix_trade_order_merchant_state_paid 或 ix_trade_order_state_paid。
     */
    PaidOrderWindowSummary summarizePaidOrdersByWindow(
            String merchantIdOrNull, Instant fromInclusive, Instant toExclusive);
}
