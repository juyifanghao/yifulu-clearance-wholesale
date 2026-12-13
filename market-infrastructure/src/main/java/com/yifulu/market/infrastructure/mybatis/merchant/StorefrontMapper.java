package com.yifulu.market.infrastructure.mybatis.merchant;

import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 商家公开店铺展示表（{@code storefront}）受控 MyBatis Mapper。 */
public interface StorefrontMapper {

    /** 按商家 ID 主键点查公开店铺资料（命中 PRIMARY）。 */
    @Select("""
            SELECT merchant_id,
                   version,
                   owner_id,
                   shop_name,
                   logo_ref,
                   intro,
                   service_phone,
                   pickup_address,
                   updated_at,
                   freight_config_json
            FROM storefront
            WHERE merchant_id = #{merchantId}
            """)
    StorefrontRow selectByMerchantId(@Param("merchantId") String merchantId);

    /** 首次创建商家公开店铺档案。 */
    @Insert("""
            INSERT INTO storefront (
                merchant_id,
                version,
                owner_id,
                shop_name,
                logo_ref,
                intro,
                service_phone,
                pickup_address,
                updated_at,
                freight_config_json
            ) VALUES (
                #{merchantId},
                #{version},
                #{ownerId},
                #{shopName},
                #{logoRef},
                #{intro},
                #{servicePhone},
                #{pickupAddress},
                #{updatedAt},
                #{freightConfigJson}
            )
            """)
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
    @Update("""
            UPDATE storefront
            SET version = version + 1,
                shop_name = #{shopName},
                logo_ref = #{logoRef},
                intro = #{intro},
                service_phone = #{servicePhone},
                pickup_address = #{pickupAddress},
                updated_at = #{updatedAt},
                freight_config_json = #{freightConfigJson}
            WHERE merchant_id = #{merchantId}
              AND version = #{expectedVersion}
            """)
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
