-- V2: 公开商品目录与批发同 SPU 多规格同步读投影表（与 aggregate_snapshot 同事务原子维护）。
-- 仅在独立新系统数据库执行，禁止覆盖旧 v1.7 数据库。
CREATE TABLE IF NOT EXISTS catalog_projection (
    listing_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    scene VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    category VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    spu_id VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL DEFAULT '',
    sku_code VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
    sale_mode VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
    price_cents BIGINT NOT NULL DEFAULT 0,
    available_qty INT NOT NULL DEFAULT 0,
    listing_state VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    merchant_state VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    expires_at_ms BIGINT NULL,
    title VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
    KEY ix_catalog_public (listing_state, merchant_state, scene, category, listing_id),
    KEY ix_catalog_merchant (merchant_id, listing_state, scene, listing_id),
    KEY ix_catalog_spu (merchant_id, spu_id, listing_state, listing_id)
) ENGINE=InnoDB;

INSERT INTO market_schema_history(version, description)
SELECT 2, 'Catalog and wholesale SPU synchronous search projection'
WHERE NOT EXISTS (SELECT 1 FROM market_schema_history WHERE version = 2);
