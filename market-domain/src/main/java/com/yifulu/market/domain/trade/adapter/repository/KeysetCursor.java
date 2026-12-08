package com.yifulu.market.domain.trade.adapter.repository;

import com.yifulu.market.types.Checks;
import java.time.Instant;

/** 倒序主键游标分页锚点（对应复合索引 created_at DESC, id DESC）。 */
public record KeysetCursor(Instant createdAt, String id) {
    public KeysetCursor {
        Checks.notNull(createdAt, "CURSOR_CREATED_AT");
        id = Checks.text(id, "CURSOR_ID", 80);
    }
}
