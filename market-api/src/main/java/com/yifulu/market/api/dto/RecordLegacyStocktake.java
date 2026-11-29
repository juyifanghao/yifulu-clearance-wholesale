package com.yifulu.market.api.dto;

/** Warehouse count includes units held for reserved and paid orders still at the warehouse. */
public record RecordLegacyStocktake(String stockId, long expectedVersion, int countedOnHand, String physicalEvidenceId,
        String reason) {}
