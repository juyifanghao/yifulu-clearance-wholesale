package com.yifulu.market.api.dto;

import java.util.List;
import java.util.TreeMap;

/** Counted units include reservations and paid orders still in the warehouse. */
public record RecordLegacyStocktake(String stockId, long expectedVersion, int countedOnHand, String physicalEvidenceId,
        String reason, List<Unit> units) {
    public record Unit(String afterSalesId, String lineId, int unitNumber, String physicalUnitRef,
            String disposition) {}

    public RecordLegacyStocktake(String stockId, long expectedVersion, int countedOnHand, String physicalEvidenceId,
            String reason) {
        this(stockId, expectedVersion, countedOnHand, physicalEvidenceId, reason, List.of());
    }

    public RecordLegacyStocktake {
        units = units == null ? List.of() : List.copyOf(units);
    }

    public Object fingerprintFields() {
        if (!units.isEmpty())
            return this;
        var fields = new TreeMap<String, Object>();
        fields.put("stockId", stockId);
        fields.put("expectedVersion", expectedVersion);
        fields.put("countedOnHand", countedOnHand);
        fields.put("physicalEvidenceId", physicalEvidenceId);
        fields.put("reason", reason);
        return fields;
    }
}
