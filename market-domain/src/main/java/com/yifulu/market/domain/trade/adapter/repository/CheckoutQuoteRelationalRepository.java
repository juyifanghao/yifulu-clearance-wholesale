package com.yifulu.market.domain.trade.adapter.repository;

import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import java.time.Instant;
import java.util.Optional;

/** 结算预览快照纯领域关系型仓储端口（对应 checkout_quote 及明细/绑定版本子表）。 */
public interface CheckoutQuoteRelationalRepository {
    /** 按主键 ID 查询完整结算快照（单快照一致读拼装主表与两张子表）。 */
    Optional<CheckoutQuote> findById(String quoteId);

    /** 按主键 ID 与买家 ID 联合查询，显式阻断跨买家越权访问。 */
    Optional<CheckoutQuote> findByIdAndOwnerId(String quoteId, String ownerId);

    /** 按主键 ID 加悲观行锁（SELECT ... FOR UPDATE）查询，支撑单次消费转单。 */
    Optional<CheckoutQuote> findByIdForUpdate(String quoteId);

    /** 查询指定结算快照已绑定的消费订单 ID（未消费返回空）。 */
    Optional<String> findConsumedOrderId(String quoteId);

    /** 同事务原子写入主表、商品行子表与版本绑定子表。 */
    void insert(CheckoutQuote quote);

    /** 同事务原子写入主表与子表，并显式指定 UTC 创建时间。 */
    void insert(CheckoutQuote quote, Instant createdAt);

    /**
     * 基于乐观锁与 consumed_order_id IS NULL 条件原子标记已消费转单。
     * 与 uk_checkout_quote_order 唯一约束形成双重防重转单防线。
     */
    void markConsumedWithOptimisticLock(CheckoutQuote quote, String consumedOrderId, long expectedVersion);

    /** 按快照主键执行单次消费乐观锁标记；冲突或已消费抛 VERSION_CONFLICT。 */
    void markConsumedWithOptimisticLock(String quoteId, String consumedOrderId, long expectedVersion);

    /** 按买家视角游标分页查询结算快照（命中 ix_checkout_quote_owner_created）。 */
    KeysetPage<CheckoutQuoteEntry> listByOwnerKeyset(
            String ownerId, Instant beforeCreatedAt, String beforeId, int limit);

    /** 按过期时间批量清理未消费的过期结算快照（命中 ix_checkout_quote_expires）。 */
    int deleteExpiredUnconsumedBefore(Instant cutoff, int limit);
}
