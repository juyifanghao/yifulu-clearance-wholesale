package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;

public record InvoiceRejectRequestDTO(
        @NotBlank String invoiceId,
        String reason) {}
