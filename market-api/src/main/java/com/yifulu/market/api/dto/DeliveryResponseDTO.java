package com.yifulu.market.api.dto;

public record DeliveryResponseDTO(
        String method,
        String receiver,
        String phone,
        String address,
        String pickupPointId,
        String pickupPointName,
        String pickupPointPhone,
        String pickupPointHours) {}
