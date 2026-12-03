package com.yifulu.market.domain.operations.model.valobj;

import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import java.util.Optional;

/** 清仓现场看货预约单状态值对象：待商家回复、已同意接待、已婉拒、已取消。 */
public enum AppointmentState implements CodedEnum {
    REQUESTED, ACCEPTED, DECLINED, CANCELLED;

    @Override
    public ErrorCode invalidError() {
        return OperationsErrorCode.INVALID_APPOINTMENT_STATE;
    }

    public static Optional<AppointmentState> tryParse(String raw) {
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        String normalized = raw.strip();
        for (AppointmentState value : values()) {
            if (value.name().equals(normalized)) {
                return Optional.of(value);
            }
        }
        return Optional.empty();
    }

    public static AppointmentState parse(String raw) {
        return tryParse(raw).orElseThrow(() -> new BusinessException(OperationsErrorCode.INVALID_APPOINTMENT_STATE));
    }

    /** 非抛异常判定是否为待回复状态，避免回复接口错误码静态可达链混入取消状态错误码。 */
    public static boolean isRequested(String raw) {
        return tryParse(raw).map(AppointmentState::isRequested).orElse(false);
    }

    public boolean isRequested() {
        return this == REQUESTED;
    }

    public boolean isAccepted() {
        return this == ACCEPTED;
    }

    public boolean isDeclined() {
        return this == DECLINED;
    }

    public boolean isCancelled() {
        return this == CANCELLED;
    }

    /** 仅待回复或已确认接待的预约单仍可取消。 */
    public boolean isCancellable() {
        return this == REQUESTED || this == ACCEPTED;
    }

    public boolean isTerminal() {
        return this == DECLINED || this == CANCELLED;
    }
}
