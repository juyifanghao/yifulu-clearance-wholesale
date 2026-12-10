package com.yifulu.market.app.spring;

import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.types.DatabaseRetryableConflict;
import java.lang.reflect.Method;
import java.sql.SQLException;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.Set;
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
import org.springframework.dao.CannotAcquireLockException;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 原生 Spring AOP 死锁/锁等待退避重试切面：
 * <ul>
 *   <li>优先级 {@link #ORDER} 严格外置于 {@code @IdempotentCommand} 与 {@code @Transactional}，
 *       确保前一次死锁事务彻底回滚后以全新事务重试；</li>
 *   <li>仅捕获 MySQL 死锁/锁等待异常（SQLState {@code 40001}、errorCode {@code 1213}/{@code 1205}、
 *       {@link CannotAcquireLockException} 或可重试 {@link DatabaseRetryableConflict}）；</li>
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
                if (conflict.cleanupFailures() > 0 || conflict.attempts() >= maxAttempts) {
                    return false;
                }
                if (isDeadlockSql(conflict.sqlState(), conflict.vendorCode())) {
                    matchedDeadlock = true;
                }
            } else if (current instanceof SQLException sqlEx) {
                if (isDeadlockSql(sqlEx.getSQLState(), sqlEx.getErrorCode())) {
                    matchedDeadlock = true;
                }
            } else if (current instanceof CannotAcquireLockException) {
                matchedDeadlock = true;
            }
        }
        return matchedDeadlock;
    }

    private static boolean isDeadlockSql(String sqlState, int errorCode) {
        return errorCode == MYSQL_DEADLOCK_CODE
                || errorCode == MYSQL_LOCK_WAIT_TIMEOUT_CODE
                || SQL_STATE_SERIALIZATION_FAILURE.equals(sqlState);
    }

    private static final class RetryOnDeadlockInterceptor implements MethodInterceptor {
        @Override
        public Object invoke(MethodInvocation invocation) throws Throwable {
            RetryOnDeadlock annotation = resolveAnnotation(invocation);
            if (annotation == null) {
                return invocation.proceed();
            }
            int maxAttempts = Math.max(1, annotation.maxAttempts());
            long backoffMs = Math.max(0L, annotation.backoffMs());
            boolean joinedOuterTx = TransactionSynchronizationManager.isActualTransactionActive();

            for (int attempt = 1;; attempt++) {
                try {
                    if (invocation instanceof ProxyMethodInvocation proxyInvocation) {
                        return proxyInvocation.invocableClone().proceed();
                    }
                    return invocation.proceed();
                } catch (Throwable failure) {
                    if (joinedOuterTx || attempt >= maxAttempts || !isRetryableDeadlock(failure, maxAttempts)) {
                        throw failure;
                    }
                    if (backoffMs > 0L && !sleepBackoff(backoffMs * attempt)) {
                        throw failure;
                    }
                }
            }
        }

        private static RetryOnDeadlock resolveAnnotation(MethodInvocation invocation) {
            Object target = invocation.getThis();
            Class<?> targetClass = target != null
                    ? AopUtils.getTargetClass(target)
                    : invocation.getMethod().getDeclaringClass();
            Method specificMethod = AopUtils.getMostSpecificMethod(invocation.getMethod(), targetClass);
            RetryOnDeadlock onMethod = AnnotatedElementUtils.findMergedAnnotation(specificMethod,
                    RetryOnDeadlock.class);
            if (onMethod != null) {
                return onMethod;
            }
            return AnnotatedElementUtils.findMergedAnnotation(targetClass, RetryOnDeadlock.class);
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
