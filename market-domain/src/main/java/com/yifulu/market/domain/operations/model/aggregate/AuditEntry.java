package com.yifulu.market.domain.operations.model.aggregate;

import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import java.time.Instant;

/** 内部可靠性审计日志；不把凭证、地址、令牌原文放入审计记录。 */
@AggregateCode("AuditEntry")
public record AuditEntry(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String command,
        String targetType,
        String targetId,
        String requestKey,
        Instant occurredAt) implements Aggregate {}
