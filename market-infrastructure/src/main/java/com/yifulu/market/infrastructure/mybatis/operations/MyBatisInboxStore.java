package com.yifulu.market.infrastructure.mybatis.operations;

import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.OperationsKeysetPage;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.mybatis.spring.SqlSessionTemplate;

/**
 * 异步通知收件箱表（{@code inbox_entry}）直连 Spring {@link SqlSessionTemplate} 的极薄 MyBatis 持久化实现。
 *
 * <p>使用单条幂等 {@code INSERT IGNORE} 按主键去重，彻底消除原有 {@code findForUpdate + save} 无谓行锁。
 */
public final class MyBatisInboxStore implements InboxStore {
    private final SqlSessionTemplate sqlSession;

    public MyBatisInboxStore(SqlSessionTemplate sqlSession) {
        this.sqlSession = Objects.requireNonNull(sqlSession, "sqlSession");
    }

    @Override
    public boolean appendIfAbsent(InboxEntry entry) {
        Objects.requireNonNull(entry, "entry");
        OperationsSqlErrors.requireWritableTransaction();
        String id = OperationsSqlErrors.requireNonBlank(entry.id(), "id");
        String ownerId = OperationsSqlErrors.requireNonBlank(entry.ownerId(), "ownerId");
        String eventType = OperationsSqlErrors.requireNonBlank(entry.eventType(), "eventType");
        String targetId = OperationsSqlErrors.requireNonBlank(entry.targetId(), "targetId");
        try {
            int inserted = sqlSession.getMapper(InboxEntryMapper.class).insertIgnore(
                    id,
                    entry.version(),
                    ownerId,
                    OperationsSqlErrors.normalizeOptionalId(entry.merchantId()),
                    eventType,
                    targetId,
                    OperationsSqlErrors.toUtcDateTime(entry.occurredAt()));
            return inserted > 0;
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, List.of());
        }
    }

    @Override
    public Optional<InboxEntry> findById(String entryId) {
        if (entryId == null || entryId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = entryId.strip();
        InboxEntryRow row = sqlSession.getMapper(InboxEntryMapper.class).selectById(normalizedId);
        if (row == null || !normalizedId.equals(row.id())) {
            return Optional.empty();
        }
        return Optional.of(toDomain(row));
    }

    @Override
    public OperationsKeysetPage<InboxEntry> listByOwnerKeyset(
            String ownerId, Instant cursorOccurredAt, String cursorId, int limit) {
        String normalizedOwner = OperationsSqlErrors.requireNonBlank(ownerId, "ownerId");
        OperationsSqlErrors.requireValidCursorPair(cursorOccurredAt, cursorId);
        int pageSize = OperationsSqlErrors.requirePageLimit(limit);
        InboxEntryMapper mapper = sqlSession.getMapper(InboxEntryMapper.class);
        List<InboxEntryRow> fetched = cursorOccurredAt == null
                ? mapper.selectByOwnerFirstPage(normalizedOwner, pageSize + 1)
                : mapper.selectByOwnerNextPage(
                        normalizedOwner,
                        OperationsSqlErrors.toUtcDateTime(cursorOccurredAt),
                        cursorId.strip(),
                        pageSize + 1);
        if (fetched.isEmpty()) {
            return OperationsKeysetPage.empty();
        }
        boolean hasMore = fetched.size() > pageSize;
        List<InboxEntry> items = (hasMore ? fetched.subList(0, pageSize) : fetched).stream()
                .map(MyBatisInboxStore::toDomain)
                .toList();
        InboxEntry last = items.get(items.size() - 1);
        return new OperationsKeysetPage<>(
                items,
                hasMore ? last.occurredAt() : null,
                hasMore ? last.id() : null,
                hasMore);
    }

    private static InboxEntry toDomain(InboxEntryRow row) {
        return new InboxEntry(
                row.id(),
                row.version(),
                row.ownerId(),
                row.merchantId(),
                row.eventType(),
                row.targetId(),
                OperationsSqlErrors.fromUtcDateTime(row.occurredAt()));
    }
}
