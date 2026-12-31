package com.yifulu.market.domain.operations.adapter.repository;

import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

/**
 * 受控业务凭证元数据（{@link Evidence}）强类型持久化端口（纯 JDK 零框架依赖）。
 *
 * <p>凭证元数据不可变仅追加、零锁零更新，保留 {@code uk_evidence_storage_key} 唯一键约束翻译。
 */
public interface EvidenceStore {

    /** 写入不可变凭证元数据记录；{@code uk_evidence_storage_key} 冲突映射为 {@code UNIQUE_CLAIM_CONFLICT}。 */
    void append(Evidence evidence);

    /** 按凭证主键点查元数据（命中 PRIMARY，严格大小写核验）。 */
    Optional<Evidence> findById(String evidenceId);

    /** 按凭证主键点查元数据，不存在时抛出 {@code NOT_FOUND}。 */
    default Evidence getById(String evidenceId) {
        return findById(evidenceId).orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
    }

    /** 按凭证主键集合批量读取元数据（保持主键大小写核验；默认回退逐条点查，关系型实现覆写为单句 IN 批量查询）。 */
    default Map<String, Evidence> findByIds(Collection<String> evidenceIds) {
        if (evidenceIds == null || evidenceIds.isEmpty()) {
            return Map.of();
        }
        var out = new LinkedHashMap<String, Evidence>();
        for (String id : evidenceIds) {
            if (id != null && !id.isBlank()) {
                String normalized = id.strip();
                if (!out.containsKey(normalized)) {
                    findById(normalized).ifPresent(ev -> out.put(normalized, ev));
                }
            }
        }
        return Collections.unmodifiableMap(out);
    }

    /** 按对象存储键精确查询凭证（命中 {@code uk_evidence_storage_key}）。 */
    Optional<Evidence> findByStorageKey(String storageKey);
}
