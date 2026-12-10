package com.yifulu.market.api.dto.payment;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record InvoiceDocumentResponseDTO(
        String number, String blueInvoiceNo, String evidenceId, Long amountCents,
        Instant registeredAt, Instant verifiedAt) implements HttpData {}
