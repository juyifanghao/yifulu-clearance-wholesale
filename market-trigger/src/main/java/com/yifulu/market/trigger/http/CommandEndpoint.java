package com.yifulu.market.trigger.http;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * 标记命令写端点（80 条 {@code /api/commands/*} 写命令及 2 条专用幂等命令端点），
 * 供响应信封切面与异常处理统一输出包含 {@code txOutcome} / {@code replayed} 的命令信封。
 */
@Documented
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
public @interface CommandEndpoint {
    /** 可选命令名称（例如 {@code order.place}），默认为空字符串。 */
    String value() default "";
}
