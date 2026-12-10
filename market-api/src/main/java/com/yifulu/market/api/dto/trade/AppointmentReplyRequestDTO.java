package com.yifulu.market.api.dto.trade;

import jakarta.validation.constraints.NotBlank;

public record AppointmentReplyRequestDTO(
        @NotBlank String appointmentId,
        String reply,
        boolean accept) {}
