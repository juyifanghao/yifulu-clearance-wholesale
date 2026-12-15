package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.DeliveryMethod;
import com.yifulu.market.api.dto.common.FulfillmentMode;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.PositiveOrZero;
import java.time.Instant;
import java.util.List;
import java.util.Set;

public record ClearanceReviseRequestDTO(
        @NotBlank String lotId,
        @PositiveOrZero long expectedVersion,
        @NotBlank String title,
        @Positive long priceCents,
        boolean negotiable,
        @NotNull @Valid DisclosureRequestDTO disclosure,
        @NotEmpty Set<DeliveryMethod> deliveryMethods,
        @PositiveOrZero long deliveryFeeCents,
        @NotNull Instant expiresAt,
        FulfillmentMode fulfillmentMode,
        String supplierId,
        String supplierSkuCode,
        Long supplierCostCents,
        String baseUnit,
        Integer unitsPerPackage,
        List<String> allowedPickupPointIds) {
    public ClearanceReviseRequestDTO(
            String lotId, long expectedVersion, String title, long priceCents, boolean negotiable,
            DisclosureRequestDTO disclosure, Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents,
            Instant expiresAt, FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode,
            Long supplierCostCents, String baseUnit, Integer unitsPerPackage) {
        this(lotId, expectedVersion, title, priceCents, negotiable, disclosure, deliveryMethods, deliveryFeeCents,
                expiresAt, fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents, baseUnit, unitsPerPackage,
                null);
    }
}
