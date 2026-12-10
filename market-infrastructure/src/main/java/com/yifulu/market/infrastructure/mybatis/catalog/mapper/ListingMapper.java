package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.ListingRow;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 商品挂牌审核与公开目录受控 MyBatis Mapper。 */
public interface ListingMapper {
    @Select("""
            SELECT id, version, merchant_id, scene, target_id, stock_id, spu_id,
                   category_code, title, min_price_cents, content_version, state,
                   review_reason, published_at
            FROM listing
            WHERE id = #{id}
            """)
    ListingRow selectById(@Param("id") String id);

    @Select("""
            SELECT id, version, merchant_id, scene, target_id, stock_id, spu_id,
                   category_code, title, min_price_cents, content_version, state,
                   review_reason, published_at
            FROM listing
            WHERE id = #{id}
            FOR UPDATE
            """)
    ListingRow selectByIdForUpdate(@Param("id") String id);

    @Insert("""
            INSERT INTO listing (
                id, version, merchant_id, scene, target_id, stock_id, spu_id,
                category_code, title, min_price_cents, content_version, state,
                review_reason, published_at, created_at, updated_at
            ) VALUES (
                #{id}, #{version}, #{merchantId}, #{scene}, #{targetId}, #{stockId}, #{spuId},
                #{categoryCode}, #{title}, #{minPriceCents}, #{contentVersion}, #{state},
                #{reviewReason}, #{publishedAt}, CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3)
            )
            """)
    int insertListing(
            @Param("id") String id,
            @Param("version") long version,
            @Param("merchantId") String merchantId,
            @Param("scene") String scene,
            @Param("targetId") String targetId,
            @Param("stockId") String stockId,
            @Param("spuId") String spuId,
            @Param("categoryCode") String categoryCode,
            @Param("title") String title,
            @Param("minPriceCents") long minPriceCents,
            @Param("contentVersion") long contentVersion,
            @Param("state") String state,
            @Param("reviewReason") String reviewReason,
            @Param("publishedAt") LocalDateTime publishedAt);

    @Update("""
            UPDATE listing
            SET content_version = #{contentVersion},
                state = #{state},
                review_reason = #{reviewReason},
                published_at = #{publishedAt},
                version = version + 1,
                updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateListingStateOptimistic(
            @Param("id") String id,
            @Param("contentVersion") long contentVersion,
            @Param("state") String state,
            @Param("reviewReason") String reviewReason,
            @Param("publishedAt") LocalDateTime publishedAt,
            @Param("expectedVersion") long expectedVersion);

    @Update("""
            UPDATE listing
            SET spu_id = #{spuId},
                category_code = #{categoryCode},
                title = #{title},
                min_price_cents = #{minPriceCents},
                content_version = #{contentVersion},
                state = #{state},
                review_reason = #{reviewReason},
                published_at = #{publishedAt},
                version = version + 1,
                updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateListingFullOptimistic(
            @Param("id") String id,
            @Param("spuId") String spuId,
            @Param("categoryCode") String categoryCode,
            @Param("title") String title,
            @Param("minPriceCents") long minPriceCents,
            @Param("contentVersion") long contentVersion,
            @Param("state") String state,
            @Param("reviewReason") String reviewReason,
            @Param("publishedAt") LocalDateTime publishedAt,
            @Param("expectedVersion") long expectedVersion);

    /** 过渡期同步商品审核/上架状态至 listing 索引表（以 ClearanceLot/WholesaleOffer 乐观锁为准，待 Phase C 删表）。 */
    @Update("""
            UPDATE listing
            SET stock_id = #{stockId},
                spu_id = #{spuId},
                category_code = #{categoryCode},
                title = #{title},
                min_price_cents = #{minPriceCents},
                content_version = #{contentVersion},
                state = #{state},
                review_reason = #{reviewReason},
                published_at = #{publishedAt},
                version = #{version},
                updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = #{id}
            """)
    int updateListingProjectionById(
            @Param("id") String id,
            @Param("stockId") String stockId,
            @Param("spuId") String spuId,
            @Param("categoryCode") String categoryCode,
            @Param("title") String title,
            @Param("minPriceCents") long minPriceCents,
            @Param("contentVersion") long contentVersion,
            @Param("state") String state,
            @Param("reviewReason") String reviewReason,
            @Param("publishedAt") LocalDateTime publishedAt,
            @Param("version") long version);

    /** 商家视角按状态与可选场景分页，命中 ix_listing_merchant_state。 */
    @Select("""
            <script>
            SELECT id, version, merchant_id, scene, target_id, stock_id, spu_id,
                   category_code, title, min_price_cents, content_version, state,
                   review_reason, published_at
            FROM listing
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
              <if test="scene != null and scene != ''">
                AND scene = #{scene}
              </if>
            ORDER BY updated_at DESC, id DESC
            LIMIT #{limit} OFFSET #{offset}
            </script>
            """)
    List<ListingRow> selectByMerchantAndState(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("scene") String scene,
            @Param("limit") int limit,
            @Param("offset") int offset);

    /** 平台审核全场景分页，命中 ix_listing_public_browse 前缀 (state)。 */
    @Select("""
            SELECT id, version, merchant_id, scene, target_id, stock_id, spu_id,
                   category_code, title, min_price_cents, content_version, state,
                   review_reason, published_at
            FROM listing
            WHERE state = #{state}
            ORDER BY published_at DESC, id DESC
            LIMIT #{limit} OFFSET #{offset}
            """)
    List<ListingRow> selectForPlatformReviewByState(
            @Param("state") String state,
            @Param("limit") int limit,
            @Param("offset") int offset);

    /** 平台审核按单场景（CLEARANCE / WHOLESALE）分页，命中 ix_listing_public_browse 前缀 (state, scene)。 */
    @Select("""
            SELECT id, version, merchant_id, scene, target_id, stock_id, spu_id,
                   category_code, title, min_price_cents, content_version, state,
                   review_reason, published_at
            FROM listing
            WHERE state = #{state}
              AND scene = #{scene}
            ORDER BY published_at DESC, id DESC
            LIMIT #{limit} OFFSET #{offset}
            """)
    List<ListingRow> selectForPlatformReviewByStateAndScene(
            @Param("state") String state,
            @Param("scene") String scene,
            @Param("limit") int limit,
            @Param("offset") int offset);

    /**
     * 公开商城在售检索：仅返回 state='PUBLISHED' 且所属商家 ACTIVE 的商品，支持 scene/category_code/spu_id 过滤。
     * 使用 STRAIGHT_JOIN 固定 listing 走 ix_listing_public_browse 驱动、merchant 走主键 eq_ref，
     * 防止在绝大多数商家为 ACTIVE 时优化器反向全扫 merchant 表。
     */
    @Select("""
            <script>
            SELECT l.id, l.version, l.merchant_id, l.scene, l.target_id, l.stock_id, l.spu_id,
                   l.category_code, l.title, l.min_price_cents, l.content_version, l.state,
                   l.review_reason, l.published_at
            FROM listing l
            STRAIGHT_JOIN merchant m ON m.id = l.merchant_id
            WHERE l.state = 'PUBLISHED'
              <if test="scene != null and scene != ''">
                AND l.scene = #{scene}
              </if>
              <if test="categoryCode != null and categoryCode != ''">
                AND l.category_code = #{categoryCode}
              </if>
              <if test="spuId != null and spuId != ''">
                AND l.spu_id = #{spuId}
              </if>
              AND m.state = 'ACTIVE'
            ORDER BY l.published_at DESC, l.id DESC
            LIMIT #{limit} OFFSET #{offset}
            </script>
            """)
    List<ListingRow> selectPublishedCatalog(
            @Param("scene") String scene,
            @Param("categoryCode") String categoryCode,
            @Param("spuId") String spuId,
            @Param("limit") int limit,
            @Param("offset") int offset);
}
