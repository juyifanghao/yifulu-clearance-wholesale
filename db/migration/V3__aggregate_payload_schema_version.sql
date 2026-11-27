-- V3: 聚合 payload 独立版本；旧行默认 1，代码从 V2 起按兼容规则读取。
-- 仅在独立新系统数据库执行，禁止覆盖旧 v1.7 数据库。本脚本可幂等重复执行。
SET @col_exists := (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'aggregate_snapshot'
      AND COLUMN_NAME = 'payload_schema_version'
);
SET @ddl := IF(
    @col_exists = 0,
    'ALTER TABLE aggregate_snapshot ADD COLUMN payload_schema_version INT NOT NULL DEFAULT 1',
    'DO 0'
);
PREPARE stmt_v3_payload_schema_version FROM @ddl;
EXECUTE stmt_v3_payload_schema_version;
DEALLOCATE PREPARE stmt_v3_payload_schema_version;

INSERT INTO market_schema_history(version, description)
SELECT 3, 'Aggregate payload schema version'
WHERE NOT EXISTS (SELECT 1 FROM market_schema_history WHERE version = 3);
