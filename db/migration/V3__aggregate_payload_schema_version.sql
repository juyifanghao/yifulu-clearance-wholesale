-- V3: 聚合 payload 独立版本；旧行默认 1，代码从 V2 起按兼容规则读取。
-- 仅在独立新系统数据库执行，禁止覆盖旧 v1.7 数据库。
ALTER TABLE aggregate_snapshot
    ADD COLUMN payload_schema_version INT NOT NULL DEFAULT 1;

INSERT INTO market_schema_history(version, description)
SELECT 3, 'Aggregate payload schema version'
WHERE NOT EXISTS (SELECT 1 FROM market_schema_history WHERE version = 3);
