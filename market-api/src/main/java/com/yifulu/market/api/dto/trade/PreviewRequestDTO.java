package com.yifulu.market.api.dto.trade;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import java.util.List;

public record PreviewRequestDTO(
        @NotEmpty @Valid List<SelectionRequestDTO> selections,
        @NotNull @Valid DeliveryRequestDTO delivery,
        String pickupPointId,
        Boolean fromCart) {}
