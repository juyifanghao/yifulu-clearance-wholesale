package com.yifulu.market.infrastructure.mybatis.catalog;

import com.yifulu.market.infrastructure.mybatis.catalog.mapper.CategoryMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.ClearanceLotMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.InventoryItemMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.ListingMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.MixedBatchPolicyMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.StockReservationMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.WholesaleOfferMapper;
import java.util.List;

/** 业务域 #3（类目、挂牌、清仓、批发、混批、库存与预占）全量受控 MyBatis Mapper 注册清单。 */
public final class CatalogInventoryMappers {
    private static final List<Class<?>> ALL_MAPPERS = List.of(
            CategoryMapper.class,
            ListingMapper.class,
            ClearanceLotMapper.class,
            MixedBatchPolicyMapper.class,
            WholesaleOfferMapper.class,
            InventoryItemMapper.class,
            StockReservationMapper.class);

    private CatalogInventoryMappers() {
    }

    public static List<Class<?>> all() {
        return ALL_MAPPERS;
    }
}
