package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.MixedBatchPolicyRow;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 批发混批策略受控 MyBatis Mapper。 */
public interface MixedBatchPolicyMapper {
    @Select("""
            SELECT id, version, merchant_id, threshold_type, minimum_value,
                   waive_sku_minimum, quantity_unit, enabled
            FROM mixed_batch_policy
            WHERE id = #{id}
            """)
    MixedBatchPolicyRow selectById(@Param("id") String id);

    @Select("""
            SELECT id, version, merchant_id, threshold_type, minimum_value,
                   waive_sku_minimum, quantity_unit, enabled
            FROM mixed_batch_policy
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    MixedBatchPolicyRow selectByIdAndMerchantId(
            @Param("id") String id,
            @Param("merchantId") String merchantId);

    @Insert("""
            INSERT INTO mixed_batch_policy (
                id, version, merchant_id, threshold_type, minimum_value,
                waive_sku_minimum, quantity_unit, enabled, created_at, updated_at
            ) VALUES (
                #{id}, #{version}, #{merchantId}, #{thresholdType}, #{minimumValue},
                #{waiveSkuMinimum}, #{quantityUnit}, #{enabled}, CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3)
            )
            """)
    int insertPolicy(
            @Param("id") String id,
            @Param("version") long version,
            @Param("merchantId") String merchantId,
            @Param("thresholdType") String thresholdType,
            @Param("minimumValue") long minimumValue,
            @Param("waiveSkuMinimum") int waiveSkuMinimum,
            @Param("quantityUnit") String quantityUnit,
            @Param("enabled") int enabled);

    @Update("""
            UPDATE mixed_batch_policy
            SET threshold_type = #{thresholdType},
                minimum_value = #{minimumValue},
                waive_sku_minimum = #{waiveSkuMinimum},
                quantity_unit = #{quantityUnit},
                enabled = #{enabled},
                version = version + 1,
                updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updatePolicyOptimistic(
            @Param("id") String id,
            @Param("thresholdType") String thresholdType,
            @Param("minimumValue") long minimumValue,
            @Param("waiveSkuMinimum") int waiveSkuMinimum,
            @Param("quantityUnit") String quantityUnit,
            @Param("enabled") int enabled,
            @Param("expectedVersion") long expectedVersion);
}
