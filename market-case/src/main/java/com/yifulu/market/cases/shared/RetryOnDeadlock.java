package com.yifulu.market.cases.shared;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * 声明式数据库死锁重试注解（纯 JDK 元数据，由应用装配层 Spring AOP 切面在 {@code @Transactional} 外层执行）。
 *
 * <p>捕获 MySQL 死锁或可重试冲突（SQLState {@code 40001}、MySQL errorCode {@code 1213}
 * 或 {@link com.yifulu.market.types.DatabaseRetryableConflict}；MySQL 锁等待超时 {@code 1205} 快速失败不做同步重试），
 * 在事务完全回滚后退避重试并新开独立事务。
 */
@Target({ElementType.METHOD, ElementType.TYPE})
@Retention(RetentionPolicy.RUNTIME)
@Documented
public @interface RetryOnDeadlock {
    /** 最大尝试次数（含首次执行，默认 3 次）。 */
    int maxAttempts() default 3;

    /** 基础退避毫秒数（第 k 次失败后等待 {@code backoffMs * k} 毫秒，默认 15ms）。 */
    long backoffMs() default 15L;
}
