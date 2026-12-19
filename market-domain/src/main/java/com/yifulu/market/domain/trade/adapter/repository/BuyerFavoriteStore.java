package com.yifulu.market.domain.trade.adapter.repository;

import com.yifulu.market.domain.trade.model.valobj.BuyerFavorite;
import java.util.Collection;
import java.util.List;

/** 买家云端商品收藏持久化端口。 */
public interface BuyerFavoriteStore {

    /** 按收藏时间倒序返回指定买家的全部收藏记录。 */
    List<BuyerFavorite> listByOwner(String ownerId);

    /** 判断指定商品是否已被该买家收藏。 */
    boolean exists(String ownerId, String listingId);

    /** 统计指定买家当前收藏总数。 */
    int countByOwner(String ownerId);

    /** 写入收藏记录（若已存在则忽略）。 */
    void insertIgnore(BuyerFavorite favorite);

    /** 删除单条收藏记录，实际删除返回 {@code true}。 */
    boolean delete(String ownerId, String listingId);

    /** 批量删除指定商品 ID 集合的失效收藏，返回实际删除条数。 */
    int deleteByListingIds(String ownerId, Collection<String> listingIds);

    /** 清空指定买家的全部收藏记录（账号注销清理），返回实际删除条数。 */
    int deleteAllByOwner(String ownerId);
}
