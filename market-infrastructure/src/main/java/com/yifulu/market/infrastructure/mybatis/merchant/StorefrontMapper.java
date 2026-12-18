package com.yifulu.market.infrastructure.mybatis.merchant;

import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Param;

/** 商家公开店铺展示表（{@code storefront}）受控 MyBatis Mapper。 */
public interface StorefrontMapper {

    /** 按商家 ID 主键点查公开店铺资料（命中 PRIMARY）。 */
    StorefrontRow selectByMerchantId(@Param("merchantId") String merchantId);

    /** 首次创建商家公开店铺档案。 */
    int insertStorefront(
            @Param("merchantId") String merchantId,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("shopName") String shopName,
            @Param("logoRef") String logoRef,
            @Param("intro") String intro,
            @Param("servicePhone") String servicePhone,
            @Param("pickupAddress") String pickupAddress,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("freightConfigJson") String freightConfigJson);

    /** 基于显式预期版本执行店铺资料乐观锁更新（命中 PRIMARY）。 */
    int updateStorefrontOptimistic(
            @Param("merchantId") String merchantId,
            @Param("shopName") String shopName,
            @Param("logoRef") String logoRef,
            @Param("intro") String intro,
            @Param("servicePhone") String servicePhone,
            @Param("pickupAddress") String pickupAddress,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("freightConfigJson") String freightConfigJson,
            @Param("expectedVersion") long expectedVersion);
}
