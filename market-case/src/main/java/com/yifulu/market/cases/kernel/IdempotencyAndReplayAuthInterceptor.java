package com.yifulu.market.cases.kernel;

import com.yifulu.market.cases.CommandExecutionOutcome;
import com.yifulu.market.cases.kernel.port.ActorAuthenticator;
import com.yifulu.market.cases.kernel.port.CommandReceiptStore;
import com.yifulu.market.cases.kernel.port.KernelCommandReceipt;
import com.yifulu.market.cases.kernel.port.KernelTxRunner;
import com.yifulu.market.cases.kernel.port.PayloadFingerprintPort;
import com.yifulu.market.cases.kernel.port.ReceiptSerializerPort;
import com.yifulu.market.cases.kernel.port.ReceiptStatus;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.DatabaseRetryableConflict;
import java.time.Clock;
import java.util.Objects;
import java.util.Optional;

/**
 * 幂等回执与现时重鉴权拦截器：
 *
 * <ul>
 *   <li>单阶段命令：同一关系型事务内执行现时认证、回执查重/原子抢占、业务守卫、处理器与回执推进，
 *       并在提交超时或并发冲突后提供带现时重鉴权的 {@code readOnly} 回执恢复；</li>
 *   <li>严格区分 {@code guard} 与 {@code receiptGuard}：命中已提交回执重放时必须在当前最新权限状态下
 *       重新执行 {@code authenticate} + {@code receiptGuard}（或 {@code guard}），账号禁用或撤权立即拒绝；</li>
 *   <li>两阶段外部渠道命令：委托 {@link TwoPhaseExecutionCoordinator} 编排短事务 1、事务外调用与短事务 2。</li>
 * </ul>
 */
public final class IdempotencyAndReplayAuthInterceptor implements CommandInterceptor {
    private final KernelTxRunner txRunner;
    private final CommandReceiptStore receiptStore;
    private final ActorAuthenticator authenticator;
    private final PayloadFingerprintPort fingerprintPort;
    private final ReceiptSerializerPort serializer;
    private final Clock clock;
    private final TwoPhaseExecutionCoordinator twoPhaseCoordinator;

    public IdempotencyAndReplayAuthInterceptor(
            KernelTxRunner txRunner,
            CommandReceiptStore receiptStore,
            ActorAuthenticator authenticator,
            PayloadFingerprintPort fingerprintPort,
            ReceiptSerializerPort serializer,
            Clock clock) {
        this.txRunner = Objects.requireNonNull(txRunner, "txRunner");
        this.receiptStore = Objects.requireNonNull(receiptStore, "receiptStore");
        this.authenticator = Objects.requireNonNull(authenticator, "authenticator");
        this.fingerprintPort = Objects.requireNonNull(fingerprintPort, "fingerprintPort");
        this.serializer = Objects.requireNonNull(serializer, "serializer");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.twoPhaseCoordinator = new TwoPhaseExecutionCoordinator(
                txRunner, receiptStore, authenticator, fingerprintPort, serializer, clock);
    }

    @Override
    @SuppressWarnings("unchecked")
    public <C, R> CommandResult<R> intercept(CommandContext<C> context, CommandInterceptorChain<C, R> chain) {
        Object handler = context.handler();
        if (handler instanceof TwoPhaseExternalCommandHandler<?, ?, ?, ?> twoPhaseHandler) {
            return twoPhaseCoordinator.execute(
                    context,
                    (TwoPhaseExternalCommandHandler<C, Object, Object, R>) twoPhaseHandler,
                    chain);
        }
        return executeSinglePhase(context, (CommandHandler<C, R>) handler, chain);
    }

    private <C, R> CommandResult<R> executeSinglePhase(
            CommandContext<C> context,
            CommandHandler<C, R> handler,
            CommandInterceptorChain<C, R> chain) {
        boolean[] mayRecover = {false};
        try {
            return txRunner.inTransaction(() -> runSinglePhaseTx(context, handler, chain, mayRecover));
        } catch (RuntimeException failure) {
            if (shouldAttemptRecovery(mayRecover[0], failure)) {
                Optional<CommandResult<R>> recovered = attemptCommittedRecovery(context, handler, failure);
                if (recovered.isPresent()) {
                    return recovered.get();
                }
            }
            if (!(failure instanceof BusinessException businessFailure
                    && context.enteredAction()
                    && OutcomeClassificationInterceptor.isDefiniteActionRejection(businessFailure))) {
                context.setExecutionOutcome(CommandExecutionOutcome.UNKNOWN_OUTCOME);
            }
            throw failure;
        }
    }

    private <C, R> CommandResult<R> runSinglePhaseTx(
            CommandContext<C> context,
            CommandHandler<C, R> handler,
            CommandInterceptorChain<C, R> chain,
            boolean[] mayRecover) {
        mayRecover[0] = false;
        context.resetAttemptState();
        handler.authenticate(context, authenticator);
        Optional<KernelCommandReceipt> existing = receiptStore.findForUpdate(
                context.commandName(), context.idempotencyKey());
        if (existing.isPresent()) {
            return handleExistingReceipt(context, handler, existing.get());
        }
        if (!handler.resultType().equals(context.resultType())) {
            throw new BusinessException(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT);
        }
        // 并发竞争可能在本事务执行守卫前改变业务前置状态，仅带独立 receiptGuard 的命令允许从已提交回执恢复。
        mayRecover[0] = handler.receiptGuard().isPresent();
        handler.guard(context);
        mayRecover[0] = true;
        return acquireAndExecuteFresh(context, handler, chain);
    }

    private <C, R> CommandResult<R> acquireAndExecuteFresh(
            CommandContext<C> context,
            CommandHandler<C, R> handler,
            CommandInterceptorChain<C, R> chain) {
        String compositeKey = context.commandName() + "\n" + context.idempotencyKey();
        String receiptId = "rcpt_" + fingerprintPort.hashKey(compositeKey);
        KernelCommandReceipt pending = KernelCommandReceipt.pending(
                receiptId,
                context.commandName(),
                context.idempotencyKey(),
                context.actor().userId(),
                context.requestHash(),
                "",
                clock.instant());
        if (!receiptStore.tryAcquirePending(pending)) {
            return handleContendedClaim(context, handler);
        }
        context.setReceiptId(receiptId);
        context.markEnteredAction();
        CommandResult<R> execution = chain.proceed(context);
        String serialized = serializer.serialize(execution.value());
        receiptStore.markSucceeded(
                context.commandName(),
                context.idempotencyKey(),
                pending.version(),
                handler.resultType().getName(),
                serialized,
                clock.instant());
        return CommandResult.committed(execution.value(), false, receiptId);
    }

    private <C, R> CommandResult<R> handleContendedClaim(
            CommandContext<C> context,
            CommandHandler<C, R> handler) {
        Optional<KernelCommandReceipt> visible = receiptStore.findForUpdate(
                context.commandName(), context.idempotencyKey());
        if (visible.isPresent() && visible.get().status() == ReceiptStatus.SUCCEEDED) {
            return handleExistingReceipt(context, handler, visible.get());
        }
        throw new BusinessException(CommonErrorCode.DATABASE_RETRYABLE_CONFLICT);
    }

    private <C, R> CommandResult<R> handleExistingReceipt(
            CommandContext<C> context,
            CommandHandler<C, R> handler,
            KernelCommandReceipt existing) {
        if (!existing.actorId().equals(context.actor().userId())) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
        if (existing.status() == ReceiptStatus.SUCCEEDED) {
            R replayedValue = authorizedReplay(context, handler, existing);
            return CommandResult.committed(replayedValue, true, existing.receiptId());
        }
        handler.guard(context);
        if (!existing.requestHash().equals(context.requestHash())) {
            throw new BusinessException(CommonErrorCode.IDEMPOTENCY_CONFLICT);
        }
        if (!handler.resultType().equals(context.resultType())) {
            throw new BusinessException(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT);
        }
        if (existing.status() == ReceiptStatus.FAILED) {
            throw new BusinessException(CommonErrorCode.IDEMPOTENCY_CONFLICT);
        }
        throw new BusinessException(CommonErrorCode.DATABASE_RETRYABLE_CONFLICT);
    }

    private <C, R> R authorizedReplay(
            CommandContext<C> context,
            CommandHandler<C, R> handler,
            KernelCommandReceipt existing) {
        Class<R> handlerResultType = handler.resultType();
        Optional<ReceiptReplayGuard<C, R>> replayGuard = handler.receiptGuard();
        if (replayGuard.isEmpty() || !existing.resultType().equals(handlerResultType.getName())) {
            handler.guard(context);
            verifyFingerprintAndType(context, existing, handlerResultType);
            return serializer.deserialize(existing.resultPayload(), handlerResultType);
        }
        R committed = serializer.deserialize(existing.resultPayload(), handlerResultType);
        replayGuard.get().verify(context, committed);
        verifyFingerprintAndType(context, existing, handlerResultType);
        return committed;
    }

    private static void verifyFingerprintAndType(
            CommandContext<?> context,
            KernelCommandReceipt existing,
            Class<?> handlerResultType) {
        if (!existing.requestHash().equals(context.requestHash())) {
            throw new BusinessException(CommonErrorCode.IDEMPOTENCY_CONFLICT);
        }
        if (!existing.resultType().equals(handlerResultType.getName())
                || !handlerResultType.equals(context.resultType())) {
            throw new BusinessException(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT);
        }
    }

    private static boolean shouldAttemptRecovery(boolean mayRecover, RuntimeException failure) {
        if (!mayRecover) {
            return false;
        }
        if (failure instanceof BusinessException businessFailure) {
            String code = businessFailure.code();
            return !CommonErrorCode.IDEMPOTENCY_CONFLICT.code().equals(code)
                    && !CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT.code().equals(code);
        }
        return true;
    }

    private <C, R> Optional<CommandResult<R>> attemptCommittedRecovery(
            CommandContext<C> context,
            CommandHandler<C, R> handler,
            RuntimeException originalFailure) {
        try {
            return txRunner.readOnly(() -> receiptStore.find(context.commandName(), context.idempotencyKey())
                    .filter(receipt -> receipt.status() == ReceiptStatus.SUCCEEDED)
                    .map(committedReceipt -> {
                        handler.authenticate(context, authenticator);
                        return handleExistingReceipt(context, handler, committedReceipt);
                    }));
        } catch (RuntimeException recoveryFailure) {
            handleRecoveryFailure(context, originalFailure, recoveryFailure);
            return Optional.empty();
        }
    }

    private static void handleRecoveryFailure(
            CommandContext<?> context,
            RuntimeException originalFailure,
            RuntimeException recoveryFailure) {
        context.setExecutionOutcome(CommandExecutionOutcome.UNKNOWN_OUTCOME);
        if (recoveryFailure instanceof BusinessException
                && !isRetryableConflict(recoveryFailure)) {
            if (originalFailure != recoveryFailure) {
                recoveryFailure.addSuppressed(originalFailure);
            }
            throw recoveryFailure;
        }
        if (originalFailure instanceof BusinessException
                && !isRetryableConflict(originalFailure)) {
            throw recoveryFailure;
        }
        originalFailure.addSuppressed(recoveryFailure);
    }

    private static boolean isRetryableConflict(RuntimeException failure) {
        return failure instanceof DatabaseRetryableConflict
                || (failure instanceof BusinessException businessFailure
                        && CommonErrorCode.DATABASE_RETRYABLE_CONFLICT.code().equals(businessFailure.code()));
    }
}
