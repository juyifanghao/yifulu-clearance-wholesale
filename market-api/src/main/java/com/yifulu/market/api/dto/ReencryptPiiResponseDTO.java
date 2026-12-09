package com.yifulu.market.api.dto;

/** PII 密文分批轮换重加密响应（对应 {@code POST /api/admin/reencrypt-pii}）。 */
public record ReencryptPiiResponseDTO(
        int reencrypted,
        int batchLimit,
        long remainingUnencrypted,
        long remainingStaleKey,
        String activeKeyId) implements HttpData {}
