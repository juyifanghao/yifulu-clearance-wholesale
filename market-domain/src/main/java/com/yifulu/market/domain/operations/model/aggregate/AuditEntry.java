package com.yifulu.market.domain.operations.model.aggregate;

import java.time.Instant;

/** 内部可靠性审计日志（纯追加基础设施记录）；不把凭证、地址、令牌原文放入审计记录。 */
public record AuditEntry(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String command,
        String targetType,
        String targetId,
        String requestKey,
        Instant occurredAt) {}
