package com.yifulu.market.cases.kernel;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.cases.TxOutcome;
import com.yifulu.market.cases.kernel.port.KernelAuditRecord;
import com.yifulu.market.cases.kernel.port.KernelCommandReceipt;
import com.yifulu.market.cases.kernel.port.KernelOutboxRecord;
import com.yifulu.market.cases.kernel.port.ReceiptStatus;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventState;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.cases.CommandExecutionOutcome;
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
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * 组件化命令内核单阶段一致性测试套件（覆盖首次落盘、重放零副作用、载荷篡改冲突、撤权拦截、
 * guard/receiptGuard 分离、确定性拒绝回滚、提交超时未知态与恢复、跨操作人隔离、出箱回滚及 8 线程并发抢占）。
 */
class CommandKernelConformanceTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-12-05T08:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    record PlaceOrderCmd(String quoteId, String merchantId, long amountCents) {}

    record OrderCreatedView(String orderId, String quoteId, String merchantId, long amountCents, String ownerId) {}

    record ApproveMerchantCmd(String merchantId, String note) {}

    record MerchantApprovedView(String merchantId, String status) {}

    private enum TestDefiniteNotFoundCode implements ErrorCode {
        RESOURCE_DEFINITELY_ABSENT;

        @Override
        public String code() {
            return name();
        }

        @Override
        public ErrorCategory category() {
            return ErrorCategory.NOT_FOUND;
        }

        @Override
        public boolean definiteRejection() {
            return true;
        }
    }

    private InMemoryRelationalKernelHarness harness;
    private Actor buyerA;
    private Actor buyerB;
    private Actor reviewer;

    @BeforeEach
    void setUp() {
        harness = new InMemoryRelationalKernelHarness();
        buyerA = new Actor("user_buyer_a");
        buyerB = new Actor("user_buyer_b");
        reviewer = new Actor("user_reviewer");
        harness.registerUser(buyerA.userId(), true, PermissionCatalog.MERCHANT_ORDER_READ);
        harness.registerUser(buyerB.userId(), true, PermissionCatalog.MERCHANT_ORDER_READ);
        harness.registerUser(reviewer.userId(), true, PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
    }

    /** 场景 1 & 2：首次执行原子落盘业务结果 + CommandReceipt + OutboxEvent + AuditLog；原样重放零二次执行且零重复事件。 */
    @Test
    void firstExecutionPersistsAtomicallyAndIdenticalReplayHasZeroSideEffects() {
        AtomicInteger handlerCalls = new AtomicInteger();
        CommandBus bus = createOrderPlaceBus(handlerCalls, false);
        PlaceOrderCmd payload = new PlaceOrderCmd("quote_001", "mch_01", 12800L);
        harness.putBusinessState("quote:quote_001", "OPEN");

        CommandResult<OrderCreatedView> first = bus.execute(
                CommandId.ORDER_PLACE, buyerA, "idem-order-1", payload, OrderCreatedView.class);

        assertEquals(TxOutcome.COMMITTED, first.txOutcome());
        assertFalse(first.replayed());
        assertEquals(1, handlerCalls.get());
        assertEquals("CONSUMED", harness.getBusinessState("quote:quote_001"));
        assertEquals("ord_1", first.value().orderId());

        KernelCommandReceipt savedReceipt = harness.find(CommandId.ORDER_PLACE.receiptAction(), "idem-order-1")
                .orElseThrow();
        assertEquals(ReceiptStatus.SUCCEEDED, savedReceipt.status());
        assertEquals(buyerA.userId(), savedReceipt.actorId());
        assertEquals(1L, savedReceipt.version());
        assertEquals(1, harness.committedAudits().size());
        KernelAuditRecord audit = harness.committedAudits().get(0);
        assertEquals(buyerA.userId(), audit.actorId());
        assertEquals("mch_01", audit.merchantId());
        assertEquals("ord_1", audit.targetId());
        assertNotEquals("idem-order-1", audit.idempotencyKeyHash());

        assertEquals(1, harness.committedOutbox().size());
        KernelOutboxRecord outbox = harness.committedOutbox().get(0);
        assertEquals(OutboxEventType.TRADE_ORDER_CREATED, outbox.eventType());
        assertEquals(OutboxEventState.NEW, outbox.state());
        assertEquals("ord_1", outbox.aggregateId());

        // 原样幂等重放：必须返回完全一致结果，replayed=true，零二次执行、零重复出箱与审计
        CommandResult<OrderCreatedView> replayed = bus.execute(
                CommandId.ORDER_PLACE, buyerA, "idem-order-1", payload, OrderCreatedView.class);

        assertEquals(TxOutcome.COMMITTED, replayed.txOutcome());
        assertTrue(replayed.replayed());
        assertEquals(first.value(), replayed.value());
        assertEquals(1, handlerCalls.get());
        assertEquals(1, harness.committedAudits().size());
        assertEquals(1, harness.committedOutbox().size());
    }

    /** 场景 3：同一 (command, Idempotency-Key) 携带篡改载荷触发 409 IDEMPOTENCY_CONFLICT。 */
    @Test
    void tamperedPayloadWithSameIdempotencyKeyThrowsIdempotencyConflict() {
        AtomicInteger handlerCalls = new AtomicInteger();
        CommandBus bus = createOrderPlaceBus(handlerCalls, false);
        harness.putBusinessState("quote:quote_002", "OPEN");

        bus.execute(CommandId.ORDER_PLACE, buyerA, "idem-tamper-1",
                new PlaceOrderCmd("quote_002", "mch_01", 5000L), OrderCreatedView.class);

        PlaceOrderCmd tampered = new PlaceOrderCmd("quote_002", "mch_01", 5001L);
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException ex = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-tamper-1", tampered, OrderCreatedView.class));
            assertEquals(CommonErrorCode.IDEMPOTENCY_CONFLICT.code(), ex.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(1, handlerCalls.get());
    }

    /** 场景 4：首次 200 成功后撤销操作人角色或禁用账号，原样重放必须被当前重鉴权立即拒绝，绝不泄漏历史成功响应。 */
    @Test
    void replayAfterRoleRevocationOrAccountDisableIsRejectedImmediately() {
        AtomicInteger handlerCalls = new AtomicInteger();
        CommandBus bus = CommandBus.builder()
                .txRunner(harness)
                .receiptStore(harness)
                .auditPort(harness)
                .outboxPort(harness)
                .authenticator(harness)
                .clock(FIXED_CLOCK)
                .register(new CommandHandler<ApproveMerchantCmd, MerchantApprovedView>() {
                    @Override
                    public CommandId commandId() {
                        return CommandId.MERCHANT_REVIEW;
                    }

                    @Override
                    public Class<MerchantApprovedView> resultType() {
                        return MerchantApprovedView.class;
                    }

                    @Override
                    public void guard(CommandContext<ApproveMerchantCmd> context) {
                        harness.requirePermission(context.actor(), PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
                    }

                    @Override
                    public MerchantApprovedView handle(CommandContext<ApproveMerchantCmd> context) {
                        handlerCalls.incrementAndGet();
                        return new MerchantApprovedView(context.payload().merchantId(), "APPROVED");
                    }
                })
                .build();

        ApproveMerchantCmd cmd = new ApproveMerchantCmd("mch_99", "资质合规");
        CommandResult<MerchantApprovedView> first = bus.execute(
                CommandId.MERCHANT_REVIEW, reviewer, "idem-rev-1", cmd, MerchantApprovedView.class);
        assertFalse(first.replayed());
        assertEquals("APPROVED", first.value().status());

        // 撤销角色权限后重放：必须报 403 FORBIDDEN，不得返回历史缓存响应
        harness.revokePermission(reviewer.userId(), PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
        BusinessException roleRevoked = assertThrows(BusinessException.class, () -> bus.execute(
                CommandId.MERCHANT_REVIEW, reviewer, "idem-rev-1", cmd, MerchantApprovedView.class));
        assertEquals(CommonErrorCode.FORBIDDEN.code(), roleRevoked.code());

        // 即使恢复角色但禁用账号后重放：必须在认证阶段报 ACCOUNT_DISABLED（403）
        harness.grantPermission(reviewer.userId(), PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
        harness.setUserEnabled(reviewer.userId(), false);
        BusinessException accountDisabled = assertThrows(BusinessException.class, () -> bus.execute(
                CommandId.MERCHANT_REVIEW, reviewer, "idem-rev-1", cmd, MerchantApprovedView.class));
        assertEquals(CommonErrorCode.ACCOUNT_DISABLED.code(), accountDisabled.code());
        assertEquals(1, handlerCalls.get());
    }

    /** 场景 5：guard vs receiptGuard 分离——首次执行将业务前置变为终态后，合法操作人重放通过 receiptGuard 返回 200，撤权后仍被 receiptGuard 拒绝。 */
    @Test
    void receiptGuardSeparatesReplayAuthorizationFromConsumedInitialPrecondition() {
        AtomicInteger handlerCalls = new AtomicInteger();
        CommandBus bus = createOrderPlaceBus(handlerCalls, true);
        harness.putBusinessState("quote:quote_consumed", "OPEN");
        PlaceOrderCmd cmd = new PlaceOrderCmd("quote_consumed", "mch_01", 8800L);

        // 首次执行成功并将 quote 状态改为 CONSUMED（此时 guard 再跑会直接抛 QUOTE_ALREADY_CONSUMED）
        CommandResult<OrderCreatedView> first = bus.execute(
                CommandId.ORDER_PLACE, buyerA, "idem-sep-1", cmd, OrderCreatedView.class);
        assertFalse(first.replayed());
        assertEquals("CONSUMED", harness.getBusinessState("quote:quote_consumed"));

        // 合法持有权限的原操作人重放：走 receiptGuard 而非 guard，正常拿到 replayed=true 200 回执
        CommandResult<OrderCreatedView> replayed = bus.execute(
                CommandId.ORDER_PLACE, buyerA, "idem-sep-1", cmd, OrderCreatedView.class);
        assertTrue(replayed.replayed());
        assertEquals(first.value(), replayed.value());
        assertEquals(1, handlerCalls.get());

        // 撤销原操作人权限后重放：receiptGuard 必须依然拦截，绝不绕过现时鉴权
        harness.revokePermission(buyerA.userId(), PermissionCatalog.MERCHANT_ORDER_READ);
        BusinessException revoked = assertThrows(BusinessException.class, () -> bus.execute(
                CommandId.ORDER_PLACE, buyerA, "idem-sep-1", cmd, OrderCreatedView.class));
        assertEquals(CommonErrorCode.FORBIDDEN.code(), revoked.code());
    }

    /** 场景 6：业务确定性拒绝（403/404/409/422）事务回滚：不写成功回执、不发 Outbox，txOutcome 精确标记 REJECTED，修正后可正常提交。 */
    @Test
    void definiteBusinessRejectionsRollbackCleanlyMarkRejectedAndAllowRetryAfterFix() {
        record ValidationCmd(String mode, long qty) {}
        record ValidationResult(String status, long qty) {}

        CommandBus bus = CommandBus.builder()
                .txRunner(harness)
                .receiptStore(harness)
                .auditPort(harness)
                .outboxPort(harness)
                .authenticator(harness)
                .clock(FIXED_CLOCK)
                .register(new CommandHandler<ValidationCmd, ValidationResult>() {
                    @Override
                    public CommandId commandId() {
                        return CommandId.CART_CHANGE;
                    }

                    @Override
                    public Class<ValidationResult> resultType() {
                        return ValidationResult.class;
                    }

                    @Override
                    public void guard(CommandContext<ValidationCmd> context) {
                        // 无前置拦截，进入 action 验证业务规则拒绝
                    }

                    @Override
                    public ValidationResult handle(CommandContext<ValidationCmd> context) {
                        harness.putBusinessState("cart:dirty", "should_rollback");
                        context.emitOutbox(
                                OutboxEventType.CART_UPDATED,
                                "mch_01",
                                "Cart",
                                "cart_1",
                                1L,
                                Map.of("ownerId", context.actor().userId()));
                        switch (context.payload().mode()) {
                            case "403" -> throw new BusinessException(CommonErrorCode.PRIVILEGE_ESCALATION_FORBIDDEN);
                            case "404" ->
                                throw new BusinessException(TestDefiniteNotFoundCode.RESOURCE_DEFINITELY_ABSENT);
                            case "409" -> throw new BusinessException(InventoryErrorCode.OUT_OF_STOCK);
                            case "422" -> throw new BusinessException(CommonErrorCode.INVALID_QUANTITY);
                            case "NON_DEFINITE_404" -> throw new BusinessException(CommonErrorCode.NOT_FOUND);
                            default -> {
                                harness.putBusinessState("cart:dirty", "committed_ok");
                                return new ValidationResult("OK", context.payload().qty());
                            }
                        }
                    }
                })
                .build();

        for (String rejectionCase : List.of("403", "404", "409", "422")) {
            try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
                assertThrows(BusinessException.class, () -> bus.execute(
                        CommandId.CART_CHANGE, buyerA, "idem-reject-" + rejectionCase,
                        new ValidationCmd(rejectionCase, 0L), ValidationResult.class));
                assertEquals(TxOutcome.REJECTED, scope.txOutcome(), "场景 " + rejectionCase + " 应标记 REJECTED");
            }
            assertNull(harness.getBusinessState("cart:dirty"));
            assertTrue(harness.find(CommandId.CART_CHANGE.receiptAction(), "idem-reject-" + rejectionCase).isEmpty());
            assertTrue(harness.committedOutbox().isEmpty());
            assertTrue(harness.committedAudits().isEmpty());
        }

        // 非确定性 CommonErrorCode.NOT_FOUND 仍回滚，但 txOutcome 严格对齐 CaseSupport 为 UNKNOWN
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.CART_CHANGE, buyerA, "idem-non-definite",
                    new ValidationCmd("NON_DEFINITE_404", 0L), ValidationResult.class));
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertTrue(harness.find(CommandId.CART_CHANGE.receiptAction(), "idem-non-definite").isEmpty());

        // 修复参数后沿用原幂等键再次提交：因先前拒绝已完整回滚，本次正常落盘成功
        CommandResult<ValidationResult> recovered = bus.execute(
                CommandId.CART_CHANGE, buyerA, "idem-reject-422",
                new ValidationCmd("OK", 5L), ValidationResult.class);
        assertEquals(TxOutcome.COMMITTED, recovered.txOutcome());
        assertFalse(recovered.replayed());
        assertEquals(5L, recovered.value().qty());
        assertEquals("committed_ok", harness.getBusinessState("cart:dirty"));
        assertEquals(1, harness.committedOutbox().size());
        assertEquals(1, harness.committedAudits().size());
    }

    /** 场景 7 & 14：存储提交阶段瞬态超时——未提交时标记 UNKNOWN 绝不吞异常；已提交假超时自动重鉴权恢复。 */
    @Test
    void commitTimeoutMarksUnknownAndRecoversCommittedReceiptWithReAuth() {
        AtomicInteger handlerCalls = new AtomicInteger();
        CommandBus bus = createOrderPlaceBus(handlerCalls, true);
        harness.putBusinessState("quote:quote_timeout_1", "OPEN");

        // 7a: 提交前数据库超时（未落盘） -> 抛出异常且 txOutcome 精确标记 UNKNOWN
        harness.failNextCommitBeforePersist(new IllegalStateException("JDBC commit socket timeout"));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            IllegalStateException timeout = assertThrows(IllegalStateException.class, () -> bus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-timeout-rollback",
                    new PlaceOrderCmd("quote_timeout_1", "mch_01", 3000L), OrderCreatedView.class));
            assertTrue(timeout.getMessage().contains("socket timeout"));
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertTrue(harness.find(CommandId.ORDER_PLACE.receiptAction(), "idem-timeout-rollback").isEmpty());
        assertTrue(harness.committedOutbox().isEmpty());

        // 7b: 数据库已提交后回包超时（假超时） -> 内核自动走 readOnly 恢复并重鉴权，返回 COMMITTED (replayed=true)
        harness.putBusinessState("quote:quote_timeout_2", "OPEN");
        harness.failNextCommitAfterPersist(new IllegalStateException("Network reset after COMMIT"));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            CommandResult<OrderCreatedView> recovered = bus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-timeout-committed",
                    new PlaceOrderCmd("quote_timeout_2", "mch_01", 4000L), OrderCreatedView.class);
            assertEquals(TxOutcome.COMMITTED, recovered.txOutcome());
            assertTrue(recovered.replayed());
            assertEquals(TxOutcome.COMMITTED, scope.txOutcome());
            assertTrue(scope.outcome().replayed());
        }

        // 7c: 提交超时且恢复读库也失败 -> 原异常上抛并挂载 suppressed，txOutcome=UNKNOWN
        harness.putBusinessState("quote:quote_timeout_3", "OPEN");
        harness.failNextCommitBeforePersist(new IllegalStateException("Primary DB commit timeout"));
        harness.failNextReadOnly(new IllegalStateException("Replica DB unreachable"));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            IllegalStateException propagated = assertThrows(IllegalStateException.class, () -> bus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-timeout-double-fail",
                    new PlaceOrderCmd("quote_timeout_3", "mch_01", 4500L), OrderCreatedView.class));
            assertEquals("Primary DB commit timeout", propagated.getMessage());
            assertEquals(1, propagated.getSuppressed().length);
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }

        // 7d: 提交后超时恢复期间若操作人权限已被撤销 -> 严禁泄漏已提交结果，必须抛 403 且标记 UNKNOWN
        harness.putBusinessState("quote:quote_timeout_4", "OPEN");
        harness.onBeforeNextReadOnly(() -> harness.revokePermission(
                buyerA.userId(), PermissionCatalog.MERCHANT_ORDER_READ));
        harness.failNextCommitAfterPersist(new IllegalStateException("Commit ack lost"));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException revokedOnRecovery = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-timeout-revoked",
                    new PlaceOrderCmd("quote_timeout_4", "mch_01", 4800L), OrderCreatedView.class));
            assertEquals(CommonErrorCode.FORBIDDEN.code(), revokedOnRecovery.code());
            assertEquals(1, revokedOnRecovery.getSuppressed().length);
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        } finally {
            harness.grantPermission(buyerA.userId(), PermissionCatalog.MERCHANT_ORDER_READ);
        }
    }

    /** 场景 14b：带自定义正交拦截器与未注册命令拦截（UNKNOWN_COMMAND）。 */
    @Test
    void customInterceptorExecutesInOrderAndUnknownCommandIsRejected() {
        List<String> trace = new ArrayList<>();
        AtomicInteger handlerCalls = new AtomicInteger();
        CommandBus bus = CommandBus.builder()
                .txRunner(harness)
                .receiptStore(harness)
                .auditPort(harness)
                .outboxPort(harness)
                .authenticator(harness)
                .clock(FIXED_CLOCK)
                .addInterceptor(new CommandInterceptor() {
                    @Override
                    public <C, R> CommandResult<R> intercept(
                            CommandContext<C> context, CommandInterceptorChain<C, R> chain) {
                        trace.add("before:" + context.commandName());
                        CommandResult<R> result = chain.proceed(context);
                        trace.add("after:replayed=" + result.replayed());
                        return result;
                    }
                })
                .register(new CommandHandler<ApproveMerchantCmd, MerchantApprovedView>() {
                    @Override
                    public CommandId commandId() {
                        return CommandId.MERCHANT_REVIEW;
                    }

                    @Override
                    public Class<MerchantApprovedView> resultType() {
                        return MerchantApprovedView.class;
                    }

                    @Override
                    public void guard(CommandContext<ApproveMerchantCmd> context) {
                        harness.requirePermission(context.actor(), PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
                    }

                    @Override
                    public MerchantApprovedView handle(CommandContext<ApproveMerchantCmd> context) {
                        handlerCalls.incrementAndGet();
                        trace.add("handler");
                        return new MerchantApprovedView(context.payload().merchantId(), "APPROVED");
                    }
                })
                .build();

        ApproveMerchantCmd cmd = new ApproveMerchantCmd("mch_order", "ok");
        bus.execute(CommandId.MERCHANT_REVIEW, reviewer, "idem-chain-1", cmd, MerchantApprovedView.class);
        bus.execute(CommandId.MERCHANT_REVIEW, reviewer, "idem-chain-1", cmd, MerchantApprovedView.class);

        assertEquals(
                List.of(
                        "before:ReviewMerchant",
                        "handler",
                        "after:replayed=false",
                        "before:ReviewMerchant",
                        "after:replayed=true"),
                trace);
        assertEquals(1, handlerCalls.get());

        BusinessException unknown = assertThrows(BusinessException.class, () -> bus.execute(
                CommandId.CATEGORY_SAVE, reviewer, "idem-unknown", cmd, MerchantApprovedView.class));
        assertEquals(CommonErrorCode.UNKNOWN_COMMAND.code(), unknown.code());
    }

    /** 场景 9：8 个线程经 CyclicBarrier 同时以相同 (command, Idempotency-Key) 涌入，验证仅 1 次副作用且 0 重复出箱。 */
    @Test
    void eightConcurrentThreadsWithSameIdempotencyKeyExecuteSideEffectExactlyOnce() throws Exception {
        int threadCount = 8;
        AtomicInteger sideEffectCount = new AtomicInteger();
        CommandBus bus = CommandBus.builder()
                .txRunner(harness)
                .receiptStore(harness)
                .auditPort(harness)
                .outboxPort(harness)
                .authenticator(harness)
                .clock(FIXED_CLOCK)
                .register(new CommandHandler<PlaceOrderCmd, OrderCreatedView>() {
                    @Override
                    public CommandId commandId() {
                        return CommandId.ORDER_PLACE;
                    }

                    @Override
                    public Class<OrderCreatedView> resultType() {
                        return OrderCreatedView.class;
                    }

                    @Override
                    public void guard(CommandContext<PlaceOrderCmd> context) {
                        harness.requirePermission(context.actor(), PermissionCatalog.MERCHANT_ORDER_READ);
                    }

                    @Override
                    public OrderCreatedView handle(CommandContext<PlaceOrderCmd> context) {
                        int seq = sideEffectCount.incrementAndGet();
                        try {
                            Thread.sleep(30L);
                        } catch (InterruptedException interrupted) {
                            Thread.currentThread().interrupt();
                        }
                        String orderId = "ord_conc_" + seq;
                        context.recordAuditTarget(context.payload().merchantId(), "TradeOrder", orderId);
                        context.emitOutbox(
                                OutboxEventType.TRADE_ORDER_CREATED,
                                context.payload().merchantId(),
                                "TradeOrder",
                                orderId,
                                1L,
                                Map.of("ownerId", context.actor().userId()));
                        return new OrderCreatedView(
                                orderId,
                                context.payload().quoteId(),
                                context.payload().merchantId(),
                                context.payload().amountCents(),
                                context.actor().userId());
                    }
                })
                .build();

        PlaceOrderCmd cmd = new PlaceOrderCmd("quote_conc", "mch_01", 9900L);
        CyclicBarrier barrier = new CyclicBarrier(threadCount);
        ExecutorService pool = Executors.newFixedThreadPool(threadCount);
        try {
            List<Future<Object>> futures = new ArrayList<>();
            for (int index = 0; index < threadCount; index++) {
                futures.add(pool.submit(() -> {
                    barrier.await(5, TimeUnit.SECONDS);
                    try {
                        return bus.execute(CommandId.ORDER_PLACE, buyerA, "idem-conc-8", cmd, OrderCreatedView.class);
                    } catch (BusinessException conflict) {
                        return conflict;
                    }
                }));
            }

            int freshCommits = 0;
            int replays = 0;
            int retryableConflicts = 0;
            String winningOrderId = null;
            for (Future<Object> future : futures) {
                Object outcome = future.get(10, TimeUnit.SECONDS);
                if (outcome instanceof CommandResult<?> result) {
                    OrderCreatedView view = (OrderCreatedView) result.value();
                    if (winningOrderId == null) {
                        winningOrderId = view.orderId();
                    }
                    assertEquals(winningOrderId, view.orderId(), "所有重放结果必须与唯一胜出结果完全一致");
                    if (result.replayed()) {
                        replays++;
                    } else {
                        freshCommits++;
                    }
                } else if (outcome instanceof BusinessException be) {
                    assertEquals(CommonErrorCode.DATABASE_RETRYABLE_CONFLICT.code(), be.code());
                    retryableConflicts++;
                } else {
                    throw new AssertionError("出现非预期并发结果: " + outcome);
                }
            }

            assertEquals(1, sideEffectCount.get(), "高并发争抢下业务副作用必须严格仅执行一次");
            assertEquals(1, freshCommits, "必须且只能有 1 个线程首次提交成功");
            assertEquals(threadCount, freshCommits + replays + retryableConflicts);
            assertEquals(1, harness.committedOutbox().size(), "严禁双发 Outbox 事件");
            assertEquals(1, harness.committedAudits().size(), "严禁重复落盘审计日志");
        } finally {
            pool.shutdownNow();
        }
    }

    /** 场景 11（V4）：跨操作人隔离——含无属主校验 receiptGuard 的同角色双人单阶段命令，重放 SUCCEEDED 或探测 PENDING 均必须被内核 403 拦截。 */
    @Test
    void differentActorCannotReplayOrProbeAnotherActorsReceipt() {
        AtomicInteger guardedCalls = new AtomicInteger();
        CommandBus guardedBus = createOrderPlaceBus(guardedCalls, true);
        harness.putBusinessState("quote:quote_iso", "OPEN");
        PlaceOrderCmd cmd = new PlaceOrderCmd("quote_iso", "mch_01", 6600L);
        guardedBus.execute(CommandId.ORDER_PLACE, buyerA, "idem-shared-key", cmd, OrderCreatedView.class);
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException stolenAttempt = assertThrows(BusinessException.class, () -> guardedBus.execute(
                    CommandId.ORDER_PLACE, buyerB, "idem-shared-key", cmd, OrderCreatedView.class));
            assertEquals(CommonErrorCode.FORBIDDEN.code(), stolenAttempt.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(1, guardedCalls.get());

        // MUST-FIX 1（V4）：无属主校验 receiptGuard 的同角色双人命令，全靠内核跨操作人守卫拦截 SUCCEEDED 与 PENDING
        AtomicInteger plainCalls = new AtomicInteger();
        CommandBus plainBus = createOrderPlaceBus(plainCalls, false);
        PlaceOrderCmd plainCmd = new PlaceOrderCmd("quote_iso_plain", "mch_01", 6800L);
        plainBus.execute(CommandId.ORDER_PLACE, buyerA, "idem-shared-plain-ok", plainCmd, OrderCreatedView.class);
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException stolenPlain = assertThrows(BusinessException.class, () -> plainBus.execute(
                    CommandId.ORDER_PLACE, buyerB, "idem-shared-plain-ok", plainCmd, OrderCreatedView.class));
            assertEquals(CommonErrorCode.FORBIDDEN.code(), stolenPlain.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        String plainHash = plainBus.fingerprintPort().fingerprint(plainCmd);
        harness.seedCommittedReceipt(KernelCommandReceipt.pending(
                "rcpt_v4_pending",
                CommandId.ORDER_PLACE.receiptAction(),
                "idem-shared-plain-pending",
                buyerA.userId(),
                plainHash,
                "",
                FIXED_NOW));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException probePending = assertThrows(BusinessException.class, () -> plainBus.execute(
                    CommandId.ORDER_PLACE, buyerB, "idem-shared-plain-pending", plainCmd, OrderCreatedView.class));
            assertEquals(CommonErrorCode.FORBIDDEN.code(), probePending.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(1, plainCalls.get());
    }

    /** 场景 12：出箱/审计落盘失败必须原子回滚业务状态与回执；响应类型不匹配触发 IDEMPOTENCY_TYPE_CONFLICT。 */
    @Test
    void outboxFailureRollsBackBusinessAndReceiptAndTypeMismatchThrowsConflict() {
        AtomicInteger handlerCalls = new AtomicInteger();
        CommandBus bus = createOrderPlaceBus(handlerCalls, true);
        harness.putBusinessState("quote:quote_atom", "OPEN");

        // 注入 Outbox 写入异常：业务状态与回执必须一并回滚
        harness.failNextOutboxAppend(new IllegalStateException("Outbox table lock timeout"));
        assertThrows(IllegalStateException.class, () -> bus.execute(
                CommandId.ORDER_PLACE, buyerA, "idem-atomic-1",
                new PlaceOrderCmd("quote_atom", "mch_01", 7200L), OrderCreatedView.class));
        assertEquals("OPEN", harness.getBusinessState("quote:quote_atom"));
        assertTrue(harness.find(CommandId.ORDER_PLACE.receiptAction(), "idem-atomic-1").isEmpty());
        assertTrue(harness.committedAudits().isEmpty());
        assertTrue(harness.committedOutbox().isEmpty());

        // 注入 Audit 写入异常：业务状态、出箱与回执同样必须原子回滚
        harness.failNextAuditAppend(new IllegalStateException("Audit table lock timeout"));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            assertThrows(IllegalStateException.class, () -> bus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-atomic-audit",
                    new PlaceOrderCmd("quote_atom", "mch_01", 7200L), OrderCreatedView.class));
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals("OPEN", harness.getBusinessState("quote:quote_atom"));
        assertTrue(harness.find(CommandId.ORDER_PLACE.receiptAction(), "idem-atomic-audit").isEmpty());
        assertTrue(harness.committedAudits().isEmpty());
        assertTrue(harness.committedOutbox().isEmpty());

        // 恢复正常后执行成功，再以错误响应类型重放 -> IDEMPOTENCY_TYPE_CONFLICT（且记录 UNKNOWN）
        bus.execute(CommandId.ORDER_PLACE, buyerA, "idem-atomic-1",
                new PlaceOrderCmd("quote_atom", "mch_01", 7200L), OrderCreatedView.class);
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException typeConflict = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-atomic-1",
                    new PlaceOrderCmd("quote_atom", "mch_01", 7200L), MerchantApprovedView.class));
            assertEquals(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT.code(), typeConflict.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
    }

    /** 场景 9b & 反例 D：验证 tryAcquirePending 唯一键碰撞后进入 handleContendedClaim 恢复，及恢复读库故障时保留 409。 */
    @Test
    void contendedTryAcquirePendingRecoversSucceededAndPreservesRetryableConflictOnReadOnlyFailure() {
        AtomicInteger handlerCalls = new AtomicInteger();
        AtomicBoolean injectWinnerInGuard = new AtomicBoolean(true);
        AtomicBoolean injectPendingInGuard = new AtomicBoolean(false);
        PlaceOrderCmd cmd = new PlaceOrderCmd("quote_contend", "mch_01", 5500L);

        CommandBus bus = CommandBus.builder()
                .txRunner(harness)
                .receiptStore(harness)
                .auditPort(harness)
                .outboxPort(harness)
                .authenticator(harness)
                .clock(FIXED_CLOCK)
                .register(new CommandHandler<PlaceOrderCmd, OrderCreatedView>() {
                    @Override
                    public CommandId commandId() {
                        return CommandId.ORDER_PLACE;
                    }

                    @Override
                    public Class<OrderCreatedView> resultType() {
                        return OrderCreatedView.class;
                    }

                    @Override
                    public void guard(CommandContext<PlaceOrderCmd> context) {
                        harness.requirePermission(context.actor(), PermissionCatalog.MERCHANT_ORDER_READ);
                        if (injectWinnerInGuard.compareAndSet(true, false)) {
                            // 模拟并发事务在 findForUpdate 返回空之后、tryAcquirePending 之前抢先落盘 SUCCEEDED
                            String resultJson = "{\"orderId\":\"ord_winner\",\"quoteId\":\"quote_contend\","
                                    + "\"merchantId\":\"mch_01\",\"amountCents\":5500,\"ownerId\":\"user_buyer_a\"}";
                            harness.seedCommittedReceipt(KernelCommandReceipt.succeeded(
                                    "rcpt_winner",
                                    context.commandName(),
                                    context.idempotencyKey(),
                                    context.actor().userId(),
                                    context.requestHash(),
                                    OrderCreatedView.class.getName(),
                                    resultJson,
                                    FIXED_NOW));
                        } else if (injectPendingInGuard.compareAndSet(true, false)) {
                            harness.seedCommittedReceipt(KernelCommandReceipt.pending(
                                    "rcpt_in_flight",
                                    context.commandName(),
                                    context.idempotencyKey(),
                                    context.actor().userId(),
                                    context.requestHash(),
                                    "",
                                    FIXED_NOW));
                        }
                    }

                    @Override
                    public OrderCreatedView handle(CommandContext<PlaceOrderCmd> context) {
                        handlerCalls.incrementAndGet();
                        return new OrderCreatedView("ord_loser", "quote_contend", "mch_01", 5500L, buyerA.userId());
                    }
                })
                .build();

        // 分支 A：tryAcquirePending 返回 false -> handleContendedClaim 查到 SUCCEEDED -> 走现时重鉴权返回 replayed=true
        CommandResult<OrderCreatedView> recovered = bus.execute(
                CommandId.ORDER_PLACE, buyerA, "idem-contend-win", cmd, OrderCreatedView.class);
        assertTrue(recovered.replayed());
        assertEquals("ord_winner", recovered.value().orderId());
        assertEquals(0, handlerCalls.get());

        // 分支 B（反例 D）：tryAcquirePending 碰撞且对端未提交 + readOnly 恢复读库故障 -> 必须保留 409 DATABASE_RETRYABLE_CONFLICT
        injectPendingInGuard.set(true);
        harness.failNextReadOnly(new IllegalStateException("Replica DB unreachable"));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException retryable = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-contend-dblfail", cmd, OrderCreatedView.class));
            assertEquals(CommonErrorCode.DATABASE_RETRYABLE_CONFLICT.code(), retryable.code());
            assertEquals(1, retryable.getSuppressed().length);
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(0, handlerCalls.get());
    }

    /** 场景 12b：历史回执 resultType 漂移触发回执层 IDEMPOTENCY_TYPE_CONFLICT；认证先于类型校验；信封裁剪与嵌套作用域。 */
    @Test
    void legacyReceiptTypeMismatchAuthPrecedenceEnvelopeTrimmingAndNestedOutcomeScope() {
        AtomicInteger handlerCalls = new AtomicInteger();
        CommandBus bus = createOrderPlaceBus(handlerCalls, false);
        PlaceOrderCmd cmd = new PlaceOrderCmd("quote_legacy", "mch_01", 3200L);
        String requestHash = bus.fingerprintPort().fingerprint(cmd);

        harness.seedCommittedReceipt(KernelCommandReceipt.succeeded(
                "rcpt_legacy_type",
                CommandId.ORDER_PLACE.receiptAction(),
                "idem-legacy-type",
                buyerA.userId(),
                requestHash,
                "com.yifulu.market.legacy.OldOrderView",
                "{}",
                FIXED_NOW));

        // 历史回执 resultType 与当前处理器不匹配 -> 必须触发回执层 IDEMPOTENCY_TYPE_CONFLICT
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException mismatch = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-legacy-type", cmd, OrderCreatedView.class));
            assertEquals(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT.code(), mismatch.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }

        // 账号禁用状态下传入错误 expectedResultType -> 必须先报 ACCOUNT_DISABLED（403）而非泄露类型冲突
        harness.setUserEnabled(buyerA.userId(), false);
        try {
            BusinessException disabled = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-auth-first", cmd, MerchantApprovedView.class));
            assertEquals(CommonErrorCode.ACCOUNT_DISABLED.code(), disabled.code());
        } finally {
            harness.setUserEnabled(buyerA.userId(), true);
        }

        // CommandEnvelope 紧凑构造器自动 strip 首尾空白
        CommandEnvelope<PlaceOrderCmd> rawEnvelope = new CommandEnvelope<>(
                CommandId.ORDER_PLACE, buyerA, "  idem-trimmed  ", "  " + requestHash + "  ", cmd);
        assertEquals("idem-trimmed", rawEnvelope.idempotencyKey());
        assertEquals(requestHash, rawEnvelope.requestHash());

        // KernelOutcomeScope 嵌套开启/关闭恢复外层结论
        try (KernelOutcomeScope outer = KernelOutcomeScope.open()) {
            KernelOutcomeScope.recordCurrent(CommandExecutionOutcome.committed(false));
            assertEquals(TxOutcome.COMMITTED, outer.txOutcome());
            try (KernelOutcomeScope inner = KernelOutcomeScope.open()) {
                assertEquals(TxOutcome.UNKNOWN, inner.txOutcome());
                KernelOutcomeScope.recordCurrent(CommandExecutionOutcome.REJECTED_OUTCOME);
                assertEquals(TxOutcome.REJECTED, inner.txOutcome());
            }
            assertEquals(TxOutcome.COMMITTED, outer.txOutcome());
        }

        // 其余端口/上下文 Record 紧凑构造器同样回写 Checks.text 裁剪结果
        CommandContext.OutboxEmission trimmedOutbox = new CommandContext.OutboxEmission(
                OutboxEventType.TRADE_ORDER_CREATED, "mch_01", "  TradeOrder  ", "  ord_1  ", 1L, Map.of());
        assertEquals("TradeOrder", trimmedOutbox.aggregateType());
        assertEquals("ord_1", trimmedOutbox.aggregateId());
        CommandContext.AuditTarget trimmedAuditTarget = new CommandContext.AuditTarget(
                "mch_01", "  TradeOrder  ", "  ord_1  ");
        assertEquals("TradeOrder", trimmedAuditTarget.targetType());
        assertEquals("ord_1", trimmedAuditTarget.targetId());
        KernelAuditRecord trimmedAudit = new KernelAuditRecord(
                "  aud_1  ", "  u_1  ", "mch_01", "  ORDER_PLACE  ", "  TradeOrder  ", "  ord_1  ", "  hash_1  ",
                FIXED_NOW);
        assertEquals("aud_1", trimmedAudit.auditId());
        assertEquals("ORDER_PLACE", trimmedAudit.commandName());
        KernelCommandReceipt trimmedReceipt = KernelCommandReceipt.pending(
                "  rcpt_1  ", "  ORDER_PLACE  ", "  idem_1  ", "  u_1  ", "  hash_1  ", "", FIXED_NOW);
        assertEquals("rcpt_1", trimmedReceipt.receiptId());
        assertEquals("idem_1", trimmedReceipt.idempotencyKey());
        KernelOutboxRecord trimmedOutboxRecord = new KernelOutboxRecord(
                "  evt_1  ", "mch_01", OutboxEventType.TRADE_ORDER_CREATED, "  TradeOrder  ", "  ord_1  ",
                1L, "  u_1  ", FIXED_NOW, Map.of(), OutboxEventState.NEW, 0, FIXED_NOW);
        assertEquals("evt_1", trimmedOutboxRecord.eventId());
        assertEquals("u_1", trimmedOutboxRecord.actorId());
    }

    /** MUST-FIX 1（CE1/CE4）：漂移回执类型等于调用方 expectedResultType 但异于 handlerType 时严禁堆污染；非 SUCCEEDED 态类型错配报 IDEMPOTENCY_TYPE_CONFLICT。 */
    @Test
    void driftedReceiptMatchingCallerTypeAndPendingTypeMismatchThrowIdempotencyTypeConflict() {
        AtomicInteger reviewCalls = new AtomicInteger();
        CommandBus reviewBus = CommandBus.builder()
                .txRunner(harness)
                .receiptStore(harness)
                .auditPort(harness)
                .outboxPort(harness)
                .authenticator(harness)
                .clock(FIXED_CLOCK)
                .register(new CommandHandler<ApproveMerchantCmd, MerchantApprovedView>() {
                    @Override
                    public CommandId commandId() {
                        return CommandId.MERCHANT_REVIEW;
                    }

                    @Override
                    public Class<MerchantApprovedView> resultType() {
                        return MerchantApprovedView.class;
                    }

                    @Override
                    public void guard(CommandContext<ApproveMerchantCmd> context) {
                        harness.requirePermission(context.actor(), PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
                    }

                    @Override
                    public MerchantApprovedView handle(CommandContext<ApproveMerchantCmd> context) {
                        reviewCalls.incrementAndGet();
                        return new MerchantApprovedView(context.payload().merchantId(), "APPROVED");
                    }
                })
                .build();

        ApproveMerchantCmd reviewCmd = new ApproveMerchantCmd("mch_01", "ok");
        String reviewHash = reviewBus.fingerprintPort().fingerprint(reviewCmd);
        String wrongJson = "{\"orderId\":\"ord_1\",\"quoteId\":\"q_1\",\"merchantId\":\"mch_01\","
                + "\"amountCents\":100,\"ownerId\":\"user_reviewer\"}";
        harness.seedCommittedReceipt(KernelCommandReceipt.succeeded(
                "rcpt_ce1",
                CommandId.MERCHANT_REVIEW.receiptAction(),
                "idem-ce1-drift",
                reviewer.userId(),
                reviewHash,
                OrderCreatedView.class.getName(),
                wrongJson,
                FIXED_NOW));

        // CE1：existing.resultType() == expectedResultType != handler.resultType() -> 必须抛 IDEMPOTENCY_TYPE_CONFLICT，严禁堆污染 ClassCastException
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException typeConflict = assertThrows(BusinessException.class, () -> reviewBus.execute(
                    CommandId.MERCHANT_REVIEW, reviewer, "idem-ce1-drift", reviewCmd, OrderCreatedView.class));
            assertEquals(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT.code(), typeConflict.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(0, reviewCalls.get());

        // CE4：单阶段 PENDING 回执传入错配 expectedResultType -> 必须报 IDEMPOTENCY_TYPE_CONFLICT 而非 DATABASE_RETRYABLE_CONFLICT
        AtomicInteger orderCalls = new AtomicInteger();
        CommandBus orderBus = createOrderPlaceBus(orderCalls, false);
        PlaceOrderCmd orderCmd = new PlaceOrderCmd("quote_ce4", "mch_01", 1800L);
        String orderHash = orderBus.fingerprintPort().fingerprint(orderCmd);
        harness.seedCommittedReceipt(KernelCommandReceipt.pending(
                "rcpt_ce4_pending",
                CommandId.ORDER_PLACE.receiptAction(),
                "idem-ce4-pending",
                buyerA.userId(),
                orderHash,
                "",
                FIXED_NOW));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException pendingTypeConflict = assertThrows(BusinessException.class, () -> orderBus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-ce4-pending", orderCmd, MerchantApprovedView.class));
            assertEquals(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT.code(), pendingTypeConflict.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(0, orderCalls.get());
    }

    /** MUST-FIX 2（F1）：并发前置守卫失败时，仅带独立 receiptGuard 的命令允许经 readOnly 重鉴权恢复，不带 receiptGuard 的命令禁止恢复。 */
    @Test
    void concurrentGuardFailureRecoversOnlyWhenReceiptGuardPresentAndReAuthorizes() {
        AtomicInteger guardedCalls = new AtomicInteger();
        AtomicBoolean injectPeerInGuard = new AtomicBoolean(true);
        PlaceOrderCmd cmd = new PlaceOrderCmd("quote_f1", "mch_01", 6600L);
        CommandBus withGuardBus = createGuardRaceBus(guardedCalls, true, injectPeerInGuard);
        String requestHash = withGuardBus.fingerprintPort().fingerprint(cmd);

        // 1. 带 receiptGuard：guard 期间对端提交 SUCCEEDED 并消费 quote 导致 guard 抛 CHECKOUT_CHANGED_REPREVIEW -> 成功恢复 replayed=true
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            CommandResult<OrderCreatedView> recovered = withGuardBus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-f1-recover", cmd, OrderCreatedView.class);
            assertTrue(recovered.replayed());
            assertEquals("ord_peer_guard", recovered.value().orderId());
            assertEquals(TxOutcome.COMMITTED, scope.txOutcome());
        }
        assertEquals(0, guardedCalls.get());

        // 2. 带 receiptGuard 但恢复读阶段操作人权限已被撤销 -> 必须 403 拦截，绝不泄漏历史响应
        harness.onBeforeNextReadOnly(() -> harness.revokePermission(
                buyerA.userId(), PermissionCatalog.MERCHANT_ORDER_READ));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException forbidden = assertThrows(BusinessException.class, () -> withGuardBus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-f1-revoked", cmd, OrderCreatedView.class));
            assertEquals(CommonErrorCode.FORBIDDEN.code(), forbidden.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        } finally {
            harness.grantPermission(buyerA.userId(), PermissionCatalog.MERCHANT_ORDER_READ);
        }

        // 3. 带 receiptGuard 但恢复读阶段账号已被禁用 -> 必须 ACCOUNT_DISABLED 拦截
        harness.onBeforeNextReadOnly(() -> harness.setUserEnabled(buyerA.userId(), false));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException disabled = assertThrows(BusinessException.class, () -> withGuardBus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-f1-disabled", cmd, OrderCreatedView.class));
            assertEquals(CommonErrorCode.ACCOUNT_DISABLED.code(), disabled.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        } finally {
            harness.setUserEnabled(buyerA.userId(), true);
        }

        // 4. 不带 receiptGuard：guard 期间即使对端提交 SUCCEEDED，仍必须原样抛前置业务异常，禁止恢复且标 UNKNOWN（未进入动作阶段）
        AtomicInteger plainCalls = new AtomicInteger();
        CommandBus withoutGuardBus = createGuardRaceBus(plainCalls, false, injectPeerInGuard);
        assertEquals(requestHash, withoutGuardBus.fingerprintPort().fingerprint(cmd));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException noRecovery = assertThrows(BusinessException.class, () -> withoutGuardBus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-f1-no-receipt-guard", cmd, OrderCreatedView.class));
            assertEquals(TradeErrorCode.CHECKOUT_CHANGED_REPREVIEW.code(), noRecovery.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(0, plainCalls.get());
    }

    /** MUST-FIX 2（V1）：进入动作阶段前（外层拦截器或单阶段 guard）抛出 definiteRejection()==true 错误码必须标 TxOutcome.UNKNOWN。 */
    @Test
    void enteredActionBarrierMarksPreActionDefiniteBusinessExceptionAsUnknown() {
        AtomicInteger handlerCalls = new AtomicInteger();
        CommandBus guardRejectBus = CommandBus.builder()
                .txRunner(harness)
                .receiptStore(harness)
                .auditPort(harness)
                .outboxPort(harness)
                .authenticator(harness)
                .clock(FIXED_CLOCK)
                .register(new CommandHandler<PlaceOrderCmd, OrderCreatedView>() {
                    @Override
                    public CommandId commandId() {
                        return CommandId.ORDER_PLACE;
                    }

                    @Override
                    public Class<OrderCreatedView> resultType() {
                        return OrderCreatedView.class;
                    }

                    @Override
                    public void guard(CommandContext<PlaceOrderCmd> context) {
                        throw new BusinessException(CommonErrorCode.PRIVILEGE_ESCALATION_FORBIDDEN);
                    }

                    @Override
                    public OrderCreatedView handle(CommandContext<PlaceOrderCmd> context) {
                        handlerCalls.incrementAndGet();
                        throw new AssertionError("guard 拒绝后不应进入 handle");
                    }
                })
                .build();
        assertTrue(CommonErrorCode.PRIVILEGE_ESCALATION_FORBIDDEN.definiteRejection());
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException guardEx = assertThrows(BusinessException.class, () -> guardRejectBus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-v1-guard",
                    new PlaceOrderCmd("q_v1", "mch_01", 1000L), OrderCreatedView.class));
            assertEquals(CommonErrorCode.PRIVILEGE_ESCALATION_FORBIDDEN.code(), guardEx.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }

        // 外层自定义拦截器在进入 IdempotencyAndReplayAuthInterceptor 前抛出确定性错误码 -> OutcomeClassificationInterceptor 屏障必须标 UNKNOWN
        CommandBus outerInterceptorBus = CommandBus.builder()
                .txRunner(harness)
                .receiptStore(harness)
                .auditPort(harness)
                .outboxPort(harness)
                .authenticator(harness)
                .clock(FIXED_CLOCK)
                .addInterceptor(new CommandInterceptor() {
                    @Override
                    public <C, R> CommandResult<R> intercept(
                            CommandContext<C> context, CommandInterceptorChain<C, R> chain) {
                        throw new BusinessException(CommonErrorCode.INVALID_CREDENTIALS);
                    }
                })
                .register(createSimpleMerchantReviewHandler(handlerCalls))
                .build();
        assertTrue(CommonErrorCode.INVALID_CREDENTIALS.definiteRejection());
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException outerEx = assertThrows(BusinessException.class, () -> outerInterceptorBus.execute(
                    CommandId.MERCHANT_REVIEW, reviewer, "idem-v1-outer",
                    new ApproveMerchantCmd("mch_01", "ok"), MerchantApprovedView.class));
            assertEquals(CommonErrorCode.INVALID_CREDENTIALS.code(), outerEx.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(0, handlerCalls.get());
    }

    /** MUST-FIX 3（V2）与 SHOULD-FIX 3：单阶段非 SUCCEEDED 回执守卫链（撤权/篡改指纹/原样重试/FAILED 态拒绝）与重复注册拦截。 */
    @Test
    void singlePhaseNonSucceededReceiptsEnforceGuardFingerprintFailedRejectionAndUniqueRegistration() {
        AtomicInteger handlerCalls = new AtomicInteger();
        CommandBus bus = createOrderPlaceBus(handlerCalls, false);
        PlaceOrderCmd original = new PlaceOrderCmd("quote_v2", "mch_01", 5000L);
        PlaceOrderCmd tampered = new PlaceOrderCmd("quote_v2", "mch_01", 9999L);
        String originalHash = bus.fingerprintPort().fingerprint(original);

        harness.seedCommittedReceipt(KernelCommandReceipt.pending(
                "rcpt_v2_pending",
                CommandId.ORDER_PLACE.receiptAction(),
                "idem-v2-pending",
                buyerA.userId(),
                originalHash,
                "",
                FIXED_NOW));

        // 1. PENDING 态下操作人被撤权 -> guard 重鉴权必须拦截 403 FORBIDDEN（TxOutcome.UNKNOWN）
        harness.revokePermission(buyerA.userId(), PermissionCatalog.MERCHANT_ORDER_READ);
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException revoked = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-v2-pending", original, OrderCreatedView.class));
            assertEquals(CommonErrorCode.FORBIDDEN.code(), revoked.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        } finally {
            harness.grantPermission(buyerA.userId(), PermissionCatalog.MERCHANT_ORDER_READ);
        }

        // 2. PENDING 态下篡改载荷 -> 必须拦截 409 IDEMPOTENCY_CONFLICT
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException conflict = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-v2-pending", tampered, OrderCreatedView.class));
            assertEquals(CommonErrorCode.IDEMPOTENCY_CONFLICT.code(), conflict.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }

        // 3. PENDING 态下原样载荷 -> 必须返回 409 DATABASE_RETRYABLE_CONFLICT
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException retryable = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-v2-pending", original, OrderCreatedView.class));
            assertEquals(CommonErrorCode.DATABASE_RETRYABLE_CONFLICT.code(), retryable.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }

        // 4. FAILED 态下原样载荷 -> 必须拒绝 409 IDEMPOTENCY_CONFLICT（而非 DATABASE_RETRYABLE_CONFLICT）
        harness.seedCommittedReceipt(new KernelCommandReceipt(
                "rcpt_v2_failed",
                CommandId.ORDER_PLACE.receiptAction(),
                "idem-v2-failed",
                buyerA.userId(),
                originalHash,
                ReceiptStatus.FAILED,
                "",
                "",
                "",
                InventoryErrorCode.OUT_OF_STOCK.code(),
                FIXED_NOW,
                FIXED_NOW,
                1L));
        try (KernelOutcomeScope scope = KernelOutcomeScope.open()) {
            BusinessException failedConflict = assertThrows(BusinessException.class, () -> bus.execute(
                    CommandId.ORDER_PLACE, buyerA, "idem-v2-failed", original, OrderCreatedView.class));
            assertEquals(CommonErrorCode.IDEMPOTENCY_CONFLICT.code(), failedConflict.code());
            assertEquals(TxOutcome.UNKNOWN, scope.txOutcome());
        }
        assertEquals(0, handlerCalls.get());

        // SHOULD-FIX 3：CommandBus.Builder 严禁重复注册同一 CommandId
        CommandHandler<ApproveMerchantCmd, MerchantApprovedView> reviewHandler = createSimpleMerchantReviewHandler(
                handlerCalls);
        CommandBus.Builder dupBuilder = CommandBus.builder().register(reviewHandler);
        assertThrows(IllegalStateException.class, () -> dupBuilder.register(reviewHandler));
    }

    private CommandHandler<ApproveMerchantCmd, MerchantApprovedView> createSimpleMerchantReviewHandler(
            AtomicInteger handlerCalls) {
        return new CommandHandler<>() {
            @Override
            public CommandId commandId() {
                return CommandId.MERCHANT_REVIEW;
            }

            @Override
            public Class<MerchantApprovedView> resultType() {
                return MerchantApprovedView.class;
            }

            @Override
            public void guard(CommandContext<ApproveMerchantCmd> context) {
                harness.requirePermission(context.actor(), PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
            }

            @Override
            public MerchantApprovedView handle(CommandContext<ApproveMerchantCmd> context) {
                handlerCalls.incrementAndGet();
                return new MerchantApprovedView(context.payload().merchantId(), "APPROVED");
            }
        };
    }

    private CommandBus createGuardRaceBus(
            AtomicInteger handlerCalls,
            boolean withReceiptGuard,
            AtomicBoolean injectPeerInGuard) {
        return CommandBus.builder()
                .txRunner(harness)
                .receiptStore(harness)
                .auditPort(harness)
                .outboxPort(harness)
                .authenticator(harness)
                .clock(FIXED_CLOCK)
                .register(new CommandHandler<PlaceOrderCmd, OrderCreatedView>() {
                    @Override
                    public CommandId commandId() {
                        return CommandId.ORDER_PLACE;
                    }

                    @Override
                    public Class<OrderCreatedView> resultType() {
                        return OrderCreatedView.class;
                    }

                    @Override
                    public void guard(CommandContext<PlaceOrderCmd> context) {
                        harness.requirePermission(context.actor(), PermissionCatalog.MERCHANT_ORDER_READ);
                        if (injectPeerInGuard.get()) {
                            String peerJson = "{\"orderId\":\"ord_peer_guard\",\"quoteId\":\""
                                    + context.payload().quoteId() + "\",\"merchantId\":\"mch_01\","
                                    + "\"amountCents\":6600,\"ownerId\":\"" + buyerA.userId() + "\"}";
                            harness.seedCommittedReceipt(KernelCommandReceipt.succeeded(
                                    "rcpt_peer_" + context.idempotencyKey(),
                                    context.commandName(),
                                    context.idempotencyKey(),
                                    context.actor().userId(),
                                    context.requestHash(),
                                    OrderCreatedView.class.getName(),
                                    peerJson,
                                    FIXED_NOW));
                        }
                        throw new BusinessException(TradeErrorCode.CHECKOUT_CHANGED_REPREVIEW);
                    }

                    @Override
                    public Optional<ReceiptReplayGuard<PlaceOrderCmd, OrderCreatedView>> receiptGuard() {
                        if (!withReceiptGuard) {
                            return Optional.empty();
                        }
                        return Optional.of((context, committed) -> harness.requirePermission(
                                context.actor(), PermissionCatalog.MERCHANT_ORDER_READ));
                    }

                    @Override
                    public OrderCreatedView handle(CommandContext<PlaceOrderCmd> context) {
                        handlerCalls.incrementAndGet();
                        throw new AssertionError("guard 失败路径不应进入 handle");
                    }
                })
                .build();
    }

    private CommandBus createOrderPlaceBus(AtomicInteger handlerCalls, boolean withReceiptGuard) {
        return CommandBus.builder()
                .txRunner(harness)
                .receiptStore(harness)
                .auditPort(harness)
                .outboxPort(harness)
                .authenticator(harness)
                .clock(FIXED_CLOCK)
                .register(new CommandHandler<PlaceOrderCmd, OrderCreatedView>() {
                    @Override
                    public CommandId commandId() {
                        return CommandId.ORDER_PLACE;
                    }

                    @Override
                    public Class<OrderCreatedView> resultType() {
                        return OrderCreatedView.class;
                    }

                    @Override
                    public void guard(CommandContext<PlaceOrderCmd> context) {
                        harness.requirePermission(context.actor(), PermissionCatalog.MERCHANT_ORDER_READ);
                        if (withReceiptGuard) {
                            String quoteState = harness.getBusinessState("quote:" + context.payload().quoteId());
                            if (!"OPEN".equals(quoteState)) {
                                throw new BusinessException(TradeErrorCode.CHECKOUT_CHANGED_REPREVIEW);
                            }
                        }
                    }

                    @Override
                    public Optional<ReceiptReplayGuard<PlaceOrderCmd, OrderCreatedView>> receiptGuard() {
                        if (!withReceiptGuard) {
                            return Optional.empty();
                        }
                        return Optional.of((context, committed) -> {
                            harness.requirePermission(context.actor(), PermissionCatalog.MERCHANT_ORDER_READ);
                            if (!committed.ownerId().equals(context.actor().userId())) {
                                throw new BusinessException(CommonErrorCode.FORBIDDEN);
                            }
                        });
                    }

                    @Override
                    public OrderCreatedView handle(CommandContext<PlaceOrderCmd> context) {
                        int seq = handlerCalls.incrementAndGet();
                        String orderId = "ord_" + seq;
                        harness.putBusinessState("quote:" + context.payload().quoteId(), "CONSUMED");
                        harness.putBusinessState("order:" + orderId, "CREATED");
                        context.recordAuditTarget(context.payload().merchantId(), "TradeOrder", orderId);
                        context.emitOutbox(
                                OutboxEventType.TRADE_ORDER_CREATED,
                                context.payload().merchantId(),
                                "TradeOrder",
                                orderId,
                                1L,
                                Map.of("ownerId", context.actor().userId()));
                        return new OrderCreatedView(
                                orderId,
                                context.payload().quoteId(),
                                context.payload().merchantId(),
                                context.payload().amountCents(),
                                context.actor().userId());
                    }
                })
                .build();
    }
}
