package com.yifulu.market.api.dto.identity;

import jakarta.validation.constraints.NotBlank;

public record WechatCodeRequestDTO(
        @NotBlank String code) {}
