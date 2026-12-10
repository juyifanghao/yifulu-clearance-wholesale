package com.yifulu.market.infrastructure.mybatis.catalog.row;

/** 商品类目主表行对象（对应 category）。 */
public record CategoryRow(
        String code,
        long version,
        String name,
        String parentCode,
        String scenesJson,
        int sortOrder,
        boolean enabled) {}
