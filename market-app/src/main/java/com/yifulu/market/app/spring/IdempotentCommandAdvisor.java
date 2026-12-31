package com.yifulu.market.app.spring;

import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.IdempotentCommandContext;
import com.yifulu.market.types.Checks;
import java.lang.reflect.Method;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import org.aopalliance.aop.Advice;
import org.aopalliance.intercept.MethodInterceptor;
import org.aopalliance.intercept.MethodInvocation;
import org.springframework.aop.Pointcut;
import org.springframework.aop.support.AbstractPointcutAdvisor;
import org.springframework.aop.support.AopUtils;
import org.springframework.aop.support.annotation.AnnotationMatchingPointcut;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.AnnotatedElementUtils;

/**
 * 原生 Spring AOP 声明式幂等命令切面：
 * <ul>
 *   <li>优先级 {@link #ORDER} 位于 {@link RetryOnDeadlockAdvisor} 内层、{@code @Transactional} 外层；</li>
 *   <li>前置校验 {@link IdempotentCommand#command()} 非空与幂等键边界（与 {@code CommandKernel} 一致）；</li>
 *   <li>将权威命令标识与幂等键绑定到 {@link IdempotentCommandContext}，供 {@code DefaultCommandKernel}
 *       在写入/回放 {@code command_receipt} 时执行契约一致性核验。</li>
 * </ul>
 */
public class IdempotentCommandAdvisor extends AbstractPointcutAdvisor {
    public static final int ORDER = Ordered.LOWEST_PRECEDENCE - 10;

    private final Pointcut pointcut = new AnnotationMatchingPointcut(null, IdempotentCommand.class, true);
    private final Advice advice = new IdempotentCommandInterceptor();

    public IdempotentCommandAdvisor() {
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

    private static final class IdempotentCommandInterceptor implements MethodInterceptor {
        private record MethodKey(Method method, Class<?> targetClass) {}

        private final ConcurrentHashMap<MethodKey, Optional<IdempotentCommand>> annotationCache = new ConcurrentHashMap<>();

        @Override
        public Object invoke(MethodInvocation invocation) throws Throwable {
            IdempotentCommand annotation = resolveAnnotation(invocation);
            if (annotation == null) {
                return invocation.proceed();
            }
            String command = annotation.command();
            if (command == null || command.isBlank()) {
                throw new IllegalStateException(
                        "@IdempotentCommand requires a non-blank command name on " + invocation.getMethod());
            }
            String idempotencyKey = extractIdempotencyKey(invocation.getArguments(), annotation.keyParamIndex());
            if (annotation.validateKey()) {
                idempotencyKey = Checks.text(idempotencyKey, "IDEMPOTENCY_KEY", 100);
            }
            try (var ignored = IdempotentCommandContext.open(command.strip(), idempotencyKey)) {
                return invocation.proceed();
            }
        }

        private IdempotentCommand resolveAnnotation(MethodInvocation invocation) {
            Object target = invocation.getThis();
            Class<?> targetClass = target != null
                    ? AopUtils.getTargetClass(target)
                    : invocation.getMethod().getDeclaringClass();
            MethodKey cacheKey = new MethodKey(invocation.getMethod(), targetClass);
            return annotationCache.computeIfAbsent(cacheKey, key -> {
                Method specificMethod = AopUtils.getMostSpecificMethod(key.method(), key.targetClass());
                return Optional.ofNullable(
                        AnnotatedElementUtils.findMergedAnnotation(specificMethod, IdempotentCommand.class));
            }).orElse(null);
        }

        private static String extractIdempotencyKey(Object[] args, int keyParamIndex) {
            if (args == null || keyParamIndex < 0 || keyParamIndex >= args.length) {
                return null;
            }
            Object candidate = args[keyParamIndex];
            if (candidate == null) {
                return null;
            }
            if (candidate instanceof String str) {
                return str;
            }
            throw new IllegalStateException(
                    "@IdempotentCommand keyParamIndex=" + keyParamIndex + " expected String but got "
                            + candidate.getClass().getName());
        }
    }
}
