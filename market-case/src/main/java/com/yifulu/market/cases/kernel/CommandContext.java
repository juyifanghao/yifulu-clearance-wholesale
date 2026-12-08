package com.yifulu.market.cases.kernel;

import com.yifulu.market.cases.CommandExecutionOutcome;
import com.yifulu.market.cases.CommandId;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;

/**
 * 单次命令执行上下文：贯穿拦截器链与处理器，承载信封、执行阶段标志、暂存的审计目标与发件箱事件。
 */
public final class CommandContext<C> {
    /** 处理器在事务内登记的待发射发件箱事件草稿（由 AuditAndOutboxInterceptor 同事务落盘）。 */
    public record OutboxEmission(
            OutboxEventType eventType,
            String merchantId,
            String aggregateType,
            String aggregateId,
            long aggregateVersion,
            Map<String, String> payload) {
        public OutboxEmission {
            Objects.requireNonNull(eventType, "eventType");
            merchantId = merchantId == null ? "" : merchantId;
            aggregateType = Checks.text(aggregateType, "AGGREGATE_TYPE", 120);
            aggregateId = Checks.text(aggregateId, "AGGREGATE_ID", 120);
            payload = payload == null ? Map.of() : Map.copyOf(payload);
        }
    }

    /** 处理器可选登记的审计业务目标元信息（缺省回退为响应类型与回执 ID）。 */
    public record AuditTarget(String merchantId, String targetType, String targetId) {
        public AuditTarget {
            merchantId = merchantId == null ? "" : merchantId;
            targetType = Checks.text(targetType, "TARGET_TYPE", 160);
            targetId = Checks.text(targetId, "TARGET_ID", 120);
        }
    }

    private final CommandEnvelope<C> envelope;
    private final Class<?> resultType;
    private final Object handler;
    private final Instant receivedAt;
    private final List<OutboxEmission> stagedOutbox = new ArrayList<>();

    private AuditTarget auditTarget;
    private String receiptId = "";
    private boolean enteredAction;
    private CommandExecutionOutcome executionOutcome;
    private Object twoPhaseIntent;
    private Object twoPhaseFact;

    public CommandContext(
            CommandEnvelope<C> envelope,
            Class<?> resultType,
            Object handler,
            Instant receivedAt) {
        this.envelope = Objects.requireNonNull(envelope, "envelope");
        this.resultType = Objects.requireNonNull(resultType, "resultType");
        this.handler = Objects.requireNonNull(handler, "handler");
        this.receivedAt = Objects.requireNonNull(receivedAt, "receivedAt");
    }

    public CommandEnvelope<C> envelope() {
        return envelope;
    }

    public CommandId commandId() {
        return envelope.commandId();
    }

    public String commandName() {
        return envelope.commandName();
    }

    public Actor actor() {
        return envelope.actor();
    }

    public String idempotencyKey() {
        return envelope.idempotencyKey();
    }

    public String requestHash() {
        return envelope.requestHash();
    }

    public C payload() {
        return envelope.payload();
    }

    public Class<?> resultType() {
        return resultType;
    }

    public String resultTypeName() {
        return resultType.getName();
    }

    public Object handler() {
        return handler;
    }

    public Instant receivedAt() {
        return receivedAt;
    }

    public String receiptId() {
        return receiptId;
    }

    public void setReceiptId(String receiptId) {
        this.receiptId = receiptId == null ? "" : receiptId;
    }

    public boolean enteredAction() {
        return enteredAction;
    }

    public void markEnteredAction() {
        this.enteredAction = true;
    }

    public Optional<CommandExecutionOutcome> executionOutcome() {
        return Optional.ofNullable(executionOutcome);
    }

    public void setExecutionOutcome(CommandExecutionOutcome executionOutcome) {
        this.executionOutcome = executionOutcome;
    }

    /** 登记将在当前事务内随业务状态原子落盘的发件箱事件。 */
    public void emitOutbox(
            OutboxEventType eventType,
            String merchantId,
            String aggregateType,
            String aggregateId,
            long aggregateVersion,
            Map<String, String> payload) {
        stagedOutbox.add(new OutboxEmission(
                eventType, merchantId, aggregateType, aggregateId, aggregateVersion, payload));
    }

    /** 显式指定审计日志对应的商家与目标业务实体标识。 */
    public void recordAuditTarget(String merchantId, String targetType, String targetId) {
        this.auditTarget = new AuditTarget(merchantId, targetType, targetId);
    }

    public Optional<AuditTarget> auditTarget() {
        return Optional.ofNullable(auditTarget);
    }

    public List<OutboxEmission> pendingOutboxEmissions() {
        return List.copyOf(stagedOutbox);
    }

    /** 事务重启或冲洗后清理暂存事件与目标，防止回滚尝试污染后续重放或重试。 */
    public void clearStagedSideEffects() {
        stagedOutbox.clear();
        auditTarget = null;
    }

    /** 每次开启新事务尝试前重置单次执行状态标记。 */
    public void resetAttemptState() {
        clearStagedSideEffects();
        enteredAction = false;
        executionOutcome = null;
    }

    void attachTwoPhaseFact(Object intent, Object externalFact) {
        this.twoPhaseIntent = intent;
        this.twoPhaseFact = externalFact;
    }

    Object twoPhaseIntent() {
        return twoPhaseIntent;
    }

    Object twoPhaseFact() {
        return twoPhaseFact;
    }
}
