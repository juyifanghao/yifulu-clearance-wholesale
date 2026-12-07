package com.yifulu.market.infrastructure.mybatis.operations;

import com.yifulu.market.domain.operations.adapter.repository.OperationsKeysetPage;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordRelationalRepository;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 不可变审核快照记录（{@link ReviewRecord}）原生受控 MyBatis 关系型仓储适配器（零 Spring 依赖）。
 *
 * <p>{@code snapshot_enc} 严格绑定 {@code ("review_record", id, "snapshot_enc")} AAD 加解密，
 * 审核记录不可变仅追加。
 */
public final class MyBatisReviewRecordRelationalRepository implements ReviewRecordRelationalRepository {
    static final String TABLE_NAME = "review_record";
    static final String COL_SNAPSHOT = "snapshot_enc";

    private final SqlSessionFactory sessionFactory;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisReviewRecordRelationalRepository(
            SqlSessionFactory sessionFactory,
            FieldCryptoSupport cryptoSupport) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<ReviewRecord> findById(String reviewRecordId) {
        if (reviewRecordId == null || reviewRecordId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = reviewRecordId.strip();
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            ReviewRecordRow row = session.getMapper(ReviewRecordMapper.class).selectById(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public List<ReviewRecord> listByTarget(String targetType, String targetId, int limit) {
        String normalizedType = OperationsSqlErrors.requireNonBlank(targetType, "targetType");
        String normalizedTargetId = OperationsSqlErrors.requireNonBlank(targetId, "targetId");
        int maxRows = OperationsSqlErrors.requirePageLimit(limit);
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            List<ReviewRecordRow> rows = session.getMapper(ReviewRecordMapper.class)
                    .selectByTarget(normalizedType, normalizedTargetId, maxRows);
            return rows.stream().map(this::toDomain).toList();
        });
    }

    @Override
    public OperationsKeysetPage<ReviewRecord> listByMerchantKeyset(
            String merchantId,
            Instant cursorReviewedAt,
            String cursorId,
            int limit) {
        String normalizedMerchant = OperationsSqlErrors.normalizeOptionalScope(merchantId, "merchantId");
        OperationsSqlErrors.requireValidCursorPair(cursorReviewedAt, cursorId);
        int pageSize = OperationsSqlErrors.requirePageLimit(limit);
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            ReviewRecordMapper mapper = session.getMapper(ReviewRecordMapper.class);
            List<ReviewRecordRow> fetched = cursorReviewedAt == null
                    ? mapper.selectByMerchantFirstPage(normalizedMerchant, pageSize + 1)
                    : mapper.selectByMerchantNextPage(
                            normalizedMerchant,
                            OperationsSqlErrors.toUtcDateTime(cursorReviewedAt),
                            cursorId.strip(),
                            pageSize + 1);
            return toKeysetPage(fetched, pageSize);
        });
    }

    @Override
    public void insert(ReviewRecord reviewRecord) {
        Objects.requireNonNull(reviewRecord, "reviewRecord");
        OperationsSqlErrors.requireInitialVersion(reviewRecord.version());
        String id = OperationsSqlErrors.requireNonBlank(reviewRecord.id(), "id");
        String ownerId = OperationsSqlErrors.requireNonBlank(reviewRecord.ownerId(), "ownerId");
        String targetType = OperationsSqlErrors.requireNonBlank(reviewRecord.targetType(), "targetType");
        String targetId = OperationsSqlErrors.requireNonBlank(reviewRecord.targetId(), "targetId");
        String decision = OperationsSqlErrors.requireNonBlank(reviewRecord.decision(), "decision");
        String snapshotJson = Objects.requireNonNull(reviewRecord.snapshotJson(), "snapshotJson");
        String snapshotEnc = cryptoSupport.encryptField(TABLE_NAME, id, COL_SNAPSHOT, snapshotJson);
        try {
            OperationsWriteTx.inWriteUnit(sessionFactory, session -> {
                session.getMapper(ReviewRecordMapper.class).insertReviewRecord(
                        id,
                        reviewRecord.version(),
                        ownerId,
                        OperationsSqlErrors.normalizeOptionalId(reviewRecord.merchantId()),
                        targetType,
                        targetId,
                        reviewRecord.targetVersion(),
                        decision,
                        OperationsSqlErrors.safeEmpty(reviewRecord.reason()),
                        snapshotEnc,
                        OperationsSqlErrors.toUtcDateTime(reviewRecord.reviewedAt()));
                return null;
            });
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(
                    ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, List.of());
        }
    }

    private OperationsKeysetPage<ReviewRecord> toKeysetPage(List<ReviewRecordRow> fetched, int pageSize) {
        if (fetched.isEmpty()) {
            return OperationsKeysetPage.empty();
        }
        boolean hasMore = fetched.size() > pageSize;
        List<ReviewRecordRow> pageRows = hasMore ? fetched.subList(0, pageSize) : fetched;
        List<ReviewRecord> items = pageRows.stream().map(this::toDomain).toList();
        ReviewRecord last = items.get(items.size() - 1);
        return new OperationsKeysetPage<>(
                items,
                hasMore ? last.reviewedAt() : null,
                hasMore ? last.id() : null,
                hasMore);
    }

    private ReviewRecord toDomain(ReviewRecordRow row) {
        String snapshotJson = cryptoSupport.decryptField(TABLE_NAME, row.id(), COL_SNAPSHOT, row.snapshotEnc());
        return new ReviewRecord(
                row.id(),
                row.version(),
                row.ownerId(),
                row.merchantId(),
                row.targetType(),
                row.targetId(),
                row.targetVersion(),
                row.decision(),
                row.reason(),
                snapshotJson,
                OperationsSqlErrors.fromUtcDateTime(row.reviewedAt()));
    }
}
