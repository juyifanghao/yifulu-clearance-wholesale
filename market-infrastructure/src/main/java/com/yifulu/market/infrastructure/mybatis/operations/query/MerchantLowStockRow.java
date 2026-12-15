package com.yifulu.market.infrastructure.mybatis.operations.query;

/** 目录看板商家维度分场景（批发 / 清仓）低库存统计结果行对象。 */
public record MerchantLowStockRow(long wholesaleLowStock, long clearanceLowStock) {}
