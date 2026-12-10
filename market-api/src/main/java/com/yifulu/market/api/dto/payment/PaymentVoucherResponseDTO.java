package com.yifulu.market.api.dto.payment;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.List;

public record PaymentVoucherResponseDTO(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String paymentId,
        List<String> evidenceIds,
        String payerNote,
        String state,
        String reviewedBy,
        String bankReference,
        Instant submittedAt) implements HttpData {}
