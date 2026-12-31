package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 不可变审核快照记录表（{@code review_record}）原生受控 MyBatis Mapper。 */
public interface ReviewRecordMapper {

    /** 按主键点查审核快照记录（命中 PRIMARY）。 */
    ReviewRecordRow selectById(@Param("id") String id);

    /** 按商家 ID 与可选审核决定倒序查询首页（命中 ix_review_record_merchant）。 */
    List<ReviewRecordRow> selectByMerchantFirstPage(
            @Param("merchantId") String merchantId,
            @Param("decision") String decision,
            @Param("limit") int limit);

    /** 按商家 ID 与可选审核决定执行复合游标下一页查询（命中 ix_review_record_merchant）。 */
    List<ReviewRecordRow> selectByMerchantNextPage(
            @Param("merchantId") String merchantId,
            @Param("decision") String decision,
            @Param("cursorReviewedAt") LocalDateTime cursorReviewedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /**
     * 平台视角按时间+主键倒序执行审核快照复合游标分页查询（按 {@code decision} 是否为空动态
     * 命中 {@code ix_review_record_decision_time} 或 {@code ix_review_record_time} 范围扫描，
     * 消除聚簇主键全扫与 filesort）。
     */
    List<ReviewRecordRow> selectAllKeyset(
            @Param("decision") String decision,
            @Param("cursorReviewedAt") LocalDateTime cursorReviewedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 追加写入不可变审核快照记录。 */
    int insertReviewRecord(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("targetType") String targetType,
            @Param("targetId") String targetId,
            @Param("targetVersion") long targetVersion,
            @Param("decision") String decision,
            @Param("reason") String reason,
            @Param("snapshotJson") String snapshotJson,
            @Param("reviewedAt") LocalDateTime reviewedAt);
}
