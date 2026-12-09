package com.yifulu.market.infrastructure.mybatis.operations;

import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.mybatis.spring.SqlSessionTemplate;

/**
 * 受控业务凭证元数据表（{@code evidence}）直连 Spring {@link SqlSessionTemplate} 的极薄 MyBatis 持久化实现。
 *
 * <p>零锁零更新，保留 {@code uk_evidence_storage_key} 唯一键约束翻译与严格大小写主键核验。
 */
public final class MyBatisEvidenceStore implements EvidenceStore {
    private static final List<String> STORAGE_KEY_UNIQUE_HINTS = List.of("uk_evidence_storage_key");

    private final SqlSessionTemplate sqlSession;

    public MyBatisEvidenceStore(SqlSessionTemplate sqlSession) {
        this.sqlSession = Objects.requireNonNull(sqlSession, "sqlSession");
    }

    @Override
    public void append(Evidence evidence) {
        Objects.requireNonNull(evidence, "evidence");
        OperationsSqlErrors.requireWritableTransaction();
        String id = OperationsSqlErrors.requireNonBlank(evidence.id(), "id");
        String ownerId = OperationsSqlErrors.requireNonBlank(evidence.ownerId(), "ownerId");
        String mediaType = OperationsSqlErrors.requireNonBlank(evidence.mediaType(), "mediaType");
        String sha256 = OperationsSqlErrors.requireNonBlank(evidence.sha256(), "sha256");
        String storageKey = OperationsSqlErrors.requireNonBlank(evidence.storageKey(), "storageKey");
        if (evidence.sizeBytes() <= 0L) {
            throw new IllegalArgumentException("sizeBytes 必须大于 0");
        }
        try {
            sqlSession.getMapper(EvidenceMapper.class).insertEvidence(
                    id,
                    evidence.version(),
                    ownerId,
                    mediaType,
                    sha256,
                    evidence.sizeBytes(),
                    storageKey,
                    evidence.purpose(),
                    OperationsSqlErrors.toUtcDateTime(evidence.createdAt()));
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(
                    ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, STORAGE_KEY_UNIQUE_HINTS);
        }
    }

    @Override
    public Optional<Evidence> findById(String evidenceId) {
        if (evidenceId == null || evidenceId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = evidenceId.strip();
        EvidenceRow row = sqlSession.getMapper(EvidenceMapper.class).selectById(normalizedId);
        if (row == null || !normalizedId.equals(row.id())) {
            return Optional.empty();
        }
        return Optional.of(toDomain(row));
    }

    @Override
    public Optional<Evidence> findByStorageKey(String storageKey) {
        if (storageKey == null || storageKey.isBlank()) {
            return Optional.empty();
        }
        String normalizedKey = storageKey.strip();
        EvidenceRow row = sqlSession.getMapper(EvidenceMapper.class).selectByStorageKey(normalizedKey);
        if (row == null || !normalizedKey.equals(row.storageKey())) {
            return Optional.empty();
        }
        return Optional.of(toDomain(row));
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
