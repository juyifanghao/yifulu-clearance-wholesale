package com.yifulu.market.domain.operations.model.aggregate;

import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import java.time.Instant;

/** 受控业务凭证元数据聚合；二进制内容保存在私有存储并经鉴权读取。 */
@AggregateCode("Evidence")
public record Evidence(
        String id,
        long version,
        String ownerId,
        String mediaType,
        String sha256,
        long sizeBytes,
        String storageKey,
        String purpose,
        Instant createdAt) implements Aggregate {
    public Evidence {
        purpose = EvidencePurpose.parse(purpose).name();
    }

    public EvidencePurpose purposeEnum() {
        return EvidencePurpose.parse(purpose);
    }
}
