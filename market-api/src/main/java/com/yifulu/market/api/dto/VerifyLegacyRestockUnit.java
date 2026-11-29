package com.yifulu.market.api.dto;

/** unitNumber is the one-based sales unit in the original refunded line. */
public record VerifyLegacyRestockUnit(String afterSalesId, String lineId, int unitNumber, String physicalUnitRef,
        String physicalEvidenceId, String reason) {}
