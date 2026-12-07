package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/** 受控业务凭证表（{@code evidence}）原生受控 MyBatis Mapper。 */
public interface EvidenceMapper {

    /** 按主键点查凭证元数据（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   media_type,
                   sha256,
                   size_bytes,
                   storage_key,
                   purpose,
                   created_at
            FROM evidence
            WHERE id = #{id}
            """)
    EvidenceRow selectById(@Param("id") String id);

    /** 按主键与上传用户 ID 隔离点查凭证元数据（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   media_type,
                   sha256,
                   size_bytes,
                   storage_key,
                   purpose,
                   created_at
            FROM evidence
            WHERE id = #{id}
              AND owner_id = #{ownerId}
            """)
    EvidenceRow selectByIdAndOwnerId(@Param("id") String id, @Param("ownerId") String ownerId);

    /** 按对象存储键精确查询凭证（命中 uk_evidence_storage_key）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   media_type,
                   sha256,
                   size_bytes,
                   storage_key,
                   purpose,
                   created_at
            FROM evidence
            WHERE storage_key = #{storageKey}
            """)
    EvidenceRow selectByStorageKey(@Param("storageKey") String storageKey);

    /** 按文件内容 SHA-256 摘要查询凭证列表（命中 ix_evidence_sha256）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   media_type,
                   sha256,
                   size_bytes,
                   storage_key,
                   purpose,
                   created_at
            FROM evidence
            WHERE sha256 = #{sha256}
            ORDER BY id ASC
            LIMIT #{limit}
            """)
    List<EvidenceRow> selectBySha256(@Param("sha256") String sha256, @Param("limit") int limit);

    /** 按上传用户与业务用途查询首页（命中 ix_evidence_owner_purpose）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   media_type,
                   sha256,
                   size_bytes,
                   storage_key,
                   purpose,
                   created_at
            FROM evidence
            WHERE owner_id = #{ownerId}
              AND purpose = #{purpose}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<EvidenceRow> selectByOwnerAndPurposeFirstPage(
            @Param("ownerId") String ownerId,
            @Param("purpose") String purpose,
            @Param("limit") int limit);

    /** 按上传用户与业务用途执行复合游标下一页查询（命中 ix_evidence_owner_purpose）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   media_type,
                   sha256,
                   size_bytes,
                   storage_key,
                   purpose,
                   created_at
            FROM evidence
            WHERE owner_id = #{ownerId}
              AND purpose = #{purpose}
              AND created_at <= #{cursorCreatedAt}
              AND (created_at < #{cursorCreatedAt} OR id < #{cursorId})
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<EvidenceRow> selectByOwnerAndPurposeNextPage(
            @Param("ownerId") String ownerId,
            @Param("purpose") String purpose,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 写入不可变凭证元数据记录。 */
    @Insert("""
            INSERT INTO evidence (
                id,
                version,
                owner_id,
                media_type,
                sha256,
                size_bytes,
                storage_key,
                purpose,
                created_at
            ) VALUES (
                #{id},
                #{version},
                #{ownerId},
                #{mediaType},
                #{sha256},
                #{sizeBytes},
                #{storageKey},
                #{purpose},
                #{createdAt}
            )
            """)
    int insertEvidence(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("mediaType") String mediaType,
            @Param("sha256") String sha256,
            @Param("sizeBytes") long sizeBytes,
            @Param("storageKey") String storageKey,
            @Param("purpose") String purpose,
            @Param("createdAt") LocalDateTime createdAt);
}
