-- V4: 聚合快照更新时间列与最新优先复合索引；存量行默认 0 并以 aggregate_id ASC 稳定兜底。
-- 仅在独立新系统数据库执行，禁止覆盖旧 v1.7 数据库。本脚本可幂等重复执行。
SET @col_exists := (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'aggregate_snapshot'
      AND COLUMN_NAME = 'updated_at_ms'
);
SET @ddl := IF(
    @col_exists = 0,
    'ALTER TABLE aggregate_snapshot ADD COLUMN updated_at_ms BIGINT NOT NULL DEFAULT 0',
    'DO 0'
);
PREPARE stmt_v4_updated_at_col FROM @ddl;
EXECUTE stmt_v4_updated_at_col;
DEALLOCATE PREPARE stmt_v4_updated_at_col;

SET @idx_type_updated := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'aggregate_snapshot'
      AND INDEX_NAME = 'ix_type_updated'
);
SET @ddl := IF(
    @idx_type_updated = 0,
    'ALTER TABLE aggregate_snapshot ADD INDEX ix_type_updated (aggregate_type, updated_at_ms DESC, aggregate_id ASC)',
    'DO 0'
);
PREPARE stmt_v4_ix_type_updated FROM @ddl;
EXECUTE stmt_v4_ix_type_updated;
DEALLOCATE PREPARE stmt_v4_ix_type_updated;

SET @idx_owner_updated := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'aggregate_snapshot'
      AND INDEX_NAME = 'ix_owner_updated'
);
SET @ddl := IF(
    @idx_owner_updated = 0,
    'ALTER TABLE aggregate_snapshot ADD INDEX ix_owner_updated (aggregate_type, owner_id, updated_at_ms DESC, aggregate_id ASC)',
    'DO 0'
);
PREPARE stmt_v4_ix_owner_updated FROM @ddl;
EXECUTE stmt_v4_ix_owner_updated;
DEALLOCATE PREPARE stmt_v4_ix_owner_updated;

SET @idx_merchant_updated := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'aggregate_snapshot'
      AND INDEX_NAME = 'ix_merchant_updated'
);
SET @ddl := IF(
    @idx_merchant_updated = 0,
    'ALTER TABLE aggregate_snapshot ADD INDEX ix_merchant_updated (aggregate_type, merchant_id, updated_at_ms DESC, aggregate_id ASC)',
    'DO 0'
);
PREPARE stmt_v4_ix_merchant_updated FROM @ddl;
EXECUTE stmt_v4_ix_merchant_updated;
DEALLOCATE PREPARE stmt_v4_ix_merchant_updated;

SET @idx_state_updated := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'aggregate_snapshot'
      AND INDEX_NAME = 'ix_state_updated'
);
SET @ddl := IF(
    @idx_state_updated = 0,
    'ALTER TABLE aggregate_snapshot ADD INDEX ix_state_updated (aggregate_type, aggregate_state, updated_at_ms DESC, aggregate_id ASC)',
    'DO 0'
);
PREPARE stmt_v4_ix_state_updated FROM @ddl;
EXECUTE stmt_v4_ix_state_updated;
DEALLOCATE PREPARE stmt_v4_ix_state_updated;

INSERT INTO market_schema_history(version, description)
SELECT 4, 'Aggregate updated_at_ms index for newest-first queries'
WHERE NOT EXISTS (SELECT 1 FROM market_schema_history WHERE version = 4);
