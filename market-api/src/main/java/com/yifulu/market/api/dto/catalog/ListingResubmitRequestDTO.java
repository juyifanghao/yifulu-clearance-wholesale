package com.yifulu.market.api.dto.catalog;

import jakarta.validation.constraints.NotBlank;

public record ListingResubmitRequestDTO(
        @NotBlank String listingId) {}
