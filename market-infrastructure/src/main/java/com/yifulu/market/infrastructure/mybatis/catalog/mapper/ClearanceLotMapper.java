package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotAssetRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotRow;
import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 清仓批次及物理资产子表受控 MyBatis Mapper（公开图片已内聚为 {@code images_json}，审核发布状态已合并至主表）。 */
public interface ClearanceLotMapper {
    ClearanceLotRow selectById(@Param("id") String id);

    ClearanceLotRow selectByIdAndMerchantId(
            @Param("id") String id,
            @Param("merchantId") String merchantId);

    List<ClearanceLotAssetRow> selectAssetsByLotId(@Param("lotId") String lotId);

    /** 按商家 ID 与归一化大写资产编号集合批量查重（覆盖索引 {@code uk_clearance_asset_merchant_ref}）。 */
    List<String> selectExistingNormalizedAssetRefs(
            @Param("merchantId") String merchantId,
            @Param("assetRefNorms") Collection<String> assetRefNorms);

    int insertLot(
            @Param("id") String id,
            @Param("version") long version,
            @Param("merchantId") String merchantId,
            @Param("stockId") String stockId,
            @Param("title") String title,
            @Param("categoryCode") String categoryCode,
            @Param("saleMode") String saleMode,
            @Param("unitOrLotPriceCents") long unitOrLotPriceCents,
            @Param("negotiable") int negotiable,
            @Param("disclosureCondition") String disclosureCondition,
            @Param("disclosureDefects") String disclosureDefects,
            @Param("disclosureManufactureYear") Integer disclosureManufactureYear,
            @Param("disclosurePublicLocation") String disclosurePublicLocation,
            @Param("disclosureHandoverTerms") String disclosureHandoverTerms,
            @Param("disclosureAfterSalesTerms") String disclosureAfterSalesTerms,
            @Param("disclosurePolicyVersion") String disclosurePolicyVersion,
            @Param("disclosureOwnershipDeclaration") String disclosureOwnershipDeclaration,
            @Param("imagesJson") String imagesJson,
            @Param("flawHotspotsJson") String flawHotspotsJson,
            @Param("supportsShip") int supportsShip,
            @Param("supportsPickup") int supportsPickup,
            @Param("deliveryFeeCents") long deliveryFeeCents,
            @Param("expiresAt") LocalDateTime expiresAt,
            @Param("fulfillmentMode") String fulfillmentMode,
            @Param("supplierId") String supplierId,
            @Param("supplierSkuCode") String supplierSkuCode,
            @Param("supplierCostCents") Long supplierCostCents,
            @Param("state") String state,
            @Param("reviewReason") String reviewReason,
            @Param("publishedAt") LocalDateTime publishedAt,
            @Param("baseUnit") String baseUnit,
            @Param("unitsPerPackage") int unitsPerPackage,
            @Param("allowedPickupPointIdsJson") String allowedPickupPointIdsJson);

    int updateLotOptimistic(
            @Param("id") String id,
            @Param("stockId") String stockId,
            @Param("title") String title,
            @Param("categoryCode") String categoryCode,
            @Param("saleMode") String saleMode,
            @Param("unitOrLotPriceCents") long unitOrLotPriceCents,
            @Param("negotiable") int negotiable,
            @Param("disclosureCondition") String disclosureCondition,
            @Param("disclosureDefects") String disclosureDefects,
            @Param("disclosureManufactureYear") Integer disclosureManufactureYear,
            @Param("disclosurePublicLocation") String disclosurePublicLocation,
            @Param("disclosureHandoverTerms") String disclosureHandoverTerms,
            @Param("disclosureAfterSalesTerms") String disclosureAfterSalesTerms,
            @Param("disclosurePolicyVersion") String disclosurePolicyVersion,
            @Param("disclosureOwnershipDeclaration") String disclosureOwnershipDeclaration,
            @Param("imagesJson") String imagesJson,
            @Param("flawHotspotsJson") String flawHotspotsJson,
            @Param("supportsShip") int supportsShip,
            @Param("supportsPickup") int supportsPickup,
            @Param("deliveryFeeCents") long deliveryFeeCents,
            @Param("expiresAt") LocalDateTime expiresAt,
            @Param("fulfillmentMode") String fulfillmentMode,
            @Param("supplierId") String supplierId,
            @Param("supplierSkuCode") String supplierSkuCode,
            @Param("supplierCostCents") Long supplierCostCents,
            @Param("state") String state,
            @Param("reviewReason") String reviewReason,
            @Param("publishedAt") LocalDateTime publishedAt,
            @Param("baseUnit") String baseUnit,
            @Param("unitsPerPackage") int unitsPerPackage,
            @Param("allowedPickupPointIdsJson") String allowedPickupPointIdsJson,
            @Param("expectedVersion") long expectedVersion);

    /** 按复合主键增量更新单条物理资产行（命中 PRIMARY (lot_id, seq_no)）。 */
    int updateAsset(@Param("item") ClearanceLotAssetRow item);

    /** 按复合主键删除多余或重排迁出的物理资产行（命中 PRIMARY (lot_id, seq_no)）。 */
    int deleteAsset(@Param("lotId") String lotId, @Param("seqNo") int seqNo);

    int insertAssets(@Param("assets") List<ClearanceLotAssetRow> assets);
}
