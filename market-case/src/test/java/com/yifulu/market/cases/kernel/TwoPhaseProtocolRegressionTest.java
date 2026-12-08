package com.yifulu.market.cases.kernel;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.cases.TxOutcome;
import com.yifulu.market.cases.kernel.port.KernelCommandReceipt;
import com.yifulu.market.cases.kernel.port.ReceiptStatus;
import com.yifulu.market.cases.kernel.port.SimpleJdkReceiptSerializer;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * 两阶段命令协议红队反例回归与边界测试套件：
 * 覆盖 MUST-FIX 1（A1/A2/A3 防 activeExternalKeys 永久泄漏）、MUST-FIX 2（B1/B2 终态 FAILED 守卫与状态机迁移约束）、
 * MUST-FIX 3（C1/C2 TxOutcome 语义对齐）、MUST-FIX 5（两阶段跨实例 tryAcquirePending 竞争）及 SHOULD-FIX 1/4。
 */
class TwoPhaseProtocolRegressionTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-12-05T09:30:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    record WaybillCmd(String orderId, String merchantId, String carrierCode) {}

    record WaybillIntent(String orderId, String merchantId, String reservationId) {}

    record WaybillFact(String trackingNo) {}

    record WaybillView(String orderId, String trackingNo) {}

    private InMemoryRelationalKernelHarness harness;
    private Actor operator;

    @BeforeEach
    void setUp() {
        harness = new InMemoryRelationalKernelHarness();
        operator = new Actor("user_shipper");
        harness.registerUser(operator.userId(), true, PermissionCatalog.MERCHANT_ORDER_SHIP);
    }

    /** MUST-FIX 1（反例 A1）：TX1 提交前异常时必须释放 activeExternalKeys，同键重试可正常完成。 */
    @Test
    void phase1CommitFailureBeforePersistReleasesActiveKeyForRetry() {
        AtomicInteger externalCalls = new AtomicInteger();
        CommandBus bus = buildBus(
                new AtomicInteger(),
                externalCalls,
                new AtomicInteger(),
                new AtomicInteger(),
                new AtomicInteger(),
                (ctx, intent) -> new WaybillFact("SF_A1"),
                (intent, receipt) -> ReconcileOutcome.confirmed(new WaybillFact("SF_A1")),
                (ctx, intent, fact) -> new WaybillView(intent.orderId(), fact.trackingNo()),
                false,
                false);

        harness.putBusinessState("order:ord_a1", "PAID");
        WaybillCmd cmd = new WaybillCmd("ord_a1", "mch_01", "SF");

        harness.failNextCommitBeforePersist(new IllegalStateException("TX1 commit timeout before persist"));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            assertThrows(IllegalStateException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-a1", cmd, WaybillView.class));
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(0, externalCalls.get());

        // 同键立即重试绝不可永久抛 DATABASE_RETRYABLE_CONFLICT
        CommandResult<WaybillView> retry = bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-a1", cmd, WaybillView.class);
        assertEquals(TxOutcome.COMMITTED, retry.txOutcome());
        assertFalse(retry.replayed());
        assertEquals("SF_A1", retry.value().trackingNo());
        assertEquals(1, externalCalls.get());
    }

    /** MUST-FIX 1（反例 A2）：TX1 提交后回包丢失（DB 已落 PENDING）时必须释放 activeExternalKeys，重试进入 reconcilePending 收敛。 */
    @Test
    void phase1CommitFailureAfterPersistReleasesActiveKeyForReconcileConvergence() {
        AtomicInteger externalCalls = new AtomicInteger();
        AtomicInteger reconcileCalls = new AtomicInteger();
        CommandBus bus = buildBus(
                new AtomicInteger(),
                externalCalls,
                reconcileCalls,
                new AtomicInteger(),
                new AtomicInteger(),
                (ctx, intent) -> new WaybillFact("SF_A2_UNUSED"),
                (intent, receipt) -> ReconcileOutcome.confirmed(new WaybillFact("SF_A2_RECONCILED")),
                (ctx, intent, fact) -> new WaybillView(intent.orderId(), fact.trackingNo()),
                false,
                false);

        harness.putBusinessState("order:ord_a2", "PAID");
        WaybillCmd cmd = new WaybillCmd("ord_a2", "mch_01", "SF");

        harness.failNextCommitAfterPersist(new IllegalStateException("TX1 commit ack lost after persist"));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            assertThrows(IllegalStateException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-a2", cmd, WaybillView.class));
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(ReceiptStatus.PENDING,
                harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-a2").orElseThrow().status());

        // 同键重试进入 reconcilePending 并收敛为 SUCCEEDED
        CommandResult<WaybillView> converged = bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-a2", cmd, WaybillView.class);
        assertEquals(TxOutcome.COMMITTED, converged.txOutcome());
        assertEquals("SF_A2_RECONCILED", converged.value().trackingNo());
        assertEquals(0, externalCalls.get());
        assertEquals(1, reconcileCalls.get());
    }

    /** MUST-FIX 1（反例 A3）：损坏的 intentPayload 导致 deserialize 抛异常时必须释放 activeExternalKeys，修复载荷后可收敛。 */
    @Test
    void corruptedIntentPayloadDeserializationFailureReleasesActiveKey() {
        AtomicInteger reconcileCalls = new AtomicInteger();
        CommandBus bus = buildBus(
                new AtomicInteger(),
                new AtomicInteger(),
                reconcileCalls,
                new AtomicInteger(),
                new AtomicInteger(),
                (ctx, intent) -> new WaybillFact("SF_A3"),
                (intent, receipt) -> ReconcileOutcome.confirmed(new WaybillFact("SF_A3_OK")),
                (ctx, intent, fact) -> new WaybillView(intent.orderId(), fact.trackingNo()),
                false,
                false);

        WaybillCmd cmd = new WaybillCmd("ord_a3", "mch_01", "SF");
        String requestHash = bus.fingerprintPort().fingerprint(cmd);
        harness.seedCommittedReceipt(KernelCommandReceipt.pending(
                "rcpt_a3",
                CommandId.ISSUE_WAYBILL.receiptAction(),
                "idem-a3",
                operator.userId(),
                requestHash,
                "{corrupted-json",
                FIXED_NOW));

        assertThrows(IllegalArgumentException.class, () -> bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-a3", cmd, WaybillView.class));

        // 修复载荷后再次执行不得被残留 activeExternalKeys 永久死锁
        String repairedIntent = new SimpleJdkReceiptSerializer()
                .serialize(new WaybillIntent("ord_a3", "mch_01", "res_ord_a3"));
        harness.seedCommittedReceipt(KernelCommandReceipt.pending(
                "rcpt_a3",
                CommandId.ISSUE_WAYBILL.receiptAction(),
                "idem-a3",
                operator.userId(),
                requestHash,
                repairedIntent,
                FIXED_NOW));

        CommandResult<WaybillView> recovered = bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-a3", cmd, WaybillView.class);
        assertEquals("SF_A3_OK", recovered.value().trackingNo());
        assertEquals(1, reconcileCalls.get());
    }

    /** MUST-FIX 2（反例 B1 & B2）与存储层状态机迁移守卫：严禁覆写 FAILED 终态或二次执行 compensateFailure。 */
    @Test
    void terminalFailedReceiptBlocksConfirmOverwriteAndDuplicateCompensation() {
        AtomicInteger commitFactCalls = new AtomicInteger();
        AtomicInteger compensateCalls = new AtomicInteger();
        AtomicBoolean simulatePeerMarkFailedDuringExternal = new AtomicBoolean(true);

        CommandBus bus = buildBus(
                new AtomicInteger(),
                new AtomicInteger(),
                new AtomicInteger(),
                commitFactCalls,
                compensateCalls,
                (ctx, intent) -> {
                    if (simulatePeerMarkFailedDuringExternal.compareAndSet(true, false)) {
                        forcePeerMarkFailed(ctx.commandName(), ctx.idempotencyKey(),
                                FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE.code());
                    }
                    return new WaybillFact("SF_LATE_CONFIRM");
                },
                (intent, receipt) -> {
                    forcePeerMarkFailed(receipt.commandName(), receipt.idempotencyKey(),
                            FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE.code());
                    return ReconcileOutcome.definitelyFailed(
                            FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE, "对端已失败");
                },
                (ctx, intent, fact) -> {
                    ctx.emitOutbox(OutboxEventType.GOODS_SHIPPED, "mch_01", "Waybill", intent.orderId(), 1L, Map.of());
                    return new WaybillView(intent.orderId(), fact.trackingNo());
                },
                false,
                false);

        // 反例 B1：对端节点已收敛为 FAILED -> 迟到的 commitConfirmedFact 严禁执行 commitFact 或覆写为 SUCCEEDED
        harness.putBusinessState("order:ord_b1", "PAID");
        WaybillCmd cmdB1 = new WaybillCmd("ord_b1", "mch_01", "SF");
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException conflict = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-b1", cmdB1, WaybillView.class));
            assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), conflict.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(0, commitFactCalls.get(), "终态 FAILED 绝不可进入 commitFact");
        assertTrue(harness.committedOutbox().isEmpty(), "终态 FAILED 绝不可发射 Outbox");
        assertEquals(ReceiptStatus.FAILED,
                harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-b1").orElseThrow().status());

        // 反例 B2：回执已被对端收敛为 FAILED -> commitCompensatedFailure 严禁再次执行 compensateFailure
        WaybillCmd cmdB2 = new WaybillCmd("ord_b2", "mch_01", "SF");
        String hashB2 = bus.fingerprintPort().fingerprint(cmdB2);
        String intentB2 = new SimpleJdkReceiptSerializer().serialize(new WaybillIntent("ord_b2", "mch_01", "res_b2"));
        harness.seedCommittedReceipt(KernelCommandReceipt.pending(
                "rcpt_b2", CommandId.ISSUE_WAYBILL.receiptAction(), "idem-b2", operator.userId(),
                hashB2, intentB2, FIXED_NOW));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException convergedFail = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-b2", cmdB2, WaybillView.class));
            assertEquals(FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE.code(), convergedFail.code());
            assertEquals(TxOutcome.REJECTED, scope.txOutcome());
        }
        assertEquals(0, compensateCalls.get(), "对端已收敛 FAILED 时严禁二次调用 compensateFailure");

        // SHOULD-FIX 4：再次重放已收敛的 FAILED 回执应保持相同错误码与 TxOutcome=REJECTED
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException replayedFail = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-b2", cmdB2, WaybillView.class));
            assertEquals(FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE.code(), replayedFail.code());
            assertEquals(TxOutcome.REJECTED, scope.txOutcome());
        }
        assertEquals(0, compensateCalls.get());

        // 存储层状态机直接迁移校验：对终态 FAILED 调用 markSucceeded / markFailed / markUnknownOutcome 均须抛 VERSION_CONFLICT
        KernelCommandReceipt failedReceipt = harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-b2")
                .orElseThrow();
        assertThrows(BusinessException.class, () -> harness.inNewTransaction(() -> harness.markSucceeded(
                failedReceipt.commandName(), failedReceipt.idempotencyKey(), failedReceipt.version(),
                WaybillView.class.getName(), "{}", FIXED_NOW)));
        assertThrows(BusinessException.class, () -> harness.inNewTransaction(() -> harness.markFailed(
                failedReceipt.commandName(), failedReceipt.idempotencyKey(), failedReceipt.version(),
                FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE.code(), FIXED_NOW)));
        assertThrows(BusinessException.class, () -> harness.inNewTransaction(() -> harness.markUnknownOutcome(
                failedReceipt.commandName(), failedReceipt.idempotencyKey(), failedReceipt.version(),
                FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN.code(), FIXED_NOW)));
    }

    /** MUST-FIX 3（反例 C1 & C2）：TX1 业务前置拒绝报 REJECTED、权限拒绝报 UNKNOWN；TX2 外呼成功后异常严禁谎报 REJECTED。 */
    @Test
    void txOutcomeSeparatesPhase1DefiniteGuardRejectionFromAuthAndPhase2Failure() {
        CommandBus bus = buildBus(
                new AtomicInteger(),
                new AtomicInteger(),
                new AtomicInteger(),
                new AtomicInteger(),
                new AtomicInteger(),
                (ctx, intent) -> new WaybillFact("SF_C2"),
                (intent, receipt) -> ReconcileOutcome.stillUnknown(FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN),
                (ctx, intent, fact) -> {
                    throw new BusinessException(TradeErrorCode.ORDER_NOT_FULFILLABLE);
                },
                false,
                false);

        // 反例 C1：UNPAID 订单触发 guard 确定性业务拒绝 -> 无副作用落盘，TxOutcome 必须为 REJECTED
        harness.putBusinessState("order:ord_c1_unpaid", "UNPAID");
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException rejected = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-c1",
                    new WaybillCmd("ord_c1_unpaid", "mch_01", "SF"), WaybillView.class));
            assertEquals(FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE.code(), rejected.code());
            assertEquals(TxOutcome.REJECTED, scope.txOutcome());
        }
        assertTrue(harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-c1").isEmpty());

        // 权限拒绝（authorize）仍为 UNKNOWN（对齐 CaseSupport tx02/tx05）
        harness.revokePermission(operator.userId(), PermissionCatalog.MERCHANT_ORDER_SHIP);
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException forbidden = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-c1-auth",
                    new WaybillCmd("ord_c1_unpaid", "mch_01", "SF"), WaybillView.class));
            assertEquals(CommonErrorCode.FORBIDDEN.code(), forbidden.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        } finally {
            harness.grantPermission(operator.userId(), PermissionCatalog.MERCHANT_ORDER_SHIP);
        }

        // 反例 C2：TX1 预占已落盘且外呼已返回面单 -> TX2 commitFact 抛确定性业务异常时必须标 UNKNOWN，绝不可谎报 REJECTED
        harness.putBusinessState("order:ord_c2", "PAID");
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException tx2BizErr = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-c2",
                    new WaybillCmd("ord_c2", "mch_01", "SF"), WaybillView.class));
            assertEquals(TradeErrorCode.ORDER_NOT_FULFILLABLE.code(), tx2BizErr.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome(), "外呼成功后 TX2 异常严禁误标 REJECTED");
        }
        assertEquals(ReceiptStatus.PENDING,
                harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-c2").orElseThrow().status());
        assertEquals("RESERVED", harness.getBusinessState("reserve:res_ord_c2"));
    }

    /** MUST-FIX 5：两阶段跨节点并发（两个独立 CommandBus 共享存储）验证 claimFreshIntentInPhase1 的 tryAcquirePending 返回 false 保护。 */
    @Test
    void twoPhaseCrossInstanceContentionExercisesTryAcquirePendingFalseBranch() throws Exception {
        AtomicInteger externalCalls = new AtomicInteger();
        CyclicBarrier beforeTryAcquireSync = new CyclicBarrier(2);
        CommandBus nodeA = buildBus(
                new AtomicInteger(), externalCalls, new AtomicInteger(), new AtomicInteger(), new AtomicInteger(),
                (ctx, intent) -> new WaybillFact("SF_NODE_A"),
                (intent, receipt) -> ReconcileOutcome.confirmed(new WaybillFact("SF_NODE_A")),
                (ctx, intent, fact) -> new WaybillView(intent.orderId(), fact.trackingNo()),
                false, false, beforeTryAcquireSync);
        CommandBus nodeB = buildBus(
                new AtomicInteger(), externalCalls, new AtomicInteger(), new AtomicInteger(), new AtomicInteger(),
                (ctx, intent) -> new WaybillFact("SF_NODE_B"),
                (intent, receipt) -> ReconcileOutcome.confirmed(new WaybillFact("SF_NODE_B")),
                (ctx, intent, fact) -> new WaybillView(intent.orderId(), fact.trackingNo()),
                false, false, beforeTryAcquireSync);

        harness.putBusinessState("order:ord_xnode", "PAID");
        WaybillCmd cmd = new WaybillCmd("ord_xnode", "mch_01", "SF");
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<Object> fA = pool.submit(() -> executeCapturingConflict(nodeA, cmd, "idem-xnode"));
            Future<Object> fB = pool.submit(() -> executeCapturingConflict(nodeB, cmd, "idem-xnode"));
            List<Object> results = List.of(fA.get(10, TimeUnit.SECONDS), fB.get(10, TimeUnit.SECONDS));

            long committedCount = results.stream().filter(CommandResult.class::isInstance).count();
            long conflictCount = results.stream()
                    .filter(r -> r instanceof BusinessException be
                            && CommonErrorCode.DATABASE_RETRYABLE_CONFLICT.code().equals(be.code()))
                    .count();
            assertEquals(1L, committedCount);
            assertEquals(1L, conflictCount, "跨实例同时抢占时必须由 tryAcquirePending 返回 false 拦截失败方");
            assertEquals(1, externalCalls.get());
        } finally {
            pool.shutdownNow();
        }
    }

    /** SHOULD-FIX 1 & 4：两阶段历史回执 resultType 漂移触发 IDEMPOTENCY_TYPE_CONFLICT；reserveIntent/compensateFailure 暂存出箱快速失败。 */
    @Test
    void twoPhaseLegacyResultTypeConflictAndFastFailOnUnsupportedStagedSideEffects() {
        AtomicReference<ReconcileOutcome<WaybillFact>> reconcileRef = new AtomicReference<>(
                ReconcileOutcome.definitelyFailed(FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE, "明确失败"));
        CommandBus busStageFailReserve = buildBus(
                new AtomicInteger(), new AtomicInteger(), new AtomicInteger(), new AtomicInteger(), new AtomicInteger(),
                (ctx, intent) -> new WaybillFact("SF_UNUSED"),
                (intent, receipt) -> reconcileRef.get(),
                (ctx, intent, fact) -> new WaybillView(intent.orderId(), fact.trackingNo()),
                true, false);

        // 1. 历史回执 resultType 漂移触发两阶段回执层 IDEMPOTENCY_TYPE_CONFLICT
        WaybillCmd legacyCmd = new WaybillCmd("ord_legacy_2p", "mch_01", "SF");
        String legacyHash = busStageFailReserve.fingerprintPort().fingerprint(legacyCmd);
        harness.seedCommittedReceipt(KernelCommandReceipt.succeeded(
                "rcpt_legacy_2p",
                CommandId.ISSUE_WAYBILL.receiptAction(),
                "idem-legacy-2p",
                operator.userId(),
                legacyHash,
                "com.yifulu.market.legacy.OldWaybillView",
                "{}",
                FIXED_NOW));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException typeConflict = assertThrows(BusinessException.class, () -> busStageFailReserve.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-legacy-2p", legacyCmd, WaybillView.class));
            assertEquals(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT.code(), typeConflict.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }

        // 2. reserveIntent 中误调用 emitOutbox 必须快速失败并回滚 TX1，绝不静默丢弃
        harness.putBusinessState("order:ord_stage_tx1", "PAID");
        assertThrows(IllegalStateException.class, () -> busStageFailReserve.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-stage-tx1",
                new WaybillCmd("ord_stage_tx1", "mch_01", "SF"), WaybillView.class));
        assertTrue(harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-stage-tx1").isEmpty());

        // 3. compensateFailure 中误调用 emitOutbox 必须快速失败并回滚 TX2，绝不静默丢弃
        CommandBus busStageFailComp = buildBus(
                new AtomicInteger(), new AtomicInteger(), new AtomicInteger(), new AtomicInteger(), new AtomicInteger(),
                (ctx, intent) -> new WaybillFact("SF_UNUSED"),
                (intent, receipt) -> reconcileRef.get(),
                (ctx, intent, fact) -> new WaybillView(intent.orderId(), fact.trackingNo()),
                false, true);
        WaybillCmd compCmd = new WaybillCmd("ord_stage_comp", "mch_01", "SF");
        String compHash = busStageFailComp.fingerprintPort().fingerprint(compCmd);
        String compIntent = new SimpleJdkReceiptSerializer()
                .serialize(new WaybillIntent("ord_stage_comp", "mch_01", "res_comp"));
        harness.seedCommittedReceipt(KernelCommandReceipt.pending(
                "rcpt_stage_comp", CommandId.ISSUE_WAYBILL.receiptAction(), "idem-stage-comp",
                operator.userId(), compHash, compIntent, FIXED_NOW));
        assertThrows(IllegalStateException.class, () -> busStageFailComp.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-stage-comp", compCmd, WaybillView.class));
        assertEquals(ReceiptStatus.PENDING,
                harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-stage-comp").orElseThrow().status());
    }

    /** MUST-FIX 1（CE2）+ SHOULD-FIX 4：两阶段漂移回执匹配调用方类型但异于处理器类型时严禁堆污染；首次及 PENDING/UNKNOWN_OUTCOME 类型错配报冲突。 */
    @Test
    void twoPhaseDriftedReceiptMatchingCallerTypeAndNonSucceededTypeMismatchThrowConflict() {
        AtomicInteger reserveCalls = new AtomicInteger();
        AtomicInteger reconcileCalls = new AtomicInteger();
        CommandBus bus = buildBus(
                reserveCalls, new AtomicInteger(), reconcileCalls, new AtomicInteger(), new AtomicInteger(),
                (ctx, intent) -> new WaybillFact("SF_UNUSED"),
                (intent, receipt) -> ReconcileOutcome.confirmed(new WaybillFact("SF_UNUSED")),
                (ctx, intent, fact) -> new WaybillView(intent.orderId(), fact.trackingNo()),
                false, false);

        WaybillCmd cmd = new WaybillCmd("ord_ce2", "mch_01", "SF");
        String hash = bus.fingerprintPort().fingerprint(cmd);
        String factJson = new SimpleJdkReceiptSerializer().serialize(new WaybillFact("SF_WRONG_TYPE"));

        // 1. CE2：existing.resultType() == expectedResultType (WaybillFact) != handler.resultType() (WaybillView)
        harness.seedCommittedReceipt(KernelCommandReceipt.succeeded(
                "rcpt_ce2", CommandId.ISSUE_WAYBILL.receiptAction(), "idem-ce2-2p",
                operator.userId(), hash, WaybillFact.class.getName(), factJson, FIXED_NOW));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException conflict = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-ce2-2p", cmd, WaybillFact.class));
            assertEquals(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT.code(), conflict.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }

        // 2. 首次执行传入错配 expectedResultType -> IDEMPOTENCY_TYPE_CONFLICT，不创建回执
        harness.putBusinessState("order:ord_ce2", "PAID");
        BusinessException freshConflict = assertThrows(BusinessException.class, () -> bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-fresh-wrong-type", cmd, WaybillFact.class));
        assertEquals(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT.code(), freshConflict.code());
        assertEquals(0, reserveCalls.get());
        assertTrue(harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-fresh-wrong-type").isEmpty());

        // 3. PENDING 与 UNKNOWN_OUTCOME 回执传入错配 expectedResultType -> IDEMPOTENCY_TYPE_CONFLICT
        String intentJson = new SimpleJdkReceiptSerializer()
                .serialize(new WaybillIntent("ord_ce2", "mch_01", "res_ce2"));
        harness.seedCommittedReceipt(KernelCommandReceipt.pending(
                "rcpt_pend_wrong", CommandId.ISSUE_WAYBILL.receiptAction(), "idem-pend-wrong",
                operator.userId(), hash, intentJson, FIXED_NOW));
        BusinessException pendingConflict = assertThrows(BusinessException.class, () -> bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-pend-wrong", cmd, WaybillFact.class));
        assertEquals(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT.code(), pendingConflict.code());

        harness.seedCommittedReceipt(new KernelCommandReceipt(
                "rcpt_unk_wrong", CommandId.ISSUE_WAYBILL.receiptAction(), "idem-unk-wrong",
                operator.userId(), hash, ReceiptStatus.UNKNOWN_OUTCOME, "", "", intentJson,
                FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN.code(), FIXED_NOW, FIXED_NOW, 1L));
        BusinessException unknownConflict = assertThrows(BusinessException.class, () -> bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-unk-wrong", cmd, WaybillFact.class));
        assertEquals(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT.code(), unknownConflict.code());
        assertEquals(0, reconcileCalls.get());
    }

    /** MUST-FIX 3（F2）：两阶段 TX2 期间对端已推进 SUCCEEDED 时，commitConfirmedFact 与 commitCompensatedFailure 零重复副作用且强制重鉴权。 */
    @Test
    void tx2RacingSucceededConvergesWithoutDuplicateCommitOrCompensationAndEnforcesReAuth() {
        AtomicInteger commitFactCalls = new AtomicInteger();
        AtomicInteger compensateCalls = new AtomicInteger();
        AtomicReference<Runnable> peerActionInExternal = new AtomicReference<>(() -> {
        });
        AtomicReference<Runnable> peerActionInReconcile = new AtomicReference<>(() -> {
        });

        CommandBus bus = buildBus(
                new AtomicInteger(), new AtomicInteger(), new AtomicInteger(), commitFactCalls, compensateCalls,
                (ctx, intent) -> {
                    peerActionInExternal.get().run();
                    return new WaybillFact("SF_LOCAL_LATE");
                },
                (intent, receipt) -> {
                    peerActionInReconcile.get().run();
                    return ReconcileOutcome.definitelyFailed(
                            FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE, "过期失败结论");
                },
                (ctx, intent, fact) -> new WaybillView(intent.orderId(), fact.trackingNo()),
                false, false);

        // 1. callExternal 期间对端已推进 SUCCEEDED -> commitConfirmedFact 零次 commitFact、零重复 Outbox，返回 replayed=true
        harness.putBusinessState("order:ord_race_s1", "PAID");
        peerActionInExternal.set(() -> forcePeerMarkSucceeded(
                CommandId.ISSUE_WAYBILL.receiptAction(), "idem-race-s1",
                new WaybillView("ord_race_s1", "SF_PEER_WIN")));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            CommandResult<WaybillView> result = bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-race-s1",
                    new WaybillCmd("ord_race_s1", "mch_01", "SF"), WaybillView.class);
            assertTrue(result.replayed());
            assertEquals("SF_PEER_WIN", result.value().trackingNo());
            assertEquals(TxOutcome.COMMITTED, scope.txOutcome());
        }
        assertEquals(0, commitFactCalls.get());
        assertTrue(harness.committedOutbox().isEmpty());

        // 2. callExternal 期间对端推进 SUCCEEDED 且操作人撤权 -> commitConfirmedFact 重鉴权拦截 403
        harness.putBusinessState("order:ord_race_s2", "PAID");
        peerActionInExternal.set(() -> {
            forcePeerMarkSucceeded(
                    CommandId.ISSUE_WAYBILL.receiptAction(), "idem-race-s2",
                    new WaybillView("ord_race_s2", "SF_PEER_2"));
            harness.revokePermission(operator.userId(), PermissionCatalog.MERCHANT_ORDER_SHIP);
        });
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException forbidden = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-race-s2",
                    new WaybillCmd("ord_race_s2", "mch_01", "SF"), WaybillView.class));
            assertEquals(CommonErrorCode.FORBIDDEN.code(), forbidden.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        } finally {
            harness.grantPermission(operator.userId(), PermissionCatalog.MERCHANT_ORDER_SHIP);
        }
        assertEquals(0, commitFactCalls.get());

        // 3. reconcilePending 返回过期 DEFINITELY_FAILED 但对端已推进 SUCCEEDED -> 零次 compensateFailure 并重放/重鉴权
        WaybillCmd f2Cmd = new WaybillCmd("ord_race_s3", "mch_01", "SF");
        String f2Hash = bus.fingerprintPort().fingerprint(f2Cmd);
        String f2Intent = new SimpleJdkReceiptSerializer()
                .serialize(new WaybillIntent("ord_race_s3", "mch_01", "res_race_s3"));
        harness.seedCommittedReceipt(KernelCommandReceipt.pending(
                "rcpt_race_s3", CommandId.ISSUE_WAYBILL.receiptAction(), "idem-race-s3",
                operator.userId(), f2Hash, f2Intent, FIXED_NOW));
        peerActionInReconcile.set(() -> forcePeerMarkSucceeded(
                CommandId.ISSUE_WAYBILL.receiptAction(), "idem-race-s3",
                new WaybillView("ord_race_s3", "SF_PEER_REC")));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            CommandResult<WaybillView> replayed = bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-race-s3", f2Cmd, WaybillView.class);
            assertTrue(replayed.replayed());
            assertEquals("SF_PEER_REC", replayed.value().trackingNo());
            assertEquals(TxOutcome.COMMITTED, scope.txOutcome());
        }
        assertEquals(0, compensateCalls.get());

        // 4. reconcilePending 竞态 SUCCEEDED 且操作人禁号 -> ACCOUNT_DISABLED 拦截，零补偿
        harness.seedCommittedReceipt(KernelCommandReceipt.pending(
                "rcpt_race_s4", CommandId.ISSUE_WAYBILL.receiptAction(), "idem-race-s4",
                operator.userId(), f2Hash, f2Intent, FIXED_NOW));
        peerActionInReconcile.set(() -> {
            forcePeerMarkSucceeded(
                    CommandId.ISSUE_WAYBILL.receiptAction(), "idem-race-s4",
                    new WaybillView("ord_race_s4", "SF_PEER_4"));
            harness.setUserEnabled(operator.userId(), false);
        });
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException disabled = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-race-s4", f2Cmd, WaybillView.class));
            assertEquals(CommonErrorCode.ACCOUNT_DISABLED.code(), disabled.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        } finally {
            harness.setUserEnabled(operator.userId(), true);
        }
        assertEquals(0, compensateCalls.get());
    }

    /** MUST-FIX 4（F3 + CE3）：reconcilePending 抛异常或返回 null 均降级为 unknownOutcomeErrorCode、落盘 UNKNOWN_OUTCOME、保留预占且可重试收敛。 */
    @Test
    void reconcilePendingExceptionAndNullReturnDegradeToUnknownOutcomeAndPreserveReservation() {
        AtomicInteger compensateCalls = new AtomicInteger();
        AtomicReference<ReconcileFn> reconcileBehavior = new AtomicReference<>();
        CommandBus bus = buildBus(
                new AtomicInteger(), new AtomicInteger(), new AtomicInteger(), new AtomicInteger(), compensateCalls,
                (ctx, intent) -> new WaybillFact("SF_UNUSED"),
                (intent, receipt) -> reconcileBehavior.get().reconcile(intent, receipt),
                (ctx, intent, fact) -> new WaybillView(intent.orderId(), fact.trackingNo()),
                false, false);

        // 1. F3：reconcilePending 抛瞬态异常 -> 推进 PENDING -> UNKNOWN_OUTCOME，保留预占，挂 suppressed，后续重试可收敛
        WaybillCmd errCmd = new WaybillCmd("ord_rec_err", "mch_01", "SF");
        String errHash = bus.fingerprintPort().fingerprint(errCmd);
        String errIntent = new SimpleJdkReceiptSerializer()
                .serialize(new WaybillIntent("ord_rec_err", "mch_01", "res_rec_err"));
        harness.putBusinessState("reserve:res_rec_err", "RESERVED");
        harness.seedCommittedReceipt(KernelCommandReceipt.pending(
                "rcpt_rec_err", CommandId.ISSUE_WAYBILL.receiptAction(), "idem-rec-err",
                operator.userId(), errHash, errIntent, FIXED_NOW));
        reconcileBehavior.set((intent, receipt) -> {
            throw new IllegalStateException("Carrier reconcile socket timeout");
        });

        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException unknown = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-rec-err", errCmd, WaybillView.class));
            assertEquals(FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN.code(), unknown.code());
            assertEquals(1, unknown.getSuppressed().length);
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(ReceiptStatus.UNKNOWN_OUTCOME,
                harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-rec-err").orElseThrow().status());
        assertEquals("RESERVED", harness.getBusinessState("reserve:res_rec_err"));

        reconcileBehavior.set((intent, receipt) -> ReconcileOutcome.confirmed(new WaybillFact("SF_RECOVERED_ERR")));
        CommandResult<WaybillView> errConverged = bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-rec-err", errCmd, WaybillView.class);
        assertFalse(errConverged.replayed());
        assertEquals("SF_RECOVERED_ERR", errConverged.value().trackingNo());

        // 2. CE3：reconcilePending 误返回 null -> 严禁裸 NPE，按 unknownOutcomeErrorCode 落盘 UNKNOWN_OUTCOME 且可重试收敛
        WaybillCmd nullCmd = new WaybillCmd("ord_rec_null", "mch_01", "SF");
        String nullHash = bus.fingerprintPort().fingerprint(nullCmd);
        String nullIntent = new SimpleJdkReceiptSerializer()
                .serialize(new WaybillIntent("ord_rec_null", "mch_01", "res_rec_null"));
        harness.putBusinessState("reserve:res_rec_null", "RESERVED");
        harness.seedCommittedReceipt(KernelCommandReceipt.pending(
                "rcpt_rec_null", CommandId.ISSUE_WAYBILL.receiptAction(), "idem-rec-null",
                operator.userId(), nullHash, nullIntent, FIXED_NOW));
        reconcileBehavior.set((intent, receipt) -> null);

        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException unknown = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-rec-null", nullCmd, WaybillView.class));
            assertEquals(FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN.code(), unknown.code());
            assertEquals(1, unknown.getSuppressed().length);
            assertTrue(unknown.getSuppressed()[0] instanceof NullPointerException);
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(ReceiptStatus.UNKNOWN_OUTCOME,
                harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-rec-null").orElseThrow().status());
        assertEquals("RESERVED", harness.getBusinessState("reserve:res_rec_null"));
        assertEquals(0, compensateCalls.get());

        reconcileBehavior.set((intent, receipt) -> ReconcileOutcome.confirmed(new WaybillFact("SF_RECOVERED_NULL")));
        CommandResult<WaybillView> nullConverged = bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-rec-null", nullCmd, WaybillView.class);
        assertFalse(nullConverged.replayed());
        assertEquals("SF_RECOVERED_NULL", nullConverged.value().trackingNo());
    }

    /** SHOULD-FIX 2 & 4：TX2 commitConfirmedFact 提交后回包丢失可无缝重放恢复；ReconcileOutcome 紧凑构造器强制状态与载荷不变量。 */
    @Test
    void tx2CommitAfterPersistLossRecoversViaReplayAndReconcileOutcomeEnforcesInvariants() {
        AtomicInteger externalCalls = new AtomicInteger();
        AtomicInteger reconcileCalls = new AtomicInteger();
        AtomicInteger commitCalls = new AtomicInteger();
        CommandBus bus = buildBus(
                new AtomicInteger(), externalCalls, reconcileCalls, commitCalls, new AtomicInteger(),
                (ctx, intent) -> new WaybillFact("SF_TX2_LOST_ACK"),
                (intent, receipt) -> ReconcileOutcome.confirmed(new WaybillFact("SF_UNUSED")),
                (ctx, intent, fact) -> {
                    harness.failNextCommitAfterPersist(new IllegalStateException("TX2 commit ack lost"));
                    return new WaybillView(intent.orderId(), fact.trackingNo());
                },
                false, false);

        harness.putBusinessState("order:ord_tx2_ack", "PAID");
        WaybillCmd cmd = new WaybillCmd("ord_tx2_ack", "mch_01", "SF");
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            assertThrows(IllegalStateException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-tx2-ack", cmd, WaybillView.class));
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(ReceiptStatus.SUCCEEDED,
                harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-tx2-ack").orElseThrow().status());

        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            CommandResult<WaybillView> replayed = bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-tx2-ack", cmd, WaybillView.class);
            assertTrue(replayed.replayed());
            assertEquals("SF_TX2_LOST_ACK", replayed.value().trackingNo());
            assertEquals(TxOutcome.COMMITTED, scope.txOutcome());
        }
        assertEquals(1, externalCalls.get());
        assertEquals(0, reconcileCalls.get());
        assertEquals(1, commitCalls.get());

        // CE10：ReconcileOutcome 紧凑构造器强制状态与非空载荷不变量
        assertThrows(NullPointerException.class, () -> new ReconcileOutcome<WaybillFact>(
                ReconcileOutcome.ReconcileStatus.CONFIRMED, null, null, ""));
        assertThrows(NullPointerException.class, () -> new ReconcileOutcome<WaybillFact>(
                ReconcileOutcome.ReconcileStatus.STILL_UNKNOWN, null, null, ""));
        assertThrows(NullPointerException.class, () -> new ReconcileOutcome<WaybillFact>(
                ReconcileOutcome.ReconcileStatus.DEFINITELY_FAILED, null, null, ""));
    }

    /** MUST-FIX 2（V1）& SHOULD-FIX 2：两阶段 authorize 抛确定性错误码必须标 UNKNOWN；reserveIntent 确定性拒绝必须标 REJECTED、回滚 TX1 并释放 activeExternalKeys。 */
    @Test
    void twoPhaseAuthorizeBarrierMarksUnknownAndReserveIntentDefiniteRejectionRollsBackAndReleasesKey() {
        AtomicBoolean failAuthorizeDefinite = new AtomicBoolean(true);
        AtomicBoolean failReserveOnce = new AtomicBoolean(true);
        AtomicInteger externalCalls = new AtomicInteger();
        CommandBus bus = buildPhase1ControlledBus(failAuthorizeDefinite, failReserveOnce, externalCalls);
        harness.putBusinessState("order:ord_v1_res", "PAID");
        WaybillCmd cmd = new WaybillCmd("ord_v1_res", "mch_01", "SF");

        // MUST-FIX 2（V1）：authorize 阶段尚未 enteredAction，即使抛 definiteRejection()==true 的 SELF_ROLE_BINDING_FORBIDDEN 也必须标 UNKNOWN
        assertTrue(CommonErrorCode.SELF_ROLE_BINDING_FORBIDDEN.definiteRejection());
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException authEx = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-v1-auth-def", cmd, WaybillView.class));
            assertEquals(CommonErrorCode.SELF_ROLE_BINDING_FORBIDDEN.code(), authEx.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        failAuthorizeDefinite.set(false);

        // SHOULD-FIX 2：reserveIntent 内部抛确定性业务拒绝 OUT_OF_STOCK -> 标 REJECTED、回滚 TX1 预占且释放 activeExternalKeys 允许同键重试
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException oos = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-res-oos", cmd, WaybillView.class));
            assertEquals(InventoryErrorCode.OUT_OF_STOCK.code(), oos.code());
            assertEquals(TxOutcome.REJECTED, scope.txOutcome());
        }
        assertEquals(0, externalCalls.get());
        assertTrue(harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-res-oos").isEmpty());
        assertEquals(null, harness.getBusinessState("reserve:res_ord_v1_res"));

        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            CommandResult<WaybillView> retried = bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-res-oos", cmd, WaybillView.class);
            assertFalse(retried.replayed());
            assertEquals("SF_RES_OK", retried.value().trackingNo());
            assertEquals(TxOutcome.COMMITTED, scope.txOutcome());
        }
        assertEquals(1, externalCalls.get());
    }

    /** MUST-FIX 4（V3A & V3B）& SHOULD-FIX 1（V5B）：PENDING 查单 STILL_UNKNOWN 推进 UNKNOWN_OUTCOME、callExternal 异常过滤与次生存储异常隔离。 */
    @Test
    void pendingStillUnknownTransitionExternalBusinessFilteringAndBestEffortPersistIsolation() {
        AtomicInteger externalCalls = new AtomicInteger();
        AtomicInteger reconcileCalls = new AtomicInteger();
        AtomicInteger compensateCalls = new AtomicInteger();
        AtomicReference<RuntimeException> externalThrow = new AtomicReference<>();
        AtomicBoolean injectSecondaryDbFailure = new AtomicBoolean(false);
        AtomicReference<ReconcileOutcome<WaybillFact>> reconcileResult = new AtomicReference<>(
                ReconcileOutcome.stillUnknown(FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN));
        CommandBus bus = buildBus(
                new AtomicInteger(),
                externalCalls,
                reconcileCalls,
                new AtomicInteger(),
                compensateCalls,
                (ctx, intent) -> {
                    if (injectSecondaryDbFailure.getAndSet(false)) {
                        harness.failNextCommitBeforePersist(
                                new IllegalStateException("secondary unknown mark DB down"));
                    }
                    RuntimeException toThrow = externalThrow.get();
                    if (toThrow != null) {
                        throw toThrow;
                    }
                    return new WaybillFact("SF_OK");
                },
                (intent, receipt) -> reconcileResult.get(),
                (ctx, intent, fact) -> new WaybillView(intent.orderId(), fact.trackingNo()),
                false,
                false);

        // 1. V3A：崩溃遗留 PENDING 回执查单返回 STILL_UNKNOWN -> 必须推进为 UNKNOWN_OUTCOME 并保留预占
        WaybillCmd v3aCmd = new WaybillCmd("ord_v3a", "mch_01", "SF");
        String v3aHash = bus.fingerprintPort().fingerprint(v3aCmd);
        String v3aIntentJson = new SimpleJdkReceiptSerializer().serialize(
                new WaybillIntent("ord_v3a", "mch_01", "res_ord_v3a"));
        harness.putBusinessState("reserve:res_ord_v3a", "RESERVED");
        harness.seedCommittedReceipt(KernelCommandReceipt.pending(
                "rcpt_v3a_pending", CommandId.ISSUE_WAYBILL.receiptAction(),
                "idem-v3a", operator.userId(), v3aHash, v3aIntentJson, FIXED_NOW));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException stillUnknown = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-v3a", v3aCmd, WaybillView.class));
            assertEquals(FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN.code(), stillUnknown.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        KernelCommandReceipt v3aAfter = harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-v3a").orElseThrow();
        assertEquals(ReceiptStatus.UNKNOWN_OUTCOME, v3aAfter.status());
        assertEquals(FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN.code(), v3aAfter.failureCode());
        assertEquals("RESERVED", harness.getBusinessState("reserve:res_ord_v3a"));
        assertEquals(1, reconcileCalls.get());

        // 2. V3B-1：callExternal 抛非确定性 BusinessException（WECHAT_HTTP_503）-> 落盘 UNKNOWN_OUTCOME 且原样透传错误码
        harness.putBusinessState("order:ord_v3b_1", "PAID");
        externalThrow.set(new BusinessException("WECHAT_HTTP_503"));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException transientEx = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-v3b-1",
                    new WaybillCmd("ord_v3b_1", "mch_01", "SF"), WaybillView.class));
            assertEquals("WECHAT_HTTP_503", transientEx.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(ReceiptStatus.UNKNOWN_OUTCOME,
                harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-v3b-1").orElseThrow().status());

        // 3. V3B-2：callExternal 误抛确定性 BusinessException（INVALID_DELIVERY）-> 强制包装为 unknownOutcomeErrorCode 并挂载 suppressed
        harness.putBusinessState("order:ord_v3b_2", "PAID");
        externalThrow.set(new BusinessException(CommonErrorCode.INVALID_DELIVERY));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException wrapped = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-v3b-2",
                    new WaybillCmd("ord_v3b_2", "mch_01", "SF"), WaybillView.class));
            assertEquals(FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN.code(), wrapped.code());
            assertEquals(1, wrapped.getSuppressed().length);
            assertTrue(wrapped.getSuppressed()[0] instanceof BusinessException sup
                    && CommonErrorCode.INVALID_DELIVERY.code().equals(sup.code()));
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(ReceiptStatus.UNKNOWN_OUTCOME,
                harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-v3b-2").orElseThrow().status());

        // 4. V5B：外呼超时期间 persistUnknownOutcomeBestEffort 短事务失败 -> 绝不掩盖原始外呼未知异常，回执保持 PENDING 且后续可查单收敛
        harness.putBusinessState("order:ord_v5b", "PAID");
        externalThrow.set(new IllegalStateException("gateway socket timeout"));
        injectSecondaryDbFailure.set(true);
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException unknownEx = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-v5b",
                    new WaybillCmd("ord_v5b", "mch_01", "SF"), WaybillView.class));
            assertEquals(FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN.code(), unknownEx.code());
            assertEquals(1, unknownEx.getSuppressed().length);
            assertEquals("gateway socket timeout", unknownEx.getSuppressed()[0].getMessage());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(ReceiptStatus.PENDING,
                harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-v5b").orElseThrow().status());
        reconcileResult.set(ReconcileOutcome.confirmed(new WaybillFact("SF_V5B_RECOVERED")));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            CommandResult<WaybillView> converged = bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-v5b",
                    new WaybillCmd("ord_v5b", "mch_01", "SF"), WaybillView.class);
            assertFalse(converged.replayed());
            assertEquals("SF_V5B_RECOVERED", converged.value().trackingNo());
            assertEquals(TxOutcome.COMMITTED, scope.txOutcome());
        }
        assertEquals(0, compensateCalls.get());
    }

    private CommandBus buildPhase1ControlledBus(
            AtomicBoolean failAuthorizeDefinite,
            AtomicBoolean failReserveOnce,
            AtomicInteger externalCalls) {
        return CommandBus.builder()
                .txRunner(harness)
                .receiptStore(harness)
                .auditPort(harness)
                .outboxPort(harness)
                .authenticator(harness)
                .clock(FIXED_CLOCK)
                .registerTwoPhase(
                        new TwoPhaseExternalCommandHandler<WaybillCmd, WaybillIntent, WaybillFact, WaybillView>() {
                            @Override
                            public CommandId commandId() {
                                return CommandId.ISSUE_WAYBILL;
                            }

                            @Override
                            public Class<WaybillIntent> intentType() {
                                return WaybillIntent.class;
                            }

                            @Override
                            public Class<WaybillView> resultType() {
                                return WaybillView.class;
                            }

                            @Override
                            public void authorize(CommandContext<WaybillCmd> context) {
                                harness.requirePermission(context.actor(), PermissionCatalog.MERCHANT_ORDER_SHIP);
                                if (failAuthorizeDefinite.get()) {
                                    throw new BusinessException(CommonErrorCode.SELF_ROLE_BINDING_FORBIDDEN);
                                }
                            }

                            @Override
                            public void guard(CommandContext<WaybillCmd> context) {
                                String state = harness.getBusinessState("order:" + context.payload().orderId());
                                if (!"PAID".equals(state)) {
                                    throw new BusinessException(FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE);
                                }
                            }

                            @Override
                            public WaybillIntent reserveIntent(CommandContext<WaybillCmd> context, String receiptId) {
                                String reservationId = "res_" + context.payload().orderId();
                                harness.putBusinessState("reserve:" + reservationId, "RESERVED");
                                if (failReserveOnce.getAndSet(false)) {
                                    throw new BusinessException(InventoryErrorCode.OUT_OF_STOCK);
                                }
                                return new WaybillIntent(
                                        context.payload().orderId(), context.payload().merchantId(), reservationId);
                            }

                            @Override
                            public WaybillFact callExternal(
                                    CommandContext<WaybillCmd> context, WaybillIntent intent, String receiptId) {
                                externalCalls.incrementAndGet();
                                return new WaybillFact("SF_RES_OK");
                            }

                            @Override
                            public ReconcileOutcome<WaybillFact> reconcilePending(
                                    CommandContext<WaybillCmd> context, WaybillIntent intent,
                                    KernelCommandReceipt pendingReceipt) {
                                return ReconcileOutcome.stillUnknown(FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN);
                            }

                            @Override
                            public WaybillView commitFact(
                                    CommandContext<WaybillCmd> context, WaybillIntent intent, WaybillFact fact) {
                                return new WaybillView(intent.orderId(), fact.trackingNo());
                            }

                            @Override
                            public void compensateFailure(
                                    CommandContext<WaybillCmd> context, WaybillIntent intent, ErrorCode errorCode,
                                    String reason) {
                                harness.putBusinessState("reserve:" + intent.reservationId(), "RELEASED");
                            }

                            @Override
                            public ErrorCode unknownOutcomeErrorCode() {
                                return FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN;
                            }
                        })
                .build();
    }

    private void forcePeerMarkSucceeded(String commandName, String idempotencyKey, WaybillView view) {
        String payload = new SimpleJdkReceiptSerializer().serialize(view);
        harness.runInNewTransaction(() -> {
            KernelCommandReceipt current = harness.findForUpdate(commandName, idempotencyKey).orElseThrow();
            harness.markSucceeded(
                    commandName, idempotencyKey, current.version(), WaybillView.class.getName(), payload, FIXED_NOW);
        });
    }

    private Object executeCapturingConflict(CommandBus bus, WaybillCmd cmd, String key) {
        try {
            return bus.execute(CommandId.ISSUE_WAYBILL, operator, key, cmd, WaybillView.class);
        } catch (BusinessException be) {
            return be;
        }
    }

    private void forcePeerMarkFailed(String commandName, String idempotencyKey, String failureCode) {
        harness.runInNewTransaction(() -> {
            KernelCommandReceipt current = harness.findForUpdate(commandName, idempotencyKey).orElseThrow();
            harness.markFailed(commandName, idempotencyKey, current.version(), failureCode, FIXED_NOW);
        });
    }

    @FunctionalInterface
    private interface ExternalFn {
        WaybillFact invoke(CommandContext<WaybillCmd> ctx, WaybillIntent intent);
    }

    @FunctionalInterface
    private interface ReconcileFn {
        ReconcileOutcome<WaybillFact> reconcile(WaybillIntent intent, KernelCommandReceipt receipt);
    }

    @FunctionalInterface
    private interface CommitFn {
        WaybillView commit(CommandContext<WaybillCmd> ctx, WaybillIntent intent, WaybillFact fact);
    }

    private CommandBus buildBus(
            AtomicInteger reserveCalls,
            AtomicInteger externalCalls,
            AtomicInteger reconcileCalls,
            AtomicInteger commitFactCalls,
            AtomicInteger compensateCalls,
            ExternalFn externalFn,
            ReconcileFn reconcileFn,
            CommitFn commitFn,
            boolean stageOutboxInReserve,
            boolean stageOutboxInCompensate) {
        return buildBus(reserveCalls, externalCalls, reconcileCalls, commitFactCalls, compensateCalls,
                externalFn, reconcileFn, commitFn, stageOutboxInReserve, stageOutboxInCompensate, null);
    }

    private CommandBus buildBus(
            AtomicInteger reserveCalls,
            AtomicInteger externalCalls,
            AtomicInteger reconcileCalls,
            AtomicInteger commitFactCalls,
            AtomicInteger compensateCalls,
            ExternalFn externalFn,
            ReconcileFn reconcileFn,
            CommitFn commitFn,
            boolean stageOutboxInReserve,
            boolean stageOutboxInCompensate,
            CyclicBarrier reserveSyncBarrier) {
        return CommandBus.builder()
                .txRunner(harness)
                .receiptStore(harness)
                .auditPort(harness)
                .outboxPort(harness)
                .authenticator(harness)
                .clock(FIXED_CLOCK)
                .registerTwoPhase(
                        new TwoPhaseExternalCommandHandler<WaybillCmd, WaybillIntent, WaybillFact, WaybillView>() {
                            @Override
                            public CommandId commandId() {
                                return CommandId.ISSUE_WAYBILL;
                            }

                            @Override
                            public Class<WaybillIntent> intentType() {
                                return WaybillIntent.class;
                            }

                            @Override
                            public Class<WaybillView> resultType() {
                                return WaybillView.class;
                            }

                            @Override
                            public void authorize(CommandContext<WaybillCmd> context) {
                                harness.requirePermission(context.actor(), PermissionCatalog.MERCHANT_ORDER_SHIP);
                            }

                            @Override
                            public void guard(CommandContext<WaybillCmd> context) {
                                String state = harness.getBusinessState("order:" + context.payload().orderId());
                                if (!"PAID".equals(state)) {
                                    throw new BusinessException(FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE);
                                }
                            }

                            @Override
                            public WaybillIntent reserveIntent(CommandContext<WaybillCmd> context, String receiptId) {
                                reserveCalls.incrementAndGet();
                                if (reserveSyncBarrier != null) {
                                    try {
                                        reserveSyncBarrier.await(5, TimeUnit.SECONDS);
                                    } catch (Exception ignored) {
                                        Thread.currentThread().interrupt();
                                    }
                                }
                                String reservationId = "res_" + context.payload().orderId();
                                harness.putBusinessState("reserve:" + reservationId, "RESERVED");
                                if (stageOutboxInReserve) {
                                    context.emitOutbox(OutboxEventType.GOODS_SHIPPED, "mch_01", "Waybill",
                                            context.payload().orderId(), 1L, Map.of());
                                }
                                return new WaybillIntent(
                                        context.payload().orderId(), context.payload().merchantId(), reservationId);
                            }

                            @Override
                            public WaybillFact callExternal(
                                    CommandContext<WaybillCmd> context, WaybillIntent intent, String receiptId) {
                                externalCalls.incrementAndGet();
                                return externalFn.invoke(context, intent);
                            }

                            @Override
                            public ReconcileOutcome<WaybillFact> reconcilePending(
                                    CommandContext<WaybillCmd> context,
                                    WaybillIntent intent,
                                    KernelCommandReceipt pendingReceipt) {
                                reconcileCalls.incrementAndGet();
                                return reconcileFn.reconcile(intent, pendingReceipt);
                            }

                            @Override
                            public WaybillView commitFact(
                                    CommandContext<WaybillCmd> context, WaybillIntent intent, WaybillFact fact) {
                                commitFactCalls.incrementAndGet();
                                return commitFn.commit(context, intent, fact);
                            }

                            @Override
                            public void compensateFailure(
                                    CommandContext<WaybillCmd> context,
                                    WaybillIntent intent,
                                    ErrorCode errorCode,
                                    String reason) {
                                compensateCalls.incrementAndGet();
                                harness.putBusinessState("reserve:" + intent.reservationId(), "RELEASED");
                                if (stageOutboxInCompensate) {
                                    context.emitOutbox(OutboxEventType.GOODS_SHIPPED, "mch_01", "Waybill",
                                            intent.orderId(), 1L, Map.of());
                                }
                            }

                            @Override
                            public ErrorCode unknownOutcomeErrorCode() {
                                return FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN;
                            }
                        })
                .build();
    }
}
