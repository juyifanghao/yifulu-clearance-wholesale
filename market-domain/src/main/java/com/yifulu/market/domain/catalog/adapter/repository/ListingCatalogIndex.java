package com.yifulu.market.domain.catalog.adapter.repository;

import com.yifulu.market.types.Checks;

/** 挂牌商品公开目录索引元信息（对应 listing 表冗余检索列，含阶段 3 预留 spuId）。 */
public record ListingCatalogIndex(
        String spuId,
        String categoryCode,
        String title,
        long minPriceCents) {
    public ListingCatalogIndex {
        spuId = spuId == null ? "" : spuId.strip();
        if (!spuId.isEmpty()) {
            spuId = Checks.text(spuId, "SPU", 80);
        }
        categoryCode = Checks.text(categoryCode, "CATEGORY", 40);
        title = Checks.text(title, "TITLE", 160);
        Checks.amount(minPriceCents);
    }
}
