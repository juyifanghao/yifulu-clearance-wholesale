package com.yifulu.market.api.dto.merchant;

import jakarta.validation.constraints.NotBlank;

public record PickupPointCreateRequestDTO(
        @NotBlank String merchantId,
        @NotBlank String name,
        @NotBlank String address,
        @NotBlank String contactPhone,
        String businessHours,
        Boolean supportsHeavyClearance) {
    public PickupPointCreateRequestDTO(
            String merchantId, String name, String address, String contactPhone, String businessHours) {
        this(merchantId, name, address, contactPhone, businessHours, null);
    }

    public PickupPointCreateRequestDTO(String merchantId, String name, String address, String contactPhone) {
        this(merchantId, name, address, contactPhone, "", null);
    }
}
