package com.yifulu.market.infrastructure.mybatis.operations;

import com.yifulu.market.domain.operations.adapter.repository.AuditLogRelationalRepository;
import com.yifulu.market.domain.operations.adapter.repository.OperationsKeysetPage;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 业务与安全审计日志（{@link AuditEntry}）原生受控 MyBatis 关系型仓储适配器（零 Spring 依赖）。
 *
 * <p>审计日志严格不可变仅追加；全局时间分页通过范围游标命中 {@code ix_audit_log_time} 避免全索引扫描。
 */
public final class MyBatisAuditLogRelationalRepository implements AuditLogRelationalRepository {
    private final SqlSessionFactory sessionFactory;

    public MyBatisAuditLogRelationalRepository(SqlSessionFactory sessionFactory) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
    }

    @Override
    public Optional<AuditEntry> findById(String auditId) {
        if (auditId == null || auditId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = auditId.strip();
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            AuditLogRow row = session.getMapper(AuditLogMapper.class).selectById(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public OperationsKeysetPage<AuditEntry> listByMerchantKeyset(
            String merchantId,
            Instant cursorOccurredAt,
            String cursorId,
            int limit) {
        String normalizedMerchant = OperationsSqlErrors.normalizeOptionalScope(merchantId, "merchantId");
        OperationsSqlErrors.requireValidCursorPair(cursorOccurredAt, cursorId);
        int pageSize = OperationsSqlErrors.requirePageLimit(limit);
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            AuditLogMapper mapper = session.getMapper(AuditLogMapper.class);
            List<AuditLogRow> fetched = cursorOccurredAt == null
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
    public List<AuditEntry> listByTarget(String targetType, String targetId, int limit) {
        String normalizedType = OperationsSqlErrors.requireNonBlank(targetType, "targetType");
        String normalizedTargetId = OperationsSqlErrors.requireNonBlank(targetId, "targetId");
        int maxRows = OperationsSqlErrors.requirePageLimit(limit);
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            List<AuditLogRow> rows = session.getMapper(AuditLogMapper.class)
                    .selectByTarget(normalizedType, normalizedTargetId, maxRows);
            return rows.stream().map(MyBatisAuditLogRelationalRepository::toDomain).toList();
        });
    }

    @Override
    public OperationsKeysetPage<AuditEntry> listAllKeyset(
            Instant cursorOccurredAt,
            String cursorId,
            int limit) {
        OperationsSqlErrors.requireValidCursorPair(cursorOccurredAt, cursorId);
        int pageSize = OperationsSqlErrors.requirePageLimit(limit);
        LocalDateTime boundTime = cursorOccurredAt == null
                ? OperationsSqlErrors.MAX_UTC_CURSOR_TIME
                : OperationsSqlErrors.toUtcDateTime(cursorOccurredAt);
        String boundId = cursorOccurredAt == null ? "" : cursorId.strip();
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            List<AuditLogRow> fetched = session.getMapper(AuditLogMapper.class)
                    .selectAllKeyset(boundTime, boundId, pageSize + 1);
            return toKeysetPage(fetched, pageSize);
        });
    }

    @Override
    public void insert(AuditEntry entry) {
        Objects.requireNonNull(entry, "entry");
        OperationsSqlErrors.requireInitialVersion(entry.version());
        String id = OperationsSqlErrors.requireNonBlank(entry.id(), "id");
        String ownerId = OperationsSqlErrors.requireNonBlank(entry.ownerId(), "ownerId");
        String command = OperationsSqlErrors.requireNonBlank(entry.command(), "command");
        String targetType = OperationsSqlErrors.requireNonBlank(entry.targetType(), "targetType");
        String targetId = OperationsSqlErrors.requireNonBlank(entry.targetId(), "targetId");
        try {
            OperationsWriteTx.inWriteUnit(sessionFactory, session -> {
                session.getMapper(AuditLogMapper.class).insertAuditLog(
                        id,
                        entry.version(),
                        ownerId,
                        OperationsSqlErrors.normalizeOptionalId(entry.merchantId()),
                        command,
                        targetType,
                        targetId,
                        OperationsSqlErrors.safeEmpty(entry.requestKey()),
                        OperationsSqlErrors.toUtcDateTime(entry.occurredAt()));
                return null;
            });
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(
                    ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, List.of());
        }
    }

    private static OperationsKeysetPage<AuditEntry> toKeysetPage(List<AuditLogRow> fetched, int pageSize) {
        if (fetched.isEmpty()) {
            return OperationsKeysetPage.empty();
        }
        boolean hasMore = fetched.size() > pageSize;
        List<AuditLogRow> pageRows = hasMore ? fetched.subList(0, pageSize) : fetched;
        List<AuditEntry> items = pageRows.stream().map(MyBatisAuditLogRelationalRepository::toDomain).toList();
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
