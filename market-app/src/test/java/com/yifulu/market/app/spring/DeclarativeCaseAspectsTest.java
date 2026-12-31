package com.yifulu.market.app.spring;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.identity.AccessPolicy;
import com.yifulu.market.cases.identity.DefaultActorAuthorization;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.DefaultCaseRuntime;
import com.yifulu.market.cases.shared.DefaultCommandKernel;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.IdempotentCommandContext;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.DatabaseRetryableConflict;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.dao.CannotAcquireLockException;
import org.springframework.dao.DeadlockLoserDataAccessException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 验证原生 Spring AOP 声明式切面（{@link RetryOnDeadlock}、{@link IdempotentCommand} 与 {@link Transactional}）：
 * <ol>
 *   <li>切面优先级严格按 {@code @RetryOnDeadlock (-20) -> @IdempotentCommand (-10) -> @Transactional (LOWEST)} 嵌套；</li>
 *   <li>死锁/可重试冲突异常（SQLState {@code 40001} / errorCode {@code 1213} / {@link DatabaseRetryableConflict}）
 *       在回滚前一次事务后重试并开启全新事务；MySQL 锁等待超时（{@code 1205}）、耗尽次数或非死锁异常快速失败且绝不伪造成功；</li>
 *   <li>{@code @IdempotentCommand} 前置校验幂等键边界、绑定线程上下文并与 {@code DefaultCommandKernel} / {@code command_receipt}
 *       幂等回放及命令名一致性守卫联动。</li>
 * </ol>
 */
class DeclarativeCaseAspectsTest {

    static final class RecordingTransactionManager extends AbstractPlatformTransactionManager {
        final AtomicInteger begun = new AtomicInteger();
        final AtomicInteger committed = new AtomicInteger();
        final AtomicInteger rolledBack = new AtomicInteger();
        final List<Boolean> readOnlyFlags = new ArrayList<>();
        private final ThreadLocal<Boolean> active = ThreadLocal.withInitial(() -> Boolean.FALSE);

        @Override
        protected Object doGetTransaction() {
            return new Object();
        }

        @Override
        protected boolean isExistingTransaction(Object transaction) {
            return Boolean.TRUE.equals(active.get());
        }

        @Override
        protected void doBegin(Object transaction, TransactionDefinition definition) {
            active.set(Boolean.TRUE);
            begun.incrementAndGet();
            readOnlyFlags.add(definition.isReadOnly());
        }

        @Override
        protected void doCommit(DefaultTransactionStatus status) {
            committed.incrementAndGet();
        }

        @Override
        protected void doRollback(DefaultTransactionStatus status) {
            rolledBack.incrementAndGet();
        }

        @Override
        protected void doSetRollbackOnly(DefaultTransactionStatus status) {
            // Participating inner @Transactional marks outer transaction rollback-only cleanly.
        }

        @Override
        protected void doCleanupAfterCompletion(Object transaction) {
            active.remove();
        }

        void reset() {
            begun.set(0);
            committed.set(0);
            rolledBack.set(0);
            readOnlyFlags.clear();
            active.remove();
        }
    }

    static class ProbeService {
        private final AtomicInteger attempts = new AtomicInteger();
        private final List<Boolean> txActiveSeen = new ArrayList<>();
        private final List<String> observedCommands = new ArrayList<>();

        public int attemptCount() {
            return attempts.get();
        }

        public List<Boolean> txActiveSeen() {
            return List.copyOf(txActiveSeen);
        }

        public List<String> observedCommands() {
            return List.copyOf(observedCommands);
        }

        public void reset() {
            attempts.set(0);
            txActiveSeen.clear();
            observedCommands.clear();
        }

        @RetryOnDeadlock(maxAttempts = 3, backoffMs = 0L)
        @Transactional
        public String failWithDeadlockThenSucceed(int failCount, RuntimeException deadlockFactoryError) {
            int n = attempts.incrementAndGet();
            txActiveSeen.add(TransactionSynchronizationManager.isActualTransactionActive());
            if (n <= failCount) {
                throw deadlockFactoryError;
            }
            return "ok-attempt-" + n;
        }

        @RetryOnDeadlock(maxAttempts = 3, backoffMs = 0L)
        @Transactional
        public String throwNonRetryable(RuntimeException error) {
            attempts.incrementAndGet();
            txActiveSeen.add(TransactionSynchronizationManager.isActualTransactionActive());
            throw error;
        }

        @Transactional
        public String outerTxCallsInnerDeadlock(ProbeService selfProxy, RuntimeException deadlock) {
            return selfProxy.failWithDeadlockThenSucceed(2, deadlock);
        }

        @Transactional(readOnly = true)
        public boolean readOnlyProbe() {
            return TransactionSynchronizationManager.isActualTransactionActive()
                    && TransactionSynchronizationManager.isCurrentTransactionReadOnly();
        }

        @RetryOnDeadlock(maxAttempts = 3, backoffMs = 0L)
        @IdempotentCommand(command = "RequestViewingAppointment")
        public Appointment executeIdempotentAppointment(
                Actor actor,
                String idempotencyKey,
                String note,
                CommandKernel kernel,
                AtomicInteger deadlockBudget) {
            observedCommands.add(IdempotentCommandContext.current()
                    .map(inv -> inv.command() + ":" + inv.idempotencyKey())
                    .orElse("MISSING"));
            if (deadlockBudget.getAndDecrement() > 0) {
                throw new IllegalStateException(
                        "simulated deadlock", new SQLException("Deadlock found", "40001", 1213));
            }
            return kernel.write(
                    actor,
                    CommandId.APPOINTMENT_REQUEST,
                    idempotencyKey,
                    note,
                    Appointment.class,
                    tx -> {
                    },
                    tx -> {
                        var apt = new Appointment(
                                "apt_" + attempts.incrementAndGet(),
                                0,
                                actor.userId(),
                                "m_1",
                                "lot_1",
                                Instant.parse("2026-07-01T10:00:00Z"),
                                note,
                                "REQUESTED",
                                "");
                        tx.save(apt, -1);
                        return apt;
                    });
        }

        @IdempotentCommand(command = "WrongCommandName")
        public Appointment executeMismatchedCommand(Actor actor, String idempotencyKey, CommandKernel kernel) {
            return kernel.write(
                    actor,
                    CommandId.APPOINTMENT_REQUEST,
                    idempotencyKey,
                    "payload",
                    Appointment.class,
                    tx -> {
                    },
                    tx -> {
                        throw new AssertionError("Must fail before entering action");
                    });
        }
    }

    @Configuration
    static class AspectTestConfig {
        @Bean
        RecordingTransactionManager transactionManager() {
            return new RecordingTransactionManager();
        }

        @Bean
        ProbeService probeService() {
            return new ProbeService();
        }
    }

    private static AnnotationConfigApplicationContext bootAspectContext() {
        var ctx = new AnnotationConfigApplicationContext();
        ctx.register(MarketAspectConfig.class, AspectTestConfig.class);
        ctx.refresh();
        return ctx;
    }

    @Test
    void retryOnDeadlockWrapsOutsideTransactionalAndStartsFreshTransactionPerAttempt() {
        try (var ctx = bootAspectContext()) {
            var txMgr = ctx.getBean(RecordingTransactionManager.class);
            var service = ctx.getBean(ProbeService.class);
            var deadlockAdvisor = ctx.getBean(RetryOnDeadlockAdvisor.class);
            var idempotentAdvisor = ctx.getBean(IdempotentCommandAdvisor.class);

            assertTrue(deadlockAdvisor.getOrder() < idempotentAdvisor.getOrder());
            assertTrue(idempotentAdvisor.getOrder() < Ordered.LOWEST_PRECEDENCE);

            // 1. 前 2 次命中 MySQL 1213/40001 死锁后回滚，第 3 次开启新事务提交成功
            RuntimeException deadlock = new IllegalStateException(
                    "MySQL deadlock", new SQLException("Deadlock found when trying to get lock", "40001", 1213));
            String result = service.failWithDeadlockThenSucceed(2, deadlock);

            assertEquals("ok-attempt-3", result);
            assertEquals(3, service.attemptCount());
            assertEquals(List.of(true, true, true), service.txActiveSeen());
            assertEquals(3, txMgr.begun.get());
            assertEquals(2, txMgr.rolledBack.get());
            assertEquals(1, txMgr.committed.get());

            // 2. 超过 maxAttempts=3 时必须如实抛出异常，绝不伪造成功
            txMgr.reset();
            service.reset();
            var exhausted = assertThrows(
                    IllegalStateException.class,
                    () -> service.failWithDeadlockThenSucceed(5, deadlock));
            assertEquals("MySQL deadlock", exhausted.getMessage());
            assertEquals(3, service.attemptCount());
            assertEquals(3, txMgr.begun.get());
            assertEquals(3, txMgr.rolledBack.get());
            assertEquals(0, txMgr.committed.get());

            // 3. 纯 SQLState 40001 与 DeadlockLoserDataAccessException 被识别为真死锁重试；
            //    而 MySQL 1205（Lock wait timeout exceeded）必须快速失败，绝不再做同步重试放大雪崩
            txMgr.reset();
            service.reset();
            var sqlStateOnly = new RuntimeException(new SQLException("Serialization failure", "40001", 0));
            assertEquals("ok-attempt-2", service.failWithDeadlockThenSucceed(1, sqlStateOnly));
            assertEquals(2, txMgr.begun.get());
            assertEquals(1, txMgr.rolledBack.get());
            assertEquals(1, txMgr.committed.get());

            txMgr.reset();
            service.reset();
            var springDeadlock = new DeadlockLoserDataAccessException(
                    "Deadlock loser", new SQLException("Deadlock found", "40001", 1213));
            assertEquals("ok-attempt-2", service.failWithDeadlockThenSucceed(1, springDeadlock));
            assertEquals(2, txMgr.begun.get());

            txMgr.reset();
            service.reset();
            var lockWaitConflict = new DatabaseRetryableConflict(new SQLException("Lock wait timeout", "HY000", 1205));
            assertThrows(DatabaseRetryableConflict.class,
                    () -> service.failWithDeadlockThenSucceed(1, lockWaitConflict));
            assertEquals(1, service.attemptCount());
            assertEquals(1, txMgr.begun.get());
            assertEquals(1, txMgr.rolledBack.get());

            txMgr.reset();
            service.reset();
            var lockWaitSpring = new CannotAcquireLockException(
                    "Lock wait timeout exceeded", new SQLException("Lock wait timeout", "HY000", 1205));
            assertThrows(CannotAcquireLockException.class,
                    () -> service.failWithDeadlockThenSucceed(1, lockWaitSpring));
            assertEquals(1, service.attemptCount());
            assertEquals(1, txMgr.begun.get());

            // 4. 已在底层耗尽 3 次重试或清理失败的 DatabaseRetryableConflict 绝不重复放大重试
            txMgr.reset();
            service.reset();
            var alreadyExhausted = new DatabaseRetryableConflict(new SQLException("Deadlock", "40001", 1213));
            alreadyExhausted.recordTransactionExit(3, 0);
            assertThrows(DatabaseRetryableConflict.class,
                    () -> service.failWithDeadlockThenSucceed(2, alreadyExhausted));
            assertEquals(1, service.attemptCount());

            // 5. 非死锁业务异常 / 唯一约束冲突 (23000) 绝不重试
            txMgr.reset();
            service.reset();
            var businessEx = new BusinessException(CommonErrorCode.FORBIDDEN);
            assertThrows(BusinessException.class, () -> service.throwNonRetryable(businessEx));
            assertEquals(1, service.attemptCount());
            assertEquals(1, txMgr.rolledBack.get());

            txMgr.reset();
            service.reset();
            var uniqueViolation = new RuntimeException(new SQLException("Duplicate entry", "23000", 1062));
            assertThrows(RuntimeException.class, () -> service.throwNonRetryable(uniqueViolation));
            assertEquals(1, service.attemptCount());

            // 6. 已处于外层活跃事务中时，内层 @RetryOnDeadlock 不得在脏事务内盲目重试
            txMgr.reset();
            service.reset();
            assertThrows(IllegalStateException.class, () -> service.outerTxCallsInnerDeadlock(service, deadlock));
            assertEquals(1, service.attemptCount());
            assertEquals(1, txMgr.begun.get());
            assertEquals(1, txMgr.rolledBack.get());

            // 7. @Transactional(readOnly = true) 正确开启只读事务标志
            txMgr.reset();
            assertTrue(service.readOnlyProbe());
            assertEquals(List.of(true), txMgr.readOnlyFlags);
            assertEquals(1, txMgr.committed.get());
        }
    }

    @Test
    void idempotentCommandValidatesKeyLinksCommandReceiptAndComposesWithRetryOnDeadlock() throws Exception {
        try (var ctx = bootAspectContext(); var uow = new MemoryUnitOfWork()) {
            var service = ctx.getBean(ProbeService.class);
            var clock = Clock.fixed(Instant.parse("2026-06-15T10:00:00Z"), ZoneOffset.UTC);
            var codec = new StrictJacksonJsonCodec();
            var security = new SecurityAdapter("declarative-aspect-test-secret-0123456789abcdef");
            var access = new AccessPolicy(clock, uow.userRoleStore());
            var runtime = new DefaultCaseRuntime(
                    uow, codec, security, clock, Settings.local(), access, DiagnosticLogPort.NOOP,
                    uow.auditLogStore(), uow.inboxStore(), uow.evidenceStore(), uow.reviewRecordStore(),
                    uow.userSessionStore(), uow.userRoleStore());
            var auth = new DefaultActorAuthorization(access);
            var kernel = new DefaultCommandKernel(runtime, auth, uow.auditLogStore());
            var buyer = new Actor("buyer_aspect_1");

            uow.transact(tx -> {
                tx.save(new UserAccount(buyer.userId(), 0, "buyer_aspect", "hash", "", Set.of(), true), -1);
                return null;
            });

            // 1. 非法/空白幂等键在切面入口即被 fail-fast 拦截，绝不进入方法体
            var badKey = assertThrows(BusinessException.class,
                    () -> service.executeIdempotentAppointment(buyer, "   ", "看货", kernel, new AtomicInteger(0)));
            assertTrue(badKey.code().contains("IDEMPOTENCY_KEY"));
            assertTrue(service.observedCommands().isEmpty());
            assertTrue(IdempotentCommandContext.current().isEmpty());

            // 2. 首次执行命中死锁后由 @RetryOnDeadlock 重试并在第二次提交落库 command_receipt
            var deadlockBudget = new AtomicInteger(1);
            Appointment first;
            try (var scope = DefaultCommandKernel.openCommandOutcomeScope()) {
                first = service.executeIdempotentAppointment(buyer, "idem-apt-001", "周三看货", kernel, deadlockBudget);
                assertFalse(scope.outcome().replayed());
            }
            assertEquals("apt_1", first.id());
            assertEquals(List.of(
                    "RequestViewingAppointment:idem-apt-001",
                    "RequestViewingAppointment:idem-apt-001"), service.observedCommands());
            assertTrue(IdempotentCommandContext.current().isEmpty(), "ThreadLocal context must be cleared after exit");

            // 3. 相同幂等键 + 相同载荷重放直接返回已提交结果且 replayed=true（无重复写入）
            Appointment replayed;
            try (var scope = DefaultCommandKernel.openCommandOutcomeScope()) {
                replayed = service.executeIdempotentAppointment(
                        buyer, "idem-apt-001", "周三看货", kernel, new AtomicInteger(0));
                assertTrue(scope.outcome().replayed());
            }
            assertEquals(first, replayed);
            assertEquals(1, service.attemptCount());

            // 4. 相同幂等键 + 篡改载荷必须被 command_receipt 拒绝为 IDEMPOTENCY_CONFLICT
            var conflict = assertThrows(BusinessException.class,
                    () -> service.executeIdempotentAppointment(
                            buyer, "idem-apt-001", "篡改后的备注", kernel, new AtomicInteger(0)));
            assertEquals(CommonErrorCode.IDEMPOTENCY_CONFLICT.code(), conflict.code());
            assertTrue(IdempotentCommandContext.current().isEmpty());

            // 5. 注解声明的命令名与 CommandKernel 实际执行的命令名不一致时立即 fail-fast
            var mismatch = assertThrows(IllegalStateException.class,
                    () -> service.executeMismatchedCommand(buyer, "idem-mismatch-1", kernel));
            assertTrue(mismatch.getMessage().contains("@IdempotentCommand command mismatch"));
            assertTrue(IdempotentCommandContext.current().isEmpty());
        }
    }
}
