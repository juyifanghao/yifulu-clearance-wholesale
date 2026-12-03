package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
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
            projection.updateAvailableQuantity(stock.id(), stock.merchantId(), stock.available());
        } else if (aggregate instanceof ClearanceLot lot) {
            projection.updateClearance(lot.id(), lot.merchantId(), lot.category(), lot.saleMode(),
                    lot.unitOrLotPriceCents(),
                    lot.expiresAt().toEpochMilli(), lot.title());
        } else if (aggregate instanceof WholesaleOffer offer) {
            projection.updateWholesale(offer.id(), offer.merchantId(), offer.category(), offer.spuId(), offer.skuCode(),
                    offer.tiers().get(0).unitPriceCents(), offer.title());
        } else if (aggregate instanceof Listing listing) {
            projection.upsert(listingRow(related, listing));
        }
    }

    private static CatalogProjectionPO listingRow(ReadRepository related, Listing listing) {
        String merchantState = related.find(Merchant.class, listing.merchantId()).map(Merchant::state).orElse("");
        var stock = related.find(InventoryItem.class, listing.stockId()).orElse(null);
        var lot = listing.scene().equals("CLEARANCE")
                ? related.find(ClearanceLot.class, listing.targetId()).orElse(null)
                : null;
        var offer = listing.scene().equals("WHOLESALE")
                ? related.find(WholesaleOffer.class, listing.targetId()).orElse(null)
                : null;
        return listingRow(listing, merchantState, stock, lot, offer);
    }

    static CatalogProjectionPO listingRow(Listing listing, String merchantState, InventoryItem stock,
            ClearanceLot lot, WholesaleOffer offer) {
        if (stock != null && !listing.merchantId().equals(stock.merchantId())
                || lot != null && !listing.merchantId().equals(lot.merchantId())
                || offer != null && !listing.merchantId().equals(offer.merchantId()))
            throw new IllegalStateException("Catalog source merchant mismatch for " + listing.id());
        Aggregate target = lot != null ? lot : offer;
        if ("PUBLISHED".equals(listing.state()) && (target == null || listing.contentVersion() != target.version()))
            throw new IllegalStateException("Published catalog content version mismatch for Listing " + listing.id());
        int availableQty = stock == null ? 0 : stock.available();
        String category = "", spuId = "", skuCode = "", saleMode = "", title = "";
        long priceCents = 0;
        Long expiresAtMs = null;
        if (lot != null) {
            category = lot.category();
            saleMode = lot.saleMode();
            priceCents = lot.unitOrLotPriceCents();
            expiresAtMs = lot.expiresAt().toEpochMilli();
            title = lot.title();
        } else if (offer != null) {
            category = offer.category();
            spuId = offer.spuId();
            skuCode = offer.skuCode();
            priceCents = offer.tiers().get(0).unitPriceCents();
            title = offer.title();
        }
        return new CatalogProjectionPO(listing.id(), listing.scene(), listing.merchantId(), category, spuId,
                skuCode, saleMode, priceCents, availableQty, listing.state(), merchantState, expiresAtMs, title,
                listing.stockId(), listing.targetId());
    }
}
