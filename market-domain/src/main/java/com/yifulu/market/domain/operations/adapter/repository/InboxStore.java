package com.yifulu.market.domain.operations.adapter.repository;

import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import java.time.Instant;
import java.util.Optional;

/**
 * 异步通知收件箱（{@link InboxEntry}）强类型持久化端口（纯 JDK 零框架依赖）。
 *
 * <p>使用单条幂等 {@code INSERT IGNORE} 按主键去重，取代原有 {@code findForUpdate + save} 无谓行锁。
 */
public interface InboxStore {

    /** 幂等追加收件箱条目；新写入返回 {@code true}，主键已存在返回 {@code false}。 */
    boolean appendIfAbsent(InboxEntry entry);

    /** 按通知主键点查收件箱条目（命中 PRIMARY，严格大小写核验）。 */
    Optional<InboxEntry> findById(String entryId);

    /** 按接收用户 ID 倒序执行复合游标分页查询（命中 {@code ix_inbox_entry_owner_time}）。 */
    OperationsKeysetPage<InboxEntry> listByOwnerKeyset(
            String ownerId, Instant cursorOccurredAt, String cursorId, int limit);
}
