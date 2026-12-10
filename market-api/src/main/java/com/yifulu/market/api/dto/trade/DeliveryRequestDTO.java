package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.common.DeliveryMethod;
import jakarta.validation.constraints.NotNull;

public record DeliveryRequestDTO(
        @NotNull DeliveryMethod method,
        String receiver,
        String phone,
        String address,
        String pickupPointId,
        String pickupPointName,
        String pickupPointPhone,
        String pickupPointHours) {}
