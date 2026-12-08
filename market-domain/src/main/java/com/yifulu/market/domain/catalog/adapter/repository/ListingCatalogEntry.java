package com.yifulu.market.domain.catalog.adapter.repository;

import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.types.Checks;

/** 挂牌领域聚合与公开目录索引列的组合视图。 */
public record ListingCatalogEntry(
        Listing listing,
        String spuId,
        String categoryCode,
        String title,
        long minPriceCents) {
    public ListingCatalogEntry {
        Checks.notNull(listing, "LISTING");
        spuId = spuId == null ? "" : spuId.strip();
        if (!spuId.isEmpty()) {
            spuId = Checks.text(spuId, "SPU", 80);
        }
        categoryCode = Checks.text(categoryCode, "CATEGORY", 40);
        title = Checks.text(title, "TITLE", 160);
        Checks.amount(minPriceCents);
    }
}
