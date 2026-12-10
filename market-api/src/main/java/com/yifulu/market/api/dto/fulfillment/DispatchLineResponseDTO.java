package com.yifulu.market.api.dto.fulfillment;

import com.yifulu.market.api.dto.common.HttpData;

public record DispatchLineResponseDTO(
        String lineId,
        String listingId,
        String title,
        String supplierSkuCode,
        int quantity,
        Long supplierCostCents) implements HttpData {}
