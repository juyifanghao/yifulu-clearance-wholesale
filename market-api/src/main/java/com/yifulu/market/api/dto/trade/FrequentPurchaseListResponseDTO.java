package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.List;

/** 买家常购清单响应（按 orderCount DESC, lastPurchasedAt DESC, listingId ASC 排序）。 */
public record FrequentPurchaseListResponseDTO(
        List<FrequentPurchaseItemResponseDTO> items,
        int totalCount,
        Instant generatedAt) implements HttpData {}
