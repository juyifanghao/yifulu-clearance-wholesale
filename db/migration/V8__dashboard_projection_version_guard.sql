-- V8: 经营看板事实投影版本与快照水位线守护列及覆盖索引；升级时重置 ready=FALSE 触发存量事实行版本/水位线补齐。
-- 仅在独立新系统数据库执行，禁止覆盖旧 v1.7 数据库。本脚本可幂等重复执行。
-- 与 V5/V7 一致：手工 SQL 初始化库保持 market_schema_history 停留在遗留基线 4，由 Flyway 接管并记录 V5..V8。

SET @col_exists := (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'dashboard_order_fact'
      AND COLUMN_NAME = 'aggregate_version'
);
SET @ddl := IF(
    @col_exists = 0,
    'ALTER TABLE dashboard_order_fact ADD COLUMN aggregate_version BIGINT NOT NULL DEFAULT -1',
    'DO 0'
);
PREPARE stmt_v8_order_ver_col FROM @ddl;
EXECUTE stmt_v8_order_ver_col;
DEALLOCATE PREPARE stmt_v8_order_ver_col;

SET @col_exists := (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'dashboard_order_fact'
      AND COLUMN_NAME = 'snapshot_updated_at_ms'
);
SET @ddl := IF(
    @col_exists = 0,
    'ALTER TABLE dashboard_order_fact ADD COLUMN snapshot_updated_at_ms BIGINT NOT NULL DEFAULT 0',
    'DO 0'
);
PREPARE stmt_v8_order_ts_col FROM @ddl;
EXECUTE stmt_v8_order_ts_col;
DEALLOCATE PREPARE stmt_v8_order_ts_col;

SET @idx_exists := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'dashboard_order_fact'
      AND INDEX_NAME = 'ix_dash_order_watermark'
);
SET @ddl := IF(
    @idx_exists = 0,
    'ALTER TABLE dashboard_order_fact ADD INDEX ix_dash_order_watermark (snapshot_updated_at_ms DESC, aggregate_version ASC)',
    'DO 0'
);
PREPARE stmt_v8_ix_order_watermark FROM @ddl;
EXECUTE stmt_v8_ix_order_watermark;
DEALLOCATE PREPARE stmt_v8_ix_order_watermark;

SET @col_exists := (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'dashboard_payment_fact'
      AND COLUMN_NAME = 'aggregate_version'
);
SET @ddl := IF(
    @col_exists = 0,
    'ALTER TABLE dashboard_payment_fact ADD COLUMN aggregate_version BIGINT NOT NULL DEFAULT -1',
    'DO 0'
);
PREPARE stmt_v8_pay_ver_col FROM @ddl;
EXECUTE stmt_v8_pay_ver_col;
DEALLOCATE PREPARE stmt_v8_pay_ver_col;

SET @col_exists := (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'dashboard_payment_fact'
      AND COLUMN_NAME = 'snapshot_updated_at_ms'
);
SET @ddl := IF(
    @col_exists = 0,
    'ALTER TABLE dashboard_payment_fact ADD COLUMN snapshot_updated_at_ms BIGINT NOT NULL DEFAULT 0',
    'DO 0'
);
PREPARE stmt_v8_pay_ts_col FROM @ddl;
EXECUTE stmt_v8_pay_ts_col;
DEALLOCATE PREPARE stmt_v8_pay_ts_col;

SET @idx_exists := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'dashboard_payment_fact'
      AND INDEX_NAME = 'ix_dash_pay_watermark'
);
SET @ddl := IF(
    @idx_exists = 0,
    'ALTER TABLE dashboard_payment_fact ADD INDEX ix_dash_pay_watermark (snapshot_updated_at_ms DESC, aggregate_version ASC)',
    'DO 0'
);
PREPARE stmt_v8_ix_pay_watermark FROM @ddl;
EXECUTE stmt_v8_ix_pay_watermark;
DEALLOCATE PREPARE stmt_v8_ix_pay_watermark;

SET @col_exists := (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'dashboard_refund_fact'
      AND COLUMN_NAME = 'aggregate_version'
);
SET @ddl := IF(
    @col_exists = 0,
    'ALTER TABLE dashboard_refund_fact ADD COLUMN aggregate_version BIGINT NOT NULL DEFAULT -1',
    'DO 0'
);
PREPARE stmt_v8_ref_ver_col FROM @ddl;
EXECUTE stmt_v8_ref_ver_col;
DEALLOCATE PREPARE stmt_v8_ref_ver_col;

SET @col_exists := (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'dashboard_refund_fact'
      AND COLUMN_NAME = 'snapshot_updated_at_ms'
);
SET @ddl := IF(
    @col_exists = 0,
    'ALTER TABLE dashboard_refund_fact ADD COLUMN snapshot_updated_at_ms BIGINT NOT NULL DEFAULT 0',
    'DO 0'
);
PREPARE stmt_v8_ref_ts_col FROM @ddl;
EXECUTE stmt_v8_ref_ts_col;
DEALLOCATE PREPARE stmt_v8_ref_ts_col;

SET @idx_exists := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'dashboard_refund_fact'
      AND INDEX_NAME = 'ix_dash_ref_watermark'
);
SET @ddl := IF(
    @idx_exists = 0,
    'ALTER TABLE dashboard_refund_fact ADD INDEX ix_dash_ref_watermark (snapshot_updated_at_ms DESC, aggregate_version ASC)',
    'DO 0'
);
PREPARE stmt_v8_ix_ref_watermark FROM @ddl;
EXECUTE stmt_v8_ix_ref_watermark;
DEALLOCATE PREPARE stmt_v8_ix_ref_watermark;

UPDATE dashboard_rebuild_state SET ready = FALSE WHERE generation = 1;
