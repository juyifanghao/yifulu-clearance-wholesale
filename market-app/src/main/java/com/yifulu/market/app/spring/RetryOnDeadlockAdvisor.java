package com.yifulu.market.app.spring;

import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.infrastructure.mybatis.tx.MyBatisRelationalUnitOfWork;
import com.yifulu.market.types.DatabaseRetryableConflict;
import io.github.resilience4j.core.IntervalFunction;
import io.github.resilience4j.retry.Retry;
import io.github.resilience4j.retry.RetryConfig;
import io.github.resilience4j.retry.RetryRegistry;
import java.lang.reflect.Method;
import java.sql.SQLException;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.aopalliance.aop.Advice;
import org.aopalliance.intercept.MethodInterceptor;
import org.aopalliance.intercept.MethodInvocation;
import org.springframework.aop.Pointcut;
import org.springframework.aop.ProxyMethodInvocation;
import org.springframework.aop.support.AbstractPointcutAdvisor;
import org.springframework.aop.support.AopUtils;
import org.springframework.aop.support.Pointcuts;
import org.springframework.aop.support.annotation.AnnotationMatchingPointcut;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.dao.DeadlockLoserDataAccessException;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 基于 Resilience4j {@link Retry} 的原生 Spring AOP 死锁退避重试切面：
 * <ul>
 *   <li>优先级 {@link #ORDER} 严格外置于 {@code @IdempotentCommand} 与 {@code @Transactional}，
 *       确保前一次死锁事务彻底回滚后以全新事务重试；</li>
 *   <li>使用 {@link IntervalFunction#ofExponentialRandomBackoff(long, double, double)}（倍增系数 {@code 2.0}、
 *       随机抖动因子 {@code 0.5}）打破高并发死锁同步唤醒撞锁；当 {@code backoffMs == 0} 时零延迟；</li>
 *   <li>通过 {@link MyBatisRelationalUnitOfWork#enterExternalDeadlockRetry()} 声明由外层单层切面统一接管重试，
 *       使内层 UoW 与嵌套 {@code @RetryOnDeadlock} 仅执行单次尝试，彻底消除双层重试放大；</li>
 *   <li>仅捕获 MySQL 真死锁异常（SQLState {@code 40001}、errorCode {@code 1213}、
 *       {@link DeadlockLoserDataAccessException} 或真死锁 {@link DatabaseRetryableConflict}），
 *       对 MySQL {@code 1205}（Lock wait timeout exceeded）与 {@code cleanupFailures > 0} 直接快速失败。</li>
 * </ul>
 */
public class RetryOnDeadlockAdvisor extends AbstractPointcutAdvisor {
    public static final int ORDER = Ordered.LOWEST_PRECEDENCE - 20;
    static final int DEFAULT_MAX_ATTEMPTS = 3;
    static final long DEFAULT_BACKOFF_MS = 15L;
    static final double BACKOFF_MULTIPLIER = 2.0;
    static final double BACKOFF_RANDOMIZATION_FACTOR = 0.5;

    private static final int MYSQL_DEADLOCK_CODE = 1213;
    private static final int MYSQL_LOCK_WAIT_TIMEOUT_CODE = 1205;
    private static final String SQL_STATE_SERIALIZATION_FAILURE = "40001";

    private final RetryRegistry retryRegistry;
    private final Pointcut pointcut = Pointcuts.union(
            new AnnotationMatchingPointcut(null, RetryOnDeadlock.class, true),
            new AnnotationMatchingPointcut(RetryOnDeadlock.class, null, true));
    private final Advice advice;

    public RetryOnDeadlockAdvisor() {
        this(RetryRegistry.ofDefaults());
    }

    public RetryOnDeadlockAdvisor(RetryRegistry retryRegistry) {
        this.retryRegistry = Objects.requireNonNull(retryRegistry, "retryRegistry");
        resolveRetry(this.retryRegistry, DEFAULT_MAX_ATTEMPTS, DEFAULT_BACKOFF_MS);
        this.advice = new RetryOnDeadlockInterceptor(this.retryRegistry);
        setOrder(ORDER);
    }

    public RetryRegistry retryRegistry() {
        return retryRegistry;
    }

    @Override
    public Pointcut getPointcut() {
        return pointcut;
    }

    @Override
    public Advice getAdvice() {
        return advice;
    }

    static IntervalFunction buildIntervalFunction(long backoffMs) {
        if (backoffMs <= 0L) {
            return attempt -> 0L;
        }
        return IntervalFunction.ofExponentialRandomBackoff(
                backoffMs, BACKOFF_MULTIPLIER, BACKOFF_RANDOMIZATION_FACTOR);
    }

    static String retryName(int maxAttempts, long backoffMs) {
        return "deadlock-retry-" + maxAttempts + "-" + backoffMs + "ms";
    }

    private static Retry resolveRetry(RetryRegistry registry, int maxAttempts, long backoffMs) {
        return registry.retry(retryName(maxAttempts, backoffMs), () -> RetryConfig.<Object>custom()
                .maxAttempts(maxAttempts)
                .intervalFunction(buildIntervalFunction(backoffMs))
                .retryOnException(failure -> isRetryableDeadlock(failure, maxAttempts))
                .build());
    }

    static boolean isRetryableDeadlock(Throwable failure, int maxAttempts) {
        Set<Throwable> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        boolean matchedDeadlock = false;
        for (Throwable current = failure; current != null && seen.add(current); current = current.getCause()) {
            if (current instanceof DatabaseRetryableConflict conflict) {
                if (conflict.cleanupFailures() > 0
                        || conflict.attempts() >= maxAttempts
                        || conflict.vendorCode() == MYSQL_LOCK_WAIT_TIMEOUT_CODE) {
                    return false;
                }
                if (isDeadlockSql(conflict.sqlState(), conflict.vendorCode())) {
                    matchedDeadlock = true;
                }
            } else if (current instanceof SQLException sqlEx) {
                if (sqlEx.getErrorCode() == MYSQL_LOCK_WAIT_TIMEOUT_CODE) {
                    return false;
                }
                if (isDeadlockSql(sqlEx.getSQLState(), sqlEx.getErrorCode())) {
                    matchedDeadlock = true;
                }
            } else if (current instanceof DeadlockLoserDataAccessException) {
                matchedDeadlock = true;
            }
        }
        return matchedDeadlock;
    }

    private static boolean isDeadlockSql(String sqlState, int errorCode) {
        return errorCode == MYSQL_DEADLOCK_CODE
                || SQL_STATE_SERIALIZATION_FAILURE.equals(sqlState);
    }

    private static final class RetryOnDeadlockInterceptor implements MethodInterceptor {
        private record MethodKey(Method method, Class<?> targetClass) {}

        private final RetryRegistry retryRegistry;
        private final ConcurrentHashMap<MethodKey, Optional<RetryOnDeadlock>> annotationCache = new ConcurrentHashMap<>();

        private RetryOnDeadlockInterceptor(RetryRegistry retryRegistry) {
            this.retryRegistry = retryRegistry;
        }

        @Override
        public Object invoke(MethodInvocation invocation) throws Throwable {
            RetryOnDeadlock annotation = resolveAnnotation(invocation);
            if (annotation == null) {
                return invocation.proceed();
            }
            boolean joinedOuterTx = TransactionSynchronizationManager.isActualTransactionActive();
            if (joinedOuterTx || MyBatisRelationalUnitOfWork.isExternalDeadlockRetryActive()) {
                return invocation.proceed();
            }
            int maxAttempts = Math.max(1, annotation.maxAttempts());
            long backoffMs = Math.max(0L, annotation.backoffMs());
            try (var ignored = MyBatisRelationalUnitOfWork.enterExternalDeadlockRetry()) {
                if (maxAttempts <= 1) {
                    return invocation.proceed();
                }
                Retry retry = resolveRetry(retryRegistry, maxAttempts, backoffMs);
                return retry.executeCheckedSupplier(() -> {
                    if (invocation instanceof ProxyMethodInvocation proxyInvocation) {
                        return proxyInvocation.invocableClone().proceed();
                    }
                    return invocation.proceed();
                });
            }
        }

        private RetryOnDeadlock resolveAnnotation(MethodInvocation invocation) {
            Object target = invocation.getThis();
            Class<?> targetClass = target != null
                    ? AopUtils.getTargetClass(target)
                    : invocation.getMethod().getDeclaringClass();
            MethodKey cacheKey = new MethodKey(invocation.getMethod(), targetClass);
            return annotationCache.computeIfAbsent(cacheKey, key -> {
                Method specificMethod = AopUtils.getMostSpecificMethod(key.method(), key.targetClass());
                RetryOnDeadlock onMethod = AnnotatedElementUtils.findMergedAnnotation(specificMethod,
                        RetryOnDeadlock.class);
                if (onMethod != null) {
                    return Optional.of(onMethod);
                }
                return Optional.ofNullable(
                        AnnotatedElementUtils.findMergedAnnotation(key.targetClass(), RetryOnDeadlock.class));
            }).orElse(null);
        }
    }
}
