-- 新系统独立数据库；禁止在 v1.7 原数据库上覆盖执行。本脚本不清空数据。
-- MySQL 8.0+ / InnoDB。运行前先人工创建专用数据库及最小权限用户。
CREATE TABLE IF NOT EXISTS aggregate_snapshot (
    aggregate_type VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    aggregate_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    owner_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
    merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
    aggregate_state VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
    version BIGINT NOT NULL,
    payload LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    PRIMARY KEY (aggregate_type, aggregate_id),
    KEY ix_owner (aggregate_type,owner_id,aggregate_id),
    KEY ix_merchant (aggregate_type,merchant_id,aggregate_id),
    KEY ix_state (aggregate_type,aggregate_state,aggregate_id),
    CONSTRAINT ck_version CHECK (version >= 0),
    CONSTRAINT ck_payload_json CHECK (JSON_VALID(payload))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS unique_claim (
    claim_namespace VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    claim_key VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    owner_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    PRIMARY KEY (claim_namespace,claim_key)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS market_schema_history (
    version INT NOT NULL PRIMARY KEY,
    description VARCHAR(200) NOT NULL,
    installed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;
INSERT INTO market_schema_history(version,description)
SELECT 1,'Independent dual-scene aggregate store'
WHERE NOT EXISTS (SELECT 1 FROM market_schema_history WHERE version=1);
