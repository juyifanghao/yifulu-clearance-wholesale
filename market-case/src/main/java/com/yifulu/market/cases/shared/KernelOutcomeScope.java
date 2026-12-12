package com.yifulu.market.cases.shared;

/**
 * 线程级写命令事务结论作用域（默认结论为 {@link CommandExecutionOutcome#UNKNOWN_OUTCOME}）。
 *
 * <p>确保任何未分类异常绝不会被误报为确定性拒绝或成功。
 */
public final class KernelOutcomeScope implements AutoCloseable {
    private static final ThreadLocal<KernelOutcomeScope> CURRENT_SCOPE = new ThreadLocal<>();

    private final KernelOutcomeScope previousScope;
    private CommandExecutionOutcome currentOutcome = CommandExecutionOutcome.UNKNOWN_OUTCOME;
    private boolean outcomeRecorded;
    private boolean transactionEntered;

    private KernelOutcomeScope(KernelOutcomeScope previousScope) {
        this.previousScope = previousScope;
    }

    /** 开启新的嵌套事务结论观测作用域。 */
    public static KernelOutcomeScope open() {
        KernelOutcomeScope nextScope = new KernelOutcomeScope(CURRENT_SCOPE.get());
        CURRENT_SCOPE.set(nextScope);
        return nextScope;
    }

    /** 返回当前线程活跃的事务结论作用域（不存在时返回 {@code null}）。 */
    public static KernelOutcomeScope current() {
        return CURRENT_SCOPE.get();
    }

    /** 向当前活跃作用域记录最终事务结论（无活跃作用域时静默忽略）。 */
    public static void recordCurrent(CommandExecutionOutcome outcome) {
        KernelOutcomeScope activeScope = CURRENT_SCOPE.get();
        if (activeScope != null && outcome != null) {
            activeScope.currentOutcome = outcome;
            activeScope.outcomeRecorded = true;
        }
    }

    /** 标记当前命令执行已进入数据库事务边界（之后未显式记录结论的异常必须保守降级为 {@code UNKNOWN}）。 */
    public static void markTransactionEntered() {
        KernelOutcomeScope activeScope = CURRENT_SCOPE.get();
        if (activeScope != null) {
            activeScope.transactionEntered = true;
        }
    }

    public CommandExecutionOutcome outcome() {
        return currentOutcome;
    }

    public TxOutcome txOutcome() {
        return currentOutcome.txOutcome();
    }

    public boolean isOutcomeRecorded() {
        return outcomeRecorded;
    }

    public boolean isTransactionEntered() {
        return transactionEntered;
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
