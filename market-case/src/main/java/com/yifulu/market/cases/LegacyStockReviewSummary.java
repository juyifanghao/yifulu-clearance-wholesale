package com.yifulu.market.cases;

import java.util.List;

/** 历史库存盘点与预占核销复核摘要投影，仅向独立平台售后审核员暴露。 */
public record LegacyStockReviewSummary(
        String stockId,
        String saleMode,
        long version,
        boolean countRequired,
        int onHand,
        int reserved,
        int releaseLimit,
        List<String> pendingOrders) {
    public LegacyStockReviewSummary {
        pendingOrders = List.copyOf(pendingOrders);
    }
}
