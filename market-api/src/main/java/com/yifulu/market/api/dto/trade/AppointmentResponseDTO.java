package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record AppointmentResponseDTO(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String lotId,
        Instant requestedAt,
        String message,
        String state,
        String reply,
        String contactPhone) implements HttpData {
    public AppointmentResponseDTO(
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
}
