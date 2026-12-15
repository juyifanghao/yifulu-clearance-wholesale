-- V7: 商业化第二轮止血升级（零新增表，维持 42 张业务表不变）
-- 1) trade_order.preview_id: 结算试算单次消费唯一约束，阻断换幂等键复用 PreviewId 双倍锁库
-- 2) trade_order_line.ix_order_line_listing: 支撑 0 成交废品归档（listing.archive）索引直查
-- 3) pickup_point.supports_heavy_clearance + clearance_lot.allowed_pickup_point_ids_json: 大宗清仓重型仓与写字楼门店解耦
-- 4) payment_voucher / payment_order 大额（>= ¥5,000）对公入账双人盲输复核初审字段
-- 5) appointment.contact_phone: 清仓预约看货联系电话

ALTER TABLE trade_order
    ADD COLUMN preview_id VARCHAR(80) NULL COMMENT '下单消费的结算试算 ID（同买家唯一防换幂等键重复锁库）',
    ADD UNIQUE KEY uk_trade_order_owner_preview (owner_id, preview_id);

ALTER TABLE trade_order_line
    ADD KEY ix_order_line_listing (listing_id, order_id);

ALTER TABLE pickup_point
    ADD COLUMN supports_heavy_clearance TINYINT NOT NULL DEFAULT 1 COMMENT '是否支持大宗重型清仓自提（0=仅小件/写字楼门店）';

ALTER TABLE clearance_lot
    ADD COLUMN allowed_pickup_point_ids_json JSON NULL COMMENT '清仓批次允许自提网点 ID 白名单 JSON（NULL=按支持重型清仓的启用网点）';

ALTER TABLE payment_voucher
    ADD COLUMN pre_verified_by VARCHAR(80) NULL COMMENT '大额水单初审财务操作人 ID（双人复核 Maker）',
    ADD COLUMN pre_verified_amount_cents BIGINT NULL COMMENT '大额水单初审盲输实收金额（分）',
    ADD COLUMN pre_verified_received_at DATETIME(3) NULL COMMENT '大额水单初审到账时间（UTC）';

ALTER TABLE payment_order
    ADD COLUMN claim_maker_by VARCHAR(80) NULL COMMENT '大额无水单认领初审财务操作人 ID（双人复核 Maker）',
    ADD COLUMN claim_maker_ref VARCHAR(160) NULL COMMENT '大额无水单认领初审银行流水号',
    ADD COLUMN claim_maker_received_at DATETIME(3) NULL COMMENT '大额无水单认领初审到账时间（UTC）';

ALTER TABLE appointment
    ADD COLUMN contact_phone VARCHAR(40) NOT NULL DEFAULT '' COMMENT '看货预约买家联系电话';
