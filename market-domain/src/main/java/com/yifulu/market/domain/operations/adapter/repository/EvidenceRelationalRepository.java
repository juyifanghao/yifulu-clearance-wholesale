package com.yifulu.market.domain.operations.adapter.repository;

import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * 受控业务凭证元数据（{@link Evidence}）关系型仓储端口。
 *
 * <p>纯领域契约，零 Spring/MyBatis/SQL 依赖；实现层负责 {@code uk_evidence_storage_key}
 * 唯一键冲突受控映射与严格大小写主键核验。
 */
public interface EvidenceRelationalRepository {

    /** 按凭证主键查询元数据（命中 PRIMARY）。 */
    Optional<Evidence> findById(String evidenceId);

    /** 按凭证主键与上传用户 ID 精确查询，防止跨用户读取越权（命中 PRIMARY）。 */
    Optional<Evidence> findByIdAndOwnerId(String evidenceId, String ownerId);

    /** 按对象存储键精确查询凭证（命中 {@code uk_evidence_storage_key}）。 */
    Optional<Evidence> findByStorageKey(String storageKey);

    /** 按文件内容 SHA-256 摘要查询凭证列表（命中 {@code ix_evidence_sha256}）。 */
    List<Evidence> listBySha256(String sha256, int limit);

    /** 按上传用户与业务用途执行复合游标分页查询（命中 {@code ix_evidence_owner_purpose}）。 */
    OperationsKeysetPage<Evidence> listByOwnerAndPurposeKeyset(
            String ownerId,
            EvidencePurpose purpose,
            Instant cursorCreatedAt,
            String cursorId,
            int limit);

    /** 按上传用户与业务用途字符串执行复合游标分页查询（委托强类型 {@link EvidencePurpose} 校验）。 */
    default OperationsKeysetPage<Evidence> listByOwnerAndPurposeKeyset(
            String ownerId,
            String purpose,
            Instant cursorCreatedAt,
            String cursorId,
            int limit) {
        return listByOwnerAndPurposeKeyset(
                ownerId, EvidencePurpose.parse(purpose), cursorCreatedAt, cursorId, limit);
    }

    /** 写入不可变凭证元数据记录；{@code uk_evidence_storage_key} 冲突映射受控业务错误码。 */
    void insert(Evidence evidence);
}
