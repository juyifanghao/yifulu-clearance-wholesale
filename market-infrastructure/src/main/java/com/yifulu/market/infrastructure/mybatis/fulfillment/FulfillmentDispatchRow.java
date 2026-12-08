package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;

/** 供应商代发派单主表（{@code fulfillment_dispatch}）持久化映射行对象。 */
public record FulfillmentDispatchRow(
        String id,
        long version,
        String merchantId,
        String orderId,
        String supplierId,
        String scene,
        String receiverEnc,
        String phoneEnc,
        String addressEnc,
        String state,
        LocalDateTime createdAt,
        LocalDateTime updatedAt) {}
