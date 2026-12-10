package com.yifulu.market.api.dto.trade;

import jakarta.validation.constraints.NotBlank;

public record AppointmentIdRequestDTO(
        @NotBlank String appointmentId) {}
