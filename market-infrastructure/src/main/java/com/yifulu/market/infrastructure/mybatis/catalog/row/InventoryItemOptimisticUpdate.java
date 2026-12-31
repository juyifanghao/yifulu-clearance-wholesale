package com.yifulu.market.infrastructure.mybatis.catalog.row;

/** 实物库存单句 CASE WHEN 批量乐观锁更新参数行（仅单一规范构造器）。 */
public record InventoryItemOptimisticUpdate(
        String id,
        int onHand,
        int reserved,
        int sold,
        int replenishable,
        int refundRestockQuota,
        long expectedVersion) {}
