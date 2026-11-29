package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.dao.CatalogProjectionDao;
import com.yifulu.market.infrastructure.dao.po.CatalogProjectionPO;
import java.sql.Connection;
import java.sql.SQLException;

/** Maintains the catalog projection on the snapshot writer's transaction connection. */
final class JdbcCatalogProjection {
    private JdbcCatalogProjection() {
    }

    static void sync(Connection connection, ReadRepository related, Aggregate aggregate) throws SQLException {
        var projection = new CatalogProjectionDao(connection);
        if (aggregate instanceof Merchant merchant) {
            projection.updateMerchantState(merchant.id(), merchant.state());
        } else if (aggregate instanceof InventoryItem stock) {
            projection.updateAvailableQuantity(stock.id(), stock.available());
        } else if (aggregate instanceof ClearanceLot lot) {
            projection.updateClearance(lot.id(), lot.category(), lot.saleMode(), lot.unitOrLotPriceCents(),
                    lot.expiresAt().toEpochMilli(), lot.title());
        } else if (aggregate instanceof WholesaleOffer offer) {
            projection.updateWholesale(offer.id(), offer.category(), offer.spuId(), offer.skuCode(),
                    offer.tiers().get(0).unitPriceCents(), offer.title());
        } else if (aggregate instanceof Listing listing) {
            projection.upsert(listingRow(related, listing));
        }
    }

    private static CatalogProjectionPO listingRow(ReadRepository related, Listing listing) {
        String merchantState = related.find(Merchant.class, listing.merchantId()).map(Merchant::state).orElse("");
        int availableQty = related.find(InventoryItem.class, listing.targetId()).map(InventoryItem::available)
                .orElse(0);
        String category = "", spuId = "", skuCode = "", saleMode = "", title = "";
        long priceCents = 0;
        Long expiresAtMs = null;
        if (listing.scene().equals("CLEARANCE")) {
            var clearanceLot = related.find(ClearanceLot.class, listing.targetId());
            if (clearanceLot.isPresent()) {
                var lot = clearanceLot.get();
                category = lot.category();
                saleMode = lot.saleMode();
                priceCents = lot.unitOrLotPriceCents();
                expiresAtMs = lot.expiresAt().toEpochMilli();
                title = lot.title();
            }
        } else {
            var wholesaleOffer = related.find(WholesaleOffer.class, listing.targetId());
            if (wholesaleOffer.isPresent()) {
                var offer = wholesaleOffer.get();
                category = offer.category();
                spuId = offer.spuId();
                skuCode = offer.skuCode();
                priceCents = offer.tiers().get(0).unitPriceCents();
                title = offer.title();
            }
        }
        return new CatalogProjectionPO(listing.id(), listing.scene(), listing.merchantId(), category, spuId,
                skuCode, saleMode, priceCents, availableQty, listing.state(), merchantState, expiresAtMs, title);
    }
}
