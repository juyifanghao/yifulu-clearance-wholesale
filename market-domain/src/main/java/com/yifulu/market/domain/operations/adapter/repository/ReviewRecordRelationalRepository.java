package com.yifulu.market.domain.operations.adapter.repository;

import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * 不可变审核快照记录（{@link ReviewRecord}）关系型仓储端口。
 *
 * <p>纯领域契约，零 Spring/MyBatis/SQL 依赖；实现层负责将 {@code snapshot_enc}
 * 绑定 {@code ("review_record", id, "snapshot_enc")} AAD 加密并保持审核快照仅追加不可变。
 */
public interface ReviewRecordRelationalRepository {

    /** 按审核记录主键查询完整聚合（命中 PRIMARY）。 */
    Optional<ReviewRecord> findById(String reviewRecordId);

    /** 按审核目标类型与目标 ID 倒序查询审核历史（命中 {@code ix_review_record_target}）。 */
    List<ReviewRecord> listByTarget(String targetType, String targetId, int limit);

    /** 按商家 ID 执行审核历史复合游标分页查询（命中 {@code ix_review_record_merchant}）。 */
    OperationsKeysetPage<ReviewRecord> listByMerchantKeyset(
            String merchantId, Instant cursorReviewedAt, String cursorId, int limit);

    /** 追加写入不可变审核快照记录（仅支持初始版本 0）。 */
    void insert(ReviewRecord reviewRecord);
}
