package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 结算预览快照受控原生 MyBatis Mapper（对应 checkout_quote 及两张子表）。 */
public interface CheckoutQuoteMapper {

    /** 按主键 ID 点查结算快照主表（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, scene, seller_type,
                   goods_cents, freight_cents, total_cents, delivery_method,
                   receiver_enc, phone_enc, address_enc, pickup_point_id,
                   pickup_point_name, pickup_point_phone_enc, pickup_point_hours,
                   payee_ref_enc, expires_at, from_cart, consumed_order_id, created_at
            FROM checkout_quote
            WHERE id = #{id}
            """)
    CheckoutQuoteRow selectById(@Param("id") String id);

    /** 按主键与买家 ID 联合点查结算快照主表（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, scene, seller_type,
                   goods_cents, freight_cents, total_cents, delivery_method,
                   receiver_enc, phone_enc, address_enc, pickup_point_id,
                   pickup_point_name, pickup_point_phone_enc, pickup_point_hours,
                   payee_ref_enc, expires_at, from_cart, consumed_order_id, created_at
            FROM checkout_quote
            WHERE id = #{id}
              AND owner_id = #{ownerId}
            """)
    CheckoutQuoteRow selectByIdAndOwnerId(
            @Param("id") String id,
            @Param("ownerId") String ownerId);

    /** 按主键加悲观行锁查询结算快照主表（命中 PRIMARY，支撑单次消费转单）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, scene, seller_type,
                   goods_cents, freight_cents, total_cents, delivery_method,
                   receiver_enc, phone_enc, address_enc, pickup_point_id,
                   pickup_point_name, pickup_point_phone_enc, pickup_point_hours,
                   payee_ref_enc, expires_at, from_cart, consumed_order_id, created_at
            FROM checkout_quote
            WHERE id = #{id}
            FOR UPDATE
            """)
    CheckoutQuoteRow selectByIdForUpdate(@Param("id") String id);

    /** 按主键查询已消费转单绑定的订单 ID（命中 PRIMARY）。 */
    @Select("""
            SELECT consumed_order_id
            FROM checkout_quote
            WHERE id = #{id}
            """)
    String selectConsumedOrderIdById(@Param("id") String id);

    /** 按快照 ID 查询全部商品行与定价明细（命中 PRIMARY 前缀）。 */
    @Select("""
            SELECT quote_id, line_id, listing_id, stock_id, content_version, title,
                   quantity, unit_price_cents, goods_cents, price_basis, rule_code,
                   min_order_qty, purchase_step, matched_tier_threshold, mixed_group_id,
                   waive_sku_minimum, pricing_explanation, disclosure_snapshot,
                   quotation_id, fulfillment_mode, supplier_id, supplier_sku_code,
                   supplier_cost_cents
            FROM checkout_quote_line
            WHERE quote_id = #{quoteId}
            ORDER BY line_id ASC
            """)
    List<CheckoutQuoteLineRow> selectLinesByQuoteId(@Param("quoteId") String quoteId);

    /** 按快照 ID 集合批量查询全部商品行，杜绝分页 N+1（命中 PRIMARY 前缀）。 */
    @Select("""
            <script>
            SELECT quote_id, line_id, listing_id, stock_id, content_version, title,
                   quantity, unit_price_cents, goods_cents, price_basis, rule_code,
                   min_order_qty, purchase_step, matched_tier_threshold, mixed_group_id,
                   waive_sku_minimum, pricing_explanation, disclosure_snapshot,
                   quotation_id, fulfillment_mode, supplier_id, supplier_sku_code,
                   supplier_cost_cents
            FROM checkout_quote_line
            WHERE quote_id IN
            <foreach collection="quoteIds" item="quoteId" open="(" separator="," close=")">
                #{quoteId}
            </foreach>
            ORDER BY quote_id ASC, line_id ASC
            </script>
            """)
    List<CheckoutQuoteLineRow> selectLinesByQuoteIds(@Param("quoteIds") List<String> quoteIds);

    /** 按快照 ID 查询全部绑定版本记录（命中 PRIMARY 前缀）。 */
    @Select("""
            SELECT quote_id, bound_key, bound_version
            FROM checkout_quote_bound_version
            WHERE quote_id = #{quoteId}
            ORDER BY bound_key ASC
            """)
    List<CheckoutQuoteBoundVersionRow> selectBoundVersionsByQuoteId(@Param("quoteId") String quoteId);

    /** 按快照 ID 集合批量查询绑定版本记录，杜绝分页 N+1（命中 PRIMARY 前缀）。 */
    @Select("""
            <script>
            SELECT quote_id, bound_key, bound_version
            FROM checkout_quote_bound_version
            WHERE quote_id IN
            <foreach collection="quoteIds" item="quoteId" open="(" separator="," close=")">
                #{quoteId}
            </foreach>
            ORDER BY quote_id ASC, bound_key ASC
            </script>
            """)
    List<CheckoutQuoteBoundVersionRow> selectBoundVersionsByQuoteIds(@Param("quoteIds") List<String> quoteIds);

    /** 写入结算快照主表。 */
    @Insert("""
            INSERT INTO checkout_quote (
                id, version, owner_id, merchant_id, scene, seller_type,
                goods_cents, freight_cents, total_cents, delivery_method,
                receiver_enc, phone_enc, address_enc, pickup_point_id,
                pickup_point_name, pickup_point_phone_enc, pickup_point_hours,
                payee_ref_enc, expires_at, from_cart, consumed_order_id, created_at
            ) VALUES (
                #{row.id}, #{row.version}, #{row.ownerId}, #{row.merchantId}, #{row.scene},
                #{row.sellerType}, #{row.goodsCents}, #{row.freightCents}, #{row.totalCents},
                #{row.deliveryMethod}, #{row.receiverEnc}, #{row.phoneEnc}, #{row.addressEnc},
                #{row.pickupPointId}, #{row.pickupPointName}, #{row.pickupPointPhoneEnc},
                #{row.pickupPointHours}, #{row.payeeRefEnc}, #{row.expiresAt}, #{row.fromCart},
                #{row.consumedOrderId}, #{row.createdAt}
            )
            """)
    int insertQuote(@Param("row") CheckoutQuoteRow row);

    /** 批量写入结算快照商品行与定价明细子表。 */
    @Insert("""
            <script>
            INSERT INTO checkout_quote_line (
                quote_id, line_id, listing_id, stock_id, content_version, title,
                quantity, unit_price_cents, goods_cents, price_basis, rule_code,
                min_order_qty, purchase_step, matched_tier_threshold, mixed_group_id,
                waive_sku_minimum, pricing_explanation, disclosure_snapshot,
                quotation_id, fulfillment_mode, supplier_id, supplier_sku_code,
                supplier_cost_cents
            ) VALUES
            <foreach collection="lines" item="line" separator=",">
                (#{line.quoteId}, #{line.lineId}, #{line.listingId}, #{line.stockId},
                 #{line.contentVersion}, #{line.title}, #{line.quantity}, #{line.unitPriceCents},
                 #{line.goodsCents}, #{line.priceBasis}, #{line.ruleCode}, #{line.minOrderQty},
                 #{line.purchaseStep}, #{line.matchedTierThreshold}, #{line.mixedGroupId},
                 #{line.waiveSkuMinimum}, #{line.pricingExplanation}, #{line.disclosureSnapshot},
                 #{line.quotationId}, #{line.fulfillmentMode}, #{line.supplierId},
                 #{line.supplierSkuCode}, #{line.supplierCostCents})
            </foreach>
            </script>
            """)
    int insertLines(@Param("lines") List<CheckoutQuoteLineRow> lines);

    /** 批量写入结算快照绑定版本子表。 */
    @Insert("""
            <script>
            INSERT INTO checkout_quote_bound_version (quote_id, bound_key, bound_version)
            VALUES
            <foreach collection="entries" item="entry" separator=",">
                (#{entry.quoteId}, #{entry.boundKey}, #{entry.boundVersion})
            </foreach>
            </script>
            """)
    int insertBoundVersions(@Param("entries") List<CheckoutQuoteBoundVersionRow> entries);

    /** 单次消费转单原子标记：同时校验 version 与 consumed_order_id IS NULL（命中 PRIMARY）。 */
    @Update("""
            UPDATE checkout_quote
            SET consumed_order_id = #{consumedOrderId},
                version = version + 1
            WHERE id = #{id}
              AND version = #{expectedVersion}
              AND consumed_order_id IS NULL
            """)
    int markConsumedOptimistic(
            @Param("id") String id,
            @Param("consumedOrderId") String consumedOrderId,
            @Param("expectedVersion") long expectedVersion);

    /** 按买家视角游标分页首页（命中 ix_checkout_quote_owner_created）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, scene, seller_type,
                   goods_cents, freight_cents, total_cents, delivery_method,
                   receiver_enc, phone_enc, address_enc, pickup_point_id,
                   pickup_point_name, pickup_point_phone_enc, pickup_point_hours,
                   payee_ref_enc, expires_at, from_cart, consumed_order_id, created_at
            FROM checkout_quote
            WHERE owner_id = #{ownerId}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<CheckoutQuoteRow> selectByOwnerFirstPage(
            @Param("ownerId") String ownerId,
            @Param("limit") int limit);

    /** 按买家视角游标分页续页（命中 ix_checkout_quote_owner_created）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, scene, seller_type,
                   goods_cents, freight_cents, total_cents, delivery_method,
                   receiver_enc, phone_enc, address_enc, pickup_point_id,
                   pickup_point_name, pickup_point_phone_enc, pickup_point_hours,
                   payee_ref_enc, expires_at, from_cart, consumed_order_id, created_at
            FROM checkout_quote
            WHERE owner_id = #{ownerId}
              AND (created_at < #{beforeCreatedAt}
                   OR (created_at = #{beforeCreatedAt} AND id < #{beforeId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<CheckoutQuoteRow> selectByOwnerAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("beforeCreatedAt") LocalDateTime beforeCreatedAt,
            @Param("beforeId") String beforeId,
            @Param("limit") int limit);

    /** 批量清理过期未消费结算快照（命中 ix_checkout_quote_expires，依赖外键 ON DELETE CASCADE 清理子表）。 */
    @Delete("""
            DELETE FROM checkout_quote
            WHERE expires_at < #{cutoff}
              AND consumed_order_id IS NULL
            ORDER BY expires_at ASC
            LIMIT #{limit}
            """)
    int deleteExpiredUnconsumedBefore(
            @Param("cutoff") LocalDateTime cutoff,
            @Param("limit") int limit);
}
