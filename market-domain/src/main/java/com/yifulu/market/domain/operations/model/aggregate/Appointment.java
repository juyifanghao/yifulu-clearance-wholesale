package com.yifulu.market.domain.operations.model.aggregate;

import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;
import java.time.Instant;

/** 清仓现场看货预约单聚合；仅用于线下验货协同，不锁定线上库存。 */
@AggregateCode("Appointment")
public record Appointment(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String lotId,
        Instant requestedAt,
        String message,
        String state,
        String reply) implements Aggregate {
    public Appointment {
        state = AppointmentState.parse(state).name();
    }

    public AppointmentState stateEnum() {
        return AppointmentState.parse(state);
    }

    public Appointment respond(boolean accept, String replyText) {
        require(AppointmentState.isRequested(state), OperationsErrorCode.APPOINTMENT_ALREADY_REPLIED);
        Checks.text(replyText, "REPLY", 1000);
        AppointmentState nextState = accept ? AppointmentState.ACCEPTED : AppointmentState.DECLINED;
        return new Appointment(id, version + 1, ownerId, merchantId, lotId, requestedAt, message,
                nextState.name(), replyText);
    }

    public Appointment cancel() {
        require(stateEnum().isCancellable(), OperationsErrorCode.INVALID_APPOINTMENT_STATE);
        return new Appointment(id, version + 1, ownerId, merchantId, lotId, requestedAt, message,
                AppointmentState.CANCELLED.name(), reply);
    }
}
