package com.yifulu.market.api.dto.fulfillment;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.List;
import java.util.Map;

public record FulfillmentDispatchResponseDTO(
        String id,
        long version,
        String merchantId,
        String orderId,
        String supplierId,
        String scene,
        List<DispatchLineResponseDTO> lines,
        String receiver,
        String phone,
        String address,
        Map<String, Integer> shipped,
        String state,
        Instant createdAt, Map<String, Integer> refunded, Map<String, Integer> pendingAttributionQty,
        Map<String, Integer> pendingUnshippedQty, Map<String, Integer> shippableQty) implements HttpData {}
