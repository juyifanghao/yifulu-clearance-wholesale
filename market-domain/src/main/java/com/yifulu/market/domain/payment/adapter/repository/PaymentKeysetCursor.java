package com.yifulu.market.domain.payment.adapter.repository;

import java.time.Instant;
import java.util.Objects;

/**
 * 资金域降序复合索引（时间倒序 + 主键倒序）游标分页锚点。
 *
 * <p>配合 {@code (created_at DESC, id DESC)} 或 {@code (submitted_at DESC, id DESC)} 复合索引，
 * 实现零 {@code OFFSET} 深分页与无行漂移稳定翻页。
 */
public record PaymentKeysetCursor(Instant timestamp, String id) {
    public PaymentKeysetCursor {
        Objects.requireNonNull(timestamp, "timestamp");
        if (id == null || id.isBlank()) {
            throw new IllegalArgumentException("分页游标 id 不能为空白");
        }
        id = id.strip();
    }
}
