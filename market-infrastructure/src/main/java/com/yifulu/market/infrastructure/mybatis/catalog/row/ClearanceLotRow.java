package com.yifulu.market.infrastructure.mybatis.catalog.row;

import java.time.LocalDateTime;

/** 清仓批次主表行对象（对应 clearance_lot，含合并后的审核发布状态与 images_json）。 */
public record ClearanceLotRow(
        String id,
        long version,
        String merchantId,
        String stockId,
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
        String imagesJson,
        String flawHotspotsJson,
        boolean supportsShip,
        boolean supportsPickup,
        long deliveryFeeCents,
        LocalDateTime expiresAt,
        String fulfillmentMode,
        String supplierId,
        String supplierSkuCode,
        Long supplierCostCents,
        String state,
        String reviewReason,
        LocalDateTime publishedAt,
        String baseUnit,
        int unitsPerPackage,
        String allowedPickupPointIdsJson) {}
