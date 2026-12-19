package com.yifulu.market.api.dto.trade;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import java.util.List;

/** 结算前置只读聚合上下文请求 DTO（无需填写收货联系人，不改变 checkout.preview 任何契约）。 */
public record BuyerCheckoutContextRequestDTO(
        @NotEmpty List<@Valid SelectionRequestDTO> selections,
        Boolean fromCart) {}
