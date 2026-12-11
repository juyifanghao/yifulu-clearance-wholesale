package com.yifulu.market.infrastructure.mybatis.operations.query;

/** 按商家分组计数查询结果行对象。 */
public record MerchantCountRow(String merchantId, long rowCount) {}
