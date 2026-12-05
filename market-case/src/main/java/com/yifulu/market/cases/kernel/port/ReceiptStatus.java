package com.yifulu.market.cases.kernel.port;

/** 命令幂等回执状态机枚举。 */
public enum ReceiptStatus {
    /** 意图已原子抢占落盘，等待同事务完成或外部渠道回调/查单收敛。 */
    PENDING,
    /** 命令结果已提交并固化响应载荷，可用于现时重鉴权后的幂等重放。 */
    SUCCEEDED,
    /** 外部渠道调用超时或返回未知态，保留预占资源并等待同幂等键查单收敛。 */
    UNKNOWN_OUTCOME,
    /** 外部渠道明确确认失败并已完成本地补偿释放的收敛终态。 */
    FAILED;

    /** 是否已进入不可逆终态（SUCCEEDED / FAILED）。 */
    public boolean isTerminal() {
        return this == SUCCEEDED || this == FAILED;
    }

    /** 校验幂等回执状态机合法迁移，禁止终态覆写或重复终态写入。 */
    public boolean canTransitionTo(ReceiptStatus target) {
        if (target == null || isTerminal()) {
            return false;
        }
        return switch (this) {
            case PENDING -> target == SUCCEEDED || target == UNKNOWN_OUTCOME || target == FAILED;
            case UNKNOWN_OUTCOME -> target == SUCCEEDED || target == FAILED;
            case SUCCEEDED, FAILED -> false;
        };
    }
}
