package com.yifulu.market.infrastructure.mybatis.engine;

import java.time.LocalDateTime;

/** 关系型引擎按最新时间游标分页的轻量主键与时间戳行对象。 */
public record KeyTimestampRow(String id, LocalDateTime sortTime) {}
