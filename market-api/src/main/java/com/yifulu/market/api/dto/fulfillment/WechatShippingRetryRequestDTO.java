package com.yifulu.market.api.dto.fulfillment;

import jakarta.validation.constraints.NotBlank;

public record WechatShippingRetryRequestDTO(
        @NotBlank String syncId) {}
