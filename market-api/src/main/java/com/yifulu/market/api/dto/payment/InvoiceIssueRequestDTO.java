package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;

public record InvoiceIssueRequestDTO(
        @NotBlank String invoiceId,
        @NotBlank String invoiceNo,
        @NotBlank String evidenceId) {}
