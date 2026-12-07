package com.yifulu.market.domain.operations.adapter.repository;

import java.time.Instant;
import java.util.List;
import java.util.Objects;

/**
 * 运维、对账、审计与通知域的时间+主键复合游标（Keyset）稳定分页结果。
 *
 * <p>配合索引 {@code (..., timeCol DESC, id DESC)} 顺序翻页，避免深分页 {@code OFFSET}
 * 扫描放大以及并发写入时的分页漂移。
 */
public record OperationsKeysetPage<T>(
        List<T> items,
        Instant nextCursorTime,
        String nextCursorId,
        boolean hasMore) {
    public OperationsKeysetPage {
        Objects.requireNonNull(items, "items");
        items = List.copyOf(items);
        if (hasMore && (nextCursorTime == null || nextCursorId == null || nextCursorId.isBlank())) {
            throw new IllegalArgumentException("存在下一页时 nextCursorTime 与 nextCursorId 均不能为空");
        }
        if (!hasMore) {
            nextCursorTime = null;
            nextCursorId = null;
        }
    }

    /** 构造空分页结果。 */
    public static <T> OperationsKeysetPage<T> empty() {
        return new OperationsKeysetPage<>(List.of(), null, null, false);
    }
}
