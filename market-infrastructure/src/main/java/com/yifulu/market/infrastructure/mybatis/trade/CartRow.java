package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;

/** 进货车主表只读行模型（对应 cart）。 */
public record CartRow(
        String id,
        long version,
        String ownerId,
        LocalDateTime updatedAt) {}
