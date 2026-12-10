package com.yifulu.market.api.dto.trade;

public record FinanceOrderLineResponseDTO(
        String lineId,
        String listingId,
        String stockId,
        long contentVersion,
        String title,
        int quantity,
        long goodsCents,
        String priceBasis,
        String disclosureSnapshot,
        String quotationId,
        String fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {}
