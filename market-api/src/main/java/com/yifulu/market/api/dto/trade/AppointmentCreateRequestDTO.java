package com.yifulu.market.api.dto.trade;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.time.Instant;

public record AppointmentCreateRequestDTO(
        @NotBlank String lotId,
        @NotNull Instant requestedAt,
        String message,
        String contactPhone) {
    public AppointmentCreateRequestDTO(String lotId, Instant requestedAt, String message) {
        this(lotId, requestedAt, message, "");
    }
}
