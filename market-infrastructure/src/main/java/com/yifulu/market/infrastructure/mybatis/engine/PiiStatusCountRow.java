package com.yifulu.market.infrastructure.mybatis.engine;

/** 单张关系表 PII 加密列合规统计结果行对象。 */
public record PiiStatusCountRow(long unencryptedCount, long staleKeyCount) {}
