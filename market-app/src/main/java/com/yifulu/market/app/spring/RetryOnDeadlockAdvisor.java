package com.yifulu.market.app.spring;

import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.types.DatabaseRetryableConflict;
import java.lang.reflect.Method;
import java.sql.SQLException;
import java.util.Collections;
import java.util.IdentityHashMap;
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
 * 原生 Spring AOP 死锁退避重试切面：
 * <ul>
 *   <li>优先级 {@link #ORDER} 严格外置于 {@code @IdempotentCommand} 与 {@code @Transactional}，
 *       确保前一次死锁事务彻底回滚后以全新事务重试；</li>
 *   <li>仅捕获 MySQL 真死锁异常（SQLState {@code 40001}、errorCode {@code 1213}、
 *       {@link DeadlockLoserDataAccessException} 或真死锁 {@link DatabaseRetryableConflict}），
 *       对 MySQL {@code 1205}（Lock wait timeout exceeded）直接快速失败，避免 50s×3 级联阻塞连接池；</li>
 *   <li>当外层已存在活跃事务、事务清理失败或底层工作单元已耗尽同级重试次数时绝不盲目重复放大重试。</li>
 * </ul>
 */
public class RetryOnDeadlockAdvisor extends AbstractPointcutAdvisor {
    public static final int ORDER = Ordered.LOWEST_PRECEDENCE - 20;
    private static final int MYSQL_DEADLOCK_CODE = 1213;
    private static final int MYSQL_LOCK_WAIT_TIMEOUT_CODE = 1205;
    private static final String SQL_STATE_SERIALIZATION_FAILURE = "40001";

    private final Pointcut pointcut = Pointcuts.union(
            new AnnotationMatchingPointcut(null, RetryOnDeadlock.class, true),
            new AnnotationMatchingPointcut(RetryOnDeadlock.class, null, true));
    private final Advice advice = new RetryOnDeadlockInterceptor();

    public RetryOnDeadlockAdvisor() {
        setOrder(ORDER);
    }

    @Override
    public Pointcut getPointcut() {
        return pointcut;
    }

    @Override
    public Advice getAdvice() {
        return advice;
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

        private final ConcurrentHashMap<MethodKey, Optional<RetryOnDeadlock>> annotationCache = new ConcurrentHashMap<>();

        @Override
        public Object invoke(MethodInvocation invocation) throws Throwable {
            RetryOnDeadlock annotation = resolveAnnotation(invocation);
            if (annotation == null) {
                return invocation.proceed();
            }
            int maxAttempts = Math.max(1, annotation.maxAttempts());
            long backoffMs = Math.max(0L, annotation.backoffMs());
            boolean joinedOuterTx = TransactionSynchronizationManager.isActualTransactionActive();
            if (joinedOuterTx || maxAttempts <= 1) {
                return invocation.proceed();
            }

            for (int attempt = 1;; attempt++) {
                try {
                    if (invocation instanceof ProxyMethodInvocation proxyInvocation) {
                        return proxyInvocation.invocableClone().proceed();
                    }
                    return invocation.proceed();
                } catch (Throwable failure) {
                    if (attempt >= maxAttempts || !isRetryableDeadlock(failure, maxAttempts)) {
                        throw failure;
                    }
                    if (backoffMs > 0L && !sleepBackoff(backoffMs * attempt)) {
                        throw failure;
                    }
                }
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

        private static boolean sleepBackoff(long delayMs) {
            try {
                Thread.sleep(delayMs);
                return true;
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
    }
}
