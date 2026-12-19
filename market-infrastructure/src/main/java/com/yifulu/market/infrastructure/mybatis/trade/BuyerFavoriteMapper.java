package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 买家云端商品收藏（{@code buyer_favorite}）受控 MyBatis Mapper（SQL 定义于 trade/BuyerFavoriteMapper.xml）。 */
public interface BuyerFavoriteMapper {

    List<BuyerFavoriteRow> selectByOwner(@Param("ownerId") String ownerId);

    String selectExists(@Param("ownerId") String ownerId, @Param("listingId") String listingId);

    int countByOwner(@Param("ownerId") String ownerId);

    int insertIgnore(
            @Param("ownerId") String ownerId,
            @Param("listingId") String listingId,
            @Param("createdAt") LocalDateTime createdAt);

    int deleteFavorite(@Param("ownerId") String ownerId, @Param("listingId") String listingId);

    int deleteByListingIds(
            @Param("ownerId") String ownerId,
            @Param("listingIds") Collection<String> listingIds);

    int deleteAllByOwner(@Param("ownerId") String ownerId);
}
