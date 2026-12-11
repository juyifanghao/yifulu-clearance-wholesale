package com.yifulu.market.infrastructure.mybatis.operations.query;

import java.time.LocalDateTime;

/** 关系型读侧按最新时间游标分页的轻量主键与时间戳行对象。 */
public record KeyTimestampRow(String id, LocalDateTime sortTime) {}
