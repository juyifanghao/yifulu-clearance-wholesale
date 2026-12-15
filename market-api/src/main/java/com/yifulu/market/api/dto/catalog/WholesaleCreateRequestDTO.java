package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.DeliveryMethod;
import com.yifulu.market.api.dto.common.FulfillmentMode;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.PositiveOrZero;
import java.util.List;
import java.util.Map;
import java.util.Set;

public record WholesaleCreateRequestDTO(
        @NotBlank String merchantId,
        @NotBlank String spuId,
        @NotBlank String skuCode,
        @NotBlank String title,
        @NotBlank String category,
        @NotBlank String unit,
        @Positive int minOrderQty,
        @Positive int purchaseStep,
        @NotEmpty @Valid List<TierRequestDTO> tiers,
        String mixedGroupId,
        @NotEmpty Set<DeliveryMethod> deliveryMethods,
        @PositiveOrZero long deliveryFeeCents,
        String description,
        List<String> images,
        @PositiveOrZero int stock,
        Map<String, String> specs,
        FulfillmentMode fulfillmentMode,
        String supplierId,
        String supplierSkuCode,
        Long supplierCostCents,
        String baseUnit,
        Integer unitsPerPackage,
        Long sampleUnitPriceCents,
        Integer maxSampleQty,
        Boolean publishImmediately) {
    public WholesaleCreateRequestDTO(
            String merchantId, String spuId, String skuCode, String title, String category, String unit,
            int minOrderQty, int purchaseStep, List<TierRequestDTO> tiers, String mixedGroupId,
            Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, String description, List<String> images,
            int stock, Map<String, String> specs, FulfillmentMode fulfillmentMode, String supplierId,
            String supplierSkuCode, Long supplierCostCents, String baseUnit, Integer unitsPerPackage,
            Long sampleUnitPriceCents, Integer maxSampleQty) {
        this(merchantId, spuId, skuCode, title, category, unit, minOrderQty, purchaseStep, tiers, mixedGroupId,
                deliveryMethods, deliveryFeeCents, description, images, stock, specs, fulfillmentMode, supplierId,
                supplierSkuCode, supplierCostCents, baseUnit, unitsPerPackage, sampleUnitPriceCents, maxSampleQty,
                null);
    }
}
