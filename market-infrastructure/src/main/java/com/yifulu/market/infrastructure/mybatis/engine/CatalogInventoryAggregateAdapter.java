package com.yifulu.market.infrastructure.mybatis.engine;

import com.yifulu.market.domain.catalog.adapter.repository.ListingCatalogIndex;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisCategoryRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisClearanceLotRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisInventoryItemRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisListingRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisMixedBatchPolicyRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisStockReservationRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisWholesaleOfferRelationalRepository;
import java.util.Collection;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.apache.ibatis.session.SqlSession;

/**
 * 商品目录、批发政策与库存预占子域聚合持久化适配器。
 *
 * <p>仅依赖商品与库存子域 MyBatis 仓储，负责 {@code Category}、{@code InventoryItem}、{@code Listing}、
 * {@code ClearanceLot}、{@code MixedBatchPolicy}、{@code WholesaleOffer}、{@code StockReservation}
 * 及商品上架目录索引投影同步。
 */
final class CatalogInventoryAggregateAdapter implements SubdomainAggregateAdapter {
    static final Set<Class<? extends Aggregate>> SUPPORTED_TYPES = Set.of(
            Category.class,
            InventoryItem.class,
            Listing.class,
            ClearanceLot.class,
            MixedBatchPolicy.class,
            WholesaleOffer.class,
            StockReservation.class);

    private final RelationalBatchHydrator batchHydrator;

    CatalogInventoryAggregateAdapter(RelationalBatchHydrator batchHydrator) {
        this.batchHydrator = Objects.requireNonNull(batchHydrator, "batchHydrator");
    }

    @Override
    public Set<Class<? extends Aggregate>> supportedTypes() {
        return SUPPORTED_TYPES;
    }

    @Override
    @SuppressWarnings("unchecked")
    public <T extends Aggregate> Optional<T> find(SqlSession session, Class<T> type, String id) {
        requireSupported(type);
        if (id == null || id.isBlank()) {
            return Optional.empty();
        }
        Optional<? extends Aggregate> found = switch (RelationalAggregateTable.of(type)) {
            case CATEGORY -> new MyBatisCategoryRelationalRepository(session).findByCode(id);
            case INVENTORY_ITEM -> new MyBatisInventoryItemRelationalRepository(session).findById(id);
            case LISTING -> new MyBatisListingRelationalRepository(session).findById(id);
            case CLEARANCE_LOT -> new MyBatisClearanceLotRelationalRepository(session).findById(id);
            case MIXED_BATCH_POLICY -> new MyBatisMixedBatchPolicyRelationalRepository(session).findById(id);
            case WHOLESALE_OFFER -> new MyBatisWholesaleOfferRelationalRepository(session).findById(id);
            case STOCK_RESERVATION -> new MyBatisStockReservationRelationalRepository(session).findById(id);
            default -> throw new IllegalArgumentException("Unsupported catalog/inventory aggregate: " + type.getName());
        };
        return (Optional<T>) found;
    }

    @Override
    @SuppressWarnings("unchecked")
    public <T extends Aggregate> Optional<T> findForUpdate(SqlSession session, Class<T> type, String id) {
        requireSupported(type);
        if (id == null || id.isBlank()) {
            return Optional.empty();
        }
        RelationalAggregateTable table = RelationalAggregateTable.of(type);
        if (table == RelationalAggregateTable.INVENTORY_ITEM) {
            return (Optional<T>) new MyBatisInventoryItemRelationalRepository(session).findByIdForUpdate(id);
        }
        if (table == RelationalAggregateTable.STOCK_RESERVATION) {
            return (Optional<T>) new MyBatisStockReservationRelationalRepository(session).findByIdForUpdate(id);
        }
        return SubdomainAggregateAdapter.super.findForUpdate(session, type, id);
    }

    @Override
    public <T extends Aggregate> Map<String, T> findAllByIds(
            SqlSession session, Class<T> type, Collection<String> ids) {
        requireSupported(type);
        return batchHydrator.findAllByIds(session, type, ids, this::find);
    }

    @Override
    public void save(SqlSession session, Aggregate aggregate, long expectedVersion) {
        requireSupported(aggregate.getClass());
        boolean isInsert = expectedVersion == -1L;
        switch (RelationalAggregateTable.of(aggregate.getClass())) {
            case CATEGORY -> {
                long categoryExpected = isInsert ? 0L : expectedVersion;
                new MyBatisCategoryRelationalRepository(session)
                        .upsertWithOptimisticLock((Category) aggregate, categoryExpected);
            }
            case INVENTORY_ITEM -> {
                var repo = new MyBatisInventoryItemRelationalRepository(session);
                InventoryItem item = (InventoryItem) aggregate;
                if (isInsert) {
                    repo.insert(item);
                } else {
                    repo.updateWithOptimisticLock(item, expectedVersion);
                }
            }
            case LISTING -> saveListing(session, (Listing) aggregate, expectedVersion);
            case CLEARANCE_LOT -> saveClearanceLot(session, (ClearanceLot) aggregate, expectedVersion);
            case MIXED_BATCH_POLICY -> {
                var repo = new MyBatisMixedBatchPolicyRelationalRepository(session);
                MixedBatchPolicy policy = (MixedBatchPolicy) aggregate;
                if (isInsert) {
                    repo.insert(policy);
                } else {
                    repo.updateWithOptimisticLock(policy, expectedVersion);
                }
            }
            case WHOLESALE_OFFER -> saveWholesaleOffer(session, (WholesaleOffer) aggregate, expectedVersion);
            case STOCK_RESERVATION -> {
                var repo = new MyBatisStockReservationRelationalRepository(session);
                StockReservation reservation = (StockReservation) aggregate;
                if (isInsert) {
                    repo.insert(reservation);
                } else {
                    repo.updateWithOptimisticLock(reservation, expectedVersion);
                }
            }
            default -> throw new IllegalArgumentException(
                    "Unsupported catalog/inventory aggregate: " + aggregate.getClass().getName());
        }
    }

    private void saveListing(SqlSession session, Listing listing, long expectedVersion) {
        var repo = new MyBatisListingRelationalRepository(session);
        ListingCatalogIndex catalogIndex = resolveListingCatalogIndex(session, listing);
        if (expectedVersion == -1L) {
            repo.insert(listing, catalogIndex);
            return;
        }
        repo.updateWithOptimisticLock(listing, catalogIndex, expectedVersion);
    }

    private ListingCatalogIndex resolveListingCatalogIndex(SqlSession session, Listing listing) {
        if (MarketScene.CLEARANCE.name().equals(listing.scene())) {
            Optional<ClearanceLot> lot = new MyBatisClearanceLotRelationalRepository(session)
                    .findById(listing.targetId());
            if (lot.isPresent()) {
                return indexOfClearanceLot(lot.get());
            }
        } else if (MarketScene.WHOLESALE.name().equals(listing.scene())) {
            Optional<WholesaleOffer> offer = new MyBatisWholesaleOfferRelationalRepository(session)
                    .findById(listing.targetId());
            if (offer.isPresent()) {
                return indexOfWholesaleOffer(offer.get());
            }
        }
        return new ListingCatalogIndex("", "GENERAL", listing.id(), 0L);
    }

    private void saveClearanceLot(SqlSession session, ClearanceLot lot, long expectedVersion) {
        var repo = new MyBatisClearanceLotRelationalRepository(session);
        if (expectedVersion == -1L) {
            repo.insert(lot);
            return;
        }
        repo.updateWithOptimisticLock(lot, expectedVersion);
        ListingCatalogIndex index = indexOfClearanceLot(lot);
        session.getMapper(RelationalEngineWriteMapper.class).syncListingCatalogIndexByTarget(
                MarketScene.CLEARANCE.name(), lot.id(), index.spuId(), index.categoryCode(),
                index.title(), index.minPriceCents());
    }

    private void saveWholesaleOffer(SqlSession session, WholesaleOffer offer, long expectedVersion) {
        var repo = new MyBatisWholesaleOfferRelationalRepository(session);
        if (expectedVersion == -1L) {
            repo.insert(offer);
            return;
        }
        repo.updateWithOptimisticLock(offer, expectedVersion);
        ListingCatalogIndex index = indexOfWholesaleOffer(offer);
        session.getMapper(RelationalEngineWriteMapper.class).syncListingCatalogIndexByTarget(
                MarketScene.WHOLESALE.name(), offer.id(), index.spuId(), index.categoryCode(),
                index.title(), index.minPriceCents());
    }

    private static ListingCatalogIndex indexOfClearanceLot(ClearanceLot lot) {
        return new ListingCatalogIndex("", lot.category(), lot.title(), lot.unitOrLotPriceCents());
    }

    private static ListingCatalogIndex indexOfWholesaleOffer(WholesaleOffer offer) {
        long minPriceCents = offer.tiers().stream()
                .mapToLong(WholesaleOffer.Tier::unitPriceCents)
                .min()
                .orElse(0L);
        return new ListingCatalogIndex(offer.spuId(), offer.category(), offer.title(), minPriceCents);
    }

    private static void requireSupported(Class<? extends Aggregate> type) {
        if (!SUPPORTED_TYPES.contains(type)) {
            throw new IllegalArgumentException("Unsupported catalog/inventory aggregate: " + type.getName());
        }
    }
}
