package com.yifulu.market.api.dto.fulfillment;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.List;

public record TrackingResultResponseDTO(
        String provider,
        String carrierCode,
        String trackingNo,
        String state,
        List<TrackingEventResponseDTO> events,
        Instant fetchedAt) implements HttpData {}
