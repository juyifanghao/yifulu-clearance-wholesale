package com.yifulu.market.domain.operations.model.aggregate;

import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import com.yifulu.market.domain.operations.model.valobj.AppointmentValidity;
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
        String reply,
        String contactPhone) implements Aggregate {
    public Appointment(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String lotId,
            Instant requestedAt,
            String message,
            String state,
            String reply) {
        this(id, version, ownerId, merchantId, lotId, requestedAt, message, state, reply, "");
    }

    public Appointment {
        state = AppointmentState.parse(state).name();
        contactPhone = contactPhone == null ? "" : contactPhone.strip();
    }

    public AppointmentState stateEnum() {
        return AppointmentState.parse(state);
    }

    public Appointment respond(boolean accept, String replyText) {
        require(AppointmentState.isRequested(state), OperationsErrorCode.APPOINTMENT_ALREADY_REPLIED);
        Checks.text(replyText, "REPLY", 1000);
        AppointmentState nextState = accept ? AppointmentState.ACCEPTED : AppointmentState.DECLINED;
        return new Appointment(id, version + 1, ownerId, merchantId, lotId, requestedAt, message,
                nextState.name(), replyText, contactPhone);
    }

    public Appointment cancel() {
        require(stateEnum().isCancellable(), OperationsErrorCode.INVALID_APPOINTMENT_STATE);
        return new Appointment(id, version + 1, ownerId, merchantId, lotId, requestedAt, message,
                AppointmentState.CANCELLED.name(), reply, contactPhone);
    }

    public AppointmentValidity validity(
            boolean lotExists, Instant lotExpiresAt, boolean listingPublished, int availableStock, Instant now) {
        Checks.notNull(now, "NOW");
        if (!stateEnum().isRequested()) {
            return new AppointmentValidity(state, false, null, false);
        }
        if (requestedAt != null && !now.isBefore(requestedAt)) {
            return new AppointmentValidity("EXPIRED", true, "EXPIRED", false);
        }
        if (lotExists && lotExpiresAt != null && !now.isBefore(lotExpiresAt)) {
            return new AppointmentValidity("EXPIRED", true, "LOT_EXPIRED", false);
        }
        if (!lotExists || !listingPublished) {
            return new AppointmentValidity("INVALIDATED", false, "LOT_UNAVAILABLE", false);
        }
        if (availableStock <= 0) {
            return new AppointmentValidity("INVALIDATED", false, "OUT_OF_STOCK", false);
        }
        return new AppointmentValidity(state, false, null, true);
    }
}
