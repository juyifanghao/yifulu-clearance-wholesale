package com.yifulu.market.infrastructure.mybatis.operations.query;

/** 按状态分组计数查询结果行对象。 */
public record StateCountRow(String stateKey, long rowCount) {}
