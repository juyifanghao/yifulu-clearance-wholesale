package com.yifulu.market.cases.shared;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * 声明式幂等命令契约元数据（纯 JDK 注解，由应用装配层 Spring AOP 切面衔接 {@code command_receipt} 幂等回执保护机制）：
 * <ul>
 *   <li>声明当前写用例入口对应的权威命令标识（与 {@link CommandId#receiptAction()} / {@link CommandId#httpName()} 对齐）；</li>
 *   <li>在 AOP 切面入口执行幂等键前置合法性校验，并绑定线程作用域上下文供 {@link CommandKernel} 校验与审计核对。</li>
 * </ul>
 */
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
@Documented
public @interface IdempotentCommand {
    /** 权威命令标识（非空，例如 {@code PlaceTradeOrder}）。 */
    String command();

    /** 幂等键在目标方法参数列表中的索引，默认为 1（匹配标准 {@code (Actor actor, String key, ...)} 签名）。 */
    int keyParamIndex() default 1;

    /** 是否在 AOP 切面入口校验幂等键非空及长度边界（默认 {@code true}）。 */
    boolean validateKey() default true;
}
