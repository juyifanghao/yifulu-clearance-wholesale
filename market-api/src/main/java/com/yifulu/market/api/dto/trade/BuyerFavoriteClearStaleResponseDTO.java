package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.List;

/** 一键清理买家失效商品收藏响应 DTO。 */
public record BuyerFavoriteClearStaleResponseDTO(
        int removedCount,
        int totalCount,
        List<String> removedListingIds) implements HttpData {}
