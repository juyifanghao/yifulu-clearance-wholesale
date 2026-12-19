package com.yifulu.market.infrastructure.mybatis.trade;

import com.yifulu.market.domain.trade.adapter.repository.BuyerFavoriteStore;
import com.yifulu.market.domain.trade.model.valobj.BuyerFavorite;
import java.util.Collection;
import java.util.List;
import java.util.Objects;
import org.mybatis.spring.SqlSessionTemplate;

/** 买家云端商品收藏（{@code buyer_favorite}）MyBatis 持久化实现。 */
public final class MyBatisBuyerFavoriteStore implements BuyerFavoriteStore {
    private final SqlSessionTemplate sqlSession;

    public MyBatisBuyerFavoriteStore(SqlSessionTemplate sqlSession) {
        this.sqlSession = Objects.requireNonNull(sqlSession, "sqlSession");
    }

    @Override
    public List<BuyerFavorite> listByOwner(String ownerId) {
        if (ownerId == null || ownerId.isBlank()) {
            return List.of();
        }
        return sqlSession.getMapper(BuyerFavoriteMapper.class)
                .selectByOwner(ownerId.strip())
                .stream()
                .map(row -> new BuyerFavorite(
                        row.ownerId(),
                        row.listingId(),
                        TradeMyBatisSupport.toInstant(row.createdAt())))
                .toList();
    }

    @Override
    public boolean exists(String ownerId, String listingId) {
        if (ownerId == null || ownerId.isBlank() || listingId == null || listingId.isBlank()) {
            return false;
        }
        return sqlSession.getMapper(BuyerFavoriteMapper.class)
                .selectExists(ownerId.strip(), listingId.strip()) != null;
    }

    @Override
    public int countByOwner(String ownerId) {
        if (ownerId == null || ownerId.isBlank()) {
            return 0;
        }
        return sqlSession.getMapper(BuyerFavoriteMapper.class).countByOwner(ownerId.strip());
    }

    @Override
    public void insertIgnore(BuyerFavorite favorite) {
        Objects.requireNonNull(favorite, "favorite");
        sqlSession.getMapper(BuyerFavoriteMapper.class).insertIgnore(
                favorite.ownerId(),
                favorite.listingId(),
                TradeMyBatisSupport.toUtcDateTime(favorite.createdAt()));
    }

    @Override
    public boolean delete(String ownerId, String listingId) {
        if (ownerId == null || ownerId.isBlank() || listingId == null || listingId.isBlank()) {
            return false;
        }
        return sqlSession.getMapper(BuyerFavoriteMapper.class)
                .deleteFavorite(ownerId.strip(), listingId.strip()) == 1;
    }

    @Override
    public int deleteByListingIds(String ownerId, Collection<String> listingIds) {
        if (ownerId == null || ownerId.isBlank() || listingIds == null || listingIds.isEmpty()) {
            return 0;
        }
        List<String> cleaned = listingIds.stream()
                .filter(id -> id != null && !id.isBlank())
                .map(String::strip)
                .distinct()
                .toList();
        if (cleaned.isEmpty()) {
            return 0;
        }
        return sqlSession.getMapper(BuyerFavoriteMapper.class).deleteByListingIds(ownerId.strip(), cleaned);
    }

    @Override
    public int deleteAllByOwner(String ownerId) {
        if (ownerId == null || ownerId.isBlank()) {
            return 0;
        }
        return sqlSession.getMapper(BuyerFavoriteMapper.class).deleteAllByOwner(ownerId.strip());
    }
}
