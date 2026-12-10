package com.yifulu.market.cases.operations;

import java.util.List;

/** 页面读模型分页；cursor 必须继续，不伪称一次返回全量。 */
public record ReadPage(List<?> items, String nextCursor) {
    public ReadPage {
        items = List.copyOf(items);
    }
}
