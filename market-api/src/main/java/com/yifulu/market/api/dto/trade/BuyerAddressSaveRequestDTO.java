package com.yifulu.market.api.dto.trade;

import jakarta.validation.constraints.NotBlank;

/** 保存（新增或更新）买家云端收货地址请求 DTO。 */
public record BuyerAddressSaveRequestDTO(
        String id,
        @NotBlank String receiver,
        @NotBlank String phone,
        @NotBlank String address,
        Boolean isDefault) {}
