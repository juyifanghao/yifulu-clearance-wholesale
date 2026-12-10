package com.yifulu.market.api.dto.operations;

import jakarta.validation.constraints.NotBlank;

public record EvidenceUploadRequestDTO(
        @NotBlank String mediaType,
        @NotBlank String base64,
        @NotBlank String purpose) {}
