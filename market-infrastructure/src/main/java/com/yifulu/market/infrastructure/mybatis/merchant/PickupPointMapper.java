package com.yifulu.market.infrastructure.mybatis.merchant;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 卖家自提网点表（{@code pickup_point}）受控 MyBatis Mapper。 */
public interface PickupPointMapper {

    /** 按自提点主键点查（命中 PRIMARY）。 */
    PickupPointEntityRow selectById(@Param("id") String id);

    /** 按自提点主键与归属商家联合点查，阻断跨商家混淆代理人访问（命中 PRIMARY）。 */
    PickupPointEntityRow selectByIdAndMerchantId(@Param("id") String id, @Param("merchantId") String merchantId);

    /**
     * 按商家游标分页读取已启用自提点（单条 SQL 命中 ix_pickup_point_merchant_enabled 复合索引）。
     */
    List<PickupPointEntityRow> selectEnabledByMerchantKeyset(
            @Param("merchantId") String merchantId,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 统计商家已启用自提点总数（命中 ix_pickup_point_merchant_enabled 覆盖索引）。 */
    long countEnabledByMerchant(@Param("merchantId") String merchantId);

    /** 新增自提网点记录。 */
    int insertPickupPoint(
            @Param("id") String id,
            @Param("version") long version,
            @Param("merchantId") String merchantId,
            @Param("name") String name,
            @Param("address") String address,
            @Param("contactPhone") String contactPhone,
            @Param("businessHours") String businessHours,
            @Param("enabled") boolean enabled,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("supportsHeavyClearance") boolean supportsHeavyClearance);

    /** 基于主键、所属商家与显式版本号执行乐观锁更新（命中 PRIMARY）。 */
    int updatePickupPointOptimistic(
            @Param("id") String id,
            @Param("merchantId") String merchantId,
            @Param("name") String name,
            @Param("address") String address,
            @Param("contactPhone") String contactPhone,
            @Param("businessHours") String businessHours,
            @Param("enabled") boolean enabled,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("supportsHeavyClearance") boolean supportsHeavyClearance,
            @Param("expectedVersion") long expectedVersion);
}
