package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/** 不可变审核快照记录表（{@code review_record}）原生受控 MyBatis Mapper。 */
public interface ReviewRecordMapper {

    /** 按主键点查审核快照记录（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   target_type,
                   target_id,
                   target_version,
                   decision,
                   reason,
                   snapshot_json,
                   reviewed_at
            FROM review_record
            WHERE id = #{id}
            """)
    ReviewRecordRow selectById(@Param("id") String id);

    /** 按商家 ID 与可选审核决定倒序查询首页（命中 ix_review_record_merchant）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   target_type,
                   target_id,
                   target_version,
                   decision,
                   reason,
                   snapshot_json,
                   reviewed_at
            FROM review_record
            WHERE merchant_id = #{merchantId}
              AND (#{decision} IS NULL OR decision = #{decision})
            ORDER BY reviewed_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ReviewRecordRow> selectByMerchantFirstPage(
            @Param("merchantId") String merchantId,
            @Param("decision") String decision,
            @Param("limit") int limit);

    /** 按商家 ID 与可选审核决定执行复合游标下一页查询（命中 ix_review_record_merchant）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   target_type,
                   target_id,
                   target_version,
                   decision,
                   reason,
                   snapshot_json,
                   reviewed_at
            FROM review_record
            WHERE merchant_id = #{merchantId}
              AND (#{decision} IS NULL OR decision = #{decision})
              AND reviewed_at <= #{cursorReviewedAt}
              AND (reviewed_at < #{cursorReviewedAt} OR id < #{cursorId})
            ORDER BY reviewed_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ReviewRecordRow> selectByMerchantNextPage(
            @Param("merchantId") String merchantId,
            @Param("decision") String decision,
            @Param("cursorReviewedAt") LocalDateTime cursorReviewedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /**
     * 平台视角按时间+主键倒序执行审核快照复合游标分页查询（显式 {@code FORCE INDEX (PRIMARY)} 配合
     * {@code id > ''} 保障 MySQL 稳定走主键 range 扫描，杜绝退化为全表扫描）。
     */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   target_type,
                   target_id,
                   target_version,
                   decision,
                   reason,
                   snapshot_json,
                   reviewed_at
            FROM review_record FORCE INDEX (PRIMARY)
            WHERE id > ''
              AND (#{decision} IS NULL OR decision = #{decision})
              AND reviewed_at <= #{cursorReviewedAt}
              AND (reviewed_at < #{cursorReviewedAt} OR id < #{cursorId})
            ORDER BY reviewed_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<ReviewRecordRow> selectAllKeyset(
            @Param("decision") String decision,
            @Param("cursorReviewedAt") LocalDateTime cursorReviewedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 追加写入不可变审核快照记录。 */
    @Insert("""
            INSERT INTO review_record (
                id,
                version,
                owner_id,
                merchant_id,
                target_type,
                target_id,
                target_version,
                decision,
                reason,
                snapshot_json,
                reviewed_at
            ) VALUES (
                #{id},
                #{version},
                #{ownerId},
                #{merchantId},
                #{targetType},
                #{targetId},
                #{targetVersion},
                #{decision},
                #{reason},
                #{snapshotJson},
                #{reviewedAt}
            )
            """)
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
