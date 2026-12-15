package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 交易订单受控原生 MyBatis Mapper（对应 trade_order 与 trade_order_line）。 */
public interface TradeOrderMapper {

    /** 按主键 ID 点查订单主表（命中 PRIMARY）。 */
    @Select("""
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
            WHERE id = #{id}
            """)
    TradeOrderRow selectById(@Param("id") String id);

    /** 按主键 ID 加悲观行锁查询订单主表（命中 PRIMARY）。 */
    @Select("""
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
            WHERE id = #{id}
            FOR UPDATE
            """)
    TradeOrderRow selectByIdForUpdate(@Param("id") String id);

    /** 按主键与商家 ID 联合点查订单主表，显式阻断跨商家越权（命中 PRIMARY）。 */
    @Select("""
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
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    TradeOrderRow selectByIdAndMerchantId(
            @Param("id") String id,
            @Param("merchantId") String merchantId);

    /** 按主键与买家 ID 联合点查订单主表，显式阻断跨买家越权（命中 PRIMARY）。 */
    @Select("""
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
            WHERE id = #{id}
              AND owner_id = #{ownerId}
            """)
    TradeOrderRow selectByIdAndOwnerId(
            @Param("id") String id,
            @Param("ownerId") String ownerId);

    /** 按收货手机号盲索引精确检索订单主表（命中 ix_trade_order_phone_bidx）。 */
    @Select("""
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
            WHERE phone_bidx = #{phoneBidx}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<TradeOrderRow> selectByPhoneBidx(
            @Param("phoneBidx") String phoneBidx,
            @Param("limit") int limit);

    /** 按单个订单 ID 查询全部订单行及预算账本（命中 PRIMARY 前缀）。 */
    @Select("""
            SELECT order_id, line_id, listing_id, stock_id, content_version, title,
                   quantity, goods_cents, price_basis, disclosure_snapshot, quotation_id,
                   fulfillment_mode, supplier_id, supplier_sku_code, supplier_cost_cents,
                   shipped_qty, received_qty, held_qty, paid_refund_qty, held_cents,
                   paid_refund_cents, unshipped_refunded_qty, in_transit_refunded_qty
            FROM trade_order_line
            WHERE order_id = #{orderId}
            ORDER BY line_id ASC
            """)
    List<TradeOrderLineRow> selectLinesByOrderId(@Param("orderId") String orderId);

    /** 按订单 ID 集合批量查询全部订单行，保障分页恒定 ≤ 2 条 SQL（命中 PRIMARY 前缀）。 */
    @Select("""
            <script>
            SELECT order_id, line_id, listing_id, stock_id, content_version, title,
                   quantity, goods_cents, price_basis, disclosure_snapshot, quotation_id,
                   fulfillment_mode, supplier_id, supplier_sku_code, supplier_cost_cents,
                   shipped_qty, received_qty, held_qty, paid_refund_qty, held_cents,
                   paid_refund_cents, unshipped_refunded_qty, in_transit_refunded_qty
            FROM trade_order_line
            WHERE order_id IN
            <foreach collection="orderIds" item="orderId" open="(" separator="," close=")">
                #{orderId}
            </foreach>
            ORDER BY order_id ASC, line_id ASC
            </script>
            """)
    List<TradeOrderLineRow> selectLinesByOrderIds(@Param("orderIds") List<String> orderIds);

    /** 写入订单主表。 */
    @Insert("""
            INSERT INTO trade_order (
                id, version, owner_id, merchant_id, scene, seller_type,
                goods_cents, freight_cents, total_cents, freight_held_cents, freight_paid_cents,
                delivery_method, receiver, phone_enc, phone_bidx, address,
                pickup_point_id, pickup_point_name, pickup_point_phone, pickup_point_hours,
                payee_ref, state, payment_state, paid_at, created_at, expires_at, updated_at,
                freight_mode, freight_settlement, freight_note, purchase_purpose,
                disclosure_ack_digest, disclosure_ack_at,
                tax_supported_invoice_types, tax_price_inclusive,
                tax_freight_invoicable, tax_issue_lead_days, preview_id
            ) VALUES (
                #{row.id}, #{row.version}, #{row.ownerId}, #{row.merchantId}, #{row.scene},
                #{row.sellerType}, #{row.goodsCents}, #{row.freightCents},
                #{row.totalCents}, #{row.freightHeldCents}, #{row.freightPaidCents},
                #{row.deliveryMethod}, #{row.receiver}, #{row.phoneEnc}, #{row.phoneBidx},
                #{row.address}, #{row.pickupPointId}, #{row.pickupPointName},
                #{row.pickupPointPhone}, #{row.pickupPointHours}, #{row.payeeRef},
                #{row.state}, #{row.paymentState}, #{row.paidAt}, #{row.createdAt},
                #{row.expiresAt}, #{row.updatedAt}, #{row.freightMode},
                #{row.freightSettlement}, #{row.freightNote}, #{row.purchasePurpose},
                #{row.disclosureAckDigest}, #{row.disclosureAckAt},
                #{row.taxSupportedInvoiceTypes}, #{row.taxPriceInclusive},
                #{row.taxFreightInvoicable}, #{row.taxIssueLeadDays}, #{row.previewId}
            )
            """)
    int insertOrder(@Param("row") TradeOrderRow row);

    /** 批量写入订单行及多池退款预算账本子表。 */
    @Insert("""
            <script>
            INSERT INTO trade_order_line (
                order_id, line_id, listing_id, stock_id, content_version, title,
                quantity, goods_cents, price_basis, disclosure_snapshot, quotation_id,
                fulfillment_mode, supplier_id, supplier_sku_code, supplier_cost_cents,
                shipped_qty, received_qty, held_qty, paid_refund_qty, held_cents,
                paid_refund_cents, unshipped_refunded_qty, in_transit_refunded_qty
            ) VALUES
            <foreach collection="lines" item="line" separator=",">
                (#{line.orderId}, #{line.lineId}, #{line.listingId}, #{line.stockId},
                 #{line.contentVersion}, #{line.title}, #{line.quantity}, #{line.goodsCents},
                 #{line.priceBasis}, #{line.disclosureSnapshot}, #{line.quotationId},
                 #{line.fulfillmentMode}, #{line.supplierId}, #{line.supplierSkuCode},
                 #{line.supplierCostCents}, #{line.shippedQty}, #{line.receivedQty},
                 #{line.heldQty}, #{line.paidRefundQty}, #{line.heldCents},
                 #{line.paidRefundCents}, #{line.unshippedRefundedQty}, #{line.inTransitRefundedQty})
            </foreach>
            </script>
            """)
    int insertOrderLines(@Param("lines") List<TradeOrderLineRow> lines);

    /** 显式乐观锁更新订单主表状态、收货地址、运费核价、运费退款池与付款确认时间（命中 PRIMARY）。 */
    @Update("""
            UPDATE trade_order
            SET version = version + 1,
                receiver = #{receiver},
                phone_enc = #{phoneEnc},
                phone_bidx = #{phoneBidx},
                address = #{address},
                freight_cents = #{freightCents},
                total_cents = #{totalCents},
                freight_note = #{freightNote},
                freight_held_cents = #{freightHeldCents},
                freight_paid_cents = #{freightPaidCents},
                state = #{state},
                payment_state = #{paymentState},
                paid_at = COALESCE(paid_at, #{paidAt}),
                expires_at = #{expiresAt},
                updated_at = #{updatedAt}
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateOrderOptimistic(
            @Param("id") String id,
            @Param("receiver") String receiver,
            @Param("phoneEnc") String phoneEnc,
            @Param("phoneBidx") String phoneBidx,
            @Param("address") String address,
            @Param("freightCents") long freightCents,
            @Param("totalCents") long totalCents,
            @Param("freightNote") String freightNote,
            @Param("freightHeldCents") long freightHeldCents,
            @Param("freightPaidCents") long freightPaidCents,
            @Param("state") String state,
            @Param("paymentState") String paymentState,
            @Param("paidAt") LocalDateTime paidAt,
            @Param("expiresAt") LocalDateTime expiresAt,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);

    /** 按买家与结算试算 ID 唯一键查重（命中 uk_trade_order_owner_preview）。 */
    @Select("""
            SELECT id
            FROM trade_order
            WHERE owner_id = #{ownerId}
              AND preview_id = #{previewId}
            LIMIT 1
            """)
    String selectIdByOwnerAndPreviewId(
            @Param("ownerId") String ownerId,
            @Param("previewId") String previewId);

    /** 检查商品是否存在任意历史交易订单行（命中 ix_order_line_listing）。 */
    @Select("""
            SELECT order_id
            FROM trade_order_line
            WHERE listing_id = #{listingId}
            LIMIT 1
            """)
    String selectAnyOrderIdByListingId(@Param("listingId") String listingId);

    /** 同步更新单条订单行履约与多池退款预算账本 8 个可变字段（命中 PRIMARY）。 */
    @Update("""
            UPDATE trade_order_line
            SET shipped_qty = #{line.shippedQty},
                received_qty = #{line.receivedQty},
                held_qty = #{line.heldQty},
                paid_refund_qty = #{line.paidRefundQty},
                held_cents = #{line.heldCents},
                paid_refund_cents = #{line.paidRefundCents},
                unshipped_refunded_qty = #{line.unshippedRefundedQty},
                in_transit_refunded_qty = #{line.inTransitRefundedQty}
            WHERE order_id = #{line.orderId}
              AND line_id = #{line.lineId}
            """)
    int updateOrderLineLedger(@Param("line") TradeOrderLineRow line);

    /** 商家视角按状态游标分页首页（命中 ix_trade_order_merchant_state_created）。 */
    @Select("""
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
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<TradeOrderRow> selectByMerchantAndStateFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角按状态游标分页续页（命中 ix_trade_order_merchant_state_created）。 */
    @Select("""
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
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
              AND (created_at < #{beforeCreatedAt}
                   OR (created_at = #{beforeCreatedAt} AND id < #{beforeId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<TradeOrderRow> selectByMerchantAndStateAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("beforeCreatedAt") LocalDateTime beforeCreatedAt,
            @Param("beforeId") String beforeId,
            @Param("limit") int limit);

    /** 商家视角全状态游标分页首页（命中 ix_trade_order_merchant_state_created 前缀）。 */
    @Select("""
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
            WHERE merchant_id = #{merchantId}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<TradeOrderRow> selectByMerchantFirstPage(
            @Param("merchantId") String merchantId,
            @Param("limit") int limit);

    /** 商家视角全状态游标分页续页（命中 ix_trade_order_merchant_state_created 前缀）。 */
    @Select("""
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
            WHERE merchant_id = #{merchantId}
              AND (created_at < #{beforeCreatedAt}
                   OR (created_at = #{beforeCreatedAt} AND id < #{beforeId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<TradeOrderRow> selectByMerchantAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("beforeCreatedAt") LocalDateTime beforeCreatedAt,
            @Param("beforeId") String beforeId,
            @Param("limit") int limit);

    /** 买家视角按状态游标分页首页（命中 ix_trade_order_owner_state_created）。 */
    @Select("""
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
            WHERE owner_id = #{ownerId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<TradeOrderRow> selectByOwnerAndStateFirstPage(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 买家视角按状态游标分页续页（命中 ix_trade_order_owner_state_created）。 */
    @Select("""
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
            WHERE owner_id = #{ownerId}
              AND state = #{state}
              AND (created_at < #{beforeCreatedAt}
                   OR (created_at = #{beforeCreatedAt} AND id < #{beforeId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<TradeOrderRow> selectByOwnerAndStateAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("beforeCreatedAt") LocalDateTime beforeCreatedAt,
            @Param("beforeId") String beforeId,
            @Param("limit") int limit);

    /** 买家视角全状态游标分页首页（命中 ix_trade_order_owner_state_created 前缀）。 */
    @Select("""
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
            WHERE owner_id = #{ownerId}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<TradeOrderRow> selectByOwnerFirstPage(
            @Param("ownerId") String ownerId,
            @Param("limit") int limit);

    /** 买家视角全状态游标分页续页（命中 ix_trade_order_owner_state_created 前缀）。 */
    @Select("""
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
            WHERE owner_id = #{ownerId}
              AND (created_at < #{beforeCreatedAt}
                   OR (created_at = #{beforeCreatedAt} AND id < #{beforeId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<TradeOrderRow> selectByOwnerAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("beforeCreatedAt") LocalDateTime beforeCreatedAt,
            @Param("beforeId") String beforeId,
            @Param("limit") int limit);

    /** 平台按状态游标分页首页（命中 ix_trade_order_state_created）。 */
    @Select("""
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
            WHERE state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<TradeOrderRow> selectByStateFirstPage(
            @Param("state") String state,
            @Param("limit") int limit);

    /** 平台按状态游标分页续页（命中 ix_trade_order_state_created）。 */
    @Select("""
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
            WHERE state = #{state}
              AND (created_at < #{beforeCreatedAt}
                   OR (created_at = #{beforeCreatedAt} AND id < #{beforeId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<TradeOrderRow> selectByStateAfterCursor(
            @Param("state") String state,
            @Param("beforeCreatedAt") LocalDateTime beforeCreatedAt,
            @Param("beforeId") String beforeId,
            @Param("limit") int limit);

    /** 查询已超过未付款关闭截止时间的待支付订单（命中 ix_trade_order_state_expires）。 */
    @Select("""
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
            WHERE state = #{state}
              AND expires_at < #{now}
            ORDER BY expires_at ASC, id ASC
            LIMIT #{limit}
            """)
    List<TradeOrderRow> selectExpiredPendingOrders(
            @Param("state") String state,
            @Param("now") LocalDateTime now,
            @Param("limit") int limit);

    /** P1-5：仅查已超时的交易订单主键（覆盖命中 ix_trade_order_state_expires，零回表、零聚合水合）。 */
    @Select("""
            SELECT id
            FROM trade_order USE INDEX (ix_trade_order_state_expires)
            WHERE state = #{state}
              AND expires_at < #{now}
            ORDER BY expires_at ASC, id ASC
            LIMIT #{limit}
            """)
    List<String> selectDueIdsByState(
            @Param("state") String state,
            @Param("now") LocalDateTime now,
            @Param("limit") int limit);

    /** 商家窗口内已支付订单看板汇总（单条 SQL 命中覆盖索引 ix_trade_order_merchant_state_paid）。 */
    @Select("""
            SELECT COUNT(*) AS paid_order_count,
                   COALESCE(SUM(total_cents), 0) AS paid_gmv_cents
            FROM trade_order
            WHERE merchant_id = #{merchantId}
              AND state IN ('ACTIVE', 'COMPLETED', 'CLOSED')
              AND paid_at >= #{fromInclusive}
              AND paid_at < #{toExclusive}
            """)
    PaidOrderSummaryRow selectMerchantPaidOrdersSummary(
            @Param("merchantId") String merchantId,
            @Param("fromInclusive") LocalDateTime fromInclusive,
            @Param("toExclusive") LocalDateTime toExclusive);

    /** 平台窗口内已支付订单看板汇总（单条 SQL 命中覆盖索引 ix_trade_order_state_paid）。 */
    @Select("""
            SELECT COUNT(*) AS paid_order_count,
                   COALESCE(SUM(total_cents), 0) AS paid_gmv_cents
            FROM trade_order
            WHERE state IN ('ACTIVE', 'COMPLETED', 'CLOSED')
              AND paid_at >= #{fromInclusive}
              AND paid_at < #{toExclusive}
            """)
    PaidOrderSummaryRow selectPlatformPaidOrdersSummary(
            @Param("fromInclusive") LocalDateTime fromInclusive,
            @Param("toExclusive") LocalDateTime toExclusive);
}
