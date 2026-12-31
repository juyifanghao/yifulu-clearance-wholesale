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
import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.tx.MyBatisRelationalUnitOfWork;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.DatabaseRetryableConflict;
import io.github.resilience4j.core.IntervalFunction;
import io.micrometer.core.instrument.FunctionCounter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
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

        @RetryOnDeadlock(maxAttempts = 3, backoffMs = 10L)
        @Transactional
        public String failWithJitteredBackoffThenSucceed(int failCount, RuntimeException deadlockError) {
            int n = attempts.incrementAndGet();
            txActiveSeen.add(TransactionSynchronizationManager.isActualTransactionActive());
            if (n <= failCount) {
                throw deadlockError;
            }
            return "jittered-attempt-" + n;
        }

        @RetryOnDeadlock(maxAttempts = 3, backoffMs = 0L)
        public String nestedOuterRetryCallsInnerRetry(ProbeService selfProxy, RuntimeException deadlockError) {
            return selfProxy.failWithDeadlockThenSucceed(5, deadlockError);
        }

        @RetryOnDeadlock(maxAttempts = 3, backoffMs = 0L)
        public String transactWithDeadlock(
                MyBatisRelationalUnitOfWork uow, int failCount, AtomicInteger workExecutions) {
            assertTrue(MyBatisRelationalUnitOfWork.isExternalDeadlockRetryActive(),
                    "在 @RetryOnDeadlock 切面内必须激活单层外部重试作用域");
            return uow.transact(tx -> {
                int n = workExecutions.incrementAndGet();
                if (n <= failCount) {
                    throw new RuntimeException(new SQLException("Deadlock found", "40001", 1213));
                }
                return "uow-ok-" + n;
            });
        }

        @RetryOnDeadlock(maxAttempts = 5, backoffMs = 0L)
        public String transactWithFiveAttempts(
                MyBatisRelationalUnitOfWork uow, int failCount, AtomicInteger workExecutions) {
            return uow.transact(tx -> {
                int n = workExecutions.incrementAndGet();
                if (n <= failCount) {
                    throw new RuntimeException(new SQLException("Deadlock found", "40001", 1213));
                }
                return "uow-five-ok-" + n;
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

            txMgr.reset();
            service.reset();
            var cleanupFailed = new DatabaseRetryableConflict(new SQLException("Deadlock", "40001", 1213));
            cleanupFailed.recordTransactionExit(1, 1);
            assertThrows(DatabaseRetryableConflict.class,
                    () -> service.failWithDeadlockThenSucceed(2, cleanupFailed));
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

    @Test
    void resilience4jExponentialRandomBackoffAndMicrometerMetricsAndSingleLayerUowCoordination() {
        // 1. 验证 Resilience4j 指数随机抖动退避函数：backoffMs=0 零延迟；backoffMs=15 按 2.0 倍增 + ±50% 抖动
        IntervalFunction zeroInterval = RetryOnDeadlockAdvisor.buildIntervalFunction(0L);
        assertEquals(0L, zeroInterval.apply(1));
        assertEquals(0L, zeroInterval.apply(2));

        IntervalFunction jittered = RetryOnDeadlockAdvisor.buildIntervalFunction(15L);
        Set<Long> attempt1Samples = new HashSet<>();
        Set<Long> attempt2Samples = new HashSet<>();
        for (int i = 0; i < 64; i++) {
            long d1 = jittered.apply(1);
            long d2 = jittered.apply(2);
            long d3 = jittered.apply(3);
            assertTrue(d1 >= 7L && d1 <= 23L, "Attempt 1 jittered delay out of range [7, 23]: " + d1);
            assertTrue(d2 >= 15L && d2 <= 45L, "Attempt 2 jittered delay out of range [15, 45]: " + d2);
            assertTrue(d3 >= 30L && d3 <= 90L, "Attempt 3 jittered delay out of range [30, 90]: " + d3);
            attempt1Samples.add(d1);
            attempt2Samples.add(d2);
        }
        assertTrue(attempt1Samples.size() > 1, "Attempt 1 必须存在随机抖动而非固定线性退避");
        assertTrue(attempt2Samples.size() > 1, "Attempt 2 必须存在随机抖动而非固定线性退避");

        // 2. 验证 Micrometer TaggedRetryMetrics 绑定与真实带抖动退避重试、嵌套无放大、UoW 单层收口
        var meterRegistry = new SimpleMeterRegistry();
        try (var ctx = new AnnotationConfigApplicationContext()) {
            ctx.registerBean(MeterRegistry.class, () -> meterRegistry);
            ctx.register(MarketAspectConfig.class, AspectTestConfig.class);
            ctx.refresh();

            var service = ctx.getBean(ProbeService.class);
            RuntimeException deadlock = new IllegalStateException(
                    "MySQL deadlock", new SQLException("Deadlock found", "40001", 1213));

            // 2a. 默认预注册策略 deadlock-retry-3-15ms 在容器启动后即已绑定到 Micrometer
            FunctionCounter defaultSuccessCounter = meterRegistry.find("resilience4j.retry.calls")
                    .tag("name", RetryOnDeadlockAdvisor.retryName(3, 15L))
                    .tag("kind", "successful_with_retry")
                    .functionCounter();
            assertTrue(defaultSuccessCounter != null, "默认死锁重试策略指标应在启动时即注册到 MeterRegistry");

            // 2b. 带真实指数随机抖动退避的重试（backoffMs=10ms）成功并记录 Micrometer 指标
            assertEquals("jittered-attempt-2", service.failWithJitteredBackoffThenSucceed(1, deadlock));
            FunctionCounter jitteredSuccessWithRetry = meterRegistry.find("resilience4j.retry.calls")
                    .tag("name", RetryOnDeadlockAdvisor.retryName(3, 10L))
                    .tag("kind", "successful_with_retry")
                    .functionCounter();
            assertTrue(jitteredSuccessWithRetry != null && jitteredSuccessWithRetry.count() == 1.0,
                    "successful_with_retry 计数必须为 1");

            // 2c. 嵌套 @RetryOnDeadlock -> @RetryOnDeadlock 绝不双层放大（3 次而非 3x3=9 次）
            service.reset();
            assertThrows(IllegalStateException.class, () -> service.nestedOuterRetryCallsInnerRetry(service, deadlock));
            assertEquals(3, service.attemptCount(), "嵌套 @RetryOnDeadlock 绝不可放大为 9 次");
            assertFalse(MyBatisRelationalUnitOfWork.isExternalDeadlockRetryActive(), "退出后作用域必须清理干净");

            // 2d. @RetryOnDeadlock 外层切面 + 真实 MyBatisRelationalUnitOfWork.transact 彻底单层收口（绝无双层放大）
            MyBatisRelationalUnitOfWork uow = newStubUnitOfWork();
            AtomicInteger exhaustedWorkCalls = new AtomicInteger();
            DatabaseRetryableConflict exhausted = assertThrows(
                    DatabaseRetryableConflict.class,
                    () -> service.transactWithDeadlock(uow, 10, exhaustedWorkCalls));
            assertEquals(3, exhaustedWorkCalls.get(), "@RetryOnDeadlock(3) + UoW.transact 总执行次数必须严格为 3（绝非 3x3=9）");
            assertEquals(1, exhausted.attempts(), "外层切面接管时 UoW 单次尝试仅执行 1 次");
            assertFalse(MyBatisRelationalUnitOfWork.isExternalDeadlockRetryActive());

            // 2e. @RetryOnDeadlock(maxAttempts=5) + UoW.transact：由外层单层 Resilience4j Retry 统一跑满 5 次并成功
            AtomicInteger fiveAttemptCalls = new AtomicInteger();
            assertEquals("uow-five-ok-5", service.transactWithFiveAttempts(uow, 4, fiveAttemptCalls));
            assertEquals(5, fiveAttemptCalls.get(), "外层 @RetryOnDeadlock(5) 应单层驱动 UoW 精确重试至第 5 次成功");
            assertFalse(MyBatisRelationalUnitOfWork.isExternalDeadlockRetryActive());

            FunctionCounter uowFailedWithRetry = meterRegistry.find("resilience4j.retry.calls")
                    .tag("name", RetryOnDeadlockAdvisor.retryName(3, 0L))
                    .tag("kind", "failed_with_retry")
                    .functionCounter();
            assertTrue(uowFailedWithRetry != null && uowFailedWithRetry.count() >= 2.0,
                    "耗尽重试后 Micrometer failed_with_retry 必须准确递增");
        }
    }

    private static MyBatisRelationalUnitOfWork newStubUnitOfWork() {
        String aesKeyHex = "101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f";
        String hmacKeyHex = "aa55aa55aa55aa55aa55aa55aa55aa5500112233445566778899aabbccddeeff";
        FieldCipher cipher = FieldCipher.fromKeyringSpec("k1:" + aesKeyHex, "k1");
        BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(hmacKeyHex), cipher);
        DataSource dataSource = (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (proxy, method, args) -> {
                    if (method.getDeclaringClass() == Object.class) {
                        return switch (method.getName()) {
                            case "equals" -> proxy == args[0];
                            case "hashCode" -> System.identityHashCode(proxy);
                            case "toString" -> "DeclarativeAspectStubDataSource";
                            default -> throw new UnsupportedOperationException(method.getName());
                        };
                    }
                    if ("getConnection".equals(method.getName())) {
                        return newStubConnection();
                    }
                    throw new UnsupportedOperationException("DataSource." + method.getName());
                });
        return new MyBatisRelationalUnitOfWork(
                dataSource, new FieldCryptoSupport(cipher, hasher), cipher, true, Clock.systemUTC(), null);
    }

    private static Connection newStubConnection() {
        boolean[] autoCommit = {true};
        boolean[] readOnly = {false};
        int[] isolation = {Connection.TRANSACTION_REPEATABLE_READ};
        return (Connection) Proxy.newProxyInstance(
                Connection.class.getClassLoader(),
                new Class<?>[]{Connection.class},
                (proxy, method, args) -> {
                    if (method.getDeclaringClass() == Object.class) {
                        return switch (method.getName()) {
                            case "equals" -> proxy == args[0];
                            case "hashCode" -> System.identityHashCode(proxy);
                            case "toString" -> "DeclarativeAspectStubConnection";
                            default -> throw new UnsupportedOperationException(method.getName());
                        };
                    }
                    return switch (method.getName()) {
                        case "getAutoCommit" -> autoCommit[0];
                        case "setAutoCommit" -> {
                            autoCommit[0] = (Boolean) args[0];
                            yield null;
                        }
                        case "isReadOnly" -> readOnly[0];
                        case "setReadOnly" -> {
                            readOnly[0] = (Boolean) args[0];
                            yield null;
                        }
                        case "getTransactionIsolation" -> isolation[0];
                        case "setTransactionIsolation" -> {
                            isolation[0] = (Integer) args[0];
                            yield null;
                        }
                        case "commit", "rollback", "close" -> null;
                        case "isClosed" -> false;
                        default -> throw new UnsupportedOperationException("Connection." + method.getName());
                    };
                });
    }
}
