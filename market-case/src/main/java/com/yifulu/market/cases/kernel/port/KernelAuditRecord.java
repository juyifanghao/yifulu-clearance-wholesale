package com.yifulu.market.cases.kernel.port;

import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.Objects;

/**
 * 面向关系型表 {@code audit_logs} 的事务性操作审计记录模型。
 *
 * <p>仅存储幂等键哈希值 {@code idempotencyKeyHash}，不记录凭证或个人隐私明文。
 */
public record KernelAuditRecord(
        String auditId,
        String actorId,
        String merchantId,
        String commandName,
        String targetType,
        String targetId,
        String idempotencyKeyHash,
        Instant occurredAt) {
    public KernelAuditRecord {
        auditId = Checks.text(auditId, "AUDIT_ID", 120);
        actorId = Checks.text(actorId, "USER_ID", 80);
        merchantId = merchantId == null ? "" : merchantId;
        commandName = Checks.text(commandName, "COMMAND", 100);
        targetType = Checks.text(targetType, "TARGET_TYPE", 160);
        targetId = Checks.text(targetId, "TARGET_ID", 120);
        idempotencyKeyHash = Checks.text(idempotencyKeyHash, "IDEMPOTENCY_KEY_HASH", 128);
        Objects.requireNonNull(occurredAt, "occurredAt");
    }
}
