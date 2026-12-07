package com.yifulu.market.infrastructure.mybatis.operations;

import com.yifulu.market.domain.operations.adapter.repository.EvidenceRelationalRepository;
import com.yifulu.market.domain.operations.adapter.repository.OperationsKeysetPage;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/** 受控业务凭证元数据（{@link Evidence}）原生受控 MyBatis 关系型仓储适配器（零 Spring 依赖）。 */
public final class MyBatisEvidenceRelationalRepository implements EvidenceRelationalRepository {
    private static final List<String> STORAGE_KEY_UNIQUE_HINTS = List.of("uk_evidence_storage_key", "storage_key");

    private final SqlSessionFactory sessionFactory;

    public MyBatisEvidenceRelationalRepository(SqlSessionFactory sessionFactory) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
    }

    @Override
    public Optional<Evidence> findById(String evidenceId) {
        if (evidenceId == null || evidenceId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = evidenceId.strip();
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            EvidenceRow row = session.getMapper(EvidenceMapper.class).selectById(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<Evidence> findByIdAndOwnerId(String evidenceId, String ownerId) {
        if (evidenceId == null || evidenceId.isBlank() || ownerId == null || ownerId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = evidenceId.strip();
        String normalizedOwnerId = ownerId.strip();
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            EvidenceRow row = session.getMapper(EvidenceMapper.class)
                    .selectByIdAndOwnerId(normalizedId, normalizedOwnerId);
            if (row == null || !normalizedId.equals(row.id()) || !normalizedOwnerId.equals(row.ownerId())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<Evidence> findByStorageKey(String storageKey) {
        if (storageKey == null || storageKey.isBlank()) {
            return Optional.empty();
        }
        String normalizedKey = storageKey.strip();
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            EvidenceRow row = session.getMapper(EvidenceMapper.class).selectByStorageKey(normalizedKey);
            if (row == null || !normalizedKey.equals(row.storageKey())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public List<Evidence> listBySha256(String sha256, int limit) {
        String normalizedSha = OperationsSqlErrors.requireNonBlank(sha256, "sha256");
        int maxRows = OperationsSqlErrors.requirePageLimit(limit);
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            List<EvidenceRow> rows = session.getMapper(EvidenceMapper.class).selectBySha256(normalizedSha, maxRows);
            return rows.stream().map(MyBatisEvidenceRelationalRepository::toDomain).toList();
        });
    }

    @Override
    public OperationsKeysetPage<Evidence> listByOwnerAndPurposeKeyset(
            String ownerId,
            EvidencePurpose purpose,
            Instant cursorCreatedAt,
            String cursorId,
            int limit) {
        String normalizedOwner = OperationsSqlErrors.requireNonBlank(ownerId, "ownerId");
        Objects.requireNonNull(purpose, "purpose");
        OperationsSqlErrors.requireValidCursorPair(cursorCreatedAt, cursorId);
        int pageSize = OperationsSqlErrors.requirePageLimit(limit);
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            EvidenceMapper mapper = session.getMapper(EvidenceMapper.class);
            List<EvidenceRow> fetched = cursorCreatedAt == null
                    ? mapper.selectByOwnerAndPurposeFirstPage(normalizedOwner, purpose.name(), pageSize + 1)
                    : mapper.selectByOwnerAndPurposeNextPage(
                            normalizedOwner,
                            purpose.name(),
                            OperationsSqlErrors.toUtcDateTime(cursorCreatedAt),
                            cursorId.strip(),
                            pageSize + 1);
            return toKeysetPage(fetched, pageSize);
        });
    }

    @Override
    public void insert(Evidence evidence) {
        Objects.requireNonNull(evidence, "evidence");
        OperationsSqlErrors.requireInitialVersion(evidence.version());
        String id = OperationsSqlErrors.requireNonBlank(evidence.id(), "id");
        String ownerId = OperationsSqlErrors.requireNonBlank(evidence.ownerId(), "ownerId");
        String mediaType = OperationsSqlErrors.requireNonBlank(evidence.mediaType(), "mediaType");
        String sha256 = OperationsSqlErrors.requireNonBlank(evidence.sha256(), "sha256");
        String storageKey = OperationsSqlErrors.requireNonBlank(evidence.storageKey(), "storageKey");
        if (evidence.sizeBytes() <= 0L) {
            throw new IllegalArgumentException("sizeBytes 必须大于 0");
        }
        try {
            OperationsWriteTx.inWriteUnit(sessionFactory, session -> {
                session.getMapper(EvidenceMapper.class).insertEvidence(
                        id,
                        evidence.version(),
                        ownerId,
                        mediaType,
                        sha256,
                        evidence.sizeBytes(),
                        storageKey,
                        evidence.purpose(),
                        OperationsSqlErrors.toUtcDateTime(evidence.createdAt()));
                return null;
            });
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(
                    ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, STORAGE_KEY_UNIQUE_HINTS);
        }
    }

    private static OperationsKeysetPage<Evidence> toKeysetPage(List<EvidenceRow> fetched, int pageSize) {
        if (fetched.isEmpty()) {
            return OperationsKeysetPage.empty();
        }
        boolean hasMore = fetched.size() > pageSize;
        List<EvidenceRow> pageRows = hasMore ? fetched.subList(0, pageSize) : fetched;
        List<Evidence> items = pageRows.stream().map(MyBatisEvidenceRelationalRepository::toDomain).toList();
        Evidence last = items.get(items.size() - 1);
        return new OperationsKeysetPage<>(
                items,
                hasMore ? last.createdAt() : null,
                hasMore ? last.id() : null,
                hasMore);
    }

    private static Evidence toDomain(EvidenceRow row) {
        return new Evidence(
                row.id(),
                row.version(),
                row.ownerId(),
                row.mediaType(),
                row.sha256(),
                row.sizeBytes(),
                row.storageKey(),
                row.purpose(),
                OperationsSqlErrors.fromUtcDateTime(row.createdAt()));
    }
}
