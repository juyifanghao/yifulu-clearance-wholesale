package com.yifulu.market.infrastructure.mybatis.catalog;

import com.yifulu.market.domain.catalog.adapter.repository.ListingCatalogEntry;
import com.yifulu.market.domain.catalog.adapter.repository.ListingCatalogIndex;
import com.yifulu.market.domain.catalog.adapter.repository.ListingRelationalRepository;
import com.yifulu.market.domain.catalog.adapter.repository.PublishedCatalogFilter;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.ListingMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ListingRow;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSession;

/** 商品挂牌与公开商城检索关系型 MyBatis 仓储实现。 */
public final class MyBatisListingRelationalRepository implements ListingRelationalRepository {
    private final ListingMapper mapper;

    public MyBatisListingRelationalRepository(SqlSession sqlSession) {
        Objects.requireNonNull(sqlSession, "sqlSession");
        this.mapper = sqlSession.getMapper(ListingMapper.class);
    }

    @Override
    public Optional<Listing> findById(String id) {
        String normalizedId = Checks.text(id, "LISTING_ID", 80);
        ListingRow row = mapper.selectById(normalizedId);
        return row == null ? Optional.empty() : Optional.of(toDomain(row));
    }

    @Override
    public Optional<ListingCatalogEntry> findCatalogEntryById(String id) {
        String normalizedId = Checks.text(id, "LISTING_ID", 80);
        ListingRow row = mapper.selectById(normalizedId);
        return row == null ? Optional.empty() : Optional.of(toCatalogEntry(row));
    }

    @Override
    public Listing insert(Listing listing, ListingCatalogIndex catalogIndex) {
        Objects.requireNonNull(listing, "listing");
        Objects.requireNonNull(catalogIndex, "catalogIndex");
        mapper.insertListing(
                listing.id(),
                listing.version(),
                listing.merchantId(),
                listing.scene(),
                listing.targetId(),
                listing.stockId(),
                catalogIndex.spuId(),
                catalogIndex.categoryCode(),
                catalogIndex.title(),
                catalogIndex.minPriceCents(),
                listing.contentVersion(),
                listing.state(),
                UtcDateTimeCodec.nonNullString(listing.reviewReason()),
                UtcDateTimeCodec.toUtcDateTime(listing.publishedAt()));
        return withNextVersion(listing, listing.version());
    }

    @Override
    public Listing updateWithOptimisticLock(Listing listing, long expectedVersion) {
        Objects.requireNonNull(listing, "listing");
        int updated = mapper.updateListingStateOptimistic(
                listing.id(),
                listing.contentVersion(),
                listing.state(),
                UtcDateTimeCodec.nonNullString(listing.reviewReason()),
                UtcDateTimeCodec.toUtcDateTime(listing.publishedAt()),
                expectedVersion);
        if (updated == 0) {
            throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
        }
        return withNextVersion(listing, expectedVersion + 1);
    }

    @Override
    public Listing updateWithOptimisticLock(
            Listing listing,
            ListingCatalogIndex catalogIndex,
            long expectedVersion) {
        Objects.requireNonNull(listing, "listing");
        Objects.requireNonNull(catalogIndex, "catalogIndex");
        int updated = mapper.updateListingFullOptimistic(
                listing.id(),
                catalogIndex.spuId(),
                catalogIndex.categoryCode(),
                catalogIndex.title(),
                catalogIndex.minPriceCents(),
                listing.contentVersion(),
                listing.state(),
                UtcDateTimeCodec.nonNullString(listing.reviewReason()),
                UtcDateTimeCodec.toUtcDateTime(listing.publishedAt()),
                expectedVersion);
        if (updated == 0) {
            throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
        }
        return withNextVersion(listing, expectedVersion + 1);
    }

    @Override
    public List<ListingCatalogEntry> listByMerchantAndState(
            String merchantId,
            ListingState state,
            MarketScene scene,
            int limit,
            int offset) {
        String normalizedMerchant = Checks.text(merchantId, "MERCHANT_ID", 80);
        Objects.requireNonNull(state, "state");
        validatePagination(limit, offset);
        String sceneCode = scene == null ? null : scene.name();
        return mapper.selectByMerchantAndState(normalizedMerchant, state.name(), sceneCode, limit, offset)
                .stream()
                .map(MyBatisListingRelationalRepository::toCatalogEntry)
                .toList();
    }

    @Override
    public List<ListingCatalogEntry> listForPlatformReview(
            ListingState state,
            MarketScene scene,
            int limit,
            int offset) {
        Objects.requireNonNull(state, "state");
        validatePagination(limit, offset);
        List<ListingRow> rows = scene == null
                ? mapper.selectForPlatformReviewByState(state.name(), limit, offset)
                : mapper.selectForPlatformReviewByStateAndScene(state.name(), scene.name(), limit, offset);
        return rows.stream()
                .map(MyBatisListingRelationalRepository::toCatalogEntry)
                .toList();
    }

    @Override
    public List<ListingCatalogEntry> listPublishedCatalog(PublishedCatalogFilter filter) {
        Objects.requireNonNull(filter, "filter");
        String sceneCode = filter.scene() == null ? null : filter.scene().name();
        String categoryCode = filter.categoryCode().isEmpty() ? null : filter.categoryCode();
        String spuId = filter.spuId().isEmpty() ? null : filter.spuId();
        return mapper.selectPublishedCatalog(sceneCode, categoryCode, spuId, filter.limit(), filter.offset())
                .stream()
                .map(MyBatisListingRelationalRepository::toCatalogEntry)
                .toList();
    }

    private static void validatePagination(int limit, int offset) {
        if (limit < 1 || limit > 200) {
            throw new IllegalArgumentException("limit 必须在 1..200 之间");
        }
        if (offset < 0) {
            throw new IllegalArgumentException("offset 不能为负数");
        }
    }

    private static Listing withNextVersion(Listing listing, long nextVersion) {
        return new Listing(
                listing.id(),
                nextVersion,
                listing.merchantId(),
                listing.scene(),
                listing.targetId(),
                listing.contentVersion(),
                listing.state(),
                listing.reviewReason(),
                UtcDateTimeCodec.truncateToMillis(listing.publishedAt()),
                listing.stockId());
    }

    private static Listing toDomain(ListingRow row) {
        return new Listing(
                row.id(),
                row.version(),
                row.merchantId(),
                row.scene(),
                row.targetId(),
                row.contentVersion(),
                row.state(),
                row.reviewReason(),
                UtcDateTimeCodec.toUtcInstant(row.publishedAt()),
                row.stockId());
    }

    private static ListingCatalogEntry toCatalogEntry(ListingRow row) {
        return new ListingCatalogEntry(
                toDomain(row),
                row.spuId(),
                row.categoryCode(),
                row.title(),
                row.minPriceCents());
    }
}
