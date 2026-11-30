package com.yifulu.market.api.dto;

import java.util.List;
import java.util.TreeMap;

/** Counted units include reservations and paid orders still in the warehouse. */
public record RecordLegacyStocktake(String stockId, long expectedVersion, int countedOnHand, String physicalEvidenceId,
        String reason, List<Unit> units, List<OriginalUnit> originalUnits) {
    public record Unit(String afterSalesId, String lineId, int unitNumber, String physicalUnitRef,
            String disposition) {}

    public record OriginalUnit(String assetRef, int unitNumber, String physicalUnitRef, String originalEvidenceId,
            String disposition, boolean batchReceiptVerified) {}

    public RecordLegacyStocktake(String stockId, long expectedVersion, int countedOnHand, String physicalEvidenceId,
            String reason, List<Unit> units) {
        this(stockId, expectedVersion, countedOnHand, physicalEvidenceId, reason, units, List.of());
    }

    public RecordLegacyStocktake(String stockId, long expectedVersion, int countedOnHand, String physicalEvidenceId,
            String reason) {
        this(stockId, expectedVersion, countedOnHand, physicalEvidenceId, reason, List.of());
    }

    public RecordLegacyStocktake {
        originalUnits = originalUnits == null ? List.of() : List.copyOf(originalUnits);
        units = units == null ? List.of() : List.copyOf(units);
    }

    public Object fingerprintFields() {
        var fields = new TreeMap<String, Object>();
        fields.put("stockId", stockId);
        fields.put("expectedVersion", expectedVersion);
        fields.put("countedOnHand", countedOnHand);
        fields.put("physicalEvidenceId", physicalEvidenceId);
        fields.put("reason", reason);
        if (!units.isEmpty())
            fields.put("units", units);
        if (!originalUnits.isEmpty())
            fields.put("originalUnits", originalUnits);
        return fields;
    }
}
