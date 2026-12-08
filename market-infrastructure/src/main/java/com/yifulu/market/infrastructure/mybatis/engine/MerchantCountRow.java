package com.yifulu.market.infrastructure.mybatis.engine;

/** 按商家分组计数查询结果行对象。 */
public record MerchantCountRow(String merchantId, long rowCount) {}
