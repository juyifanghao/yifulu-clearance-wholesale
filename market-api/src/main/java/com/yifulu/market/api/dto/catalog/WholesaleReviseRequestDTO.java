package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.DeliveryMethod;
import com.yifulu.market.api.dto.common.FulfillmentMode;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.PositiveOrZero;
import java.util.List;
import java.util.Map;
import java.util.Set;

public record WholesaleReviseRequestDTO(
        @NotBlank String offerId,
        @PositiveOrZero long expectedVersion,
        @NotBlank String title,
        String description,
        List<String> images,
        @NotEmpty Set<DeliveryMethod> deliveryMethods,
        @PositiveOrZero long deliveryFeeCents,
        Map<String, String> specs,
        FulfillmentMode fulfillmentMode,
        String supplierId,
        String supplierSkuCode,
        Long supplierCostCents,
        String baseUnit,
        Integer unitsPerPackage,
        Long sampleUnitPriceCents,
        Integer maxSampleQty) {}
