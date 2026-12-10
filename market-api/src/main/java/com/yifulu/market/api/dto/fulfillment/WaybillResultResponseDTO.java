package com.yifulu.market.api.dto.fulfillment;

import com.yifulu.market.api.dto.common.HttpData;

public record WaybillResultResponseDTO(
        String provider,
        String waybillId,
        String carrierCode,
        String trackingNo,
        String printPayload) implements HttpData {}
