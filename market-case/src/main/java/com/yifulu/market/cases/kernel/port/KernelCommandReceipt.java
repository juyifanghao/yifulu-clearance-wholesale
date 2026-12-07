package com.yifulu.market.cases.kernel.port;

import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.Objects;

/**
 * 面向关系型表 {@code command_receipts} 的命令幂等回执记录模型（不依赖聚合快照表）。
 *
 * <p>按 {@code (commandName, idempotencyKey)} 唯一索引定位，携带请求指纹、操作人 ID、
 * 状态、结果类型、序列化载荷、两阶段意图载荷、时间戳与乐观锁版本。
 */
public record KernelCommandReceipt(
        String receiptId,
        String commandName,
        String idempotencyKey,
        String actorId,
        String requestHash,
        ReceiptStatus status,
        String resultType,
        String resultPayload,
        String intentPayload,
        String failureCode,
        Instant createdAt,
        Instant updatedAt,
        long version) {
    public KernelCommandReceipt {
        receiptId = Checks.text(receiptId, "RECEIPT_ID", 120);
        commandName = Checks.text(commandName, "COMMAND", 100);
        idempotencyKey = Checks.text(idempotencyKey, "IDEMPOTENCY_KEY", 100);
        actorId = Checks.text(actorId, "USER_ID", 80);
        requestHash = Checks.text(requestHash, "REQUEST_HASH", 128);
        Objects.requireNonNull(status, "status");
        resultType = resultType == null ? "" : resultType;
        resultPayload = resultPayload == null ? "" : resultPayload;
        intentPayload = intentPayload == null ? "" : intentPayload;
        failureCode = failureCode == null ? "" : failureCode;
        Objects.requireNonNull(createdAt, "createdAt");
        Objects.requireNonNull(updatedAt, "updatedAt");
        if (version < 0) {
            throw new IllegalArgumentException("回执版本号不可为负");
        }
    }

    /** 构造初始抢占态 PENDING 回执（版本号为 0）。 */
    public static KernelCommandReceipt pending(
            String receiptId,
            String commandName,
            String idempotencyKey,
            String actorId,
            String requestHash,
            String intentPayload,
            Instant now) {
        return new KernelCommandReceipt(
                receiptId,
                commandName,
                idempotencyKey,
                actorId,
                requestHash,
                ReceiptStatus.PENDING,
                "",
                "",
                intentPayload == null ? "" : intentPayload,
                "",
                now,
                now,
                0L);
    }

    /** 构造已提交 SUCCEEDED 回执快照（版本号为 0）。 */
    public static KernelCommandReceipt succeeded(
            String receiptId,
            String commandName,
            String idempotencyKey,
            String actorId,
            String requestHash,
            String resultType,
            String resultPayload,
            Instant now) {
        return new KernelCommandReceipt(
                receiptId,
                commandName,
                idempotencyKey,
                actorId,
                requestHash,
                ReceiptStatus.SUCCEEDED,
                resultType,
                resultPayload,
                "",
                "",
                now,
                now,
                0L);
    }
}
