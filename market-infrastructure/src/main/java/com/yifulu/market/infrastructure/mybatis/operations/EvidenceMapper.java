package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 受控业务凭证表（{@code evidence}）原生受控 MyBatis Mapper。 */
public interface EvidenceMapper {

    /** 按主键点查凭证元数据（命中 PRIMARY）。 */
    EvidenceRow selectById(@Param("id") String id);

    /** 按主键集合批量点查凭证元数据（命中 PRIMARY）。 */
    List<EvidenceRow> selectByIds(@Param("ids") Collection<String> ids);

    /** 按对象存储键精确查询凭证（命中 uk_evidence_storage_key）。 */
    EvidenceRow selectByStorageKey(@Param("storageKey") String storageKey);

    /** 写入不可变凭证元数据记录（零锁零更新，保留 uk_evidence_storage_key 唯一键）。 */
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
