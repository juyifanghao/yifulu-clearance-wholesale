package com.yifulu.market.api.dto.fulfillment;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record TrackingEventResponseDTO(
        Instant time,
        String status,
        String description,
        String location) implements HttpData {}
