package com.yifulu.market.api.dto;

import java.time.Instant;

/** 幂等命令回执只读查询响应（对应 {@code GET /api/command-receipts}）。 */
public record CommandReceiptResponseDTO(
        String status,
        String command,
        String idempotencyKey,
        String resultId,
        String resultType,
        String resultState,
        String quoteStatus,
        Instant committedAt,
        Instant serverNow) implements HttpData {}
