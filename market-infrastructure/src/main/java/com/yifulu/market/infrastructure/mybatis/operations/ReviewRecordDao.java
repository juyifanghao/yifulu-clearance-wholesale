package com.yifulu.market.infrastructure.mybatis.operations;

import com.yifulu.market.domain.operations.adapter.repository.OperationsKeysetPage;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.mybatis.spring.SqlSessionTemplate;

/**
 * 不可变审核快照记录表（{@code review_record}）极薄加密 DAO（直连 Spring {@link SqlSessionTemplate}）。
 *
 * <p>严格保留 {@code snapshot_enc} 的 {@code ("review_record", id, "snapshot_enc")} AES-256-GCM AAD
 * 加解密与 {@code PiiEncryptedColumn.REVIEW_SNAPSHOT} 在线密钥轮换能力；零版本校验、零行锁。
 */
public final class ReviewRecordDao implements ReviewRecordStore {
    static final String TABLE_NAME = "review_record";
    static final String COL_SNAPSHOT = "snapshot_enc";

    private final SqlSessionTemplate sqlSession;
    private final FieldCryptoSupport cryptoSupport;

    public ReviewRecordDao(SqlSessionTemplate sqlSession, FieldCryptoSupport cryptoSupport) {
        this.sqlSession = Objects.requireNonNull(sqlSession, "sqlSession");
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public void append(ReviewRecord reviewRecord) {
        Objects.requireNonNull(reviewRecord, "reviewRecord");
        OperationsSqlErrors.requireWritableTransaction();
        String id = OperationsSqlErrors.requireNonBlank(reviewRecord.id(), "id");
        String ownerId = OperationsSqlErrors.requireNonBlank(reviewRecord.ownerId(), "ownerId");
        String targetType = OperationsSqlErrors.requireNonBlank(reviewRecord.targetType(), "targetType");
        String targetId = OperationsSqlErrors.requireNonBlank(reviewRecord.targetId(), "targetId");
        String decision = OperationsSqlErrors.requireNonBlank(reviewRecord.decision(), "decision");
        String snapshotJson = Objects.requireNonNull(reviewRecord.snapshotJson(), "snapshotJson");
        String snapshotEnc = cryptoSupport.encryptField(TABLE_NAME, id, COL_SNAPSHOT, snapshotJson);
        try {
            sqlSession.getMapper(ReviewRecordMapper.class).insertReviewRecord(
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
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, List.of());
        }
    }

    @Override
    public Optional<ReviewRecord> findById(String reviewRecordId) {
        if (reviewRecordId == null || reviewRecordId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = reviewRecordId.strip();
        ReviewRecordRow row = sqlSession.getMapper(ReviewRecordMapper.class).selectById(normalizedId);
        if (row == null || !normalizedId.equals(row.id())) {
            return Optional.empty();
        }
        return Optional.of(toDomain(row));
    }

    @Override
    public OperationsKeysetPage<ReviewRecord> listKeyset(
            String merchantId, String decision, Instant cursorReviewedAt, String cursorId, int limit) {
        OperationsSqlErrors.requireValidCursorPair(cursorReviewedAt, cursorId);
        int pageSize = OperationsSqlErrors.requirePageLimit(limit);
        String normalizedDecision = decision == null || decision.isBlank() ? null : decision.strip();
        ReviewRecordMapper mapper = sqlSession.getMapper(ReviewRecordMapper.class);
        List<ReviewRecordRow> fetched;
        if (merchantId != null) {
            String normalizedMerchant = merchantId.strip();
            fetched = cursorReviewedAt == null
                    ? mapper.selectByMerchantFirstPage(normalizedMerchant, normalizedDecision, pageSize + 1)
                    : mapper.selectByMerchantNextPage(
                            normalizedMerchant,
                            normalizedDecision,
                            OperationsSqlErrors.toUtcDateTime(cursorReviewedAt),
                            cursorId.strip(),
                            pageSize + 1);
        } else {
            LocalDateTime boundTime = cursorReviewedAt == null
                    ? OperationsSqlErrors.MAX_UTC_CURSOR_TIME
                    : OperationsSqlErrors.toUtcDateTime(cursorReviewedAt);
            String boundId = cursorReviewedAt == null ? "" : cursorId.strip();
            fetched = mapper.selectAllKeyset(normalizedDecision, boundTime, boundId, pageSize + 1);
        }
        if (fetched.isEmpty()) {
            return OperationsKeysetPage.empty();
        }
        boolean hasMore = fetched.size() > pageSize;
        List<ReviewRecord> items = (hasMore ? fetched.subList(0, pageSize) : fetched).stream()
                .map(this::toDomain)
                .toList();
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
