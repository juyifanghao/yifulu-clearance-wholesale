package com.yifulu.market.api.dto.fulfillment;

import jakarta.validation.constraints.NotBlank;

public record WaybillIssueRequestDTO(
        String merchantId,
        String orderId,
        String supplierId,
        String dispatchId,
        @NotBlank String carrierCode) {}
