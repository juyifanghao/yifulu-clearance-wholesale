package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.List;

/** 买家云端商品收藏列表响应 DTO。 */
public record BuyerFavoriteListResponseDTO(
        List<BuyerFavoriteItemResponseDTO> items,
        List<String> staleListingIds) implements HttpData {}
