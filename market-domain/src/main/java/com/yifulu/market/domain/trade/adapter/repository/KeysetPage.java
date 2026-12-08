package com.yifulu.market.domain.trade.adapter.repository;

import java.util.List;

/** 通用游标分页结果值对象（零 COUNT(*) 与零深翻页 OFFSET 退化）。 */
public record KeysetPage<T>(List<T> items, boolean hasMore, KeysetCursor nextCursor) {
    public KeysetPage {
        items = items == null ? List.of() : List.copyOf(items);
    }

    /** 返回空分页结果。 */
    public static <T> KeysetPage<T> empty() {
        return new KeysetPage<>(List.of(), false, null);
    }
}
