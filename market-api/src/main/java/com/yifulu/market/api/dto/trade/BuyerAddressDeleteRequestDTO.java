package com.yifulu.market.api.dto.trade;

import jakarta.validation.constraints.NotBlank;

/** 删除买家云端收货地址请求 DTO。 */
public record BuyerAddressDeleteRequestDTO(@NotBlank String id) {}
