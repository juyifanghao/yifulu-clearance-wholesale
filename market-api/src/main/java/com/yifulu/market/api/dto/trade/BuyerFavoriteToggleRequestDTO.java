package com.yifulu.market.api.dto.trade;

import jakarta.validation.constraints.NotBlank;

/** 切换买家商品收藏状态请求 DTO。 */
public record BuyerFavoriteToggleRequestDTO(@NotBlank String listingId) {}
