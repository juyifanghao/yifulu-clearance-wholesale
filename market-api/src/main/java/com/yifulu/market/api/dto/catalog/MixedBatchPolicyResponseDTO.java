package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.HttpData;

public record MixedBatchPolicyResponseDTO(
        String id,
        long version,
        String merchantId,
        String thresholdType,
        long minimum,
        boolean waiveSkuMinimum,
        String quantityUnit,
        boolean enabled) implements HttpData {}
