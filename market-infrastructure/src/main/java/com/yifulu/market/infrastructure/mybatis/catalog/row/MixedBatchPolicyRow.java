package com.yifulu.market.infrastructure.mybatis.catalog.row;

/** 批发混批策略主表行对象（对应 mixed_batch_policy）。 */
public record MixedBatchPolicyRow(
        String id,
        long version,
        String merchantId,
        String thresholdType,
        long minimumValue,
        boolean waiveSkuMinimum,
        String quantityUnit,
        boolean enabled) {}
