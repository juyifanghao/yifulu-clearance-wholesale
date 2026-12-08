-- ============================================================================
-- V5：PR-8 查询下推、游标无文件排序与经营看板覆盖索引增量迁移（MySQL 8.0 InnoDB）
-- 设计原则：
--   1. 纯增量 ADD INDEX，绝不改动既有 V1–V4 迁移脚本及存量数据语义；
--   2. 严格匹配 RelationalEngineSqlProvider 的 ORDER BY updated_at DESC, id ASC 混合排序方向，
--      消除商家/买家/供应商最新倒序翻页的 filesort 与全表扫描；
--   3. 为平台与商家经营看板补齐轻量覆盖索引，消除高基数聚合时对含密文/大文本主表聚簇索引的回表。
-- ============================================================================

-- 1. 交易订单：商家/买家倒序分页 + 看板覆盖索引
ALTER TABLE trade_order
    ADD KEY ix_trade_order_merchant_updated (merchant_id, updated_at DESC, id ASC),
    ADD KEY ix_trade_order_merchant_state_updated (merchant_id, state, updated_at DESC, id ASC),
    ADD KEY ix_trade_order_owner_updated (owner_id, updated_at DESC, id ASC),
    ADD KEY ix_trade_order_id_merchant_paystate (id, merchant_id, payment_state),
    ADD KEY ix_trade_order_state_freight_held (state, freight_held_cents, id),
    ADD KEY ix_trade_order_merchant_state_freight_held (merchant_id, state, freight_held_cents, id);

-- 1b. 交易订单行：待发货订单统计轻量覆盖索引（避开 disclosure_snapshot MEDIUMTEXT 聚簇页）
ALTER TABLE trade_order_line
    ADD KEY ix_order_line_pending_ship (order_id, held_cents, quantity, shipped_qty, unshipped_refunded_qty);

-- 2. 支付单：商家/买家倒序分页 + 平台/商家已付款按日 GMV 覆盖索引
ALTER TABLE payment_order
    ADD KEY ix_payment_order_merchant_updated (merchant_id, updated_at DESC, id ASC),
    ADD KEY ix_payment_order_owner_updated (owner_id, updated_at DESC, id ASC),
    ADD KEY ix_payment_order_state_paid_cover (state, paid_at, order_id, merchant_id, amount_cents),
    ADD KEY ix_payment_order_merchant_state_paid_cover (merchant_id, state, paid_at, order_id, amount_cents);

-- 3. 退款单：商家/买家倒序分页 + 平台/商家窗口成功退款覆盖索引
ALTER TABLE refund_order
    ADD KEY ix_refund_order_merchant_updated (merchant_id, updated_at DESC, id ASC),
    ADD KEY ix_refund_order_owner_updated (owner_id, updated_at DESC, id ASC),
    ADD KEY ix_refund_order_state_eff_cover (state, confirmed_at, provider_refunded_at, order_id, merchant_id, amount_cents),
    ADD KEY ix_refund_order_merchant_state_eff_cover (merchant_id, state, confirmed_at, provider_refunded_at, order_id, amount_cents);

-- 4. 售后工单：商家/买家倒序分页
ALTER TABLE after_sales_case
    ADD KEY ix_after_sales_merchant_updated (merchant_id, updated_at DESC, id ASC),
    ADD KEY ix_after_sales_owner_updated (owner_id, updated_at DESC, id ASC);

-- 5. 供应商代发派单：商家/供应商倒序分页（含无状态与指定状态两种路径）
ALTER TABLE fulfillment_dispatch
    ADD KEY ix_dispatch_merchant_updated (merchant_id, updated_at DESC, id ASC),
    ADD KEY ix_dispatch_supplier_updated (supplier_id, updated_at DESC, id ASC),
    ADD KEY ix_dispatch_supplier_state_updated_asc (supplier_id, state, updated_at DESC, id ASC);

-- 6. 物流/自提包裹：商家/买家倒序分页 + 供应商代发包裹下推倒序分页
ALTER TABLE shipment
    ADD KEY ix_shipment_merchant_updated (merchant_id, updated_at DESC, id ASC),
    ADD KEY ix_shipment_owner_updated (owner_id, updated_at DESC, id ASC),
    ADD KEY ix_shipment_supplier_mode_updated (supplier_id, fulfillment_mode, updated_at DESC, id ASC),
    ADD KEY ix_shipment_supplier_mode_state_updated (supplier_id, fulfillment_mode, state, updated_at DESC, id ASC);

-- 7. 平台看板状态计数覆盖索引（水单、开票申请）+ 商家看板有效清仓与待处理议价覆盖索引
ALTER TABLE payment_voucher
    ADD KEY ix_payment_voucher_state (state, id);

ALTER TABLE invoice_request
    ADD KEY ix_invoice_request_state (state, id);

ALTER TABLE clearance_lot
    ADD KEY ix_clearance_lot_id_expires (id, expires_at);

ALTER TABLE quotation
    ADD KEY ix_quotation_merchant_state_lot (merchant_id, state, lot_id, lot_version, expires_at);
