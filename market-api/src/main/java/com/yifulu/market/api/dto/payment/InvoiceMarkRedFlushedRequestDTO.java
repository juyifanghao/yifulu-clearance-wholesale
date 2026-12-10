package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;

public record InvoiceMarkRedFlushedRequestDTO(
        @NotBlank String invoiceId,
        @NotBlank String redFlushInvoiceNo,
        String redFlushEvidenceId,
        Long actualRedAmountCents) {
    public InvoiceMarkRedFlushedRequestDTO(String invoiceId, String redFlushInvoiceNo, String redFlushEvidenceId) {
        this(invoiceId, redFlushInvoiceNo, redFlushEvidenceId, null);
    }
}
