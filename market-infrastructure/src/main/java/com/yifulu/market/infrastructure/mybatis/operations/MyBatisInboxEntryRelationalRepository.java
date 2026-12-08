package com.yifulu.market.infrastructure.mybatis.operations;

import com.yifulu.market.domain.operations.adapter.repository.InboxEntryRelationalRepository;
import com.yifulu.market.domain.operations.adapter.repository.OperationsKeysetPage;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/** 异步通知收件箱（{@link InboxEntry}）原生受控 MyBatis 关系型仓储适配器（零 Spring 依赖）。 */
public final class MyBatisInboxEntryRelationalRepository implements InboxEntryRelationalRepository {
    private final SqlSessionFactory sessionFactory;

    public MyBatisInboxEntryRelationalRepository(SqlSessionFactory sessionFactory) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
    }

    @Override
    public Optional<InboxEntry> findById(String entryId) {
        if (entryId == null || entryId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = entryId.strip();
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            InboxEntryRow row = session.getMapper(InboxEntryMapper.class).selectById(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public OperationsKeysetPage<InboxEntry> listByOwnerKeyset(
            String ownerId,
            Instant cursorOccurredAt,
            String cursorId,
            int limit) {
        String normalizedOwner = OperationsSqlErrors.requireNonBlank(ownerId, "ownerId");
        OperationsSqlErrors.requireValidCursorPair(cursorOccurredAt, cursorId);
        int pageSize = OperationsSqlErrors.requirePageLimit(limit);
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            InboxEntryMapper mapper = session.getMapper(InboxEntryMapper.class);
            List<InboxEntryRow> fetched = cursorOccurredAt == null
                    ? mapper.selectByOwnerFirstPage(normalizedOwner, pageSize + 1)
                    : mapper.selectByOwnerNextPage(
                            normalizedOwner,
                            OperationsSqlErrors.toUtcDateTime(cursorOccurredAt),
                            cursorId.strip(),
                            pageSize + 1);
            return toKeysetPage(fetched, pageSize);
        });
    }

    @Override
    public OperationsKeysetPage<InboxEntry> listByMerchantKeyset(
            String merchantId,
            Instant cursorOccurredAt,
            String cursorId,
            int limit) {
        String normalizedMerchant = OperationsSqlErrors.normalizeOptionalScope(merchantId, "merchantId");
        OperationsSqlErrors.requireValidCursorPair(cursorOccurredAt, cursorId);
        int pageSize = OperationsSqlErrors.requirePageLimit(limit);
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            InboxEntryMapper mapper = session.getMapper(InboxEntryMapper.class);
            List<InboxEntryRow> fetched = cursorOccurredAt == null
                    ? mapper.selectByMerchantFirstPage(normalizedMerchant, pageSize + 1)
                    : mapper.selectByMerchantNextPage(
                            normalizedMerchant,
                            OperationsSqlErrors.toUtcDateTime(cursorOccurredAt),
                            cursorId.strip(),
                            pageSize + 1);
            return toKeysetPage(fetched, pageSize);
        });
    }

    @Override
    public void insert(InboxEntry entry) {
        Objects.requireNonNull(entry, "entry");
        OperationsSqlErrors.requireInitialVersion(entry.version());
        String id = OperationsSqlErrors.requireNonBlank(entry.id(), "id");
        String ownerId = OperationsSqlErrors.requireNonBlank(entry.ownerId(), "ownerId");
        String eventType = OperationsSqlErrors.requireNonBlank(entry.eventType(), "eventType");
        String targetId = OperationsSqlErrors.requireNonBlank(entry.targetId(), "targetId");
        try {
            OperationsWriteTx.inWriteUnit(sessionFactory, session -> {
                session.getMapper(InboxEntryMapper.class).insertInboxEntry(
                        id,
                        entry.version(),
                        ownerId,
                        OperationsSqlErrors.normalizeOptionalId(entry.merchantId()),
                        eventType,
                        targetId,
                        OperationsSqlErrors.toUtcDateTime(entry.occurredAt()));
                return null;
            });
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(
                    ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, List.of());
        }
    }

    private static OperationsKeysetPage<InboxEntry> toKeysetPage(List<InboxEntryRow> fetched, int pageSize) {
        if (fetched.isEmpty()) {
            return OperationsKeysetPage.empty();
        }
        boolean hasMore = fetched.size() > pageSize;
        List<InboxEntryRow> pageRows = hasMore ? fetched.subList(0, pageSize) : fetched;
        List<InboxEntry> items = pageRows.stream().map(MyBatisInboxEntryRelationalRepository::toDomain).toList();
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
