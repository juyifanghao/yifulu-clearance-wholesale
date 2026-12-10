package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;

public record InvoiceProfileSaveRequestDTO(
        String profileId,
        @NotBlank String invoiceType,
        @NotBlank String buyerKind,
        @NotBlank String title,
        String taxId,
        String email,
        String bankName,
        String bankAccount,
        String registerAddress,
        String registerPhone) {}
