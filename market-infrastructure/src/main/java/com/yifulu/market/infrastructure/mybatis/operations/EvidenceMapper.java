package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;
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

    /** 写入不可变凭证元数据记录（零锁零更新，保留 uk_evidence_storage_key 唯一键）。 */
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
