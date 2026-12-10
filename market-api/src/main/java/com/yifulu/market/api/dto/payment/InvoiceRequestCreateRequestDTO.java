package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;

public record InvoiceRequestCreateRequestDTO(
        @NotBlank String orderId,
        String profileId,
        String invoiceType,
        String buyerKind,
        String title,
        String taxId,
        String email,
        String bankName,
        String bankAccount,
        String registerAddress,
        String registerPhone) {
    public static InvoiceRequestCreateRequestDTO fromProfile(String orderId, String profileId) {
        return new InvoiceRequestCreateRequestDTO(orderId, profileId, null, null, null, null, null, null, null, null,
                null);
    }
}
