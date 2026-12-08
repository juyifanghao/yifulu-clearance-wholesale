package com.yifulu.market.domain.merchant.adapter.repository;

import java.util.List;
import java.util.Objects;

/**
 * 基于主键游标（Keyset）的稳定分页结果。
 *
 * <p>调用方使用 {@code nextCursorId} 作为下一页的 {@code afterId}/{@code cursorId}，
 * 避免深分页 {@code OFFSET} 扫描放大与翻页过程行漂移。
 */
public record KeysetPage<T>(List<T> items, String nextCursorId, boolean hasMore) {
    public KeysetPage {
        Objects.requireNonNull(items, "items");
        items = List.copyOf(items);
        if (hasMore && (nextCursorId == null || nextCursorId.isBlank())) {
            throw new IllegalArgumentException("存在下一页时 nextCursorId 不能为空");
        }
        if (!hasMore) {
            nextCursorId = null;
        }
    }

    /** 构造空分页结果。 */
    public static <T> KeysetPage<T> empty() {
        return new KeysetPage<>(List.of(), null, false);
    }
}
