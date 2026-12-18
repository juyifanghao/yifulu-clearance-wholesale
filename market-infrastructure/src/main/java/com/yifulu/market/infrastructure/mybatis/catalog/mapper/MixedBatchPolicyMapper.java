package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.MixedBatchPolicyRow;
import org.apache.ibatis.annotations.Param;

/** 批发混批策略受控 MyBatis Mapper。 */
public interface MixedBatchPolicyMapper {
    MixedBatchPolicyRow selectById(@Param("id") String id);

    MixedBatchPolicyRow selectByIdAndMerchantId(
            @Param("id") String id,
            @Param("merchantId") String merchantId);

    int insertPolicy(
            @Param("id") String id,
            @Param("version") long version,
            @Param("merchantId") String merchantId,
            @Param("thresholdType") String thresholdType,
            @Param("minimumValue") long minimumValue,
            @Param("waiveSkuMinimum") int waiveSkuMinimum,
            @Param("quantityUnit") String quantityUnit,
            @Param("enabled") int enabled);

    int updatePolicyOptimistic(
            @Param("id") String id,
            @Param("thresholdType") String thresholdType,
            @Param("minimumValue") long minimumValue,
            @Param("waiveSkuMinimum") int waiveSkuMinimum,
            @Param("quantityUnit") String quantityUnit,
            @Param("enabled") int enabled,
            @Param("expectedVersion") long expectedVersion);
}
