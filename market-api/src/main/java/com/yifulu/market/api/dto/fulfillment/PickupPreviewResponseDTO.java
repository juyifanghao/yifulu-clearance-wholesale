package com.yifulu.market.api.dto.fulfillment;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.List;

/** 自提码核验预览响应（对应 {@code POST /api/pickup-code/lookup}）。 */
public record PickupPreviewResponseDTO(
        String shipmentId,
        String orderId,
        String merchantId,
        String receiver,
        String phone,
        String pickupLocation,
        Instant pickupExpiresAt,
        List<PickupLineDTO> lines,
        boolean willCompleteOrder) implements HttpData {
    public record PickupLineDTO(
            String lineId,
            String title,
            int shipmentQty,
            int orderedQty,
            int receivedQty) implements HttpData {}
}
