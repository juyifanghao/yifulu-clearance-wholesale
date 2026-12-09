package com.yifulu.market.infrastructure.mybatis.operations;

import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.adapter.repository.OperationsKeysetPage;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.mybatis.spring.SqlSessionTemplate;

/**
 * 审计日志表（{@code audit_log}）直连 Spring {@link SqlSessionTemplate} 的极薄 MyBatis 持久化实现。
 *
 * <p>零版本校验、零行锁；在 {@code MyBatisRelationalUnitOfWork.transact} / Spring {@code @Transactional}
 * 内自动共享同一 JDBC Connection，与业务聚合写原子提交/回滚。
 */
public final class MyBatisAuditLogStore implements AuditLogStore {
    private final SqlSessionTemplate sqlSession;

    public MyBatisAuditLogStore(SqlSessionTemplate sqlSession) {
        this.sqlSession = Objects.requireNonNull(sqlSession, "sqlSession");
    }

    @Override
    public void append(AuditEntry entry) {
        Objects.requireNonNull(entry, "entry");
        OperationsSqlErrors.requireWritableTransaction();
        String id = OperationsSqlErrors.requireNonBlank(entry.id(), "id");
        String ownerId = OperationsSqlErrors.requireNonBlank(entry.ownerId(), "ownerId");
        String command = OperationsSqlErrors.requireNonBlank(entry.command(), "command");
        String targetType = OperationsSqlErrors.requireNonBlank(entry.targetType(), "targetType");
        String targetId = OperationsSqlErrors.requireNonBlank(entry.targetId(), "targetId");
        try {
            sqlSession.getMapper(AuditLogMapper.class).insertAuditLog(
                    id,
                    entry.version(),
                    ownerId,
                    OperationsSqlErrors.normalizeOptionalId(entry.merchantId()),
                    command,
                    targetType,
                    targetId,
                    OperationsSqlErrors.safeEmpty(entry.requestKey()),
                    OperationsSqlErrors.toUtcDateTime(entry.occurredAt()));
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, List.of());
        }
    }

    @Override
    public Optional<AuditEntry> findById(String auditId) {
        if (auditId == null || auditId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = auditId.strip();
        AuditLogRow row = sqlSession.getMapper(AuditLogMapper.class).selectById(normalizedId);
        if (row == null || !normalizedId.equals(row.id())) {
            return Optional.empty();
        }
        return Optional.of(toDomain(row));
    }

    @Override
    public OperationsKeysetPage<AuditEntry> listKeyset(Instant cursorOccurredAt, String cursorId, int limit) {
        OperationsSqlErrors.requireValidCursorPair(cursorOccurredAt, cursorId);
        int pageSize = OperationsSqlErrors.requirePageLimit(limit);
        LocalDateTime boundTime = cursorOccurredAt == null
                ? OperationsSqlErrors.MAX_UTC_CURSOR_TIME
                : OperationsSqlErrors.toUtcDateTime(cursorOccurredAt);
        String boundId = cursorOccurredAt == null ? "" : cursorId.strip();
        List<AuditLogRow> fetched = sqlSession.getMapper(AuditLogMapper.class)
                .selectAllKeyset(boundTime, boundId, pageSize + 1);
        if (fetched.isEmpty()) {
            return OperationsKeysetPage.empty();
        }
        boolean hasMore = fetched.size() > pageSize;
        List<AuditEntry> items = (hasMore ? fetched.subList(0, pageSize) : fetched).stream()
                .map(MyBatisAuditLogStore::toDomain)
                .toList();
        AuditEntry last = items.get(items.size() - 1);
        return new OperationsKeysetPage<>(
                items,
                hasMore ? last.occurredAt() : null,
                hasMore ? last.id() : null,
                hasMore);
    }

    private static AuditEntry toDomain(AuditLogRow row) {
        return new AuditEntry(
                row.id(),
                row.version(),
                row.ownerId(),
                row.merchantId(),
                row.command(),
                row.targetType(),
                row.targetId(),
                row.requestKey(),
                OperationsSqlErrors.fromUtcDateTime(row.occurredAt()));
    }
}
