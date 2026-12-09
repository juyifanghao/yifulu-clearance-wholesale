package com.yifulu.market.domain.operations.adapter.repository;

import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import java.time.Instant;
import java.util.Optional;

/**
 * 不可变审核快照记录（{@link ReviewRecord}）强类型持久化端口（纯 JDK 零框架依赖）。
 *
 * <p>实现层必须保留 {@code snapshot_enc} 的 {@code ("review_record", id, "snapshot_enc")} AAD 加密与密钥轮换能力。
 */
public interface ReviewRecordStore {

    /** 追加写入不可变审核快照记录（内部加密 {@code snapshot_enc}）。 */
    void append(ReviewRecord reviewRecord);

    /** 按审核记录主键点查完整记录并解密 {@code snapshot_enc}（命中 PRIMARY，严格大小写核验）。 */
    Optional<ReviewRecord> findById(String reviewRecordId);

    /**
     * 按可选商家与审核决定过滤执行时间+主键倒序复合游标分页查询。
     *
     * <p>{@code merchantId != null} 时命中 {@code ix_review_record_merchant}；
     * {@code merchantId == null} 时用于平台审核全量列表读取。
     */
    OperationsKeysetPage<ReviewRecord> listKeyset(
            String merchantId, String decision, Instant cursorReviewedAt, String cursorId, int limit);
}
