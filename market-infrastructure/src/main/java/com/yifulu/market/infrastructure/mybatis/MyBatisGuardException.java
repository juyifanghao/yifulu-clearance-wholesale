package com.yifulu.market.infrastructure.mybatis;

import java.util.List;

/** MyBatis 安全配置守卫或真实 MySQL EXPLAIN 补偿门禁触发失败时抛出的异常。 */
public final class MyBatisGuardException extends RuntimeException {
    private static final long serialVersionUID = 1L;
    private final List<String> violations;

    public MyBatisGuardException(String message) {
        super(message);
        this.violations = List.of(message);
    }

    public MyBatisGuardException(String message, List<String> violations) {
        super(message);
        this.violations = violations == null ? List.of(message) : List.copyOf(violations);
    }

    public MyBatisGuardException(String message, Throwable cause) {
        super(message, cause);
        this.violations = List.of(message);
    }

    public List<String> violations() {
        return violations;
    }
}
