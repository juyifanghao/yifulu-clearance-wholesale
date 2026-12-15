package com.yifulu.market.infrastructure.mybatis.tx;

import com.yifulu.market.infrastructure.mybatis.catalog.row.CategoryRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotAssetRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.InventoryItemRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.MixedBatchPolicyRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesCaseRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.InvoiceRequestRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentRow;
import com.yifulu.market.infrastructure.mybatis.identity.UserAccountRow;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantRow;
import com.yifulu.market.infrastructure.mybatis.merchant.PickupPointEntityRow;
import com.yifulu.market.infrastructure.mybatis.merchant.StorefrontRow;
import com.yifulu.market.infrastructure.mybatis.merchant.SupplierRow;
import com.yifulu.market.infrastructure.mybatis.operations.ReconciliationRow;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentOrderRow;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentVoucherRow;
import com.yifulu.market.infrastructure.mybatis.payment.RefundOrderRow;
import com.yifulu.market.infrastructure.mybatis.trade.AppointmentRow;
import com.yifulu.market.infrastructure.mybatis.trade.QuotationRow;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderRow;
import java.util.List;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/**
 * 关系型批量水合受控 MyBatis Mapper（按主键集合分片 {@code IN (...)} 批量读取，消除列表与富化 N+1）。
 *
 * <p>全部语句均为受控主键或外键索引范围查询（{@code range}），严格对齐 V1 透明基线 42 表列结构，
 * 注册于 {@link MyBatisMapperRegistry#coreMappers()} 并逐一通过真实 MySQL {@code MyBatisExplainGate} 校验
 * （零 {@code ALL}、零 {@code index}）。
 */
public interface RelationalBatchMapper {

    /** 批量按主键查询交易订单主表（命中 PRIMARY；仅 phone_enc 加密）。 */
    @Select("""
            <script>
            SELECT id, version, owner_id, merchant_id, scene, seller_type,
                   goods_cents, freight_cents, total_cents, freight_held_cents, freight_paid_cents,
                   delivery_method, receiver, phone_enc, phone_bidx, address,
                   pickup_point_id, pickup_point_name, pickup_point_phone, pickup_point_hours,
                   payee_ref, state, payment_state, paid_at, created_at, expires_at, updated_at,
                   freight_mode, freight_settlement, freight_note, purchase_purpose,
                   disclosure_ack_digest, disclosure_ack_at,
                   tax_supported_invoice_types, tax_price_inclusive,
                   tax_freight_invoicable, tax_issue_lead_days, preview_id
            FROM trade_order
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<TradeOrderRow> selectTradeOrdersByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询支付单（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT id, version, owner_id, merchant_id, order_id, channel,
                   payee_ref, amount_cents, refunded_cents, state,
                   provider_trade_no, provider_claim_key, wx_out_trade_no, paid_at,
                   voucher_deadline_at, verification_deadline_at, prepay_requested_at,
                   payer_open_id, created_at,
                   claim_maker_by, claim_maker_ref, claim_maker_received_at
            FROM payment_order
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<PaymentOrderRow> selectPaymentOrdersByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询退款单（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT id, version, owner_id, merchant_id, order_id, payment_id, after_sales_id,
                   amount_cents, state, provider_refund_no, provider_claim_key, wx_out_refund_no,
                   confirmed_at, requested_by, authorized_by, authorized_at, provider_refunded_at,
                   settlement_channel, provider_status, created_at
            FROM refund_order
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<RefundOrderRow> selectRefundOrdersByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询对公水单主表（命中 PRIMARY；附件已内聚为 evidence_ids_json）。 */
    @Select("""
            <script>
            SELECT id, version, owner_id, merchant_id, payment_id, evidence_ids_json, payer_note,
                   state, reviewed_by, bank_reference, submitted_at,
                   pre_verified_by, pre_verified_amount_cents, pre_verified_received_at
            FROM payment_voucher
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<PaymentVoucherRow> selectPaymentVouchersByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询售后工单主表（命中 PRIMARY；凭证与时间线已内聚为 JSON 列）。 */
    @Select("""
            <script>
            SELECT id, version, owner_id, merchant_id, order_id, type,
                   freight_cents, total_refund_cents, reason, evidence_ids_json, timeline_json,
                   state, decision_reason, return_carrier, return_tracking, created_at, review_deadline, updated_at,
                   resolution_mode, counter_amounts_json, asset_claims_json
            FROM after_sales_case
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<AfterSalesCaseRow> selectAfterSalesCasesByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询物流/自提包裹主表（命中 PRIMARY；含 P0-4 pickup_code_enc + pickup_code_hash）。 */
    @Select("""
            <script>
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<ShipmentRow> selectShipmentsByIds(@Param("ids") List<String> ids);

    /** 按订单 ID 集合批量查询代发包裹主表（命中 ix_shipment_order_id，供供应商对账下推使用）。 */
    @Select("""
            <script>
            SELECT id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                   pickup_location, pickup_expires_at, pickup_code_enc, pickup_code_hash, state, fulfillment_mode,
                   supplier_id, dispatch_id, tracking_source, carrier_code, external_shipment_no,
                   tracking_correction_count, previous_carrier, previous_tracking_no, created_at, updated_at
            FROM shipment USE INDEX (ix_shipment_order_id)
            WHERE order_id IN
            <foreach collection="orderIds" item="orderId" open="(" separator="," close=")">
                #{orderId}
            </foreach>
              AND fulfillment_mode = 'SUPPLIER_DROPSHIP'
            <if test="merchantId != null">
              AND merchant_id = #{merchantId}
            </if>
            ORDER BY id ASC
            </script>
            """)
    List<ShipmentRow> selectDropshipShipmentsByOrderIds(
            @Param("merchantId") String merchantId,
            @Param("orderIds") List<String> orderIds);

    /** 批量按主键查询供应商代发派单主表（命中 PRIMARY；仅 phone_enc 加密）。 */
    @Select("""
            <script>
            SELECT id, version, merchant_id, order_id, supplier_id, scene,
                   receiver, phone_enc, address, state, created_at, updated_at
            FROM fulfillment_dispatch
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<FulfillmentDispatchRow> selectFulfillmentDispatchesByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询卖家自提网点（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT id, version, merchant_id, name, address, contact_phone,
                   business_hours, enabled, supports_heavy_clearance, updated_at
            FROM pickup_point
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<PickupPointEntityRow> selectPickupPointsByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询清仓批次主表（命中 PRIMARY；含合并后的审核状态与 images_json）。 */
    @Select("""
            <script>
            SELECT id, version, merchant_id, stock_id, title, category_code, sale_mode, unit_or_lot_price_cents,
                   negotiable, disclosure_condition, disclosure_defects, disclosure_manufacture_year,
                   disclosure_public_location, disclosure_handover_terms, disclosure_after_sales_terms,
                   disclosure_policy_version, disclosure_ownership_declaration, images_json, supports_ship,
                   supports_pickup, delivery_fee_cents, expires_at, fulfillment_mode,
                   supplier_id, supplier_sku_code, supplier_cost_cents,
                   state, review_reason, published_at,
                   base_unit, units_per_package, allowed_pickup_point_ids_json
            FROM clearance_lot
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<ClearanceLotRow> selectClearanceLotsByIds(@Param("ids") List<String> ids);

    /** 批量按清仓批次 ID 查询物理资产明细子表（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT lot_id, merchant_id, seq_no, asset_ref, asset_ref_norm, name, quantity, unit
            FROM clearance_lot_asset
            WHERE lot_id IN
            <foreach collection="lotIds" item="lotId" open="(" separator="," close=")">
                #{lotId}
            </foreach>
            ORDER BY lot_id ASC, seq_no ASC
            </script>
            """)
    List<ClearanceLotAssetRow> selectClearanceLotAssetsByLotIds(@Param("lotIds") List<String> lotIds);

    /** 批量按主键查询批发供货主表（命中 PRIMARY；阶梯价/图片/规格及审核状态已合并至主表）。 */
    @Select("""
            <script>
            SELECT id, version, merchant_id, stock_id, spu_id, sku_code, title, category_code, unit,
                   min_order_qty, purchase_step, min_price_cents, tiers_json, images_json, specs_json,
                   mixed_group_id, supports_ship, supports_pickup,
                   delivery_fee_cents, description, fulfillment_mode, supplier_id,
                   supplier_sku_code, supplier_cost_cents,
                   state, review_reason, published_at,
                   base_unit, units_per_package, sample_unit_price_cents, max_sample_qty
            FROM wholesale_offer
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<WholesaleOfferRow> selectWholesaleOffersByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询实物库存项（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT id, version, merchant_id, on_hand, reserved, sold, replenishable, refund_restock_quota
            FROM inventory_item
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<InventoryItemRow> selectInventoryItemsByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询商品类目（命中 PRIMARY；适用场景已内聚为 scenes_json）。 */
    @Select("""
            <script>
            SELECT code, version, name, parent_code, scenes_json, sort_order, enabled
            FROM category
            WHERE code IN
            <foreach collection="codes" item="code" open="(" separator="," close=")">
                #{code}
            </foreach>
            </script>
            """)
    List<CategoryRow> selectCategoriesByCodes(@Param("codes") List<String> codes);

    /** 批量按主键查询混批政策（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT id, version, merchant_id, threshold_type, minimum_value,
                   waive_sku_minimum, quantity_unit, enabled
            FROM mixed_batch_policy
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<MixedBatchPolicyRow> selectMixedBatchPoliciesByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询商家主表（命中 PRIMARY；经营类目已内聚为 categories_json）。 */
    @Select("""
            <script>
            SELECT id, version, owner_id, legal_name, qualification_ref, categories_json,
                   state, reason, payee_ref, seller_type,
                   supported_invoice_types, price_tax_inclusive, freight_invoicable, invoice_lead_days
            FROM merchant
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<MerchantRow> selectMerchantsByIds(@Param("ids") List<String> ids);

    /** 批量按商家主键查询公开店铺资料（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT merchant_id, version, owner_id, shop_name, logo_ref, intro,
                   service_phone, pickup_address, updated_at, freight_config_json
            FROM storefront
            WHERE merchant_id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<StorefrontRow> selectStorefrontsByMerchantIds(@Param("ids") List<String> ids);

    /** 批量按主键查询代发供应商主表（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT id, version, merchant_id, name, contact_name, contact_phone,
                   state, api_key_hash, api_key_prefix, note
            FROM supplier
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<SupplierRow> selectSuppliersByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询用户账号（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT id, version, login, password_hash, open_id, enabled
            FROM user_account
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<UserAccountRow> selectUserAccountsByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询清仓议价单（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT id, version, owner_id, merchant_id, lot_id, lot_version, sale_mode,
                   quantity, goods_total_cents, message, state, expires_at, order_id,
                   created_at, updated_at
            FROM quotation
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<QuotationRow> selectQuotationsByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询清仓现场看货预约单（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT id, version, owner_id, merchant_id, lot_id, requested_at,
                   message, state, reply, contact_phone, updated_at
            FROM appointment
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<AppointmentRow> selectAppointmentsByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询自营开票申请主表（命中 PRIMARY；仅 bank_account_enc 加密）。 */
    @Select("""
            <script>
            SELECT id, version, owner_id, merchant_id, order_id, amount_cents,
                   invoice_type, buyer_kind, title, tax_id, email,
                   bank_name, bank_account_enc, register_address, register_phone,
                   state, invoice_no, evidence_id, issued_by, issued_at, reject_reason,
                   red_flush_reason, red_flush_invoice_no, red_flush_evidence_id,
                   red_flushed_by, red_flushed_at, created_at, updated_at, issuer_mode
            FROM invoice_request
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<InvoiceRequestRow> selectInvoiceRequestsByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询资金对账报告主表（命中 PRIMARY；差异明细已内聚为 mismatches_json）。 */
    @Select("""
            <script>
            SELECT id, version, owner_id, merchant_id, created_at, source_reference,
                   compared_rows, period_start, period_end, channel, payee_ref,
                   compared_payments, compared_refunds, mismatches_json, status
            FROM reconciliation
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            </script>
            """)
    List<ReconciliationRow> selectReconciliationsByIds(@Param("ids") List<String> ids);
}
