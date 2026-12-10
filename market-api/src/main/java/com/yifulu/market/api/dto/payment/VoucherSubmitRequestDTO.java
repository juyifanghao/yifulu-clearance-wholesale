package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import java.util.List;

public record VoucherSubmitRequestDTO(
        @NotBlank String paymentId,
        @NotEmpty List<String> evidenceIds,
        String payerNote) {}
