package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferRow;
import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 批发供货受控 MyBatis Mapper（阶梯价/图片/规格已内聚为 JSON 列，审核发布状态已合并至主表）。 */
public interface WholesaleOfferMapper {
    WholesaleOfferRow selectById(@Param("id") String id);

    WholesaleOfferRow selectByIdAndMerchantId(
            @Param("id") String id,
            @Param("merchantId") String merchantId);

    /** 按商家 ID 与归一化大写 SKU 集合批量查重（覆盖索引 {@code uk_wholesale_merchant_sku}）。 */
    List<String> selectExistingNormalizedSkus(
            @Param("merchantId") String merchantId,
            @Param("skuCodeNorms") Collection<String> skuCodeNorms);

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
