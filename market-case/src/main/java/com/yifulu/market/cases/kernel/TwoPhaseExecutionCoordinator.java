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
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;
import java.time.Clock;
import java.time.Instant;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 两阶段外部渠道命令执行协调器：
 * 严格执行"短事务 1 落意图与 PENDING → 事务外外呼/查单 → 短事务 2 提交事实或补偿失败"协议，
 * 并通过 {@code reconcilePending} 彻底消除 {@code GAP-RECEIPT-01/02} 卡死缺陷。
 */
final class TwoPhaseExecutionCoordinator {
    private enum Phase1Mode {
        REPLAYED, FRESH_EXTERNAL_CALL, RECONCILE_PENDING
    }

    private record Phase1Decision<I, R>(
            Phase1Mode mode,
            CommandResult<R> replayedResult,
            KernelCommandReceipt receipt,
            I intent) {}

    private final KernelTxRunner txRunner;
    private final CommandReceiptStore receiptStore;
    private final ActorAuthenticator authenticator;
    private final PayloadFingerprintPort fingerprintPort;
    private final ReceiptSerializerPort serializer;
    private final Clock clock;
    private final Set<String> activeExternalKeys = ConcurrentHashMap.newKeySet();

    TwoPhaseExecutionCoordinator(
            KernelTxRunner txRunner,
            CommandReceiptStore receiptStore,
            ActorAuthenticator authenticator,
            PayloadFingerprintPort fingerprintPort,
            ReceiptSerializerPort serializer,
            Clock clock) {
        this.txRunner = txRunner;
        this.receiptStore = receiptStore;
        this.authenticator = authenticator;
        this.fingerprintPort = fingerprintPort;
        this.serializer = serializer;
        this.clock = clock;
    }

    <C, I, F, R> CommandResult<R> execute(
            CommandContext<C> context,
            TwoPhaseExternalCommandHandler<C, I, F, R> handler,
            CommandInterceptorChain<C, R> chain) {
        String compositeKey = context.commandName() + "\n" + context.idempotencyKey();
        Phase1Decision<I, R> decision = runPhase1ShortTx(context, handler, compositeKey);
        if (decision.mode() == Phase1Mode.REPLAYED) {
            return decision.replayedResult();
        }
        try {
            if (decision.mode() == Phase1Mode.FRESH_EXTERNAL_CALL) {
                F externalFact = invokeFreshExternalCall(context, handler, decision.receipt(), decision.intent());
                return commitConfirmedFact(context, handler, decision.receipt(), decision.intent(), externalFact,
                        chain);
            }
            return executeReconcileFlow(context, handler, decision.receipt(), decision.intent(), chain);
        } finally {
            activeExternalKeys.remove(compositeKey);
        }
    }

    private <C, I, F, R> Phase1Decision<I, R> runPhase1ShortTx(
            CommandContext<C> context,
            TwoPhaseExternalCommandHandler<C, I, F, R> handler,
            String compositeKey) {
        return txRunner.inNewTransaction(() -> {
            context.resetAttemptState();
            handler.authenticate(context, authenticator);
            Optional<KernelCommandReceipt> existing = receiptStore.findForUpdate(
                    context.commandName(), context.idempotencyKey());
            if (existing.isPresent()) {
                return handleExistingInPhase1(context, handler, existing.get(), compositeKey);
            }
            return claimFreshIntentInPhase1(context, handler, compositeKey);
        });
    }

    private <C, I, F, R> Phase1Decision<I, R> handleExistingInPhase1(
            CommandContext<C> context,
            TwoPhaseExternalCommandHandler<C, I, F, R> handler,
            KernelCommandReceipt existing,
            String compositeKey) {
        requireMatchingActor(context, existing);
        if (existing.status() == ReceiptStatus.SUCCEEDED) {
            R replayedValue = authorizedReplay(context, handler, existing);
            CommandResult<R> replayResult = CommandResult.committed(replayedValue, true, existing.receiptId());
            return new Phase1Decision<>(Phase1Mode.REPLAYED, replayResult, existing, null);
        }
        handler.authorize(context);
        requireMatchingFingerprint(context, existing);
        if (existing.status() == ReceiptStatus.FAILED) {
            throw resolveFailedReceiptException(existing, handler.unknownOutcomeErrorCode());
        }
        if (!activeExternalKeys.add(compositeKey)) {
            throw new BusinessException(CommonErrorCode.DATABASE_RETRYABLE_CONFLICT);
        }
        I restoredIntent = serializer.deserialize(existing.intentPayload(), handler.intentType());
        context.setReceiptId(existing.receiptId());
        return new Phase1Decision<>(Phase1Mode.RECONCILE_PENDING, null, existing, restoredIntent);
    }

    private <C, I, F, R> Phase1Decision<I, R> claimFreshIntentInPhase1(
            CommandContext<C> context,
            TwoPhaseExternalCommandHandler<C, I, F, R> handler,
            String compositeKey) {
        handler.authorize(context);
        handler.guard(context);
        if (!activeExternalKeys.add(compositeKey)) {
            throw new BusinessException(CommonErrorCode.DATABASE_RETRYABLE_CONFLICT);
        }
        boolean acquired = false;
        try {
            context.markEnteredAction();
            String receiptId = "rcpt_" + fingerprintPort.hashKey(compositeKey);
            context.setReceiptId(receiptId);
            I intent = handler.reserveIntent(context, receiptId);
            String intentJson = serializer.serialize(intent);
            KernelCommandReceipt pendingReceipt = KernelCommandReceipt.pending(
                    receiptId,
                    context.commandName(),
                    context.idempotencyKey(),
                    context.actor().userId(),
                    context.requestHash(),
                    intentJson,
                    clock.instant());
            acquired = receiptStore.tryAcquirePending(pendingReceipt);
            if (!acquired) {
                throw new BusinessException(CommonErrorCode.DATABASE_RETRYABLE_CONFLICT);
            }
            return new Phase1Decision<>(Phase1Mode.FRESH_EXTERNAL_CALL, null, pendingReceipt, intent);
        } finally {
            if (!acquired) {
                activeExternalKeys.remove(compositeKey);
            }
        }
    }

    private <C, I, F, R> F invokeFreshExternalCall(
            CommandContext<C> context,
            TwoPhaseExternalCommandHandler<C, I, F, R> handler,
            KernelCommandReceipt pendingReceipt,
            I intent) {
        try {
            return handler.callExternal(context, intent, pendingReceipt.receiptId());
        } catch (RuntimeException externalFailure) {
            ErrorCode unknownCode = handler.unknownOutcomeErrorCode();
            persistUnknownOutcomeBestEffort(pendingReceipt, unknownCode.code());
            context.setExecutionOutcome(CommandExecutionOutcome.UNKNOWN_OUTCOME);
            if (externalFailure instanceof BusinessException businessFailure
                    && !OutcomeClassificationInterceptor.isDefiniteActionRejection(businessFailure)) {
                throw businessFailure;
            }
            BusinessException wrapped = new BusinessException(unknownCode);
            wrapped.addSuppressed(externalFailure);
            throw wrapped;
        }
    }

    private <C, I, F, R> CommandResult<R> executeReconcileFlow(
            CommandContext<C> context,
            TwoPhaseExternalCommandHandler<C, I, F, R> handler,
            KernelCommandReceipt pendingReceipt,
            I intent,
            CommandInterceptorChain<C, R> chain) {
        ReconcileOutcome<F> reconcileOutcome = queryExternalReconcile(context, handler, pendingReceipt, intent);
        return switch (reconcileOutcome.status()) {
            case CONFIRMED -> commitConfirmedFact(
                    context, handler, pendingReceipt, intent, reconcileOutcome.fact(), chain);
            case STILL_UNKNOWN -> {
                if (pendingReceipt.status() == ReceiptStatus.PENDING) {
                    persistUnknownOutcomeBestEffort(pendingReceipt, reconcileOutcome.errorCode().code());
                }
                context.setExecutionOutcome(CommandExecutionOutcome.UNKNOWN_OUTCOME);
                throw new BusinessException(reconcileOutcome.errorCode());
            }
            case DEFINITELY_FAILED -> commitCompensatedFailure(context, handler, intent, reconcileOutcome);
        };
    }

    private <C, I, F, R> ReconcileOutcome<F> queryExternalReconcile(
            CommandContext<C> context,
            TwoPhaseExternalCommandHandler<C, I, F, R> handler,
            KernelCommandReceipt pendingReceipt,
            I intent) {
        try {
            return handler.reconcilePending(context, intent, pendingReceipt);
        } catch (RuntimeException queryFailure) {
            ErrorCode unknownCode = handler.unknownOutcomeErrorCode();
            if (pendingReceipt.status() == ReceiptStatus.PENDING) {
                persistUnknownOutcomeBestEffort(pendingReceipt, unknownCode.code());
            }
            context.setExecutionOutcome(CommandExecutionOutcome.UNKNOWN_OUTCOME);
            BusinessException wrapped = new BusinessException(unknownCode);
            wrapped.addSuppressed(queryFailure);
            throw wrapped;
        }
    }

    private <C, I, F, R> CommandResult<R> commitConfirmedFact(
            CommandContext<C> context,
            TwoPhaseExternalCommandHandler<C, I, F, R> handler,
            KernelCommandReceipt receiptSnapshot,
            I intent,
            F externalFact,
            CommandInterceptorChain<C, R> chain) {
        return txRunner.inNewTransaction(() -> {
            context.resetAttemptState();
            context.setReceiptId(receiptSnapshot.receiptId());
            KernelCommandReceipt locked = receiptStore.findForUpdate(
                    context.commandName(), context.idempotencyKey())
                    .orElseThrow(() -> new BusinessException(CommonErrorCode.VERSION_CONFLICT));
            if (locked.status() == ReceiptStatus.SUCCEEDED) {
                handler.authenticate(context, authenticator);
                R replayed = authorizedReplay(context, handler, locked);
                return CommandResult.committed(replayed, true, locked.receiptId());
            }
            context.markEnteredAction();
            context.attachTwoPhaseFact(intent, externalFact);
            CommandResult<R> execution = chain.proceed(context);
            String resultJson = serializer.serialize(execution.value());
            receiptStore.markSucceeded(
                    context.commandName(),
                    context.idempotencyKey(),
                    locked.version(),
                    handler.resultType().getName(),
                    resultJson,
                    clock.instant());
            return CommandResult.committed(execution.value(), false, locked.receiptId());
        });
    }

    private <C, I, F, R> CommandResult<R> commitCompensatedFailure(
            CommandContext<C> context,
            TwoPhaseExternalCommandHandler<C, I, F, R> handler,
            I intent,
            ReconcileOutcome<F> reconcileOutcome) {
        CommandResult<R> racedReplay = txRunner.inNewTransaction(() -> {
            context.resetAttemptState();
            KernelCommandReceipt locked = receiptStore.findForUpdate(
                    context.commandName(), context.idempotencyKey())
                    .orElseThrow(() -> new BusinessException(CommonErrorCode.VERSION_CONFLICT));
            if (locked.status() == ReceiptStatus.SUCCEEDED) {
                handler.authenticate(context, authenticator);
                R replayed = authorizedReplay(context, handler, locked);
                return CommandResult.committed(replayed, true, locked.receiptId());
            }
            handler.compensateFailure(context, intent, reconcileOutcome.errorCode(), reconcileOutcome.reason());
            receiptStore.markFailed(
                    context.commandName(),
                    context.idempotencyKey(),
                    locked.version(),
                    reconcileOutcome.errorCode().code(),
                    clock.instant());
            return null;
        });
        if (racedReplay != null) {
            return racedReplay;
        }
        BusinessException failure = new BusinessException(reconcileOutcome.errorCode());
        CommandExecutionOutcome outcome = OutcomeClassificationInterceptor.isDefiniteActionRejection(failure)
                ? CommandExecutionOutcome.REJECTED_OUTCOME
                : CommandExecutionOutcome.UNKNOWN_OUTCOME;
        context.setExecutionOutcome(outcome);
        throw failure;
    }

    private void persistUnknownOutcomeBestEffort(KernelCommandReceipt receiptSnapshot, String failureCode) {
        try {
            txRunner.runInNewTransaction(() -> {
                Optional<KernelCommandReceipt> current = receiptStore.findForUpdate(
                        receiptSnapshot.commandName(), receiptSnapshot.idempotencyKey());
                if (current.isPresent() && current.get().status() == ReceiptStatus.PENDING) {
                    Instant now = clock.instant();
                    receiptStore.markUnknownOutcome(
                            receiptSnapshot.commandName(),
                            receiptSnapshot.idempotencyKey(),
                            current.get().version(),
                            failureCode,
                            now);
                }
            });
        } catch (RuntimeException ignoredBestEffort) {
            // 保留原始外呼未知异常，避免次生存储异常掩盖真实故障。
        }
    }

    private <C, I, F, R> R authorizedReplay(
            CommandContext<C> context,
            TwoPhaseExternalCommandHandler<C, I, F, R> handler,
            KernelCommandReceipt existing) {
        String expectedType = handler.resultType().getName();
        Optional<ReceiptReplayGuard<C, R>> replayGuard = handler.receiptGuard();
        if (replayGuard.isEmpty() || !existing.resultType().equals(expectedType)) {
            handler.authorize(context);
            requireMatchingFingerprint(context, existing);
            requireMatchingResultType(existing, expectedType);
            return serializer.deserialize(existing.resultPayload(), handler.resultType());
        }
        R committed = serializer.deserialize(existing.resultPayload(), handler.resultType());
        replayGuard.get().verify(context, committed);
        requireMatchingFingerprint(context, existing);
        return committed;
    }

    private static void requireMatchingActor(CommandContext<?> context, KernelCommandReceipt existing) {
        if (!existing.actorId().equals(context.actor().userId())) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
    }

    private static void requireMatchingFingerprint(CommandContext<?> context, KernelCommandReceipt existing) {
        if (!existing.requestHash().equals(context.requestHash())) {
            throw new BusinessException(CommonErrorCode.IDEMPOTENCY_CONFLICT);
        }
    }

    private static void requireMatchingResultType(KernelCommandReceipt existing, String expectedType) {
        if (!existing.resultType().equals(expectedType)) {
            throw new BusinessException(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT);
        }
    }

    private static BusinessException resolveFailedReceiptException(
            KernelCommandReceipt failedReceipt,
            ErrorCode fallbackCode) {
        if (failedReceipt.failureCode() != null && !failedReceipt.failureCode().isBlank()) {
            Optional<ErrorCode> registered = ErrorCodeRegistry.find(failedReceipt.failureCode());
            if (registered.isPresent()) {
                return new BusinessException(registered.get());
            }
        }
        return new BusinessException(fallbackCode);
    }
}
