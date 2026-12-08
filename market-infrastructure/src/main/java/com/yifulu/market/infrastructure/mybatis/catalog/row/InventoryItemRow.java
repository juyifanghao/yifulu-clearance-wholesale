package com.yifulu.market.infrastructure.mybatis.catalog.row;

/** 实物库存主表行对象（对应 inventory_item，彻底剔除 legacy 盘点与冻结配额列）。 */
public record InventoryItemRow(
        String id,
        long version,
        String merchantId,
        int onHand,
        int reserved,
        int sold,
        boolean replenishable,
        int refundRestockQuota) {}
