package com.yifulu.market.domain.operations.model.aggregate;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 内部可靠性记录；不把凭证、地址、令牌原文放入事件或审计。 */
public final class Records {
    private Records() {
    }
    @AggregateCode("CommandReceipt")
    public record CommandReceipt(String id, long version, String ownerId, String command, String fingerprint,
            String resultType, String resultJson, Instant createdAt) implements Aggregate {}
    @AggregateCode("AuditEntry")
    public record AuditEntry(String id, long version, String ownerId, String merchantId, String command,
            String targetType, String targetId, String requestKey, Instant occurredAt) implements Aggregate {}
    @AggregateCode("OutboxEvent")
    public record OutboxEvent(String id, long version, String merchantId, String eventType, String aggregateType,
            String aggregateId, long aggregateVersion, String actorId, Instant occurredAt, Map<String, String> payload,
            String state, int attempts, Instant nextAttemptAt) implements Aggregate {
        public OutboxEvent {
            payload = Map.copyOf(payload);
        }
        public OutboxEvent sent() {
            return new OutboxEvent(id, version + 1, merchantId, eventType, aggregateType, aggregateId, aggregateVersion,
                    actorId, occurredAt, payload, "SENT", attempts, nextAttemptAt);
        }
        public OutboxEvent failed(Instant now) {
            return new OutboxEvent(id, version + 1, merchantId, eventType, aggregateType, aggregateId, aggregateVersion,
                    actorId, occurredAt, payload, attempts + 1 >= 8 ? "DEAD" : "NEW", attempts + 1,
                    now.plusSeconds(Math.min(3600, 1L << Math.min(attempts + 1, 12))));
        }
    }
    @AggregateCode("InboxEntry")
    public record InboxEntry(String id, long version, String ownerId, String merchantId, String eventType,
            String targetId, Instant occurredAt) implements Aggregate {}
    @AggregateCode("Evidence")
    public record Evidence(String id, long version, String ownerId, String mediaType, String sha256, long sizeBytes,
            String storageKey, String purpose, Instant createdAt) implements Aggregate {}
    @AggregateCode("Appointment")
    public record Appointment(String id, long version, String ownerId, String merchantId, String lotId,
            Instant requestedAt, String message, String state, String reply) implements Aggregate {
        public Appointment respond(boolean accept, String replyText) {
            require(state.equals("REQUESTED"), "APPOINTMENT_ALREADY_REPLIED");
            Checks.text(replyText, "REPLY", 1000);
            return new Appointment(id, version + 1, ownerId, merchantId, lotId, requestedAt, message,
                    accept ? "ACCEPTED" : "DECLINED", replyText);
        }
        public Appointment cancel() {
            require(Set.of("REQUESTED", "ACCEPTED").contains(state), "INVALID_APPOINTMENT_STATE");
            return new Appointment(id, version + 1, ownerId, merchantId, lotId, requestedAt, message, "CANCELLED",
                    reply);
        }
    }
    @AggregateCode("Reconciliation")
    public record Reconciliation(
            String id,
            long version,
            String ownerId,
            String merchantId,
            Instant createdAt,
            String sourceReference,
            List<String> mismatches,
            int comparedRows,
            Instant periodStart,
            Instant periodEnd,
            String channel,
            String payeeRef,
            int comparedPayments,
            int comparedRefunds,
            String status) implements Aggregate {
        public Reconciliation {
            mismatches = mismatches == null ? List.of() : List.copyOf(mismatches);
            status = (status == null || status.isBlank())
                    ? (mismatches.isEmpty() ? "MATCHED" : "MISMATCH_DETECTED")
                    : status;
        }
        public Reconciliation(
                String id,
                long version,
                String ownerId,
                String merchantId,
                Instant createdAt,
                String sourceReference,
                List<String> mismatches,
                int comparedRows) {
            this(
                    id,
                    version,
                    ownerId,
                    merchantId,
                    createdAt,
                    sourceReference,
                    mismatches,
                    comparedRows,
                    null,
                    null,
                    null,
                    null,
                    comparedRows,
                    0,
                    (mismatches == null || mismatches.isEmpty()) ? "MATCHED" : "MISMATCH_DETECTED");
        }
        @Override
        public String state() {
            return status;
        }
    }
    /** 不可变审核快照记录：后续主体资料或商品修订不会覆盖已发生审核时的目标快照与理由。 */
    @AggregateCode("ReviewRecord")
    public record ReviewRecord(String id, long version, String ownerId, String merchantId, String targetType,
            String targetId, long targetVersion, String decision, String reason, String snapshotJson,
            Instant reviewedAt) implements Aggregate {
        @Override
        public String state() {
            return decision;
        }
    }
}
