package com.yifulu.market.infrastructure.mybatis.operations.query;

/** 平台经营看板按交易场景与类目汇总的在售商品数量行对象。 */
public record CatalogCategoryCountRow(String scene, String categoryCode, long publishedCount) {}
