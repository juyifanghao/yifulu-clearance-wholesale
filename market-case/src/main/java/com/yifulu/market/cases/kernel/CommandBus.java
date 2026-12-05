package com.yifulu.market.cases.kernel;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.cases.kernel.port.ActorAuthenticator;
import com.yifulu.market.cases.kernel.port.CommandReceiptStore;
import com.yifulu.market.cases.kernel.port.KernelAuditPort;
import com.yifulu.market.cases.kernel.port.KernelOutboxPort;
import com.yifulu.market.cases.kernel.port.KernelTxRunner;
import com.yifulu.market.cases.kernel.port.PayloadFingerprintPort;
import com.yifulu.market.cases.kernel.port.ReceiptSerializerPort;
import com.yifulu.market.cases.kernel.port.Sha256PayloadFingerprint;
import com.yifulu.market.cases.kernel.port.SimpleJdkReceiptSerializer;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;

/**
 * 组件化写命令总线（CommandBus）：以正交拦截器链统一编排事务结论分类、幂等回执、现时重鉴权、
 * 审计日志与发件箱事件，支持单阶段事务型与两阶段外部渠道型写命令。
 */
public final class CommandBus {
    private final Map<CommandId, CommandHandler<?, ?>> singlePhaseHandlers;
    private final Map<CommandId, TwoPhaseExternalCommandHandler<?, ?, ?, ?>> twoPhaseHandlers;
    private final List<CommandInterceptor> interceptors;
    private final PayloadFingerprintPort fingerprintPort;
    private final Clock clock;

    private CommandBus(
            Map<CommandId, CommandHandler<?, ?>> singlePhaseHandlers,
            Map<CommandId, TwoPhaseExternalCommandHandler<?, ?, ?, ?>> twoPhaseHandlers,
            List<CommandInterceptor> interceptors,
            PayloadFingerprintPort fingerprintPort,
            Clock clock) {
        this.singlePhaseHandlers = Map.copyOf(singlePhaseHandlers);
        this.twoPhaseHandlers = Map.copyOf(twoPhaseHandlers);
        this.interceptors = List.copyOf(interceptors);
        this.fingerprintPort = Objects.requireNonNull(fingerprintPort, "fingerprintPort");
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    public static Builder builder() {
        return new Builder();
    }

    public PayloadFingerprintPort fingerprintPort() {
        return fingerprintPort;
    }

    /** 使用原始参数自动计算确定性请求指纹并执行已注册写命令。 */
    public <C, R> CommandResult<R> execute(
            CommandId commandId,
            Actor actor,
            String idempotencyKey,
            C payload,
            Class<R> expectedResultType) {
        CommandEnvelope<C> envelope = CommandEnvelope.of(
                commandId, actor, idempotencyKey, payload, fingerprintPort);
        return execute(envelope, expectedResultType);
    }

    /** 按已构造的 {@link CommandEnvelope} 分发执行已注册写命令。 */
    public <C, R> CommandResult<R> execute(CommandEnvelope<C> envelope, Class<R> expectedResultType) {
        Objects.requireNonNull(envelope, "envelope");
        Objects.requireNonNull(expectedResultType, "expectedResultType");
        CommandHandler<?, ?> singleHandler = singlePhaseHandlers.get(envelope.commandId());
        if (singleHandler != null) {
            return dispatchResolved(envelope, singleHandler, singleHandler.resultType(), expectedResultType);
        }
        TwoPhaseExternalCommandHandler<?, ?, ?, ?> twoPhaseHandler = twoPhaseHandlers.get(envelope.commandId());
        if (twoPhaseHandler != null) {
            return dispatchResolved(envelope, twoPhaseHandler, twoPhaseHandler.resultType(), expectedResultType);
        }
        throw new BusinessException(CommonErrorCode.UNKNOWN_COMMAND);
    }

    private <C, R> CommandResult<R> dispatchResolved(
            CommandEnvelope<C> envelope,
            Object handler,
            Class<?> handlerResultType,
            Class<R> expectedResultType) {
        if (!handlerResultType.equals(expectedResultType)) {
            throw new BusinessException(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT);
        }
        CommandContext<C> context = new CommandContext<>(envelope, expectedResultType, handler, clock.instant());
        CommandInterceptorChain<C, R> terminal = this::invokeHandlerTerminal;
        CommandInterceptorChain<C, R> chain = buildChain(0, terminal);
        return chain.proceed(context);
    }

    private <C, R> CommandInterceptorChain<C, R> buildChain(int index, CommandInterceptorChain<C, R> terminal) {
        if (index >= interceptors.size()) {
            return terminal;
        }
        CommandInterceptor current = interceptors.get(index);
        CommandInterceptorChain<C, R> next = buildChain(index + 1, terminal);
        return context -> current.intercept(context, next);
    }

    @SuppressWarnings("unchecked")
    private <C, R> CommandResult<R> invokeHandlerTerminal(CommandContext<C> context) {
        Object handler = context.handler();
        if (handler instanceof CommandHandler<?, ?> singleHandler) {
            CommandHandler<C, R> typedHandler = (CommandHandler<C, R>) singleHandler;
            R result = typedHandler.handle(context);
            return CommandResult.committed(result, false, context.receiptId());
        }
        TwoPhaseExternalCommandHandler<C, Object, Object, R> twoPhaseHandler = (TwoPhaseExternalCommandHandler<C, Object, Object, R>) handler;
        R committed = twoPhaseHandler.commitFact(context, context.twoPhaseIntent(), context.twoPhaseFact());
        return CommandResult.committed(committed, false, context.receiptId());
    }

    /** CommandBus 链式构建器（零框架注解，可直接由 Spring Configuration 装配为单例 Bean）。 */
    public static final class Builder {
        private final Map<CommandId, CommandHandler<?, ?>> singlePhaseHandlers = new EnumMap<>(CommandId.class);
        private final Map<CommandId, TwoPhaseExternalCommandHandler<?, ?, ?, ?>> twoPhaseHandlers = new EnumMap<>(
                CommandId.class);
        private final List<CommandInterceptor> extraInterceptors = new ArrayList<>();

        private KernelTxRunner txRunner;
        private CommandReceiptStore receiptStore;
        private KernelAuditPort auditPort;
        private KernelOutboxPort outboxPort;
        private ActorAuthenticator authenticator;
        private ReceiptSerializerPort serializer;
        private PayloadFingerprintPort fingerprintPort;
        private Clock clock = Clock.systemUTC();
        private Function<String, String> idGenerator;

        public Builder txRunner(KernelTxRunner txRunner) {
            this.txRunner = Objects.requireNonNull(txRunner, "txRunner");
            return this;
        }

        public Builder receiptStore(CommandReceiptStore receiptStore) {
            this.receiptStore = Objects.requireNonNull(receiptStore, "receiptStore");
            return this;
        }

        public Builder auditPort(KernelAuditPort auditPort) {
            this.auditPort = Objects.requireNonNull(auditPort, "auditPort");
            return this;
        }

        public Builder outboxPort(KernelOutboxPort outboxPort) {
            this.outboxPort = Objects.requireNonNull(outboxPort, "outboxPort");
            return this;
        }

        public Builder authenticator(ActorAuthenticator authenticator) {
            this.authenticator = Objects.requireNonNull(authenticator, "authenticator");
            return this;
        }

        public Builder serializer(ReceiptSerializerPort serializer) {
            this.serializer = Objects.requireNonNull(serializer, "serializer");
            return this;
        }

        public Builder fingerprintPort(PayloadFingerprintPort fingerprintPort) {
            this.fingerprintPort = Objects.requireNonNull(fingerprintPort, "fingerprintPort");
            return this;
        }

        public Builder clock(Clock clock) {
            this.clock = Objects.requireNonNull(clock, "clock");
            return this;
        }

        public Builder idGenerator(Function<String, String> idGenerator) {
            this.idGenerator = Objects.requireNonNull(idGenerator, "idGenerator");
            return this;
        }

        public Builder addInterceptor(CommandInterceptor interceptor) {
            extraInterceptors.add(Objects.requireNonNull(interceptor, "interceptor"));
            return this;
        }

        public <C, R> Builder register(CommandHandler<C, R> handler) {
            Objects.requireNonNull(handler, "handler");
            CommandId commandId = Objects.requireNonNull(handler.commandId(), "commandId");
            ensureUniqueCommandId(commandId);
            singlePhaseHandlers.put(commandId, handler);
            return this;
        }

        public <C, I, F, R> Builder registerTwoPhase(TwoPhaseExternalCommandHandler<C, I, F, R> handler) {
            Objects.requireNonNull(handler, "handler");
            CommandId commandId = Objects.requireNonNull(handler.commandId(), "commandId");
            ensureUniqueCommandId(commandId);
            twoPhaseHandlers.put(commandId, handler);
            return this;
        }

        public CommandBus build() {
            ReceiptSerializerPort resolvedSerializer = serializer == null
                    ? new SimpleJdkReceiptSerializer()
                    : serializer;
            PayloadFingerprintPort resolvedFingerprint = fingerprintPort == null
                    ? new Sha256PayloadFingerprint(resolvedSerializer)
                    : fingerprintPort;
            List<CommandInterceptor> pipeline = new ArrayList<>();
            pipeline.add(new OutcomeClassificationInterceptor());
            pipeline.addAll(extraInterceptors);
            pipeline.add(new IdempotencyAndReplayAuthInterceptor(
                    Objects.requireNonNull(txRunner, "txRunner"),
                    Objects.requireNonNull(receiptStore, "receiptStore"),
                    Objects.requireNonNull(authenticator, "authenticator"),
                    resolvedFingerprint,
                    resolvedSerializer,
                    clock));
            AuditAndOutboxInterceptor auditAndOutbox = idGenerator == null
                    ? new AuditAndOutboxInterceptor(
                            Objects.requireNonNull(auditPort, "auditPort"),
                            Objects.requireNonNull(outboxPort, "outboxPort"),
                            resolvedFingerprint,
                            clock)
                    : new AuditAndOutboxInterceptor(
                            Objects.requireNonNull(auditPort, "auditPort"),
                            Objects.requireNonNull(outboxPort, "outboxPort"),
                            resolvedFingerprint,
                            clock,
                            idGenerator);
            pipeline.add(auditAndOutbox);
            return new CommandBus(
                    singlePhaseHandlers,
                    twoPhaseHandlers,
                    pipeline,
                    resolvedFingerprint,
                    clock);
        }

        private void ensureUniqueCommandId(CommandId commandId) {
            if (singlePhaseHandlers.containsKey(commandId) || twoPhaseHandlers.containsKey(commandId)) {
                throw new IllegalStateException("写命令处理器重复注册: " + commandId.name());
            }
        }
    }
}
