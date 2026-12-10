package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.List;
import java.util.Map;

public record CheckoutPreviewResponseDTO(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String scene,
        List<BuyerOrderLineResponseDTO> lines,
        List<LinePricingResponseDTO> pricingBreakdown,
        DeliveryResponseDTO delivery,
        long goodsCents,
        long freightCents,
        long totalCents,
        Map<String, Long> boundVersions,
        String payeeRef,
        Instant expiresAt,
        boolean fromCart) implements HttpData {}
