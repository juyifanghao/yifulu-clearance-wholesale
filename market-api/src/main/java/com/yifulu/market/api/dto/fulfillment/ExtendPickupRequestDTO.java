package com.yifulu.market.api.dto.fulfillment;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.time.Instant;

public record ExtendPickupRequestDTO(
        @NotBlank String shipmentId,
        @NotNull Instant pickupExpiresAt,
        String reason) {}
