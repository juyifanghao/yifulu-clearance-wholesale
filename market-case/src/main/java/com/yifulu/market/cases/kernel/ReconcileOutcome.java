package com.yifulu.market.cases.kernel;

import com.yifulu.market.types.ErrorCode;
import java.util.Objects;

/**
 * 两阶段外部渠道命令的查单对账收敛结论（消除 GAP-RECEIPT-01/02 永久卡死缺陷）。
 */
public record ReconcileOutcome<F>(
        ReconcileStatus status,
        F fact,
        ErrorCode errorCode,
        String reason) {
    /** 外部渠道查单对账三态结论。 */
    public enum ReconcileStatus {
        /** 外部渠道明确确认操作已成功，携带外部事实 F 进入短事务 2 推进 SUCCEEDED。 */
        CONFIRMED,
        /** 外部渠道仍处于处理中或查询再次超时，严禁释放预占资源，保持 UNKNOWN_OUTCOME。 */
        STILL_UNKNOWN,
        /** 外部渠道明确确认操作失败/未创建/已关闭，可安全执行补偿释放并落盘 FAILED 终态。 */
        DEFINITELY_FAILED
    }

    public ReconcileOutcome {
        Objects.requireNonNull(status, "status");
        if (status == ReconcileStatus.CONFIRMED) {
            Objects.requireNonNull(fact, "fact");
        } else {
            Objects.requireNonNull(errorCode, "errorCode");
        }
        reason = reason == null ? "" : reason;
    }

    public static <F> ReconcileOutcome<F> confirmed(F fact) {
        return new ReconcileOutcome<>(ReconcileStatus.CONFIRMED, Objects.requireNonNull(fact, "fact"), null, "");
    }

    public static <F> ReconcileOutcome<F> stillUnknown(ErrorCode errorCode) {
        return new ReconcileOutcome<>(
                ReconcileStatus.STILL_UNKNOWN,
                null,
                Objects.requireNonNull(errorCode, "errorCode"),
                "");
    }

    public static <F> ReconcileOutcome<F> definitelyFailed(ErrorCode errorCode, String reason) {
        return new ReconcileOutcome<>(
                ReconcileStatus.DEFINITELY_FAILED,
                null,
                Objects.requireNonNull(errorCode, "errorCode"),
                reason == null ? "" : reason);
    }
}
