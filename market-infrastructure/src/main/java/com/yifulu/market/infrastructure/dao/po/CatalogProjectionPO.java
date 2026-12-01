package com.yifulu.market.infrastructure.dao.po;

/** One row of catalog_projection. Nullable expiry distinguishes perpetual wholesale offers. */
public record CatalogProjectionPO(String listingId, String scene, String merchantId, String category,
        String spuId, String skuCode, String saleMode, long priceCents, int availableQty,
        String listingState, String merchantState, Long expiresAtMs, String title, String stockId, String targetId) {}
