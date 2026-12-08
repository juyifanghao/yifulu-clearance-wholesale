package com.yifulu.market.domain.payment.adapter.repository;

import java.util.List;
import java.util.Objects;

/**
 * 资金域基于时间与主键复合游标（Keyset）的只读分页结果。
 *
 * <p>调用方持 {@code nextCursor} 请求下一页，彻底规避大偏移量 {@code OFFSET} 扫描放大。
 */
public record PaymentKeysetPage<T>(List<T> items, PaymentKeysetCursor nextCursor, boolean hasMore) {
    public PaymentKeysetPage {
        Objects.requireNonNull(items, "items");
        items = List.copyOf(items);
        if (hasMore && nextCursor == null) {
            throw new IllegalArgumentException("存在下一页时 nextCursor 不能为空");
        }
        if (!hasMore) {
            nextCursor = null;
        }
    }

    /** 构造空分页结果。 */
    public static <T> PaymentKeysetPage<T> empty() {
        return new PaymentKeysetPage<>(List.of(), null, false);
    }
}
