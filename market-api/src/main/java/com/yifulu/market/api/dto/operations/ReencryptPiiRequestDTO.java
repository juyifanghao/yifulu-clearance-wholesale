package com.yifulu.market.api.dto.operations;

import jakarta.validation.constraints.Positive;

public record ReencryptPiiRequestDTO(
        @Positive Integer batchLimit) {}
