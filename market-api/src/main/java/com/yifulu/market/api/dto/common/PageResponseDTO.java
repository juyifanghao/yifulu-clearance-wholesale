package com.yifulu.market.api.dto.common;

import java.util.List;

/** 通用游标分页 HTTP 响应容器，字段与 {@code ReadContracts.pageWith} / {@code ReadPage} 严格对齐。 */
public record PageResponseDTO<T>(List<T> items, String nextCursor) {
    public PageResponseDTO {
        items = items == null ? List.of() : List.copyOf(items);
    }
}
