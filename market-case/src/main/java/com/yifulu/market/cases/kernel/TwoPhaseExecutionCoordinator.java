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
import java.util.Objects;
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

    private enum TwoPhaseStage {
        RESERVE_INTENT, COMPENSATE_FAILURE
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
        boolean[] holdingActiveKey = {false};
        try {
            Phase1Decision<I, R> decision = runPhase1ShortTx(context, handler, compositeKey, holdingActiveKey);
            if (decision.mode() == Phase1Mode.REPLAYED) {
                return decision.replayedResult();
            }
            if (decision.mode() == Phase1Mode.FRESH_EXTERNAL_CALL) {
                F externalFact = invokeFreshExternalCall(context, handler, decision.receipt(), decision.intent());
                return commitConfirmedFact(context, handler, decision.receipt(), decision.intent(), externalFact,
                        chain);
            }
            return executeReconcileFlow(context, handler, decision.receipt(), decision.intent(), chain);
        } finally {
            if (holdingActiveKey[0]) {
                activeExternalKeys.remove(compositeKey);
            }
        }
    }

    private <C, I, F, R> Phase1Decision<I, R> runPhase1ShortTx(
            CommandContext<C> context,
            TwoPhaseExternalCommandHandler<C, I, F, R> handler,
            String compositeKey,
            boolean[] holdingActiveKey) {
        boolean[] pendingClaimed = {false};
        try {
            return txRunner.inNewTransaction(() -> {
                releaseIfHeld(compositeKey, holdingActiveKey);
                pendingClaimed[0] = false;
                context.resetAttemptState();
                handler.authenticate(context, authenticator);
                Optional<KernelCommandReceipt> existing = receiptStore.findForUpdate(
                        context.commandName(), context.idempotencyKey());
                if (existing.isPresent()) {
                    return handleExistingInPhase1(context, handler, existing.get(), compositeKey, holdingActiveKey);
                }
                return claimFreshIntentInPhase1(context, handler, compositeKey, holdingActiveKey, pendingClaimed);
            });
        } catch (RuntimeException phase1Failure) {
            if (pendingClaimed[0]) {
                context.setExecutionOutcome(CommandExecutionOutcome.UNKNOWN_OUTCOME);
            }
            throw phase1Failure;
        }
    }

    private <C, I, F, R> Phase1Decision<I, R> handleExistingInPhase1(
            CommandContext<C> context,
            TwoPhaseExternalCommandHandler<C, I, F, R> handler,
            KernelCommandReceipt existing,
            String compositeKey,
            boolean[] holdingActiveKey) {
        requireMatchingActor(context, existing);
        if (existing.status() == ReceiptStatus.SUCCEEDED) {
            R replayedValue = authorizedReplay(context, handler, existing);
            CommandResult<R> replayResult = CommandResult.committed(replayedValue, true, existing.receiptId());
            return new Phase1Decision<>(Phase1Mode.REPLAYED, replayResult, existing, null);
        }
        handler.authorize(context);
        requireMatchingFingerprint(context, existing);
        if (!handler.resultType().equals(context.resultType())) {
            throw new BusinessException(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT);
        }
        if (existing.status() == ReceiptStatus.FAILED) {
            BusinessException failure = resolveFailedReceiptException(existing, handler.unknownOutcomeErrorCode());
            context.setExecutionOutcome(classifyFailedReceiptOutcome(failure));
            throw failure;
        }
        acquireActiveExternalKey(compositeKey, holdingActiveKey);
        I restoredIntent = serializer.deserialize(existing.intentPayload(), handler.intentType());
        context.setReceiptId(existing.receiptId());
        return new Phase1Decision<>(Phase1Mode.RECONCILE_PENDING, null, existing, restoredIntent);
    }

    private <C, I, F, R> Phase1Decision<I, R> claimFreshIntentInPhase1(
            CommandContext<C> context,
            TwoPhaseExternalCommandHandler<C, I, F, R> handler,
            String compositeKey,
            boolean[] holdingActiveKey,
            boolean[] pendingClaimed) {
        handler.authorize(context);
        if (!handler.resultType().equals(context.resultType())) {
            throw new BusinessException(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT);
        }
        context.markEnteredAction();
        handler.guard(context);
        acquireActiveExternalKey(compositeKey, holdingActiveKey);
        String receiptId = "rcpt_" + fingerprintPort.hashKey(compositeKey);
        context.setReceiptId(receiptId);
        I intent = handler.reserveIntent(context, receiptId);
        ensureNoStagedSideEffects(context, TwoPhaseStage.RESERVE_INTENT);
        String intentJson = serializer.serialize(intent);
        KernelCommandReceipt pendingReceipt = KernelCommandReceipt.pending(
                receiptId,
                context.commandName(),
                context.idempotencyKey(),
                context.actor().userId(),
                context.requestHash(),
                intentJson,
                clock.instant());
        pendingClaimed[0] = true;
        if (!receiptStore.tryAcquirePending(pendingReceipt)) {
            throw new BusinessException(CommonErrorCode.DATABASE_RETRYABLE_CONFLICT);
        }
        return new Phase1Decision<>(Phase1Mode.FRESH_EXTERNAL_CALL, null, pendingReceipt, intent);
    }

    private void acquireActiveExternalKey(String compositeKey, boolean[] holdingActiveKey) {
        if (!activeExternalKeys.add(compositeKey)) {
            throw new BusinessException(CommonErrorCode.DATABASE_RETRYABLE_CONFLICT);
        }
        holdingActiveKey[0] = true;
    }

    private void releaseIfHeld(String compositeKey, boolean[] holdingActiveKey) {
        if (holdingActiveKey[0]) {
            activeExternalKeys.remove(compositeKey);
            holdingActiveKey[0] = false;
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
            ReconcileOutcome<F> outcome = handler.reconcilePending(context, intent, pendingReceipt);
            return Objects.requireNonNull(outcome, "reconcilePending must not return null");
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
        try {
            return txRunner.inNewTransaction(() -> {
                context.resetAttemptState();
                context.setReceiptId(receiptSnapshot.receiptId());
                KernelCommandReceipt locked = receiptStore.findForUpdate(
                        context.commandName(), context.idempotencyKey())
                        .orElseThrow(() -> new BusinessException(CommonErrorCode.VERSION_CONFLICT));
                if (locked.status() == ReceiptStatus.SUCCEEDED) {
                    handler.authenticate(context, authenticator);
                    requireMatchingActor(context, locked);
                    R replayed = authorizedReplay(context, handler, locked);
                    return CommandResult.committed(replayed, true, locked.receiptId());
                }
                if (locked.status() == ReceiptStatus.FAILED) {
                    throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
                }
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
        } catch (RuntimeException tx2Failure) {
            context.setExecutionOutcome(CommandExecutionOutcome.UNKNOWN_OUTCOME);
            throw tx2Failure;
        }
    }

    private <C, I, F, R> CommandResult<R> commitCompensatedFailure(
            CommandContext<C> context,
            TwoPhaseExternalCommandHandler<C, I, F, R> handler,
            I intent,
            ReconcileOutcome<F> reconcileOutcome) {
        KernelCommandReceipt[] racedFailed = new KernelCommandReceipt[1];
        CommandResult<R> racedReplay = txRunner.inNewTransaction(() -> {
            context.resetAttemptState();
            KernelCommandReceipt locked = receiptStore.findForUpdate(
                    context.commandName(), context.idempotencyKey())
                    .orElseThrow(() -> new BusinessException(CommonErrorCode.VERSION_CONFLICT));
            if (locked.status() == ReceiptStatus.SUCCEEDED) {
                handler.authenticate(context, authenticator);
                requireMatchingActor(context, locked);
                R replayed = authorizedReplay(context, handler, locked);
                return CommandResult.committed(replayed, true, locked.receiptId());
            }
            if (locked.status() == ReceiptStatus.FAILED) {
                racedFailed[0] = locked;
                return null;
            }
            handler.compensateFailure(context, intent, reconcileOutcome.errorCode(), reconcileOutcome.reason());
            ensureNoStagedSideEffects(context, TwoPhaseStage.COMPENSATE_FAILURE);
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
        BusinessException failure = racedFailed[0] != null
                ? resolveFailedReceiptException(racedFailed[0], reconcileOutcome.errorCode())
                : new BusinessException(reconcileOutcome.errorCode());
        context.setExecutionOutcome(classifyFailedReceiptOutcome(failure));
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
        Class<R> handlerResultType = handler.resultType();
        Optional<ReceiptReplayGuard<C, R>> replayGuard = handler.receiptGuard();
        if (replayGuard.isEmpty() || !existing.resultType().equals(handlerResultType.getName())) {
            handler.authorize(context);
            requireMatchingFingerprint(context, existing);
            requireMatchingResultType(context, existing, handlerResultType);
            return serializer.deserialize(existing.resultPayload(), handlerResultType);
        }
        R committed = serializer.deserialize(existing.resultPayload(), handlerResultType);
        replayGuard.get().verify(context, committed);
        requireMatchingFingerprint(context, existing);
        requireMatchingResultType(context, existing, handlerResultType);
        return committed;
    }

    private static void ensureNoStagedSideEffects(CommandContext<?> context, TwoPhaseStage stage) {
        if (!context.pendingOutboxEmissions().isEmpty() || context.auditTarget().isPresent()) {
            throw new IllegalStateException("两阶段阶段 " + stage.name() + " 禁止暂存 Outbox 或 AuditTarget");
        }
    }

    private static CommandExecutionOutcome classifyFailedReceiptOutcome(BusinessException failure) {
        return OutcomeClassificationInterceptor.isDefiniteActionRejection(failure)
                ? CommandExecutionOutcome.REJECTED_OUTCOME
                : CommandExecutionOutcome.UNKNOWN_OUTCOME;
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

    private static void requireMatchingResultType(
            CommandContext<?> context,
            KernelCommandReceipt existing,
            Class<?> handlerResultType) {
        if (!existing.resultType().equals(handlerResultType.getName())
                || !handlerResultType.equals(context.resultType())) {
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
