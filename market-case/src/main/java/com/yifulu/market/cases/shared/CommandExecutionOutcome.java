package com.yifulu.market.cases.shared;

/** 写命令单次执行的事务结果与幂等重放标记。 */
public record CommandExecutionOutcome(TxOutcome txOutcome, boolean replayed) {
    public static final CommandExecutionOutcome UNKNOWN_OUTCOME = new CommandExecutionOutcome(TxOutcome.UNKNOWN, false);
    public static final CommandExecutionOutcome REJECTED_OUTCOME = new CommandExecutionOutcome(TxOutcome.REJECTED,
            false);

    public static CommandExecutionOutcome committed(boolean replayed) {
        return new CommandExecutionOutcome(TxOutcome.COMMITTED, replayed);
    }
}
