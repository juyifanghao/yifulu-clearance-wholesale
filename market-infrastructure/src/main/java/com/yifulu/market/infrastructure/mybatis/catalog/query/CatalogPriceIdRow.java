package com.yifulu.market.infrastructure.mybatis.catalog.query;

/** 公开商品目录按价格游标排序检索的轻量主键与有效展示单价行对象。 */
public record CatalogPriceIdRow(String id, long sortPriceCents) {}
