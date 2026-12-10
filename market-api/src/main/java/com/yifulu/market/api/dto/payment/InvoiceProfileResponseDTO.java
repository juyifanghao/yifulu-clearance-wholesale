package com.yifulu.market.api.dto.payment;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record InvoiceProfileResponseDTO(
        String id,
        long version,
        String ownerId,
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
        Instant updatedAt) implements HttpData {}
