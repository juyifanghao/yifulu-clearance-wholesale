package com.yifulu.market.api.dto.fulfillment;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import java.util.Map;

public record ReceiveRequestDTO(
        @NotBlank String shipmentId,
        @NotEmpty(message = "EMPTY_RECEIPT") Map<String, Integer> cumulative) {}
