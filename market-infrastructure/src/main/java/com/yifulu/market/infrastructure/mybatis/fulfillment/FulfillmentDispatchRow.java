package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;

/** 供应商代发派单主表（{@code fulfillment_dispatch}）持久化映射行对象（仅 phone_enc 加密）。 */
public record FulfillmentDispatchRow(
        String id,
        long version,
        String merchantId,
        String orderId,
        String supplierId,
        String scene,
        String receiver,
        String phoneEnc,
        String address,
        String state,
        LocalDateTime createdAt,
        LocalDateTime updatedAt) {}
