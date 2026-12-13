package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferRow;
import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 批发供货受控 MyBatis Mapper（阶梯价/图片/规格已内聚为 JSON 列，审核发布状态已合并至主表）。 */
public interface WholesaleOfferMapper {
    @Select("""
            SELECT id, version, merchant_id, stock_id, spu_id, sku_code, title, category_code, unit,
                   min_order_qty, purchase_step, min_price_cents, tiers_json, images_json, specs_json,
                   mixed_group_id, supports_ship, supports_pickup,
                   delivery_fee_cents, description, fulfillment_mode, supplier_id,
                   supplier_sku_code, supplier_cost_cents,
                   state, review_reason, published_at,
                   base_unit, units_per_package, sample_unit_price_cents, max_sample_qty
            FROM wholesale_offer
            WHERE id = #{id}
            """)
    WholesaleOfferRow selectById(@Param("id") String id);

    @Select("""
            SELECT id, version, merchant_id, stock_id, spu_id, sku_code, title, category_code, unit,
                   min_order_qty, purchase_step, min_price_cents, tiers_json, images_json, specs_json,
                   mixed_group_id, supports_ship, supports_pickup,
                   delivery_fee_cents, description, fulfillment_mode, supplier_id,
                   supplier_sku_code, supplier_cost_cents,
                   state, review_reason, published_at,
                   base_unit, units_per_package, sample_unit_price_cents, max_sample_qty
            FROM wholesale_offer
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    WholesaleOfferRow selectByIdAndMerchantId(
            @Param("id") String id,
            @Param("merchantId") String merchantId);

    @Insert("""
            INSERT INTO wholesale_offer (
                id, version, merchant_id, stock_id, spu_id, sku_code, sku_code_norm, title, category_code, unit,
                min_order_qty, purchase_step, min_price_cents, tiers_json, images_json, specs_json,
                mixed_group_id, supports_ship, supports_pickup,
                delivery_fee_cents, description, fulfillment_mode, supplier_id,
                supplier_sku_code, supplier_cost_cents,
                state, review_reason, published_at,
                base_unit, units_per_package, sample_unit_price_cents, max_sample_qty,
                created_at, updated_at
            ) VALUES (
                #{id}, #{version}, #{merchantId}, #{stockId}, #{spuId}, #{skuCode}, #{skuCodeNorm}, #{title}, #{categoryCode}, #{unit},
                #{minOrderQty}, #{purchaseStep}, #{minPriceCents}, #{tiersJson}, #{imagesJson}, #{specsJson},
                #{mixedGroupId}, #{supportsShip}, #{supportsPickup},
                #{deliveryFeeCents}, #{description}, #{fulfillmentMode}, #{supplierId},
                #{supplierSkuCode}, #{supplierCostCents},
                #{state}, #{reviewReason}, #{publishedAt},
                #{baseUnit}, #{unitsPerPackage}, #{sampleUnitPriceCents}, #{maxSampleQty},
                CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3)
            )
            """)
    int insertOffer(
            @Param("id") String id,
            @Param("version") long version,
            @Param("merchantId") String merchantId,
            @Param("stockId") String stockId,
            @Param("spuId") String spuId,
            @Param("skuCode") String skuCode,
            @Param("skuCodeNorm") String skuCodeNorm,
            @Param("title") String title,
            @Param("categoryCode") String categoryCode,
            @Param("unit") String unit,
            @Param("minOrderQty") int minOrderQty,
            @Param("purchaseStep") int purchaseStep,
            @Param("minPriceCents") long minPriceCents,
            @Param("tiersJson") String tiersJson,
            @Param("imagesJson") String imagesJson,
            @Param("specsJson") String specsJson,
            @Param("mixedGroupId") String mixedGroupId,
            @Param("supportsShip") int supportsShip,
            @Param("supportsPickup") int supportsPickup,
            @Param("deliveryFeeCents") long deliveryFeeCents,
            @Param("description") String description,
            @Param("fulfillmentMode") String fulfillmentMode,
            @Param("supplierId") String supplierId,
            @Param("supplierSkuCode") String supplierSkuCode,
            @Param("supplierCostCents") Long supplierCostCents,
            @Param("state") String state,
            @Param("reviewReason") String reviewReason,
            @Param("publishedAt") LocalDateTime publishedAt,
            @Param("baseUnit") String baseUnit,
            @Param("unitsPerPackage") int unitsPerPackage,
            @Param("sampleUnitPriceCents") Long sampleUnitPriceCents,
            @Param("maxSampleQty") int maxSampleQty);

    @Update("""
            UPDATE wholesale_offer
            SET stock_id = #{stockId},
                spu_id = #{spuId},
                sku_code = #{skuCode},
                sku_code_norm = #{skuCodeNorm},
                title = #{title},
                category_code = #{categoryCode},
                unit = #{unit},
                min_order_qty = #{minOrderQty},
                purchase_step = #{purchaseStep},
                min_price_cents = #{minPriceCents},
                tiers_json = #{tiersJson},
                images_json = #{imagesJson},
                specs_json = #{specsJson},
                mixed_group_id = #{mixedGroupId},
                supports_ship = #{supportsShip},
                supports_pickup = #{supportsPickup},
                delivery_fee_cents = #{deliveryFeeCents},
                description = #{description},
                fulfillment_mode = #{fulfillmentMode},
                supplier_id = #{supplierId},
                supplier_sku_code = #{supplierSkuCode},
                supplier_cost_cents = #{supplierCostCents},
                state = #{state},
                review_reason = #{reviewReason},
                published_at = #{publishedAt},
                base_unit = #{baseUnit},
                units_per_package = #{unitsPerPackage},
                sample_unit_price_cents = #{sampleUnitPriceCents},
                max_sample_qty = #{maxSampleQty},
                version = version + 1,
                updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateOfferOptimistic(
            @Param("id") String id,
            @Param("stockId") String stockId,
            @Param("spuId") String spuId,
            @Param("skuCode") String skuCode,
            @Param("skuCodeNorm") String skuCodeNorm,
            @Param("title") String title,
            @Param("categoryCode") String categoryCode,
            @Param("unit") String unit,
            @Param("minOrderQty") int minOrderQty,
            @Param("purchaseStep") int purchaseStep,
            @Param("minPriceCents") long minPriceCents,
            @Param("tiersJson") String tiersJson,
            @Param("imagesJson") String imagesJson,
            @Param("specsJson") String specsJson,
            @Param("mixedGroupId") String mixedGroupId,
            @Param("supportsShip") int supportsShip,
            @Param("supportsPickup") int supportsPickup,
            @Param("deliveryFeeCents") long deliveryFeeCents,
            @Param("description") String description,
            @Param("fulfillmentMode") String fulfillmentMode,
            @Param("supplierId") String supplierId,
            @Param("supplierSkuCode") String supplierSkuCode,
            @Param("supplierCostCents") Long supplierCostCents,
            @Param("state") String state,
            @Param("reviewReason") String reviewReason,
            @Param("publishedAt") LocalDateTime publishedAt,
            @Param("baseUnit") String baseUnit,
            @Param("unitsPerPackage") int unitsPerPackage,
            @Param("sampleUnitPriceCents") Long sampleUnitPriceCents,
            @Param("maxSampleQty") int maxSampleQty,
            @Param("expectedVersion") long expectedVersion);
}
