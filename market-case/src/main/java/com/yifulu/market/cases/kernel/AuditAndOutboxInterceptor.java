package com.yifulu.market.cases.kernel;

import com.yifulu.market.cases.kernel.CommandContext.AuditTarget;
import com.yifulu.market.cases.kernel.CommandContext.OutboxEmission;
import com.yifulu.market.cases.kernel.port.KernelAuditPort;
import com.yifulu.market.cases.kernel.port.KernelAuditRecord;
import com.yifulu.market.cases.kernel.port.KernelOutboxPort;
import com.yifulu.market.cases.kernel.port.KernelOutboxRecord;
import com.yifulu.market.cases.kernel.port.PayloadFingerprintPort;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventState;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Function;

/**
 * 审计与发件箱同事务拦截器：保证业务状态变更、回执落盘、{@code AuditLog} 与 {@code OutboxEvent}
 * 在同一关系型事务边界内原子生效；事务回滚则审计、出箱与回执一并回滚。
 */
public final class AuditAndOutboxInterceptor implements CommandInterceptor {
    private final KernelAuditPort auditPort;
    private final KernelOutboxPort outboxPort;
    private final PayloadFingerprintPort fingerprintPort;
    private final Clock clock;
    private final Function<String, String> idGenerator;

    public AuditAndOutboxInterceptor(
            KernelAuditPort auditPort,
            KernelOutboxPort outboxPort,
            PayloadFingerprintPort fingerprintPort,
            Clock clock) {
        this(auditPort, outboxPort, fingerprintPort, clock, AuditAndOutboxInterceptor::defaultId);
    }

    public AuditAndOutboxInterceptor(
            KernelAuditPort auditPort,
            KernelOutboxPort outboxPort,
            PayloadFingerprintPort fingerprintPort,
            Clock clock,
            Function<String, String> idGenerator) {
        this.auditPort = Objects.requireNonNull(auditPort, "auditPort");
        this.outboxPort = Objects.requireNonNull(outboxPort, "outboxPort");
        this.fingerprintPort = Objects.requireNonNull(fingerprintPort, "fingerprintPort");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.idGenerator = Objects.requireNonNull(idGenerator, "idGenerator");
    }

    @Override
    public <C, R> CommandResult<R> intercept(CommandContext<C> context, CommandInterceptorChain<C, R> chain) {
        CommandResult<R> result = chain.proceed(context);
        if (result.replayed()) {
            return result;
        }
        Instant occurredAt = clock.instant();
        persistAudit(context, occurredAt);
        persistOutbox(context, occurredAt);
        context.clearStagedSideEffects();
        return result;
    }

    private void persistAudit(CommandContext<?> context, Instant occurredAt) {
        AuditTarget target = context.auditTarget().orElseGet(() -> defaultAuditTarget(context));
        String keyHash = fingerprintPort.hashKey(context.idempotencyKey());
        KernelAuditRecord auditRecord = new KernelAuditRecord(
                idGenerator.apply("audit"),
                context.actor().userId(),
                target.merchantId(),
                context.commandName(),
                target.targetType(),
                target.targetId(),
                keyHash,
                occurredAt);
        auditPort.append(auditRecord);
    }

    private void persistOutbox(CommandContext<?> context, Instant occurredAt) {
        List<OutboxEmission> emissions = context.pendingOutboxEmissions();
        if (emissions.isEmpty()) {
            return;
        }
        List<KernelOutboxRecord> records = new ArrayList<>(emissions.size());
        for (OutboxEmission emission : emissions) {
            records.add(new KernelOutboxRecord(
                    idGenerator.apply("evt"),
                    emission.merchantId(),
                    emission.eventType(),
                    emission.aggregateType(),
                    emission.aggregateId(),
                    emission.aggregateVersion(),
                    context.actor().userId(),
                    occurredAt,
                    emission.payload(),
                    OutboxEventState.NEW,
                    0,
                    occurredAt));
        }
        outboxPort.appendAll(records);
    }

    private static AuditTarget defaultAuditTarget(CommandContext<?> context) {
        String targetId = context.receiptId().isBlank() ? context.commandName() : context.receiptId();
        return new AuditTarget("", context.resultTypeName(), targetId);
    }

    private static String defaultId(String prefix) {
        return prefix + "_" + UUID.randomUUID().toString().replace("-", "");
    }
}
