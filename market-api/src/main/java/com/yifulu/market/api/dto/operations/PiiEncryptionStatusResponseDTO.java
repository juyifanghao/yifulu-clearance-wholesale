package com.yifulu.market.api.dto.operations;

import com.yifulu.market.api.dto.common.HttpData;

/** PII 加密状态巡检响应（对应 {@code GET /api/admin/pii-encryption-status}）。 */
public record PiiEncryptionStatusResponseDTO(
        int sensitiveTypeCount,
        long unencryptedCount,
        long staleKeyCount,
        String activeKeyId,
        boolean allowPlaintextRead,
        boolean fullyEncrypted) implements HttpData {}
