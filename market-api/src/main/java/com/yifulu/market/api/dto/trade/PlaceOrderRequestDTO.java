package com.yifulu.market.api.dto.trade;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import java.util.List;

public record PlaceOrderRequestDTO(
        @NotEmpty @Valid List<SelectionRequestDTO> selections,
        @NotNull @Valid DeliveryRequestDTO delivery,
        String pickupPointId,
        Boolean fromCart,
        @Positive long expectedTotalCents,
        String expectedPreviewId) {
    public PlaceOrderRequestDTO(
            List<SelectionRequestDTO> selections,
            DeliveryRequestDTO delivery,
            String pickupPointId,
            Boolean fromCart,
            long expectedTotalCents) {
        this(selections, delivery, pickupPointId, fromCart, expectedTotalCents, null);
    }
}
