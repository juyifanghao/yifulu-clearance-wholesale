package com.yifulu.market.cases.shared;

/** 写命令事务提交结论（TX-01/02 服务端权威语义）。 */
public enum TxOutcome {
    COMMITTED, REJECTED, UNKNOWN
}
