package com.yifulu.market.api.dto.trade;

import jakarta.validation.constraints.NotBlank;

/** 未发货订单修改收货地址命令（同步更新未发货代发派单）。 */
public record OrderUpdateAddressRequestDTO(
        @NotBlank String orderId,
        @NotBlank String receiver,
        @NotBlank String phone,
        @NotBlank String address,
        String reason) {}
