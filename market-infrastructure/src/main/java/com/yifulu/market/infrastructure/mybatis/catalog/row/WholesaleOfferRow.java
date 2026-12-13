package com.yifulu.market.infrastructure.mybatis.catalog.row;

import java.time.LocalDateTime;

/** 批发供货主表行对象（对应 wholesale_offer，含合并后的审核发布状态与 JSON 列）。 */
public record WholesaleOfferRow(
        String id,
        long version,
        String merchantId,
        String stockId,
        String spuId,
        String skuCode,
        String title,
        String categoryCode,
        String unit,
        int minOrderQty,
        int purchaseStep,
        long minPriceCents,
        String tiersJson,
        String imagesJson,
        String specsJson,
        String mixedGroupId,
        boolean supportsShip,
        boolean supportsPickup,
        long deliveryFeeCents,
        String description,
        String fulfillmentMode,
        String supplierId,
        String supplierSkuCode,
        Long supplierCostCents,
        String state,
        String reviewReason,
        LocalDateTime publishedAt,
        String baseUnit,
        int unitsPerPackage,
        Long sampleUnitPriceCents,
        int maxSampleQty) {}
