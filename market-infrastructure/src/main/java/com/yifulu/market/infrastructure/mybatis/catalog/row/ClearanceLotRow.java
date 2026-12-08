package com.yifulu.market.infrastructure.mybatis.catalog.row;

import java.time.LocalDateTime;

/** 清仓批次主表行对象（对应 clearance_lot）。 */
public record ClearanceLotRow(
        String id,
        long version,
        String merchantId,
        String title,
        String categoryCode,
        String saleMode,
        long unitOrLotPriceCents,
        boolean negotiable,
        String disclosureCondition,
        String disclosureDefects,
        Integer disclosureManufactureYear,
        String disclosurePublicLocation,
        String disclosureHandoverTerms,
        String disclosureAfterSalesTerms,
        String disclosurePolicyVersion,
        String disclosureOwnershipDeclaration,
        boolean supportsShip,
        boolean supportsPickup,
        long deliveryFeeCents,
        LocalDateTime expiresAt,
        String fulfillmentMode,
        String supplierId,
        String supplierSkuCode,
        Long supplierCostCents) {}
