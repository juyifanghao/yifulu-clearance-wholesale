package com.yifulu.market.app.spring;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.aftersales.AfterSalesCases;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.payment.WechatCompensationJob;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.DefaultEventJournal;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.LeaseLostException;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.operations.adapter.port.WechatSubscriptionNotifyPort;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.types.BusinessException;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.lang.reflect.Field;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Delayed;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.slf4j.MDC;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.scheduling.Trigger;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 验证 {@link MarketAsyncConfig} 的双托管线程池装配、零自建回退池、MDC 跨线程透传与清理、
 * Micrometer {@code ExecutorServiceMetrics} 指标绑定、优雅停机排空及 {@link WechatCompensationJob} 多轮复用与异常防护。
 */
class MarketAsyncConfigTest {

    @AfterEach
    void clearMdc() {
        MDC.clear();
    }

    @Configuration(proxyBeanMethods = false)
    static class TestOverrideConfig {
        @Bean
        CatalogUnitOfWork testCatalogUnitOfWork() {
            return new MemoryUnitOfWork();
        }

        @Bean
        SimpleMeterRegistry meterRegistry() {
            return new SimpleMeterRegistry();
        }

        @Bean
        @Primary
        ControllableWechatPayPort controllableWechatPayPort() {
            return new ControllableWechatPayPort();
        }

        /** 阻断 {@code @EnableScheduling} 后台定时触发器（如 {@code WechatReconcileJob}）在 T=0 与显式单测竞争租约/锁。 */
        @Bean
        TaskScheduler taskScheduler() {
            return new NoOpTaskScheduler();
        }
    }

    private static final class NoOpTaskScheduler implements TaskScheduler {
        private static final ScheduledFuture<?> NO_OP_FUTURE = new ScheduledFuture<>() {
            @Override
            public long getDelay(TimeUnit unit) {
                return 0L;
            }

            @Override
            public int compareTo(Delayed other) {
                return 0;
            }

            @Override
            public boolean cancel(boolean mayInterruptIfRunning) {
                return true;
            }

            @Override
            public boolean isCancelled() {
                return true;
            }

            @Override
            public boolean isDone() {
                return true;
            }

            @Override
            public Object get() {
                return null;
            }

            @Override
            public Object get(long timeout, TimeUnit unit) {
                return null;
            }
        };

        @Override
        public ScheduledFuture<?> schedule(Runnable task, Trigger trigger) {
            return NO_OP_FUTURE;
        }

        @Override
        public ScheduledFuture<?> schedule(Runnable task, Instant startTime) {
            return NO_OP_FUTURE;
        }

        @Override
        public ScheduledFuture<?> scheduleAtFixedRate(Runnable task, Instant startTime, Duration period) {
            return NO_OP_FUTURE;
        }

        @Override
        public ScheduledFuture<?> scheduleAtFixedRate(Runnable task, Duration period) {
            return NO_OP_FUTURE;
        }

        @Override
        public ScheduledFuture<?> scheduleWithFixedDelay(Runnable task, Instant startTime, Duration delay) {
            return NO_OP_FUTURE;
        }

        @Override
        public ScheduledFuture<?> scheduleWithFixedDelay(Runnable task, Duration delay) {
            return NO_OP_FUTURE;
        }
    }

    static final class ControllableWechatPayPort implements WechatPayPort {
        private volatile Function<String, PaymentFact> queryHandler = outTradeNo -> {
            throw new BusinessException("WECHAT_HTTP_404");
        };

        void onQuery(Function<String, PaymentFact> handler) {
            this.queryHandler = handler;
        }

        @Override
        public boolean configured(String merchantId, String payeeRef) {
            return true;
        }

        @Override
        public Prepay prepay(PayRequest request) {
            throw new UnsupportedOperationException("prepay");
        }

        @Override
        public PaymentFact query(String merchantId, String payeeRef, String outTradeNo) {
            return queryHandler.apply(outTradeNo);
        }

        @Override
        public void close(String merchantId, String payeeRef, String outTradeNo) {
            throw new UnsupportedOperationException("close");
        }

        @Override
        public RefundFact refund(RefundRequest request) {
            throw new UnsupportedOperationException("refund");
        }

        @Override
        public RefundFact queryRefund(String merchantId, String payeeRef, String outRefundNo) {
            throw new UnsupportedOperationException("queryRefund");
        }

        @Override
        public Notification notification(String accountKey, Map<String, String> headers, String rawBody) {
            throw new UnsupportedOperationException("notification");
        }
    }

    @Test
    void springWiresManagedExecutorsWithoutSpawningOwnedFallbackPoolsAndBindsMicrometerMetrics(
            @TempDir Path tempDir) throws Exception {
        try (var ctx = bootAsyncContext(tempDir)) {
            ThreadPoolTaskExecutor notifyExecutor = ctx.getBean(
                    MarketAsyncConfig.WECHAT_SUBSCRIPTION_NOTIFY_EXECUTOR_BEAN,
                    ThreadPoolTaskExecutor.class);
            ThreadPoolTaskExecutor compensationExecutor = ctx.getBean(
                    MarketAsyncConfig.WECHAT_COMPENSATION_EXECUTOR_BEAN,
                    ThreadPoolTaskExecutor.class);
            DefaultEventJournal journal = assertInstanceOf(
                    DefaultEventJournal.class, ctx.getBean(EventJournal.class));
            WechatPaymentCases wechatPaymentCases = ctx.getBean(WechatPaymentCases.class);
            WechatCompensationJob compensationJob = wechatPaymentCases.compensationJob();
            assertNotNull(compensationJob);

            // 1) 参数校验：核心/最大线程数、有界队列容量、超时回收、线程名前缀、AbortPolicy
            ThreadPoolExecutor rawNotify = notifyExecutor.getThreadPoolExecutor();
            assertEquals(1, rawNotify.getCorePoolSize());
            assertEquals(2, rawNotify.getMaximumPoolSize());
            assertEquals(256, rawNotify.getQueue().remainingCapacity());
            assertEquals(60L, rawNotify.getKeepAliveTime(TimeUnit.SECONDS));
            assertEquals("wechat-subscribe-notify-", notifyExecutor.getThreadNamePrefix());
            assertInstanceOf(ThreadPoolExecutor.AbortPolicy.class, rawNotify.getRejectedExecutionHandler());

            ThreadPoolExecutor rawComp = compensationExecutor.getThreadPoolExecutor();
            assertEquals(4, rawComp.getCorePoolSize());
            assertEquals(4, rawComp.getMaximumPoolSize());
            assertEquals(64, rawComp.getQueue().remainingCapacity());
            assertEquals(60L, rawComp.getKeepAliveTime(TimeUnit.SECONDS));
            assertTrue(rawComp.allowsCoreThreadTimeOut());
            assertEquals("wechat-reconcile-query-", compensationExecutor.getThreadNamePrefix());
            assertInstanceOf(ThreadPoolExecutor.AbortPolicy.class, rawComp.getRejectedExecutionHandler());

            // 2) 自动挂载校验 & 零自建 ownedAsyncExecutor 校验
            assertSame(notifyExecutor, journal.attachedAsyncExecutor());
            assertFalse(journal.hasOwnedAsyncExecutor());
            assertNull(readPrivateField(journal, "ownedAsyncExecutor"));

            assertSame(compensationExecutor, compensationJob.attachedQueryExecutor());
            assertFalse(compensationJob.hasOwnedAsyncExecutor());
            assertNull(readPrivateField(compensationJob, "ownedAsyncExecutor"));

            // 3) Micrometer ExecutorServiceMetrics 指标绑定验证
            MeterRegistry registry = ctx.getBean(MeterRegistry.class);
            for (String poolName : List.of(
                    MarketAsyncConfig.WECHAT_SUBSCRIPTION_NOTIFY_EXECUTOR_BEAN,
                    MarketAsyncConfig.WECHAT_COMPENSATION_EXECUTOR_BEAN)) {
                Gauge coreGauge = registry.find("executor.pool.core").tag("name", poolName).gauge();
                Gauge maxGauge = registry.find("executor.pool.max").tag("name", poolName).gauge();
                Gauge remainingGauge = registry.find("executor.queue.remaining").tag("name", poolName).gauge();
                assertNotNull(coreGauge, "Missing executor.pool.core gauge for " + poolName);
                assertNotNull(maxGauge, "Missing executor.pool.max gauge for " + poolName);
                assertNotNull(remainingGauge, "Missing executor.queue.remaining gauge for " + poolName);
                assertNull(
                        registry.find("executor").tag("name", poolName).timer(),
                        "Must not register zombie zero-count execution timer for " + poolName);
                assertNull(
                        registry.find("executor.idle").tag("name", poolName).timer(),
                        "Must not register zombie zero-count idle timer for " + poolName);
            }
            assertEquals(
                    1.0,
                    registry.find("executor.pool.core")
                            .tag("name", MarketAsyncConfig.WECHAT_SUBSCRIPTION_NOTIFY_EXECUTOR_BEAN)
                            .gauge()
                            .value());
            assertEquals(
                    256.0,
                    registry.find("executor.queue.remaining")
                            .tag("name", MarketAsyncConfig.WECHAT_SUBSCRIPTION_NOTIFY_EXECUTOR_BEAN)
                            .gauge()
                            .value());
            assertEquals(
                    4.0,
                    registry.find("executor.pool.core")
                            .tag("name", MarketAsyncConfig.WECHAT_COMPENSATION_EXECUTOR_BEAN)
                            .gauge()
                            .value());
            assertEquals(
                    64.0,
                    registry.find("executor.queue.remaining")
                            .tag("name", MarketAsyncConfig.WECHAT_COMPENSATION_EXECUTOR_BEAN)
                            .gauge()
                            .value());

            var metricLatch = new CountDownLatch(1);
            notifyExecutor.execute(metricLatch::countDown);
            assertTrue(metricLatch.await(5, TimeUnit.SECONDS));
            awaitCondition(() -> registry.find("executor.completed")
                    .tag("name", MarketAsyncConfig.WECHAT_SUBSCRIPTION_NOTIFY_EXECUTOR_BEAN)
                    .functionCounter()
                    .count() >= 1.0);
        }
    }

    @Test
    void mdcContextPropagatesAcrossManagedAsyncThreadsAndCleansUpWithoutLeakingToReusedThreads(
            @TempDir Path tempDir) throws Exception {
        try (var ctx = bootAsyncContext(tempDir)) {
            ThreadPoolTaskExecutor notifyExecutor = ctx.getBean(
                    MarketAsyncConfig.WECHAT_SUBSCRIPTION_NOTIFY_EXECUTOR_BEAN,
                    ThreadPoolTaskExecutor.class);
            DefaultEventJournal journal = assertInstanceOf(
                    DefaultEventJournal.class, ctx.getBean(EventJournal.class));
            CatalogUnitOfWork uow = ctx.getBean(CatalogUnitOfWork.class);

            var observedMdc = new AtomicReference<Map<String, String>>();
            var observedThreadName = new AtomicReference<String>();
            var firstLatch = new CountDownLatch(1);

            journal.attachWechatSubscriptionNotifier((userId, eventCode, targetType, targetId, summary) -> {
                observedThreadName.set(Thread.currentThread().getName());
                observedMdc.set(MDC.getCopyOfContextMap());
                // 故意在工作线程内写入脏 MDC 键，验证装饰器 finally 彻底清空
                MDC.put("dirtyWorkerKey", "should-never-leak");
                firstLatch.countDown();
                return new WechatSubscriptionNotifyPort.DeliveryResult(
                        true, "DELIVERED", eventCode, "tmpl_1");
            });

            MDC.put("traceId", "req-trace-9981");
            MDC.put("actorId", "buyer_mdc_1");
            TransactionSynchronizationManager.initSynchronization();
            try {
                uow.transact(tx -> {
                    journal.emit(
                            tx,
                            new Actor("seller_1"),
                            "QUOTATION_ISSUED",
                            "buyer_mdc_1",
                            "",
                            "Quotation",
                            "quo_mdc_1");
                    return null;
                });
                for (TransactionSynchronization sync : TransactionSynchronizationManager.getSynchronizations()) {
                    sync.afterCommit();
                }
            } finally {
                TransactionSynchronizationManager.clearSynchronization();
                MDC.clear();
            }

            assertTrue(firstLatch.await(5, TimeUnit.SECONDS));
            assertTrue(
                    observedThreadName.get().startsWith("wechat-subscribe-notify-"),
                    "Unexpected worker thread name: " + observedThreadName.get());
            assertNotNull(observedMdc.get());
            assertEquals("req-trace-9981", observedMdc.get().get("traceId"));
            assertEquals("buyer_mdc_1", observedMdc.get().get("actorId"));

            // 提交第二个无 MDC 上下文的任务到同一个 core=1 核心工作线程，验证零残留污染
            var secondMdc = new AtomicReference<Map<String, String>>();
            var secondThreadName = new AtomicReference<String>();
            var secondLatch = new CountDownLatch(1);
            notifyExecutor.execute(() -> {
                secondThreadName.set(Thread.currentThread().getName());
                secondMdc.set(MDC.getCopyOfContextMap());
                secondLatch.countDown();
            });
            assertTrue(secondLatch.await(5, TimeUnit.SECONDS));
            assertEquals(observedThreadName.get(), secondThreadName.get(), "Core=1 thread must be reused");
            assertTrue(
                    secondMdc.get() == null || secondMdc.get().isEmpty(),
                    "Reused worker thread leaked previous MDC context: " + secondMdc.get());
            assertFalse(journal.hasOwnedAsyncExecutor());
        }
    }

    @Test
    void managedExecutorsWaitForQueuedAndInFlightTasksToCompleteOnContextShutdown(
            @TempDir Path tempDir) throws Exception {
        var ctx = bootAsyncContext(tempDir);
        ThreadPoolTaskExecutor notifyExecutor = ctx.getBean(
                MarketAsyncConfig.WECHAT_SUBSCRIPTION_NOTIFY_EXECUTOR_BEAN,
                ThreadPoolTaskExecutor.class);

        Field waitField = findField(notifyExecutor.getClass(), "waitForTasksToCompleteOnShutdown");
        assertEquals(Boolean.TRUE, waitField.get(notifyExecutor));

        int totalTasks = 6;
        var completedOrder = new CopyOnWriteArrayList<Integer>();
        var firstTaskStarted = new CountDownLatch(1);

        // 第 1 个任务占住 core=1 工作线程 150ms，其余 5 个任务进入有界队列等待
        notifyExecutor.execute(() -> {
            firstTaskStarted.countDown();
            sleepUninterruptibly(150);
            completedOrder.add(0);
        });
        for (int i = 1; i < totalTasks; i++) {
            final int taskIndex = i;
            notifyExecutor.execute(() -> completedOrder.add(taskIndex));
        }

        assertTrue(firstTaskStarted.await(5, TimeUnit.SECONDS));
        assertTrue(notifyExecutor.getThreadPoolExecutor().getQueue().size() >= 4);

        // 关闭 Spring 容器：优雅停机必须等待正在执行的任务及队列内全部排队任务执行完毕
        ctx.close();

        assertEquals(totalTasks, completedOrder.size(), "Graceful shutdown must drain all queued tasks");
        assertTrue(notifyExecutor.getThreadPoolExecutor().isTerminated());
    }

    @Test
    void standaloneLazyFallbackPoolsDeferCreationUntilNeededAndDrainGracefullyOnClose(
            @TempDir Path tempDir) throws Exception {
        try (var ctx = bootAsyncContext(tempDir)) {
            CaseRuntime runtime = ctx.getBean(CaseRuntime.class);

            var standaloneJournal = new DefaultEventJournal(runtime);
            assertFalse(standaloneJournal.hasOwnedAsyncExecutor(), "Constructor must not eagerly create pool");

            var started = new CountDownLatch(1);
            var completed = new AtomicInteger();
            standaloneJournal.attachWechatSubscriptionNotifier((userId, eventCode, targetType, targetId, summary) -> {
                started.countDown();
                sleepUninterruptibly(120);
                completed.incrementAndGet();
                return new WechatSubscriptionNotifyPort.DeliveryResult(
                        true, "DELIVERED", eventCode, "tmpl_fallback");
            });

            for (int i = 0; i < 3; i++) {
                final int idx = i;
                TransactionSynchronizationManager.initSynchronization();
                try {
                    runtime.uow().transact(tx -> {
                        standaloneJournal.emit(
                                tx,
                                new Actor("seller_fb"),
                                "QUOTATION_ISSUED",
                                "buyer_fb_" + idx,
                                "",
                                "Quotation",
                                "quo_fb_" + idx);
                        return null;
                    });
                    for (TransactionSynchronization sync : TransactionSynchronizationManager.getSynchronizations()) {
                        sync.afterCommit();
                    }
                } finally {
                    TransactionSynchronizationManager.clearSynchronization();
                }
            }

            assertTrue(started.await(5, TimeUnit.SECONDS));
            assertTrue(standaloneJournal.hasOwnedAsyncExecutor(), "Fallback pool must initialize lazily on async emit");

            // close() 必须优雅等待队列中已提交事务的通知投递完成，而非 shutdownNow() 丢弃
            standaloneJournal.close();
            assertEquals(3, completed.get(), "DefaultEventJournal.close() must not drop queued notifications");
            ExecutorService closedJournalPool = assertInstanceOf(
                    ExecutorService.class, readPrivateField(standaloneJournal, "ownedAsyncExecutor"));
            assertTrue(closedJournalPool.isTerminated());

            // close() 后再次触发异步事件，绝不能重建新的 ownedAsyncExecutor 泄漏线程
            TransactionSynchronizationManager.initSynchronization();
            try {
                runtime.uow().transact(tx -> {
                    standaloneJournal.emit(
                            tx,
                            new Actor("seller_fb"),
                            "QUOTATION_ISSUED",
                            "buyer_after_close",
                            "",
                            "Quotation",
                            "quo_after_close");
                    return null;
                });
                for (TransactionSynchronization sync : TransactionSynchronizationManager.getSynchronizations()) {
                    sync.afterCommit();
                }
            } finally {
                TransactionSynchronizationManager.clearSynchronization();
            }
            assertSame(
                    closedJournalPool,
                    readPrivateField(standaloneJournal, "ownedAsyncExecutor"),
                    "DefaultEventJournal must never recreate ownedAsyncExecutor after close()");
            assertEquals(3, completed.get(), "Closed journal must discard post-close async notifications");

            // 未曾创建回退池的 DefaultEventJournal 在 close() 后触发事件同样保持零回退池
            var freshClosedJournal = new DefaultEventJournal(runtime);
            freshClosedJournal.attachWechatSubscriptionNotifier((userId, eventCode, targetType, targetId,
                    summary) -> new WechatSubscriptionNotifyPort.DeliveryResult(true, "DELIVERED", eventCode,
                            "tmpl_fb"));
            freshClosedJournal.close();
            TransactionSynchronizationManager.initSynchronization();
            try {
                runtime.uow().transact(tx -> {
                    freshClosedJournal.emit(
                            tx,
                            new Actor("seller_fb"),
                            "QUOTATION_ISSUED",
                            "buyer_fresh_closed",
                            "",
                            "Quotation",
                            "quo_fresh_closed");
                    return null;
                });
                for (TransactionSynchronization sync : TransactionSynchronizationManager.getSynchronizations()) {
                    sync.afterCommit();
                }
            } finally {
                TransactionSynchronizationManager.clearSynchronization();
            }
            assertFalse(
                    freshClosedJournal.hasOwnedAsyncExecutor(),
                    "Closed fresh DefaultEventJournal must never spawn ownedAsyncExecutor");

            // 验证独立 WechatPaymentCases / WechatCompensationJob 惰性创建回退池、close() 转发关闭且绝不死灰复燃
            Instant prepayAt = Instant.parse("2026-06-15T09:00:00Z");
            runtime.uow().transact(tx -> {
                for (int i = 1; i <= 3; i++) {
                    String ordId = "ord_fb_comp_" + i;
                    tx.save(
                            new PaymentOrder(
                                    "pay_" + ordId,
                                    0,
                                    "buyer_1",
                                    "mer_1",
                                    ordId,
                                    PaymentChannel.WECHAT.name(),
                                    "payee_1",
                                    10_000L,
                                    PaymentOrderState.PENDING.name(),
                                    null,
                                    null,
                                    0L,
                                    null,
                                    null,
                                    prepayAt,
                                    "openid_1"),
                            -1);
                }
                return null;
            });

            var standaloneWechatCases = new WechatPaymentCases(
                    ctx.getBean(CommandKernel.class),
                    ctx.getBean(ActorAuthorization.class),
                    standaloneJournal,
                    runtime,
                    ctx.getBean(PaymentCases.class),
                    ctx.getBean(AfterSalesCases.class),
                    ctx.getBean(ControllableWechatPayPort.class));
            WechatCompensationJob standaloneCompJob = standaloneWechatCases.compensationJob();
            assertFalse(standaloneCompJob.hasOwnedAsyncExecutor());

            Map<String, Integer> firstSweep = standaloneWechatCases.sweep();
            assertEquals(3, firstSweep.get("checked"));
            assertTrue(standaloneCompJob.hasOwnedAsyncExecutor());
            ExecutorService closedCompPool = assertInstanceOf(
                    ExecutorService.class, readPrivateField(standaloneCompJob, "ownedAsyncExecutor"));

            // WechatPaymentCases.close() 必须转发关闭 WechatCompensationJob 的自建回退池，且后续 sweep() 绝不重建回退池
            standaloneWechatCases.close();
            assertTrue(closedCompPool.isShutdown());
            Map<String, Integer> postCloseSweep = standaloneWechatCases.sweep();
            assertEquals(3, postCloseSweep.get("checked"));
            assertSame(
                    closedCompPool,
                    readPrivateField(standaloneCompJob, "ownedAsyncExecutor"),
                    "WechatCompensationJob must never recreate ownedAsyncExecutor after close()");

            // 未曾创建回退池的 WechatCompensationJob 在 close() 后执行 sweep() 同样不得新建回退池
            var freshClosedWechatCases = new WechatPaymentCases(
                    ctx.getBean(CommandKernel.class),
                    ctx.getBean(ActorAuthorization.class),
                    standaloneJournal,
                    runtime,
                    ctx.getBean(PaymentCases.class),
                    ctx.getBean(AfterSalesCases.class),
                    ctx.getBean(ControllableWechatPayPort.class));
            freshClosedWechatCases.close();
            assertEquals(3, freshClosedWechatCases.sweep().get("checked"));
            assertFalse(
                    freshClosedWechatCases.compensationJob().hasOwnedAsyncExecutor(),
                    "Closed fresh WechatCompensationJob must never spawn ownedAsyncExecutor");
        }
    }

    @Test
    void wechatCompensationJobReusesSharedPoolAcrossMultipleSweepsHandlesRejectionAndCancelsFalseOnLeaseLoss(
            @TempDir Path tempDir) throws Exception {
        try (var ctx = bootAsyncContext(tempDir)) {
            CatalogUnitOfWork uow = ctx.getBean(CatalogUnitOfWork.class);
            ControllableWechatPayPort payPort = ctx.getBean(ControllableWechatPayPort.class);
            WechatPaymentCases wechatCases = ctx.getBean(WechatPaymentCases.class);
            WechatCompensationJob compensationJob = wechatCases.compensationJob();
            ThreadPoolTaskExecutor compensationExecutor = ctx.getBean(
                    MarketAsyncConfig.WECHAT_COMPENSATION_EXECUTOR_BEAN,
                    ThreadPoolTaskExecutor.class);

            Instant prepayAt = Instant.parse("2026-06-15T09:00:00Z");
            uow.transact(tx -> {
                for (int i = 1; i <= 10; i++) {
                    String ordId = String.format(Locale.ROOT, "ord_async_comp_%02d", i);
                    tx.save(
                            new PaymentOrder(
                                    "pay_" + ordId,
                                    0,
                                    "buyer_1",
                                    "mer_1",
                                    ordId,
                                    PaymentChannel.WECHAT.name(),
                                    "payee_1",
                                    10_000L,
                                    PaymentOrderState.PENDING.name(),
                                    null,
                                    null,
                                    0L,
                                    null,
                                    null,
                                    prepayAt,
                                    "openid_1"),
                            -1);
                }
                return null;
            });

            Set<String> workerThreads = ConcurrentHashMap.newKeySet();
            var propagatedTraceIds = ConcurrentHashMap.newKeySet();
            payPort.onQuery(outTradeNo -> {
                workerThreads.add(Thread.currentThread().getName());
                String trace = MDC.get("sweepRound");
                if (trace != null) {
                    propagatedTraceIds.add(trace);
                }
                throw new BusinessException("WECHAT_HTTP_404");
            });

            // 1) 连续执行 3 轮 sweep()：全程复用同一个共享 wechatCompensationExecutor，绝不关闭它，也绝不自建回退池
            for (int round = 1; round <= 3; round++) {
                MDC.put("sweepRound", "round-" + round);
                try {
                    Map<String, Integer> result = compensationJob.sweep();
                    assertEquals(10, result.get("checked"));
                    assertEquals(0, result.get("failures"));
                } finally {
                    MDC.clear();
                }
                assertFalse(compensationExecutor.getThreadPoolExecutor().isShutdown());
                assertFalse(compensationJob.hasOwnedAsyncExecutor());
            }
            assertFalse(workerThreads.isEmpty());
            assertTrue(
                    workerThreads.stream().allMatch(name -> name.startsWith("wechat-reconcile-query-")),
                    "All queries must run on shared wechatCompensationExecutor threads: " + workerThreads);
            assertEquals(Set.of("round-1", "round-2", "round-3"), propagatedTraceIds);

            // 2) RejectedExecutionException 安全降级：当有界队列满拒绝提交时，自动降级为当前线程顺序执行且零失败
            var rejectionAttempts = new AtomicInteger();
            compensationJob.attachQueryExecutor(command -> {
                if (rejectionAttempts.incrementAndGet() % 2 == 1) {
                    throw new RejectedExecutionException("simulated bounded queue saturation");
                }
                compensationExecutor.execute(command);
            });
            Map<String, Integer> degradedResult = compensationJob.sweep();
            assertEquals(10, degradedResult.get("checked"), "Rejected queries must degrade safely without loss");
            assertEquals(0, degradedResult.get("failures"));
            assertTrue(rejectionAttempts.get() >= 10);

            // 恢复托管执行器，验证 LeaseLostException 快速止损：停止后续调度、cancel(false) 不中断工作线程、不摧毁共享池
            compensationJob.attachQueryExecutor(compensationExecutor);
            var queryInvocations = new AtomicInteger();
            var interruptedOnCancel = new AtomicBoolean(false);
            String firstOutTradeNo = ctx.getBean(CaseRuntime.class)
                    .security()
                    .hash("pay_ord_async_comp_01")
                    .substring(0, 32);
            payPort.onQuery(outTradeNo -> {
                queryInvocations.incrementAndGet();
                if (firstOutTradeNo.equals(outTradeNo)) {
                    throw new LeaseLostException(WechatCompensationJob.LEASE_WECHAT_SWEEP, "stolen-holder");
                }
                try {
                    Thread.sleep(60);
                } catch (InterruptedException interrupted) {
                    interruptedOnCancel.set(true);
                    Thread.currentThread().interrupt();
                }
                throw new BusinessException("WECHAT_HTTP_404");
            });

            Map<String, Integer> leaseLostResult = compensationJob.sweep();
            assertEquals(0, leaseLostResult.get("checked"));
            assertEquals(0, leaseLostResult.get("failures"));
            assertTrue(
                    queryInvocations.get() <= 4,
                    "LeaseLostException must stop scheduling remaining batch items beyond 4-slot window, got: "
                            + queryInvocations.get());
            assertFalse(interruptedOnCancel.get(), "cancel(false) must not interrupt shared pool threads");
            assertFalse(
                    compensationExecutor.getThreadPoolExecutor().isShutdown(),
                    "LeaseLostException must never shutdown shared ThreadPoolTaskExecutor");

            // 4) awaitQueryFuture 可中断验证：调用线程中断时立即唤醒中止本轮 sweep、保留中断标志且不关闭共享池
            var queryStarted = new CountDownLatch(1);
            var releaseBlockedWorkers = new CountDownLatch(1);
            payPort.onQuery(outTradeNo -> {
                queryStarted.countDown();
                try {
                    releaseBlockedWorkers.await(5, TimeUnit.SECONDS);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }
                throw new BusinessException("WECHAT_HTTP_404");
            });
            var wasInterrupted = new AtomicBoolean(false);
            Thread sweepCaller = new Thread(() -> {
                compensationJob.sweep();
                wasInterrupted.set(Thread.currentThread().isInterrupted());
            }, "test-sweep-interrupt-caller");
            sweepCaller.start();
            try {
                assertTrue(queryStarted.await(5, TimeUnit.SECONDS));
                sweepCaller.interrupt();
                sweepCaller.join(3_000);
                assertFalse(sweepCaller.isAlive(), "Interrupted sweep caller must return promptly from future.get()");
                assertTrue(wasInterrupted.get(), "Sweep caller interrupt flag must be preserved");
                assertFalse(compensationExecutor.getThreadPoolExecutor().isShutdown());
            } finally {
                releaseBlockedWorkers.countDown();
            }
        }
    }

    private static AnnotationConfigApplicationContext bootAsyncContext(Path tempDir) {
        MockEnvironment env = new MockEnvironment()
                .withProperty("LIVE_MODE", "false")
                .withProperty("STORE_BACKEND", "mysql-v2")
                .withProperty("DATA_DIR", tempDir.toString())
                .withProperty("DISK_MIN_FREE_BYTES", "0")
                .withProperty("PICKUP_SECRET", "market-async-config-test-secret-0123456789abcdef")
                .withProperty("BOOTSTRAP_ADMIN_LOGIN", "")
                .withProperty("TEST_PAYMENTS_ENABLED", "true")
                .withProperty("WECHAT_PAY_ENABLED", "false")
                .withProperty("WECHAT_PAY_SIMULATOR_ENABLED", "false")
                .withProperty("market.jobs.delay", "3600000");

        var ctx = new AnnotationConfigApplicationContext();
        ctx.setEnvironment(env);
        ctx.register(
                MarketConfiguration.class,
                MarketAsyncConfig.class,
                MarketPersistenceConfig.class,
                MarketExternalPortsConfig.class,
                TestOverrideConfig.class);
        try {
            ctx.refresh();
            return ctx;
        } catch (RuntimeException ex) {
            ctx.close();
            throw ex;
        }
    }

    private static Object readPrivateField(Object target, String fieldName) throws Exception {
        Field field = findField(target.getClass(), fieldName);
        return field.get(target);
    }

    private static Field findField(Class<?> type, String fieldName) throws NoSuchFieldException {
        Class<?> current = type;
        while (current != null) {
            try {
                Field field = current.getDeclaredField(fieldName);
                field.setAccessible(true);
                return field;
            } catch (NoSuchFieldException ignored) {
                current = current.getSuperclass();
            }
        }
        throw new NoSuchFieldException(fieldName);
    }

    private static void sleepUninterruptibly(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
    }

    private static void awaitCondition(BooleanSupplierCondition condition) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline) {
            if (condition.check()) {
                return;
            }
            Thread.sleep(15);
        }
        assertTrue(condition.check(), "Condition did not become true within 5 seconds");
    }

    @FunctionalInterface
    private interface BooleanSupplierCondition {
        boolean check();
    }
}
