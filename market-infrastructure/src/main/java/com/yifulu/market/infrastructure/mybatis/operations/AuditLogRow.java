package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;

/** 业务与安全审计日志表（{@code audit_log}）只读映射行记录。 */
public record AuditLogRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String command,
        String targetType,
        String targetId,
        String requestKey,
        LocalDateTime occurredAt) {}
