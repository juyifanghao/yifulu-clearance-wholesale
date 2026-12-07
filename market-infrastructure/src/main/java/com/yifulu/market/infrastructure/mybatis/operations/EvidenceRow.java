package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;

/** 受控业务凭证表（{@code evidence}）只读映射行记录。 */
public record EvidenceRow(
        String id,
        long version,
        String ownerId,
        String mediaType,
        String sha256,
        long sizeBytes,
        String storageKey,
        String purpose,
        LocalDateTime createdAt) {}
