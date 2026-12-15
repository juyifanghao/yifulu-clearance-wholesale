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
        String expectedPreviewId,
        String purchasePurpose,
        Boolean disclosureAcknowledged,
        Boolean confirmDuplicate) {
    public PlaceOrderRequestDTO(
            List<SelectionRequestDTO> selections,
            DeliveryRequestDTO delivery,
            String pickupPointId,
            Boolean fromCart,
            long expectedTotalCents,
            String expectedPreviewId,
            String purchasePurpose,
            Boolean disclosureAcknowledged) {
        this(selections, delivery, pickupPointId, fromCart, expectedTotalCents, expectedPreviewId,
                purchasePurpose, disclosureAcknowledged, null);
    }

    public PlaceOrderRequestDTO(
            List<SelectionRequestDTO> selections,
            DeliveryRequestDTO delivery,
            String pickupPointId,
            Boolean fromCart,
            long expectedTotalCents,
            String expectedPreviewId) {
        this(selections, delivery, pickupPointId, fromCart, expectedTotalCents, expectedPreviewId, null, null, null);
    }

    public PlaceOrderRequestDTO(
            List<SelectionRequestDTO> selections,
            DeliveryRequestDTO delivery,
            String pickupPointId,
            Boolean fromCart,
            long expectedTotalCents) {
        this(selections, delivery, pickupPointId, fromCart, expectedTotalCents, null, null, null, null);
    }
}
