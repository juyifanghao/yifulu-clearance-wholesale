package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotAssetRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotRow;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 清仓批次及物理资产子表受控 MyBatis Mapper（公开图片已内聚为 {@code images_json}，审核发布状态已合并至主表）。 */
public interface ClearanceLotMapper {
    @Select("""
            SELECT id, version, merchant_id, stock_id, title, category_code, sale_mode, unit_or_lot_price_cents,
                   negotiable, disclosure_condition, disclosure_defects, disclosure_manufacture_year,
                   disclosure_public_location, disclosure_handover_terms, disclosure_after_sales_terms,
                   disclosure_policy_version, disclosure_ownership_declaration, images_json, supports_ship,
                   supports_pickup, delivery_fee_cents, expires_at, fulfillment_mode,
                   supplier_id, supplier_sku_code, supplier_cost_cents,
                   state, review_reason, published_at,
                   base_unit, units_per_package, allowed_pickup_point_ids_json
            FROM clearance_lot
            WHERE id = #{id}
            """)
    ClearanceLotRow selectById(@Param("id") String id);

    @Select("""
            SELECT id, version, merchant_id, stock_id, title, category_code, sale_mode, unit_or_lot_price_cents,
                   negotiable, disclosure_condition, disclosure_defects, disclosure_manufacture_year,
                   disclosure_public_location, disclosure_handover_terms, disclosure_after_sales_terms,
                   disclosure_policy_version, disclosure_ownership_declaration, images_json, supports_ship,
                   supports_pickup, delivery_fee_cents, expires_at, fulfillment_mode,
                   supplier_id, supplier_sku_code, supplier_cost_cents,
                   state, review_reason, published_at,
                   base_unit, units_per_package, allowed_pickup_point_ids_json
            FROM clearance_lot
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    ClearanceLotRow selectByIdAndMerchantId(
            @Param("id") String id,
            @Param("merchantId") String merchantId);

    @Select("""
            SELECT lot_id, merchant_id, seq_no, asset_ref, asset_ref_norm, name, quantity, unit
            FROM clearance_lot_asset
            WHERE lot_id = #{lotId}
            ORDER BY seq_no ASC
            """)
    List<ClearanceLotAssetRow> selectAssetsByLotId(@Param("lotId") String lotId);

    @Insert("""
            INSERT INTO clearance_lot (
                id, version, merchant_id, stock_id, title, category_code, sale_mode, unit_or_lot_price_cents,
                negotiable, disclosure_condition, disclosure_defects, disclosure_manufacture_year,
                disclosure_public_location, disclosure_handover_terms, disclosure_after_sales_terms,
                disclosure_policy_version, disclosure_ownership_declaration, images_json, supports_ship,
                supports_pickup, delivery_fee_cents, expires_at, fulfillment_mode,
                supplier_id, supplier_sku_code, supplier_cost_cents,
                state, review_reason, published_at,
                base_unit, units_per_package, allowed_pickup_point_ids_json,
                created_at, updated_at
            ) VALUES (
                #{id}, #{version}, #{merchantId}, #{stockId}, #{title}, #{categoryCode}, #{saleMode}, #{unitOrLotPriceCents},
                #{negotiable}, #{disclosureCondition}, #{disclosureDefects}, #{disclosureManufactureYear},
                #{disclosurePublicLocation}, #{disclosureHandoverTerms}, #{disclosureAfterSalesTerms},
                #{disclosurePolicyVersion}, #{disclosureOwnershipDeclaration}, #{imagesJson}, #{supportsShip},
                #{supportsPickup}, #{deliveryFeeCents}, #{expiresAt}, #{fulfillmentMode},
                #{supplierId}, #{supplierSkuCode}, #{supplierCostCents},
                #{state}, #{reviewReason}, #{publishedAt},
                #{baseUnit}, #{unitsPerPackage}, #{allowedPickupPointIdsJson},
                CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3)
            )
            """)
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

    @Update("""
            UPDATE clearance_lot
            SET stock_id = #{stockId},
                title = #{title},
                category_code = #{categoryCode},
                sale_mode = #{saleMode},
                unit_or_lot_price_cents = #{unitOrLotPriceCents},
                negotiable = #{negotiable},
                disclosure_condition = #{disclosureCondition},
                disclosure_defects = #{disclosureDefects},
                disclosure_manufacture_year = #{disclosureManufactureYear},
                disclosure_public_location = #{disclosurePublicLocation},
                disclosure_handover_terms = #{disclosureHandoverTerms},
                disclosure_after_sales_terms = #{disclosureAfterSalesTerms},
                disclosure_policy_version = #{disclosurePolicyVersion},
                disclosure_ownership_declaration = #{disclosureOwnershipDeclaration},
                images_json = #{imagesJson},
                supports_ship = #{supportsShip},
                supports_pickup = #{supportsPickup},
                delivery_fee_cents = #{deliveryFeeCents},
                expires_at = #{expiresAt},
                fulfillment_mode = #{fulfillmentMode},
                supplier_id = #{supplierId},
                supplier_sku_code = #{supplierSkuCode},
                supplier_cost_cents = #{supplierCostCents},
                state = #{state},
                review_reason = #{reviewReason},
                published_at = #{publishedAt},
                base_unit = #{baseUnit},
                units_per_package = #{unitsPerPackage},
                allowed_pickup_point_ids_json = #{allowedPickupPointIdsJson},
                version = version + 1,
                updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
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
    @Update("""
            UPDATE clearance_lot_asset
            SET merchant_id = #{item.merchantId},
                asset_ref = #{item.assetRef},
                asset_ref_norm = #{item.assetRefNorm},
                name = #{item.name},
                quantity = #{item.quantity},
                unit = #{item.unit}
            WHERE lot_id = #{item.lotId}
              AND seq_no = #{item.seqNo}
            """)
    int updateAsset(@Param("item") ClearanceLotAssetRow item);

    /** 按复合主键删除多余或重排迁出的物理资产行（命中 PRIMARY (lot_id, seq_no)）。 */
    @Delete("""
            DELETE FROM clearance_lot_asset
            WHERE lot_id = #{lotId}
              AND seq_no = #{seqNo}
            """)
    int deleteAsset(@Param("lotId") String lotId, @Param("seqNo") int seqNo);

    @Insert("""
            <script>
            INSERT INTO clearance_lot_asset (lot_id, merchant_id, seq_no, asset_ref, asset_ref_norm, name, quantity, unit)
            VALUES
            <foreach collection="assets" item="item" separator=",">
                (#{item.lotId}, #{item.merchantId}, #{item.seqNo}, #{item.assetRef}, #{item.assetRefNorm},
                 #{item.name}, #{item.quantity}, #{item.unit})
            </foreach>
            </script>
            """)
    int insertAssets(@Param("assets") List<ClearanceLotAssetRow> assets);
}
