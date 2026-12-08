package com.yifulu.market.domain.catalog.adapter.repository;

import com.yifulu.market.domain.shared.model.valobj.MarketScene;

/** 公开商城在售商品检索过滤条件（仅检索 PUBLISHED 且商家 ACTIVE 的商品，支持 spuId 预留过滤）。 */
public record PublishedCatalogFilter(
        MarketScene scene,
        String categoryCode,
        String spuId,
        int limit,
        int offset) {
    public PublishedCatalogFilter {
        categoryCode = categoryCode == null ? "" : categoryCode.strip();
        spuId = spuId == null ? "" : spuId.strip();
        if (limit < 1 || limit > 200) {
            throw new IllegalArgumentException("limit 必须在 1..200 之间");
        }
        if (offset < 0) {
            throw new IllegalArgumentException("offset 不能为负数");
        }
    }
}
