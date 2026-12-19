package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.common.HttpData;

/** 切换买家商品收藏状态响应 DTO。 */
public record BuyerFavoriteToggleResponseDTO(String listingId, boolean favorited, int totalCount)
        implements
            HttpData {}
