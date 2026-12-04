-- V9: 聚合快照、商品目录投影与经营看板/窗口对账事实表复合覆盖索引（消除 filesort、临时表与大对象聚簇回表）。
-- 仅在独立新系统数据库执行，禁止覆盖旧 v1.7 数据库。本脚本可幂等重复执行。
-- 与 V5/V7/V8 一致：手工 SQL 初始化库保持 market_schema_history 停留在遗留基线 4，由 Flyway 接管并记录 V5..V9。

SET @idx_exists := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'aggregate_snapshot'
      AND INDEX_NAME = 'ix_merchant_state'
);
SET @ddl := IF(
    @idx_exists = 0,
    'ALTER TABLE aggregate_snapshot ADD INDEX ix_merchant_state (aggregate_type, merchant_id, aggregate_state, aggregate_id)',
    'DO 0'
);
PREPARE stmt_v9_ix_merchant_state FROM @ddl;
EXECUTE stmt_v9_ix_merchant_state;
DEALLOCATE PREPARE stmt_v9_ix_merchant_state;

SET @idx_exists := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'catalog_projection'
      AND INDEX_NAME = 'ix_catalog_public_browse'
);
SET @ddl := IF(
    @idx_exists = 0,
    'ALTER TABLE catalog_projection ADD INDEX ix_catalog_public_browse (listing_state, merchant_state, listing_id, expires_at_ms)',
    'DO 0'
);
PREPARE stmt_v9_ix_catalog_public_browse FROM @ddl;
EXECUTE stmt_v9_ix_catalog_public_browse;
DEALLOCATE PREPARE stmt_v9_ix_catalog_public_browse;

SET @idx_exists := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'catalog_projection'
      AND INDEX_NAME = 'ix_catalog_public_scene'
);
SET @ddl := IF(
    @idx_exists = 0,
    'ALTER TABLE catalog_projection ADD INDEX ix_catalog_public_scene (listing_state, merchant_state, scene, listing_id, expires_at_ms)',
    'DO 0'
);
PREPARE stmt_v9_ix_catalog_public_scene FROM @ddl;
EXECUTE stmt_v9_ix_catalog_public_scene;
DEALLOCATE PREPARE stmt_v9_ix_catalog_public_scene;

SET @idx_exists := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'catalog_projection'
      AND INDEX_NAME = 'ix_catalog_platform_metrics'
);
SET @ddl := IF(
    @idx_exists = 0,
    'ALTER TABLE catalog_projection ADD INDEX ix_catalog_platform_metrics (listing_state, scene, expires_at_ms)',
    'DO 0'
);
PREPARE stmt_v9_ix_catalog_platform_metrics FROM @ddl;
EXECUTE stmt_v9_ix_catalog_platform_metrics;
DEALLOCATE PREPARE stmt_v9_ix_catalog_platform_metrics;

SET @idx_exists := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'catalog_projection'
      AND INDEX_NAME = 'ix_catalog_merchant_metrics'
);
SET @ddl := IF(
    @idx_exists = 0,
    'ALTER TABLE catalog_projection ADD INDEX ix_catalog_merchant_metrics (merchant_id, listing_state, scene, expires_at_ms, stock_id, available_qty)',
    'DO 0'
);
PREPARE stmt_v9_ix_catalog_merchant_metrics FROM @ddl;
EXECUTE stmt_v9_ix_catalog_merchant_metrics;
DEALLOCATE PREPARE stmt_v9_ix_catalog_merchant_metrics;

SET @idx_exists := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'dashboard_payment_fact'
      AND INDEX_NAME = 'ix_dash_pay_state_paid_cov'
);
SET @ddl := IF(
    @idx_exists = 0,
    'ALTER TABLE dashboard_payment_fact ADD INDEX ix_dash_pay_state_paid_cov (payment_state, paid_at_ms, paid_day, amount_cents, order_id, merchant_id)',
    'DO 0'
);
PREPARE stmt_v9_ix_dash_pay_state_paid_cov FROM @ddl;
EXECUTE stmt_v9_ix_dash_pay_state_paid_cov;
DEALLOCATE PREPARE stmt_v9_ix_dash_pay_state_paid_cov;

SET @idx_exists := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'dashboard_payment_fact'
      AND INDEX_NAME = 'ix_dash_pay_merch_state_paid_cov'
);
SET @ddl := IF(
    @idx_exists = 0,
    'ALTER TABLE dashboard_payment_fact ADD INDEX ix_dash_pay_merch_state_paid_cov (merchant_id, payment_state, paid_at_ms, paid_day, amount_cents, order_id)',
    'DO 0'
);
PREPARE stmt_v9_ix_dash_pay_merch_state_paid_cov FROM @ddl;
EXECUTE stmt_v9_ix_dash_pay_merch_state_paid_cov;
DEALLOCATE PREPARE stmt_v9_ix_dash_pay_merch_state_paid_cov;

SET @idx_exists := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'dashboard_refund_fact'
      AND INDEX_NAME = 'ix_dash_ref_state_time_cov'
);
SET @ddl := IF(
    @idx_exists = 0,
    'ALTER TABLE dashboard_refund_fact ADD INDEX ix_dash_ref_state_time_cov (refund_state, effective_at_ms, amount_cents, order_id, merchant_id)',
    'DO 0'
);
PREPARE stmt_v9_ix_dash_ref_state_time_cov FROM @ddl;
EXECUTE stmt_v9_ix_dash_ref_state_time_cov;
DEALLOCATE PREPARE stmt_v9_ix_dash_ref_state_time_cov;

SET @idx_exists := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'dashboard_refund_fact'
      AND INDEX_NAME = 'ix_dash_ref_merch_state_time_cov'
);
SET @ddl := IF(
    @idx_exists = 0,
    'ALTER TABLE dashboard_refund_fact ADD INDEX ix_dash_ref_merch_state_time_cov (merchant_id, refund_state, effective_at_ms, amount_cents, order_id)',
    'DO 0'
);
PREPARE stmt_v9_ix_dash_ref_merch_state_time_cov FROM @ddl;
EXECUTE stmt_v9_ix_dash_ref_merch_state_time_cov;
DEALLOCATE PREPARE stmt_v9_ix_dash_ref_merch_state_time_cov;

SET @idx_exists := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'dashboard_order_fact'
      AND INDEX_NAME = 'ix_dash_order_state_ship'
);
SET @ddl := IF(
    @idx_exists = 0,
    'ALTER TABLE dashboard_order_fact ADD INDEX ix_dash_order_state_ship (order_state, pending_shipment)',
    'DO 0'
);
PREPARE stmt_v9_ix_dash_order_state_ship FROM @ddl;
EXECUTE stmt_v9_ix_dash_order_state_ship;
DEALLOCATE PREPARE stmt_v9_ix_dash_order_state_ship;

SET @idx_exists := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'dashboard_order_fact'
      AND INDEX_NAME = 'ix_dash_order_paid_join'
);
SET @ddl := IF(
    @idx_exists = 0,
    'ALTER TABLE dashboard_order_fact ADD INDEX ix_dash_order_paid_join (order_id, payment_state, merchant_id)',
    'DO 0'
);
PREPARE stmt_v9_ix_dash_order_paid_join FROM @ddl;
EXECUTE stmt_v9_ix_dash_order_paid_join;
DEALLOCATE PREPARE stmt_v9_ix_dash_order_paid_join;
