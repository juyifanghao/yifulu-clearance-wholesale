-- ============================================================================
-- V12：MySQL 8.4 虚拟生成列、高频覆盖索引与冗余索引瘦身（Wave 3 / PR-F）
-- 设计原则：
--   1. 零新增表，维持 44 张业务表与既有 CHECK / UNIQUE / PII 加密契约不变；
--   2. 为 refund_order 增加 VIRTUAL 生成列 effective_refunded_at 并建立覆盖索引，
--      消除看板与对账时间窗 COALESCE(provider_refunded_at, confirmed_at) 函数失索引；
--   3. 为 inventory_item 增加 VIRTUAL 生成列 available_qty 并建立商家低库存覆盖索引，
--      消除 (on_hand - reserved) 表达式无法走范围索引与 filesort；
--   4. 补齐高频主表 (updated_at DESC, id ASC) 通用游标索引、*AllStates* 无 state 排序索引、
--      review_record 审核时间窗索引与公开目录默认/类目价格复合索引；
--   5. 仅删除 100% 被新索引/主键替代且无任何 SQL 或 EXPLAIN 门禁引用的冗余索引。
-- ============================================================================

-- 1. #1 退款生效时间虚拟列 + 覆盖索引（同步移除已被替代的旧覆盖索引）
ALTER TABLE refund_order
    ADD COLUMN effective_refunded_at DATETIME(3)
        GENERATED ALWAYS AS (COALESCE(provider_refunded_at, confirmed_at)) VIRTUAL
        COMMENT '生效退款时间虚拟列（渠道到账时间优先，回退确认时间）',
    ADD INDEX ix_refund_state_eff_time (state, effective_refunded_at, order_id, merchant_id, amount_cents),
    ADD INDEX ix_refund_merchant_state_eff_time (merchant_id, state, effective_refunded_at, order_id, amount_cents),
    ADD INDEX ix_refund_order_updated (updated_at DESC, id ASC),
    DROP INDEX ix_refund_order_state_eff_cover,
    DROP INDEX ix_refund_order_merchant_state_eff_cover;

-- 2. #2/#7 库存可用量虚拟列 + 商家低库存索引（同步移除已被替代的旧索引）
ALTER TABLE inventory_item
    ADD COLUMN available_qty INT
        GENERATED ALWAYS AS (on_hand - reserved) VIRTUAL
        COMMENT '可用库存虚拟列（on_hand - reserved，受 CHECK 约束保证非负）',
    ADD INDEX ix_inv_merchant_available_id (merchant_id, available_qty, id),
    DROP INDEX ix_inventory_merchant_avail;

-- 3. #2/#7/#8 订单、支付、水单、售后、包裹、派单、发票、议价、预约高频游标与全状态排序索引
ALTER TABLE trade_order
    ADD INDEX ix_trade_order_updated (updated_at DESC, id ASC),
    ADD INDEX ix_trade_order_created (created_at, id),
    ADD INDEX ix_trade_order_merchant_created (merchant_id, created_at DESC, id DESC),
    ADD INDEX ix_trade_order_owner_created (owner_id, created_at DESC, id DESC);

ALTER TABLE payment_order
    ADD INDEX ix_payment_order_updated (updated_at DESC, id ASC);

ALTER TABLE payment_voucher
    ADD INDEX ix_payment_voucher_updated (updated_at DESC, id ASC),
    ADD INDEX ix_payment_voucher_merchant_updated (merchant_id, updated_at DESC, id ASC),
    ADD INDEX ix_payment_voucher_owner_updated (owner_id, updated_at DESC, id ASC);

ALTER TABLE after_sales_case
    ADD INDEX ix_after_sales_updated (updated_at DESC, id ASC),
    ADD INDEX ix_after_sales_merchant_created (merchant_id, created_at DESC, id DESC),
    ADD INDEX ix_after_sales_owner_created (owner_id, created_at DESC, id DESC);

ALTER TABLE shipment
    ADD INDEX ix_shipment_updated (updated_at DESC, id ASC),
    ADD INDEX ix_shipment_supplier_updated_desc (supplier_id, updated_at DESC, id DESC),
    ADD INDEX ix_shipment_merchant_created (merchant_id, created_at DESC, id DESC),
    ADD INDEX ix_shipment_owner_created (owner_id, created_at DESC, id DESC);

ALTER TABLE fulfillment_dispatch
    ADD INDEX ix_dispatch_updated (updated_at DESC, id ASC),
    ADD INDEX ix_dispatch_supplier_updated_desc (supplier_id, updated_at DESC, id DESC),
    ADD INDEX ix_dispatch_merchant_created (merchant_id, created_at DESC, id DESC);

ALTER TABLE invoice_request
    ADD INDEX ix_invoice_request_updated (updated_at DESC, id ASC),
    ADD INDEX ix_invoice_request_merchant_updated (merchant_id, updated_at DESC, id ASC),
    ADD INDEX ix_invoice_request_owner_updated (owner_id, updated_at DESC, id ASC),
    ADD INDEX ix_invoice_request_merchant_created (merchant_id, created_at DESC, id DESC),
    ADD INDEX ix_invoice_request_owner_created (owner_id, created_at DESC, id DESC);

ALTER TABLE quotation
    ADD INDEX ix_quotation_updated (updated_at DESC, id ASC),
    ADD INDEX ix_quotation_merchant_updated (merchant_id, updated_at DESC, id ASC),
    ADD INDEX ix_quotation_owner_updated (owner_id, updated_at DESC, id ASC);

ALTER TABLE appointment
    ADD INDEX ix_appointment_updated (updated_at DESC, id ASC),
    ADD INDEX ix_appointment_merchant_updated (merchant_id, updated_at DESC, id ASC),
    ADD INDEX ix_appointment_owner_updated (owner_id, updated_at DESC, id ASC);

-- 4. #3 审核快照记录时间倒序索引（支撑 ReviewRecordMapper.selectAllKeyset 消除主键全扫与 filesort）
ALTER TABLE review_record
    ADD INDEX ix_review_record_time (reviewed_at DESC, id DESC),
    ADD INDEX ix_review_record_decision_time (decision, reviewed_at DESC, id DESC);

-- 5. #4/#8 公开商品目录默认排序、类目+价格复合索引与清仓冗余主键前缀索引瘦身
ALTER TABLE wholesale_offer
    ADD INDEX ix_wholesale_offer_state_id (state, id),
    ADD INDEX ix_wholesale_offer_public_cat_price (state, category_code, min_price_cents, id);

ALTER TABLE clearance_lot
    ADD INDEX ix_clearance_lot_state_id_expires (state, id, expires_at),
    ADD INDEX ix_clearance_lot_public_cat_price (state, category_code, unit_or_lot_price_cents, id, expires_at),
    DROP INDEX ix_clearance_lot_id_expires;
