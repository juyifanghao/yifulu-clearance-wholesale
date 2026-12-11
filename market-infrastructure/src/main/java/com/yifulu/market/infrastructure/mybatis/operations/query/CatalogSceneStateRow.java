package com.yifulu.market.infrastructure.mybatis.operations.query;

/** 商品目录看板按交易场景与挂牌状态汇总结果行对象。 */
public record CatalogSceneStateRow(String scene, String state, long totalCount, long activeCount) {}
