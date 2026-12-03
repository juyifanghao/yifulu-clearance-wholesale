-- V7: 经营看板无 PII 财务与订单轻量事实投影表（单聚合自包含同步维护，零写时回读、零明文 PII）。
-- 仅在独立新系统数据库执行，禁止覆盖旧 v1.7 数据库。本脚本可幂等重复执行。
CREATE TABLE IF NOT EXISTS dashboard_order_fact (
    order_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    order_state VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    payment_state VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at_ms BIGINT NOT NULL,
    pending_shipment TINYINT(1) NOT NULL DEFAULT 0,
    KEY ix_dash_order_created (created_at_ms),
    KEY ix_dash_order_merchant_created (merchant_id, created_at_ms),
    KEY ix_dash_order_merchant_state (merchant_id, order_state, pending_shipment),
    KEY ix_dash_order_state (order_state)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS dashboard_payment_fact (
    payment_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    order_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    payment_state VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    amount_cents BIGINT NOT NULL,
    paid_at_ms BIGINT NULL,
    paid_day CHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
    KEY ix_dash_pay_state_paid (payment_state, paid_at_ms, merchant_id),
    KEY ix_dash_pay_merchant_state_paid (merchant_id, payment_state, paid_at_ms)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS dashboard_refund_fact (
    refund_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    order_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    refund_state VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    amount_cents BIGINT NOT NULL,
    effective_at_ms BIGINT NULL,
    KEY ix_dash_ref_state_time (refund_state, effective_at_ms, merchant_id),
    KEY ix_dash_ref_merchant_state_time (merchant_id, refund_state, effective_at_ms)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS dashboard_rebuild_state (
    generation INT NOT NULL PRIMARY KEY,
    ready BOOLEAN NOT NULL
) ENGINE=InnoDB;

INSERT INTO dashboard_rebuild_state(generation, ready) VALUES(1, FALSE)
ON DUPLICATE KEY UPDATE generation = 1;

INSERT INTO market_schema_history(version, description)
SELECT 7, 'Non-PII dashboard order/payment/refund fact projection'
WHERE NOT EXISTS (SELECT 1 FROM market_schema_history WHERE version = 7);
