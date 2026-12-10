package com.yifulu.market.api.dto.payment;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.List;

public record InvoiceResponseDTO(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String orderId,
        long amountCents,
        String invoiceType,
        String buyerKind,
        String title,
        String taxId,
        String email,
        String bankName,
        String bankAccount,
        String registerAddress,
        String registerPhone,
        String state,
        String invoiceNo,
        String evidenceId,
        String issuedBy,
        Instant issuedAt,
        String rejectReason,
        String redFlushReason,
        String redFlushInvoiceNo,
        String redFlushEvidenceId,
        String redFlushedBy,
        Instant redFlushedAt,
        Instant createdAt,
        Instant updatedAt,
        boolean redAmountVerificationRequired,
        List<InvoiceDocumentResponseDTO> history) implements HttpData {}
