package com.yifulu.market.domain.operations.adapter.repository;

import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import java.time.Instant;
import java.util.Optional;

/**
 * 异步通知收件箱（{@link InboxEntry}）关系型仓储端口。
 *
 * <p>纯领域契约，零 Spring/MyBatis/SQL 依赖。
 */
public interface InboxEntryRelationalRepository {

    /** 按通知主键查询收件箱条目（命中 PRIMARY）。 */
    Optional<InboxEntry> findById(String entryId);

    /** 按接收用户 ID 执行收件箱复合游标分页查询（命中 {@code ix_inbox_entry_owner_time}）。 */
    OperationsKeysetPage<InboxEntry> listByOwnerKeyset(
            String ownerId, Instant cursorOccurredAt, String cursorId, int limit);

    /** 按商家 ID 执行收件箱复合游标分页查询（命中 {@code ix_inbox_entry_merchant_time}）。 */
    OperationsKeysetPage<InboxEntry> listByMerchantKeyset(
            String merchantId, Instant cursorOccurredAt, String cursorId, int limit);

    /** 写入异步通知收件箱条目（仅支持初始版本 0）。 */
    void insert(InboxEntry entry);
}
