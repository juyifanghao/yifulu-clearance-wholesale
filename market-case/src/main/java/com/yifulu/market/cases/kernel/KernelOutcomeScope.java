package com.yifulu.market.cases.kernel;

import com.yifulu.market.cases.CommandExecutionOutcome;
import com.yifulu.market.cases.TxOutcome;

/**
 * 线程级写命令事务结论作用域（组件化替代 {@code CaseSupport.CommandOutcomeScope}）。
 *
 * <p>默认结论为 {@link CommandExecutionOutcome#UNKNOWN_OUTCOME}，确保任何未分类异常绝不会被误报为确定性拒绝或成功。
 */
public final class KernelOutcomeScope implements AutoCloseable {
    private static final ThreadLocal<KernelOutcomeScope> CURRENT_SCOPE = new ThreadLocal<>();

    private final KernelOutcomeScope previousScope;
    private CommandExecutionOutcome currentOutcome = CommandExecutionOutcome.UNKNOWN_OUTCOME;

    private KernelOutcomeScope(KernelOutcomeScope previousScope) {
        this.previousScope = previousScope;
    }

    /** 开启新的嵌套事务结论观测作用域。 */
    public static KernelOutcomeScope open() {
        KernelOutcomeScope nextScope = new KernelOutcomeScope(CURRENT_SCOPE.get());
        CURRENT_SCOPE.set(nextScope);
        return nextScope;
    }

    /** 向当前活跃作用域记录最终事务结论（无活跃作用域时静默忽略）。 */
    public static void recordCurrent(CommandExecutionOutcome outcome) {
        KernelOutcomeScope activeScope = CURRENT_SCOPE.get();
        if (activeScope != null && outcome != null) {
            activeScope.currentOutcome = outcome;
        }
    }

    public CommandExecutionOutcome outcome() {
        return currentOutcome;
    }

    public TxOutcome txOutcome() {
        return currentOutcome.txOutcome();
    }

    @Override
    public void close() {
        if (previousScope == null) {
            CURRENT_SCOPE.remove();
        } else {
            CURRENT_SCOPE.set(previousScope);
        }
    }
}
