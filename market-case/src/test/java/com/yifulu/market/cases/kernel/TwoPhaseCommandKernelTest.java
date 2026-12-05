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
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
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
 * 两阶段外部渠道命令模型一致性测试（验证短事务 1 落意图 -> 事务外调用外部渠道 -> 短事务 2 提交事实，
 * 以及超时保留预占、同幂等键 reconcilePending 收敛、明确失败补偿、撤权拦截与 8 线程并发抢占，
 * 证明 GAP-RECEIPT-01/02 卡死缺陷在新内核中被彻底消除）。
 */
class TwoPhaseCommandKernelTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-12-05T09:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    record WaybillIssueCmd(String orderId, String merchantId, String carrierCode) {}

    record WaybillIntent(String orderId, String merchantId, String carrierCode, String reservationId,
            String externalRef) {}

    record CarrierWaybillFact(String trackingNo, String labelUrl) {}

    record WaybillIssuedView(String orderId, String trackingNo, String labelUrl) {}

    private InMemoryRelationalKernelHarness harness;
    private Actor operator;
    private Actor otherOperator;

    @BeforeEach
    void setUp() {
        harness = new InMemoryRelationalKernelHarness();
        operator = new Actor("user_shipper");
        otherOperator = new Actor("user_shipper_other");
        harness.registerUser(operator.userId(), true, PermissionCatalog.MERCHANT_ORDER_SHIP);
        harness.registerUser(otherOperator.userId(), true, PermissionCatalog.MERCHANT_ORDER_SHIP);
    }

    /** 场景 8a：两阶段正常返回——TX1 释放后再外呼，TX2 推进 SUCCEEDED，重放零外呼。 */
    @Test
    void twoPhaseNormalPathRunsExternalCallOutsideTransactionAndReplaysCleanly() {
        AtomicInteger reserveCalls = new AtomicInteger();
        AtomicInteger externalCalls = new AtomicInteger();
        AtomicInteger reconcileCalls = new AtomicInteger();
        AtomicBoolean txActiveDuringExternalCall = new AtomicBoolean(true);

        CommandBus bus = createWaybillBus(
                reserveCalls,
                externalCalls,
                reconcileCalls,
                intent -> {
                    txActiveDuringExternalCall.set(harness.isInActiveTransaction());
                    return new CarrierWaybillFact("SF100001", "https://label/sf100001");
                },
                (intent, receipt) -> ReconcileOutcome.stillUnknown(FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN));

        harness.putBusinessState("order:ord_wb_1", "PAID");
        WaybillIssueCmd cmd = new WaybillIssueCmd("ord_wb_1", "mch_01", "SF");

        CommandResult<WaybillIssuedView> first = bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-wb-ok", cmd, WaybillIssuedView.class);

        assertEquals(TxOutcome.COMMITTED, first.txOutcome());
        assertFalse(first.replayed());
        assertFalse(txActiveDuringExternalCall.get(), "外部渠道调用必须在数据库事务外执行");
        assertEquals("SF100001", first.value().trackingNo());
        assertEquals("ISSUED:SF100001", harness.getBusinessState("waybill:ord_wb_1"));
        assertEquals("CONFIRMED", harness.getBusinessState("reserve:res_ord_wb_1"));

        KernelCommandReceipt receipt = harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-wb-ok")
                .orElseThrow();
        assertEquals(ReceiptStatus.SUCCEEDED, receipt.status());
        assertEquals(1L, receipt.version());
        assertEquals(1, harness.committedAudits().size());
        assertEquals(1, harness.committedOutbox().size());

        // 同键重放：不触发外呼也不触发 reconcilePending
        CommandResult<WaybillIssuedView> replayed = bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-wb-ok", cmd, WaybillIssuedView.class);
        assertTrue(replayed.replayed());
        assertEquals(first.value(), replayed.value());
        assertEquals(1, reserveCalls.get());
        assertEquals(1, externalCalls.get());
        assertEquals(0, reconcileCalls.get());
        assertEquals(1, harness.committedOutbox().size());
    }

    /** 场景 8b & 8c：渠道超时保持 UNKNOWN_OUTCOME 且不释放预占；同幂等键重试触发 reconcilePending 收敛为 SUCCEEDED。 */
    @Test
    void externalTimeoutPreservesReservationAndSameKeyRetryConvergesViaReconcilePending() {
        AtomicInteger reserveCalls = new AtomicInteger();
        AtomicInteger externalCalls = new AtomicInteger();
        AtomicInteger reconcileCalls = new AtomicInteger();
        AtomicReference<ReconcileOutcome<CarrierWaybillFact>> nextReconcile = new AtomicReference<>(
                ReconcileOutcome.stillUnknown(FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN));

        CommandBus bus = createWaybillBus(
                reserveCalls,
                externalCalls,
                reconcileCalls,
                intent -> {
                    throw new IllegalStateException("Carrier gateway read timeout");
                },
                (intent, receipt) -> nextReconcile.get());

        harness.putBusinessState("order:ord_wb_2", "PAID");
        WaybillIssueCmd cmd = new WaybillIssueCmd("ord_wb_2", "mch_01", "SF");

        // 第 1 次调用：TX1 落 PENDING + 预占 -> 渠道超时 -> 标记 UNKNOWN_OUTCOME 且保留预占
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException unknown = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-wb-timeout", cmd, WaybillIssuedView.class));
            assertEquals(FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN.code(), unknown.code());
            assertEquals(1, unknown.getSuppressed().length);
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        KernelCommandReceipt unknownReceipt = harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-wb-timeout")
                .orElseThrow();
        assertEquals(ReceiptStatus.UNKNOWN_OUTCOME, unknownReceipt.status());
        assertEquals("RESERVED", harness.getBusinessState("reserve:res_ord_wb_2"), "UNKNOWN 态严禁释放预占资源");
        assertTrue(harness.committedOutbox().isEmpty());

        // 第 2 次同键重试：查单仍返回 STILL_UNKNOWN -> 继续保持 UNKNOWN_OUTCOME 与预占
        BusinessException stillUnknown = assertThrows(BusinessException.class, () -> bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-wb-timeout", cmd, WaybillIssuedView.class));
        assertEquals(FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN.code(), stillUnknown.code());
        assertEquals("RESERVED", harness.getBusinessState("reserve:res_ord_wb_2"));
        assertEquals(1, reconcileCalls.get());

        // 同键篡改载荷在 UNKNOWN_OUTCOME 态同样触发 IDEMPOTENCY_CONFLICT（不触发外呼）
        BusinessException tampered = assertThrows(BusinessException.class, () -> bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-wb-timeout",
                new WaybillIssueCmd("ord_wb_2", "mch_01", "YTO"), WaybillIssuedView.class));
        assertEquals(CommonErrorCode.IDEMPOTENCY_CONFLICT.code(), tampered.code());
        assertEquals(1, reconcileCalls.get());

        // 撤权后重试 UNKNOWN_OUTCOME：必须在调用 reconcilePending 前即被 403 拦截
        harness.revokePermission(operator.userId(), PermissionCatalog.MERCHANT_ORDER_SHIP);
        BusinessException revoked = assertThrows(BusinessException.class, () -> bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-wb-timeout", cmd, WaybillIssuedView.class));
        assertEquals(CommonErrorCode.FORBIDDEN.code(), revoked.code());
        assertEquals(1, reconcileCalls.get());
        harness.grantPermission(operator.userId(), PermissionCatalog.MERCHANT_ORDER_SHIP);

        // 跨操作人（即使拥有相同发货权限）探测 UNKNOWN_OUTCOME 必须被 403 拦截且不得触发 reconcilePending
        BusinessException crossActorUnknown = assertThrows(BusinessException.class, () -> bus.execute(
                CommandId.ISSUE_WAYBILL, otherOperator, "idem-wb-timeout", cmd, WaybillIssuedView.class));
        assertEquals(CommonErrorCode.FORBIDDEN.code(), crossActorUnknown.code());
        assertEquals(1, reconcileCalls.get());

        // 第 3 次同键重试：外部查单返回 CONFIRMED -> 收敛为 SUCCEEDED（彻底解决 GAP-RECEIPT-01/02 卡死）
        nextReconcile.set(ReconcileOutcome.confirmed(new CarrierWaybillFact("SF999888", "https://label/sf999888")));
        CommandResult<WaybillIssuedView> converged = bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-wb-timeout", cmd, WaybillIssuedView.class);

        assertEquals(TxOutcome.COMMITTED, converged.txOutcome());
        assertFalse(converged.replayed());
        assertEquals("SF999888", converged.value().trackingNo());
        assertEquals("CONFIRMED", harness.getBusinessState("reserve:res_ord_wb_2"));
        assertEquals(ReceiptStatus.SUCCEEDED,
                harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-wb-timeout").orElseThrow().status());
        assertEquals(1, reserveCalls.get(), "预占阶段仅执行一次");
        assertEquals(1, externalCalls.get(), "原外呼仅执行一次，后续走查单收敛");
        assertEquals(2, reconcileCalls.get());
        assertEquals(1, harness.committedOutbox().size());
        assertEquals(1, harness.committedAudits().size());

        // 第 4 次同键调用：已收敛为 SUCCEEDED，直接走重放返回 replayed=true
        CommandResult<WaybillIssuedView> finalReplay = bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-wb-timeout", cmd, WaybillIssuedView.class);
        assertTrue(finalReplay.replayed());
        assertEquals(converged.value(), finalReplay.value());
        assertEquals(2, reconcileCalls.get());
    }

    /** 场景 8d（MUST-FIX 4）：两阶段 SUCCEEDED 终态重放必须严格校验现时重鉴权（含/不含 receiptGuard）、跨操作人隔离与载荷指纹。 */
    @Test
    void succeededReplayEnforcesReAuthCrossActorIsolationAndFingerprintWithReceiptGuard() {
        verifySucceededReplaySecurity(true, "ord_sec_with_guard", "idem-wb-sec-guard");
    }

    @Test
    void succeededReplayEnforcesAuthorizeFallbackCrossActorIsolationAndFingerprintWithoutReceiptGuard() {
        verifySucceededReplaySecurity(false, "ord_sec_no_guard", "idem-wb-sec-noguard");
    }

    private void verifySucceededReplaySecurity(boolean withReceiptGuard, String orderId, String idempotencyKey) {
        AtomicInteger reserveCalls = new AtomicInteger();
        AtomicInteger externalCalls = new AtomicInteger();
        AtomicInteger reconcileCalls = new AtomicInteger();
        CommandBus bus = createWaybillBus(
                reserveCalls,
                externalCalls,
                reconcileCalls,
                intent -> new CarrierWaybillFact("SF_SEC_1", "https://label/sec"),
                (intent, receipt) -> ReconcileOutcome.stillUnknown(FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN),
                withReceiptGuard);

        harness.putBusinessState("order:" + orderId, "PAID");
        WaybillIssueCmd cmd = new WaybillIssueCmd(orderId, "mch_01", "SF");
        CommandResult<WaybillIssuedView> first = bus.execute(
                CommandId.ISSUE_WAYBILL, operator, idempotencyKey, cmd, WaybillIssuedView.class);
        assertFalse(first.replayed());

        // 1. 合法操作人原样重放成功（即使订单已变为 WAYBILL_ISSUED，不撞首次 guard）
        CommandResult<WaybillIssuedView> okReplay = bus.execute(
                CommandId.ISSUE_WAYBILL, operator, idempotencyKey, cmd, WaybillIssuedView.class);
        assertTrue(okReplay.replayed());
        assertEquals(first.value(), okReplay.value());

        // 2. 撤销权限后重放 SUCCEEDED -> 必须被 receiptGuard / authorize 403 拦截
        harness.revokePermission(operator.userId(), PermissionCatalog.MERCHANT_ORDER_SHIP);
        try {
            BusinessException revoked = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, idempotencyKey, cmd, WaybillIssuedView.class));
            assertEquals(CommonErrorCode.FORBIDDEN.code(), revoked.code());
        } finally {
            harness.grantPermission(operator.userId(), PermissionCatalog.MERCHANT_ORDER_SHIP);
        }

        // 3. 禁用账号后重放 SUCCEEDED -> 必须被 authenticate 拦截报 ACCOUNT_DISABLED
        harness.setUserEnabled(operator.userId(), false);
        try {
            BusinessException disabled = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, idempotencyKey, cmd, WaybillIssuedView.class));
            assertEquals(CommonErrorCode.ACCOUNT_DISABLED.code(), disabled.code());
        } finally {
            harness.setUserEnabled(operator.userId(), true);
        }

        // 4. 跨操作人（即使拥有相同发货权限）重放 SUCCEEDED -> 必须被 requireMatchingActor 403 拦截
        BusinessException crossActor = assertThrows(BusinessException.class, () -> bus.execute(
                CommandId.ISSUE_WAYBILL, otherOperator, idempotencyKey, cmd, WaybillIssuedView.class));
        assertEquals(CommonErrorCode.FORBIDDEN.code(), crossActor.code());

        // 5. 同操作人篡改载荷重放 SUCCEEDED -> 必须报 409 IDEMPOTENCY_CONFLICT
        WaybillIssueCmd tampered = new WaybillIssueCmd(orderId, "mch_01", "YTO");
        BusinessException conflict = assertThrows(BusinessException.class, () -> bus.execute(
                CommandId.ISSUE_WAYBILL, operator, idempotencyKey, tampered, WaybillIssuedView.class));
        assertEquals(CommonErrorCode.IDEMPOTENCY_CONFLICT.code(), conflict.code());

        assertEquals(1, reserveCalls.get());
        assertEquals(1, externalCalls.get());
        assertEquals(0, reconcileCalls.get());
    }

    /** 场景 13d & 13e：外部查单明确失败时安全释放预占并落盘 FAILED；进程崩溃遗留 PENDING 回执同样可通过 reconcilePending 恢复。 */
    @Test
    void reconcileDefinitelyFailedCompensatesCleanlyAndCrashedPendingRecovers() {
        AtomicInteger reserveCalls = new AtomicInteger();
        AtomicInteger externalCalls = new AtomicInteger();
        AtomicInteger reconcileCalls = new AtomicInteger();
        AtomicReference<ReconcileOutcome<CarrierWaybillFact>> reconcileResult = new AtomicReference<>();

        CommandBus bus = createWaybillBus(
                reserveCalls,
                externalCalls,
                reconcileCalls,
                intent -> {
                    throw new IllegalStateException("Timeout on create");
                },
                (intent, receipt) -> reconcileResult.get());

        // 13d: 明确失败收敛 -> 触发 compensateFailure 释放预占并推进 FAILED 终态
        harness.putBusinessState("order:ord_wb_fail", "PAID");
        WaybillIssueCmd failCmd = new WaybillIssueCmd("ord_wb_fail", "mch_01", "SF");
        assertThrows(BusinessException.class, () -> bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-wb-fail", failCmd, WaybillIssuedView.class));
        assertEquals("RESERVED", harness.getBusinessState("reserve:res_ord_wb_fail"));

        reconcileResult.set(ReconcileOutcome.definitelyFailed(
                FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE, "承运商确认面单未生成已关闭"));
        BusinessException failedEx = assertThrows(BusinessException.class, () -> bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-wb-fail", failCmd, WaybillIssuedView.class));
        assertEquals(FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE.code(), failedEx.code());
        assertEquals("RELEASED", harness.getBusinessState("reserve:res_ord_wb_fail"), "明确失败必须补偿释放预占");
        assertEquals(ReceiptStatus.FAILED,
                harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-wb-fail").orElseThrow().status());

        // 13e: 模拟进程在 TX1 提交 PENDING 后立即崩溃（尚未标记 UNKNOWN_OUTCOME），重启后同键仍可查单收敛为 SUCCEEDED
        WaybillIssueCmd crashedCmd = new WaybillIssueCmd("ord_wb_crash", "mch_01", "SF");
        String requestHash = bus.fingerprintPort().fingerprint(crashedCmd);
        String intentPayload = new SimpleJdkReceiptSerializer().serialize(
                new WaybillIntent("ord_wb_crash", "mch_01", "SF", "res_ord_wb_crash", "rcpt_crashed"));
        harness.putBusinessState("reserve:res_ord_wb_crash", "RESERVED");
        harness.seedCommittedReceipt(KernelCommandReceipt.pending(
                "rcpt_crashed",
                CommandId.ISSUE_WAYBILL.receiptAction(),
                "idem-wb-crash",
                operator.userId(),
                requestHash,
                intentPayload,
                FIXED_NOW));
        reconcileResult.set(ReconcileOutcome.confirmed(new CarrierWaybillFact("SF777666", "https://label/sf777666")));

        CommandResult<WaybillIssuedView> recovered = bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-wb-crash", crashedCmd, WaybillIssuedView.class);
        assertEquals(TxOutcome.COMMITTED, recovered.txOutcome());
        assertEquals("SF777666", recovered.value().trackingNo());
        assertEquals("CONFIRMED", harness.getBusinessState("reserve:res_ord_wb_crash"));
    }

    /** 场景 13f：两阶段 TX2 提交阶段 Outbox 异常时原子回滚，回执滞留 PENDING，重试 reconcilePending 可完整收敛。 */
    @Test
    void twoPhaseTx2OutboxFailureRollsBackAtomicallyAndRecoversOnRetry() {
        AtomicInteger reserveCalls = new AtomicInteger();
        AtomicInteger externalCalls = new AtomicInteger();
        AtomicInteger reconcileCalls = new AtomicInteger();
        CarrierWaybillFact fact = new CarrierWaybillFact("SF_TX2_ROLLBACK", "https://label/tx2");

        CommandBus bus = createWaybillBus(
                reserveCalls,
                externalCalls,
                reconcileCalls,
                intent -> fact,
                (intent, receipt) -> ReconcileOutcome.confirmed(fact));

        harness.putBusinessState("order:ord_wb_tx2", "PAID");
        WaybillIssueCmd cmd = new WaybillIssueCmd("ord_wb_tx2", "mch_01", "SF");

        // TX2 写入 Outbox 失败 -> 业务状态与 SUCCEEDED 回执一并回滚，保留 PENDING 与本地预占
        harness.failNextOutboxAppend(new IllegalStateException("TX2 outbox write failed"));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            assertThrows(IllegalStateException.class, () -> bus.execute(
                    CommandId.ISSUE_WAYBILL, operator, "idem-wb-tx2", cmd, WaybillIssuedView.class));
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals("RESERVED", harness.getBusinessState("reserve:res_ord_wb_tx2"));
        assertEquals(ReceiptStatus.PENDING,
                harness.find(CommandId.ISSUE_WAYBILL.receiptAction(), "idem-wb-tx2").orElseThrow().status());
        assertTrue(harness.committedOutbox().isEmpty());
        assertTrue(harness.committedAudits().isEmpty());

        // 同幂等键重试 -> 走 reconcilePending 收敛，TX2 一次性原子落盘业务状态 + 审计 + 出箱 + SUCCEEDED
        CommandResult<WaybillIssuedView> converged = bus.execute(
                CommandId.ISSUE_WAYBILL, operator, "idem-wb-tx2", cmd, WaybillIssuedView.class);
        assertEquals(TxOutcome.COMMITTED, converged.txOutcome());
        assertEquals("SF_TX2_ROLLBACK", converged.value().trackingNo());
        assertEquals("CONFIRMED", harness.getBusinessState("reserve:res_ord_wb_tx2"));
        assertEquals(1, harness.committedOutbox().size());
        assertEquals(1, harness.committedAudits().size());
        assertEquals(1, externalCalls.get());
        assertEquals(1, reconcileCalls.get());
    }

    /** 场景 15：两阶段命令 8 线程并发抢占——仅 1 个线程落意图并调用外部渠道，杜绝双预占与重复外呼。 */
    @Test
    void eightConcurrentThreadsOnTwoPhaseCommandInvokeExternalChannelOnlyOnce() throws Exception {
        int threadCount = 8;
        AtomicInteger reserveCalls = new AtomicInteger();
        AtomicInteger externalCalls = new AtomicInteger();
        AtomicInteger reconcileCalls = new AtomicInteger();

        CommandBus bus = createWaybillBus(
                reserveCalls,
                externalCalls,
                reconcileCalls,
                intent -> {
                    try {
                        Thread.sleep(35L);
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                    }
                    return new CarrierWaybillFact("SF_CONC_1", "https://label/conc");
                },
                (intent, receipt) -> ReconcileOutcome
                        .confirmed(new CarrierWaybillFact("SF_CONC_1", "https://label/conc")));

        harness.putBusinessState("order:ord_wb_conc", "PAID");
        WaybillIssueCmd cmd = new WaybillIssueCmd("ord_wb_conc", "mch_01", "SF");
        CyclicBarrier barrier = new CyclicBarrier(threadCount);
        ExecutorService pool = Executors.newFixedThreadPool(threadCount);
        try {
            List<Future<Object>> futures = new ArrayList<>();
            for (int index = 0; index < threadCount; index++) {
                futures.add(pool.submit(() -> {
                    barrier.await(5, TimeUnit.SECONDS);
                    try {
                        return bus.execute(CommandId.ISSUE_WAYBILL, operator, "idem-wb-conc-8",
                                cmd, WaybillIssuedView.class);
                    } catch (BusinessException conflict) {
                        return conflict;
                    }
                }));
            }

            int freshCommits = 0;
            int replays = 0;
            int retryableConflicts = 0;
            for (Future<Object> future : futures) {
                Object result = future.get(10, TimeUnit.SECONDS);
                if (result instanceof CommandResult<?> cmdResult) {
                    WaybillIssuedView view = (WaybillIssuedView) cmdResult.value();
                    assertEquals("SF_CONC_1", view.trackingNo());
                    if (cmdResult.replayed()) {
                        replays++;
                    } else {
                        freshCommits++;
                    }
                } else if (result instanceof BusinessException be) {
                    assertEquals(CommonErrorCode.DATABASE_RETRYABLE_CONFLICT.code(), be.code());
                    retryableConflicts++;
                } else {
                    throw new AssertionError("非预期并发异常: " + result);
                }
            }

            assertEquals(1, reserveCalls.get(), "两阶段并发下本地意图预占仅允许执行一次");
            assertEquals(1, externalCalls.get(), "两阶段并发下外部渠道仅允许调用一次");
            assertEquals(0, reconcileCalls.get(), "主外呼在途期间竞争线程不得抢跑触发 reconcilePending");
            assertEquals(1, freshCommits);
            assertEquals(threadCount, freshCommits + replays + retryableConflicts);
            assertEquals(1, harness.committedOutbox().size());
        } finally {
            pool.shutdownNow();
        }
    }

    @FunctionalInterface
    private interface ExternalCallFn {
        CarrierWaybillFact invoke(WaybillIntent intent);
    }

    @FunctionalInterface
    private interface ReconcileFn {
        ReconcileOutcome<CarrierWaybillFact> reconcile(WaybillIntent intent, KernelCommandReceipt receipt);
    }

    private CommandBus createWaybillBus(
            AtomicInteger reserveCalls,
            AtomicInteger externalCalls,
            AtomicInteger reconcileCalls,
            ExternalCallFn externalCallFn,
            ReconcileFn reconcileFn) {
        return createWaybillBus(reserveCalls, externalCalls, reconcileCalls, externalCallFn, reconcileFn, true);
    }

    private CommandBus createWaybillBus(
            AtomicInteger reserveCalls,
            AtomicInteger externalCalls,
            AtomicInteger reconcileCalls,
            ExternalCallFn externalCallFn,
            ReconcileFn reconcileFn,
            boolean withReceiptGuard) {
        return CommandBus.builder()
                .txRunner(harness)
                .receiptStore(harness)
                .auditPort(harness)
                .outboxPort(harness)
                .authenticator(harness)
                .clock(FIXED_CLOCK)
                .registerTwoPhase(
                        new TwoPhaseExternalCommandHandler<WaybillIssueCmd, WaybillIntent, CarrierWaybillFact, WaybillIssuedView>() {
                            @Override
                            public CommandId commandId() {
                                return CommandId.ISSUE_WAYBILL;
                            }

                            @Override
                            public Class<WaybillIntent> intentType() {
                                return WaybillIntent.class;
                            }

                            @Override
                            public Class<WaybillIssuedView> resultType() {
                                return WaybillIssuedView.class;
                            }

                            @Override
                            public void authorize(CommandContext<WaybillIssueCmd> context) {
                                harness.requirePermission(context.actor(), PermissionCatalog.MERCHANT_ORDER_SHIP);
                            }

                            @Override
                            public void guard(CommandContext<WaybillIssueCmd> context) {
                                String orderState = harness.getBusinessState("order:" + context.payload().orderId());
                                if (!"PAID".equals(orderState)) {
                                    throw new BusinessException(FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE);
                                }
                            }

                            @Override
                            public Optional<ReceiptReplayGuard<WaybillIssueCmd, WaybillIssuedView>> receiptGuard() {
                                if (!withReceiptGuard) {
                                    return Optional.empty();
                                }
                                return Optional.of((context, committed) -> harness.requirePermission(
                                        context.actor(), PermissionCatalog.MERCHANT_ORDER_SHIP));
                            }

                            @Override
                            public WaybillIntent reserveIntent(CommandContext<WaybillIssueCmd> context,
                                    String receiptId) {
                                reserveCalls.incrementAndGet();
                                String reservationId = "res_" + context.payload().orderId();
                                harness.putBusinessState("reserve:" + reservationId, "RESERVED");
                                return new WaybillIntent(
                                        context.payload().orderId(),
                                        context.payload().merchantId(),
                                        context.payload().carrierCode(),
                                        reservationId,
                                        receiptId);
                            }

                            @Override
                            public CarrierWaybillFact callExternal(
                                    CommandContext<WaybillIssueCmd> context, WaybillIntent intent, String receiptId) {
                                externalCalls.incrementAndGet();
                                return externalCallFn.invoke(intent);
                            }

                            @Override
                            public ReconcileOutcome<CarrierWaybillFact> reconcilePending(
                                    CommandContext<WaybillIssueCmd> context,
                                    WaybillIntent intent,
                                    KernelCommandReceipt pendingReceipt) {
                                reconcileCalls.incrementAndGet();
                                return reconcileFn.reconcile(intent, pendingReceipt);
                            }

                            @Override
                            public WaybillIssuedView commitFact(
                                    CommandContext<WaybillIssueCmd> context,
                                    WaybillIntent intent,
                                    CarrierWaybillFact externalFact) {
                                harness.putBusinessState("reserve:" + intent.reservationId(), "CONFIRMED");
                                harness.putBusinessState("waybill:" + intent.orderId(),
                                        "ISSUED:" + externalFact.trackingNo());
                                harness.putBusinessState("order:" + intent.orderId(), "WAYBILL_ISSUED");
                                context.recordAuditTarget(intent.merchantId(), "Waybill", intent.orderId());
                                context.emitOutbox(
                                        OutboxEventType.GOODS_SHIPPED,
                                        intent.merchantId(),
                                        "Waybill",
                                        intent.orderId(),
                                        1L,
                                        Map.of("trackingNo", externalFact.trackingNo()));
                                return new WaybillIssuedView(
                                        intent.orderId(), externalFact.trackingNo(), externalFact.labelUrl());
                            }

                            @Override
                            public void compensateFailure(
                                    CommandContext<WaybillIssueCmd> context,
                                    WaybillIntent intent,
                                    ErrorCode errorCode,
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
}
