package com.yifulu.market.app.spring;

import com.yifulu.market.cases.payment.WechatCompensationJob;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.shared.DefaultEventJournal;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.binder.jvm.ExecutorServiceMetrics;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ThreadPoolExecutor;
import org.slf4j.MDC;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.task.TaskDecorator;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

/**
 * 统一异步线程池与优雅停机配置：
 * <ul>
 *   <li>提供可复用的 SLF4J {@link MDC} 上下文透传与工作线程清理 {@link TaskDecorator}；</li>
 *   <li>托管微信订阅消息通知池（{@code wechatSubscriptionNotifyExecutor}）与微信支付/退款对账查单池
 *       （{@code wechatCompensationExecutor}），统一启用停机等待排空与 Micrometer 线程池指标监控；</li>
 *   <li>启动收口期将托管 {@link ThreadPoolTaskExecutor} 挂载至 {@link DefaultEventJournal} 与
 *       {@link WechatCompensationJob}，避免用例层自建失管线程或每轮 {@code sweep()} 反复建拆线程池。</li>
 * </ul>
 */
@Configuration(proxyBeanMethods = false)
public class MarketAsyncConfig {
    public static final String WECHAT_SUBSCRIPTION_NOTIFY_EXECUTOR_BEAN = "wechatSubscriptionNotifyExecutor";
    public static final String WECHAT_COMPENSATION_EXECUTOR_BEAN = "wechatCompensationExecutor";
    public static final int AWAIT_TERMINATION_SECONDS = 15;

    @Bean
    public TaskDecorator mdcTaskDecorator() {
        return createMdcTaskDecorator();
    }

    public static TaskDecorator createMdcTaskDecorator() {
        return runnable -> {
            Objects.requireNonNull(runnable, "runnable");
            Thread callerThread = Thread.currentThread();
            Map<String, String> rawContext = MDC.getCopyOfContextMap();
            Map<String, String> capturedContext = rawContext == null || rawContext.isEmpty()
                    ? null
                    : new LinkedHashMap<>(rawContext);
            return () -> {
                boolean sameThread = Thread.currentThread() == callerThread;
                Map<String, String> previousContext = sameThread ? MDC.getCopyOfContextMap() : null;
                try {
                    if (capturedContext == null) {
                        MDC.clear();
                    } else {
                        MDC.setContextMap(capturedContext);
                    }
                    runnable.run();
                } finally {
                    if (sameThread) {
                        if (previousContext == null || previousContext.isEmpty()) {
                            MDC.clear();
                        } else {
                            MDC.setContextMap(previousContext);
                        }
                    } else {
                        MDC.clear();
                    }
                }
            };
        };
    }

    @Bean(name = WECHAT_SUBSCRIPTION_NOTIFY_EXECUTOR_BEAN)
    public ThreadPoolTaskExecutor wechatSubscriptionNotifyExecutor(TaskDecorator mdcTaskDecorator) {
        var executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(1);
        executor.setMaxPoolSize(2);
        executor.setQueueCapacity(256);
        executor.setKeepAliveSeconds(60);
        executor.setThreadNamePrefix("wechat-subscribe-notify-");
        executor.setRejectedExecutionHandler(new ThreadPoolExecutor.AbortPolicy());
        executor.setTaskDecorator(mdcTaskDecorator);
        executor.setWaitForTasksToCompleteOnShutdown(true);
        executor.setAwaitTerminationSeconds(AWAIT_TERMINATION_SECONDS);
        return executor;
    }

    @Bean(name = WECHAT_COMPENSATION_EXECUTOR_BEAN)
    public ThreadPoolTaskExecutor wechatCompensationExecutor(TaskDecorator mdcTaskDecorator) {
        var executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(4);
        executor.setMaxPoolSize(4);
        executor.setQueueCapacity(64);
        executor.setKeepAliveSeconds(60);
        executor.setAllowCoreThreadTimeOut(true);
        executor.setThreadNamePrefix("wechat-reconcile-query-");
        executor.setRejectedExecutionHandler(new ThreadPoolExecutor.AbortPolicy());
        executor.setTaskDecorator(mdcTaskDecorator);
        executor.setWaitForTasksToCompleteOnShutdown(true);
        executor.setAwaitTerminationSeconds(AWAIT_TERMINATION_SECONDS);
        return executor;
    }

    @Bean
    public SmartInitializingSingleton marketAsyncExecutorWiring(
            @Qualifier(WECHAT_SUBSCRIPTION_NOTIFY_EXECUTOR_BEAN) ThreadPoolTaskExecutor wechatSubscriptionNotifyExecutor,
            @Qualifier(WECHAT_COMPENSATION_EXECUTOR_BEAN) ThreadPoolTaskExecutor wechatCompensationExecutor,
            ObjectProvider<DefaultEventJournal> defaultEventJournalProvider,
            ObjectProvider<WechatPaymentCases> wechatPaymentCasesProvider,
            ObjectProvider<WechatCompensationJob> wechatCompensationJobProvider,
            ObjectProvider<MeterRegistry> meterRegistryProvider) {
        return () -> {
            meterRegistryProvider.ifAvailable(registry -> {
                new ExecutorServiceMetrics(
                        wechatSubscriptionNotifyExecutor.getThreadPoolExecutor(),
                        WECHAT_SUBSCRIPTION_NOTIFY_EXECUTOR_BEAN,
                        Collections.emptyList())
                        .bindTo(registry);
                new ExecutorServiceMetrics(
                        wechatCompensationExecutor.getThreadPoolExecutor(),
                        WECHAT_COMPENSATION_EXECUTOR_BEAN,
                        Collections.emptyList())
                        .bindTo(registry);
            });
            defaultEventJournalProvider.orderedStream().forEach(
                    journal -> journal.attachAsyncExecutor(wechatSubscriptionNotifyExecutor));
            wechatPaymentCasesProvider.orderedStream().forEach(
                    wechat -> wechat.attachCompensationQueryExecutor(wechatCompensationExecutor));
            wechatCompensationJobProvider.orderedStream().forEach(
                    job -> job.attachQueryExecutor(wechatCompensationExecutor));
        };
    }
}
