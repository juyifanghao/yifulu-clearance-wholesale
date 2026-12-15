package com.yifulu.market.cases.catalog;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.junit.jupiter.api.Test;

class BulkCatalogImportDescribeErrorTest {

    @Test
    void describeErrorCoversKnownAndUnknownCodesWithoutLeakingRawCodesOrJargon() {
        List<String> codes = List.of(
                "INVALID_CONDITION",
                "INVALID_STOCK",
                "NOT_FOUND",
                "CATEGORY_NOT_ALLOWED",
                "INVALID_AMOUNT",
                "INVALID_QUANTITY",
                "INVALID_TITLE",
                "INVALID_UNIT",
                "INVALID_PURCHASE_STEP",
                "BELOW_MINIMUM",
                "INVALID_DELIVERY",
                "INVALID_DELIVERY_FEE",
                "INVALID_ASSETS",
                "INVALID_ASSET_LINES",
                "INVALID_DISCLOSURE",
                "EVIDENCE_NOT_FOUND",
                "WRONG_EVIDENCE_PURPOSE",
                "FORBIDDEN",
                "DUPLICATE_SKU",
                "DUPLICATE_ASSET",
                "BULK_IMPORT_LIMIT_EXCEEDED",
                "INVALID_BULK_IMPORT",
                "SOME_UNKNOWN_FUTURE_CODE",
                "");

        for (String code : codes) {
            String message = BulkCatalogImportCases.describeError(code);
            assertTrue(message.matches(".*[\\u4e00-\\u9fff]+.*"), "Expected Chinese copy for " + code + ": " + message);
            assertFalse(
                    message.matches(".*[A-Z0-9]+_[A-Z0-9_]+.*"),
                    "Raw uppercase error code leaked for " + code + ": " + message);
            assertFalse(message.contains("PRODUCT"), "Internal PRODUCT token leaked for " + code + ": " + message);
            assertFalse(message.contains("dryRun"), "Internal dryRun token leaked for " + code + ": " + message);
        }

        String nullMsg = BulkCatalogImportCases.describeError(null);
        assertTrue(nullMsg.matches(".*[\\u4e00-\\u9fff]+.*"));
        assertFalse(nullMsg.matches(".*[A-Z0-9]+_[A-Z0-9_]+.*"));
    }
}
