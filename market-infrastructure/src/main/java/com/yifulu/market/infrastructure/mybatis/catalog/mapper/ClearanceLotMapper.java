package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotAssetRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotImageRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotRow;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 清仓批次及其物理资产/公开图片子表受控 MyBatis Mapper。 */
public interface ClearanceLotMapper {
    @Select("""
            SELECT id, version, merchant_id, title, category_code, sale_mode, unit_or_lot_price_cents,
                   negotiable, disclosure_condition, disclosure_defects, disclosure_manufacture_year,
                   disclosure_public_location, disclosure_handover_terms, disclosure_after_sales_terms,
                   disclosure_policy_version, disclosure_ownership_declaration, supports_ship,
                   supports_pickup, delivery_fee_cents, expires_at, fulfillment_mode,
                   supplier_id, supplier_sku_code, supplier_cost_cents
            FROM clearance_lot
            WHERE id = #{id}
            """)
    ClearanceLotRow selectById(@Param("id") String id);

    @Select("""
            SELECT id, version, merchant_id, title, category_code, sale_mode, unit_or_lot_price_cents,
                   negotiable, disclosure_condition, disclosure_defects, disclosure_manufacture_year,
                   disclosure_public_location, disclosure_handover_terms, disclosure_after_sales_terms,
                   disclosure_policy_version, disclosure_ownership_declaration, supports_ship,
                   supports_pickup, delivery_fee_cents, expires_at, fulfillment_mode,
                   supplier_id, supplier_sku_code, supplier_cost_cents
            FROM clearance_lot
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    ClearanceLotRow selectByIdAndMerchantId(
            @Param("id") String id,
            @Param("merchantId") String merchantId);

    @Select("""
            SELECT lot_id, seq_no, asset_ref, asset_ref_norm, name, quantity, unit
            FROM clearance_lot_asset
            WHERE lot_id = #{lotId}
            ORDER BY seq_no ASC
            """)
    List<ClearanceLotAssetRow> selectAssetsByLotId(@Param("lotId") String lotId);

    @Select("""
            SELECT lot_id, seq_no, image_ref
            FROM clearance_lot_image
            WHERE lot_id = #{lotId}
            ORDER BY seq_no ASC
            """)
    List<ClearanceLotImageRow> selectImagesByLotId(@Param("lotId") String lotId);

    @Insert("""
            INSERT INTO clearance_lot (
                id, version, merchant_id, title, category_code, sale_mode, unit_or_lot_price_cents,
                negotiable, disclosure_condition, disclosure_defects, disclosure_manufacture_year,
                disclosure_public_location, disclosure_handover_terms, disclosure_after_sales_terms,
                disclosure_policy_version, disclosure_ownership_declaration, supports_ship,
                supports_pickup, delivery_fee_cents, expires_at, fulfillment_mode,
                supplier_id, supplier_sku_code, supplier_cost_cents, created_at, updated_at
            ) VALUES (
                #{id}, #{version}, #{merchantId}, #{title}, #{categoryCode}, #{saleMode}, #{unitOrLotPriceCents},
                #{negotiable}, #{disclosureCondition}, #{disclosureDefects}, #{disclosureManufactureYear},
                #{disclosurePublicLocation}, #{disclosureHandoverTerms}, #{disclosureAfterSalesTerms},
                #{disclosurePolicyVersion}, #{disclosureOwnershipDeclaration}, #{supportsShip},
                #{supportsPickup}, #{deliveryFeeCents}, #{expiresAt}, #{fulfillmentMode},
                #{supplierId}, #{supplierSkuCode}, #{supplierCostCents}, CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3)
            )
            """)
    int insertLot(
            @Param("id") String id,
            @Param("version") long version,
            @Param("merchantId") String merchantId,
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
            @Param("supportsShip") int supportsShip,
            @Param("supportsPickup") int supportsPickup,
            @Param("deliveryFeeCents") long deliveryFeeCents,
            @Param("expiresAt") LocalDateTime expiresAt,
            @Param("fulfillmentMode") String fulfillmentMode,
            @Param("supplierId") String supplierId,
            @Param("supplierSkuCode") String supplierSkuCode,
            @Param("supplierCostCents") Long supplierCostCents);

    @Update("""
            UPDATE clearance_lot
            SET title = #{title},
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
                supports_ship = #{supportsShip},
                supports_pickup = #{supportsPickup},
                delivery_fee_cents = #{deliveryFeeCents},
                expires_at = #{expiresAt},
                fulfillment_mode = #{fulfillmentMode},
                supplier_id = #{supplierId},
                supplier_sku_code = #{supplierSkuCode},
                supplier_cost_cents = #{supplierCostCents},
                version = version + 1,
                updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateLotOptimistic(
            @Param("id") String id,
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
            @Param("supportsShip") int supportsShip,
            @Param("supportsPickup") int supportsPickup,
            @Param("deliveryFeeCents") long deliveryFeeCents,
            @Param("expiresAt") LocalDateTime expiresAt,
            @Param("fulfillmentMode") String fulfillmentMode,
            @Param("supplierId") String supplierId,
            @Param("supplierSkuCode") String supplierSkuCode,
            @Param("supplierCostCents") Long supplierCostCents,
            @Param("expectedVersion") long expectedVersion);

    @Delete("""
            DELETE FROM clearance_lot_asset
            WHERE lot_id = #{lotId}
            """)
    int deleteAssetsByLotId(@Param("lotId") String lotId);

    @Insert("""
            <script>
            INSERT INTO clearance_lot_asset (lot_id, seq_no, asset_ref, asset_ref_norm, name, quantity, unit)
            VALUES
            <foreach collection="assets" item="item" separator=",">
                (#{item.lotId}, #{item.seqNo}, #{item.assetRef}, #{item.assetRefNorm},
                 #{item.name}, #{item.quantity}, #{item.unit})
            </foreach>
            </script>
            """)
    int insertAssets(@Param("assets") List<ClearanceLotAssetRow> assets);

    @Delete("""
            DELETE FROM clearance_lot_image
            WHERE lot_id = #{lotId}
            """)
    int deleteImagesByLotId(@Param("lotId") String lotId);

    @Insert("""
            <script>
            INSERT INTO clearance_lot_image (lot_id, seq_no, image_ref)
            VALUES
            <foreach collection="images" item="item" separator=",">
                (#{item.lotId}, #{item.seqNo}, #{item.imageRef})
            </foreach>
            </script>
            """)
    int insertImages(@Param("images") List<ClearanceLotImageRow> images);
}
