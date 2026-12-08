package com.yifulu.market.infrastructure.mybatis.catalog.row;

/** 批发供货主表行对象（对应 wholesale_offer）。 */
public record WholesaleOfferRow(
        String id,
        long version,
        String merchantId,
        String spuId,
        String skuCode,
        String title,
        String categoryCode,
        String unit,
        int minOrderQty,
        int purchaseStep,
        String mixedGroupId,
        boolean supportsShip,
        boolean supportsPickup,
        long deliveryFeeCents,
        String description,
        String fulfillmentMode,
        String supplierId,
        String supplierSkuCode,
        Long supplierCostCents) {}
