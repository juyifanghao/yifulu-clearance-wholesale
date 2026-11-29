package com.yifulu.market.api.dto;

/** Independent verification of the physical goods held for one existing clearance order. */
public record VerifyLegacyFulfillment(String stockId, long expectedVersion, String orderId, String physicalEvidenceId,
        String reason) {}
