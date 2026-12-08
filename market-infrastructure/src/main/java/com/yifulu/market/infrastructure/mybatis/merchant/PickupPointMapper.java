package com.yifulu.market.infrastructure.mybatis.merchant;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 卖家自提网点表（{@code pickup_point}）受控 MyBatis Mapper。 */
public interface PickupPointMapper {

    /** 按自提点主键点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   name,
                   address_enc,
                   contact_phone_enc,
                   business_hours,
                   enabled,
                   updated_at
            FROM pickup_point
            WHERE id = #{id}
            """)
    PickupPointEntityRow selectById(@Param("id") String id);

    /** 按自提点主键与归属商家联合点查，阻断跨商家混淆代理人访问（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   name,
                   address_enc,
                   contact_phone_enc,
                   business_hours,
                   enabled,
                   updated_at
            FROM pickup_point
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    PickupPointEntityRow selectByIdAndMerchantId(@Param("id") String id, @Param("merchantId") String merchantId);

    /**
     * 按商家游标分页读取已启用自提点（单条 SQL 命中 ix_pickup_point_merchant_enabled 复合索引）。
     *
     * <p>显式声明 {@code USE INDEX (ix_pickup_point_merchant_enabled)} 防止在超级商家占全表 99% 行（W6 场景）
     * 时 MySQL 8.0 {@code prefer_ordering_index} 启发式退回扫描 {@code PRIMARY} 并在大段停用网点上放大扫描行。
     */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   name,
                   address_enc,
                   contact_phone_enc,
                   business_hours,
                   enabled,
                   updated_at
            FROM pickup_point USE INDEX (ix_pickup_point_merchant_enabled)
            WHERE merchant_id = #{merchantId}
              AND enabled = 1
              AND id > #{afterId}
            ORDER BY id ASC
            LIMIT #{limit}
            """)
    List<PickupPointEntityRow> selectEnabledByMerchantKeyset(
            @Param("merchantId") String merchantId,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 统计商家已启用自提点总数（命中 ix_pickup_point_merchant_enabled 覆盖索引）。 */
    @Select("""
            SELECT COUNT(*)
            FROM pickup_point
            WHERE merchant_id = #{merchantId}
              AND enabled = 1
            """)
    long countEnabledByMerchant(@Param("merchantId") String merchantId);

    /** 新增自提网点记录。 */
    @Insert("""
            INSERT INTO pickup_point (
                id,
                version,
                merchant_id,
                name,
                address_enc,
                contact_phone_enc,
                business_hours,
                enabled,
                updated_at
            ) VALUES (
                #{id},
                #{version},
                #{merchantId},
                #{name},
                #{addressEnc},
                #{contactPhoneEnc},
                #{businessHours},
                #{enabled},
                #{updatedAt}
            )
            """)
    int insertPickupPoint(
            @Param("id") String id,
            @Param("version") long version,
            @Param("merchantId") String merchantId,
            @Param("name") String name,
            @Param("addressEnc") String addressEnc,
            @Param("contactPhoneEnc") String contactPhoneEnc,
            @Param("businessHours") String businessHours,
            @Param("enabled") boolean enabled,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 基于主键、所属商家与显式版本号执行乐观锁更新（命中 PRIMARY）。 */
    @Update("""
            UPDATE pickup_point
            SET version = version + 1,
                name = #{name},
                address_enc = #{addressEnc},
                contact_phone_enc = #{contactPhoneEnc},
                business_hours = #{businessHours},
                enabled = #{enabled},
                updated_at = #{updatedAt}
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
              AND version = #{expectedVersion}
            """)
    int updatePickupPointOptimistic(
            @Param("id") String id,
            @Param("merchantId") String merchantId,
            @Param("name") String name,
            @Param("addressEnc") String addressEnc,
            @Param("contactPhoneEnc") String contactPhoneEnc,
            @Param("businessHours") String businessHours,
            @Param("enabled") boolean enabled,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);
}
