package com.yifulu.market.api.dto.trade;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;

/** 未付款企采/清仓订单延长锁单付款截止时间命令（1..168 小时）。 */
public record OrderExtendDeadlineRequestDTO(
        @NotBlank String orderId,
        @Min(1) @Max(168) int extendHours,
        String reason) {}
