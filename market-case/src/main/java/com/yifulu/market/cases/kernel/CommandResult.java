package com.yifulu.market.cases.kernel;

import com.yifulu.market.cases.TxOutcome;
import java.util.Objects;

/** 写命令经 CommandBus 执行后的强类型返回信封（含服务端权威 txOutcome 与幂等重放标记）。 */
public record CommandResult<R>(
        R value,
        TxOutcome txOutcome,
        boolean replayed,
        String receiptId) {
    public CommandResult {
        Objects.requireNonNull(txOutcome, "txOutcome");
        receiptId = receiptId == null ? "" : receiptId;
    }

    public static <R> CommandResult<R> committed(R value, boolean replayed, String receiptId) {
        return new CommandResult<>(value, TxOutcome.COMMITTED, replayed, receiptId);
    }
}
