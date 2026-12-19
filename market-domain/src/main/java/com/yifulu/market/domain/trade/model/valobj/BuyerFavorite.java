package com.yifulu.market.domain.trade.model.valobj;

import com.yifulu.market.types.Checks;
import java.time.Instant;

/** 买家云端商品收藏记录。 */
public record BuyerFavorite(
        String ownerId,
        String listingId,
        Instant createdAt) {

    public static final int MAX_FAVORITES_PER_BUYER = 60;

    public BuyerFavorite {
        ownerId = Checks.text(ownerId, "OWNER_ID", 80);
        listingId = Checks.text(listingId, "LISTING_ID", 80);
    }
}
