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

public record ClearanceCreateRequestDTO(
        @NotBlank String merchantId,
        @NotBlank String title,
        @NotBlank String category,
        @NotBlank String saleMode,
        @NotEmpty @Valid List<AssetLineRequestDTO> assets,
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
        Boolean publishImmediately,
        List<String> allowedPickupPointIds) {
    public ClearanceCreateRequestDTO(
            String merchantId, String title, String category, String saleMode, List<AssetLineRequestDTO> assets,
            long priceCents, boolean negotiable, DisclosureRequestDTO disclosure, Set<DeliveryMethod> deliveryMethods,
            long deliveryFeeCents, Instant expiresAt, FulfillmentMode fulfillmentMode, String supplierId,
            String supplierSkuCode, Long supplierCostCents, String baseUnit, Integer unitsPerPackage,
            Boolean publishImmediately) {
        this(merchantId, title, category, saleMode, assets, priceCents, negotiable, disclosure, deliveryMethods,
                deliveryFeeCents, expiresAt, fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents, baseUnit,
                unitsPerPackage, publishImmediately, null);
    }

    public ClearanceCreateRequestDTO(
            String merchantId, String title, String category, String saleMode, List<AssetLineRequestDTO> assets,
            long priceCents, boolean negotiable, DisclosureRequestDTO disclosure, Set<DeliveryMethod> deliveryMethods,
            long deliveryFeeCents, Instant expiresAt, FulfillmentMode fulfillmentMode, String supplierId,
            String supplierSkuCode, Long supplierCostCents, String baseUnit, Integer unitsPerPackage) {
        this(merchantId, title, category, saleMode, assets, priceCents, negotiable, disclosure, deliveryMethods,
                deliveryFeeCents, expiresAt, fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents, baseUnit,
                unitsPerPackage, null, null);
    }
}
