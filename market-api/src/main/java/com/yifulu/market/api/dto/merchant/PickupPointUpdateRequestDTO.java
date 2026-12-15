package com.yifulu.market.api.dto.merchant;

import jakarta.validation.constraints.NotBlank;

public record PickupPointUpdateRequestDTO(
        @NotBlank String pickupPointId,
        @NotBlank String name,
        @NotBlank String address,
        @NotBlank String contactPhone,
        String businessHours,
        Boolean enabled,
        Boolean supportsHeavyClearance) {
    public PickupPointUpdateRequestDTO(String pickupPointId, String name, String address, String contactPhone,
            String businessHours, Boolean enabled) {
        this(pickupPointId, name, address, contactPhone, businessHours, enabled, null);
    }

    public PickupPointUpdateRequestDTO(String pickupPointId, String name, String address, String contactPhone,
            String businessHours, boolean enabled) {
        this(pickupPointId, name, address, contactPhone, businessHours, Boolean.valueOf(enabled), null);
    }
}
