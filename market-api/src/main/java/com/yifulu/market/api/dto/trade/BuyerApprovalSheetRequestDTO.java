package com.yifulu.market.api.dto.trade;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import java.util.List;

/** 买家未锁库《采购预算报批单》试算请求（严禁含身份伪造字段）。 */
public record BuyerApprovalSheetRequestDTO(
        @NotEmpty List<@Valid SelectionRequestDTO> selections,
        String deliveryMethod,
        String pickupPointId,
        String buyerOrgName) {}
