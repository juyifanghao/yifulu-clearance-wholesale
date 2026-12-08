package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferImageRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferSpecRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferTierRow;
import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 批发供货及其阶梯价/公开图片/规格子表受控 MyBatis Mapper。 */
public interface WholesaleOfferMapper {
    @Select("""
            SELECT id, version, merchant_id, spu_id, sku_code, title, category_code, unit,
                   min_order_qty, purchase_step, mixed_group_id, supports_ship, supports_pickup,
                   delivery_fee_cents, description, fulfillment_mode, supplier_id,
                   supplier_sku_code, supplier_cost_cents
            FROM wholesale_offer
            WHERE id = #{id}
            """)
    WholesaleOfferRow selectById(@Param("id") String id);

    @Select("""
            SELECT id, version, merchant_id, spu_id, sku_code, title, category_code, unit,
                   min_order_qty, purchase_step, mixed_group_id, supports_ship, supports_pickup,
                   delivery_fee_cents, description, fulfillment_mode, supplier_id,
                   supplier_sku_code, supplier_cost_cents
            FROM wholesale_offer
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    WholesaleOfferRow selectByIdAndMerchantId(
            @Param("id") String id,
            @Param("merchantId") String merchantId);

    @Select("""
            SELECT offer_id, threshold, unit_price_cents
            FROM wholesale_offer_tier
            WHERE offer_id = #{offerId}
            ORDER BY threshold ASC
            """)
    List<WholesaleOfferTierRow> selectTiersByOfferId(@Param("offerId") String offerId);

    @Select("""
            SELECT offer_id, seq_no, image_ref
            FROM wholesale_offer_image
            WHERE offer_id = #{offerId}
            ORDER BY seq_no ASC
            """)
    List<WholesaleOfferImageRow> selectImagesByOfferId(@Param("offerId") String offerId);

    @Select("""
            SELECT offer_id, spec_key, spec_value
            FROM wholesale_offer_spec
            WHERE offer_id = #{offerId}
            ORDER BY spec_key ASC
            """)
    List<WholesaleOfferSpecRow> selectSpecsByOfferId(@Param("offerId") String offerId);

    @Insert("""
            INSERT INTO wholesale_offer (
                id, version, merchant_id, spu_id, sku_code, title, category_code, unit,
                min_order_qty, purchase_step, mixed_group_id, supports_ship, supports_pickup,
                delivery_fee_cents, description, fulfillment_mode, supplier_id,
                supplier_sku_code, supplier_cost_cents, created_at, updated_at
            ) VALUES (
                #{id}, #{version}, #{merchantId}, #{spuId}, #{skuCode}, #{title}, #{categoryCode}, #{unit},
                #{minOrderQty}, #{purchaseStep}, #{mixedGroupId}, #{supportsShip}, #{supportsPickup},
                #{deliveryFeeCents}, #{description}, #{fulfillmentMode}, #{supplierId},
                #{supplierSkuCode}, #{supplierCostCents}, CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3)
            )
            """)
    int insertOffer(
            @Param("id") String id,
            @Param("version") long version,
            @Param("merchantId") String merchantId,
            @Param("spuId") String spuId,
            @Param("skuCode") String skuCode,
            @Param("title") String title,
            @Param("categoryCode") String categoryCode,
            @Param("unit") String unit,
            @Param("minOrderQty") int minOrderQty,
            @Param("purchaseStep") int purchaseStep,
            @Param("mixedGroupId") String mixedGroupId,
            @Param("supportsShip") int supportsShip,
            @Param("supportsPickup") int supportsPickup,
            @Param("deliveryFeeCents") long deliveryFeeCents,
            @Param("description") String description,
            @Param("fulfillmentMode") String fulfillmentMode,
            @Param("supplierId") String supplierId,
            @Param("supplierSkuCode") String supplierSkuCode,
            @Param("supplierCostCents") Long supplierCostCents);

    @Update("""
            UPDATE wholesale_offer
            SET spu_id = #{spuId},
                sku_code = #{skuCode},
                title = #{title},
                category_code = #{categoryCode},
                unit = #{unit},
                min_order_qty = #{minOrderQty},
                purchase_step = #{purchaseStep},
                mixed_group_id = #{mixedGroupId},
                supports_ship = #{supportsShip},
                supports_pickup = #{supportsPickup},
                delivery_fee_cents = #{deliveryFeeCents},
                description = #{description},
                fulfillment_mode = #{fulfillmentMode},
                supplier_id = #{supplierId},
                supplier_sku_code = #{supplierSkuCode},
                supplier_cost_cents = #{supplierCostCents},
                version = version + 1,
                updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateOfferOptimistic(
            @Param("id") String id,
            @Param("spuId") String spuId,
            @Param("skuCode") String skuCode,
            @Param("title") String title,
            @Param("categoryCode") String categoryCode,
            @Param("unit") String unit,
            @Param("minOrderQty") int minOrderQty,
            @Param("purchaseStep") int purchaseStep,
            @Param("mixedGroupId") String mixedGroupId,
            @Param("supportsShip") int supportsShip,
            @Param("supportsPickup") int supportsPickup,
            @Param("deliveryFeeCents") long deliveryFeeCents,
            @Param("description") String description,
            @Param("fulfillmentMode") String fulfillmentMode,
            @Param("supplierId") String supplierId,
            @Param("supplierSkuCode") String supplierSkuCode,
            @Param("supplierCostCents") Long supplierCostCents,
            @Param("expectedVersion") long expectedVersion);

    @Delete("""
            DELETE FROM wholesale_offer_tier
            WHERE offer_id = #{offerId}
            """)
    int deleteTiersByOfferId(@Param("offerId") String offerId);

    @Insert("""
            <script>
            INSERT INTO wholesale_offer_tier (offer_id, threshold, unit_price_cents)
            VALUES
            <foreach collection="tiers" item="item" separator=",">
                (#{item.offerId}, #{item.threshold}, #{item.unitPriceCents})
            </foreach>
            </script>
            """)
    int insertTiers(@Param("tiers") List<WholesaleOfferTierRow> tiers);

    @Delete("""
            DELETE FROM wholesale_offer_image
            WHERE offer_id = #{offerId}
            """)
    int deleteImagesByOfferId(@Param("offerId") String offerId);

    @Insert("""
            <script>
            INSERT INTO wholesale_offer_image (offer_id, seq_no, image_ref)
            VALUES
            <foreach collection="images" item="item" separator=",">
                (#{item.offerId}, #{item.seqNo}, #{item.imageRef})
            </foreach>
            </script>
            """)
    int insertImages(@Param("images") List<WholesaleOfferImageRow> images);

    @Delete("""
            DELETE FROM wholesale_offer_spec
            WHERE offer_id = #{offerId}
            """)
    int deleteSpecsByOfferId(@Param("offerId") String offerId);

    @Insert("""
            <script>
            INSERT INTO wholesale_offer_spec (offer_id, spec_key, spec_value)
            VALUES
            <foreach collection="specs" item="item" separator=",">
                (#{item.offerId}, #{item.specKey}, #{item.specValue})
            </foreach>
            </script>
            """)
    int insertSpecs(@Param("specs") List<WholesaleOfferSpecRow> specs);
}
