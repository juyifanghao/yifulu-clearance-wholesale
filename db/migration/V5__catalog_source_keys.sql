-- Expand only. Defaults allow a V4 reader/writer to finish before the writer cutover.
-- Manual-schema installations keep their last legacy baseline (4) until Flyway adopts them.
SET @catalog_keys_ddl = IF((
    SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
    AND TABLE_NAME='catalog_projection' AND COLUMN_NAME IN ('stock_id','target_id')
    AND COLUMN_TYPE='varchar(100)' AND COLLATION_NAME='ascii_bin' AND IS_NULLABLE='NO' AND COLUMN_DEFAULT=''
) = 2 AND (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE()
        AND TABLE_NAME='catalog_projection' AND NON_UNIQUE=1 AND IS_VISIBLE='YES' AND SUB_PART IS NULL
        GROUP BY INDEX_NAME HAVING (INDEX_NAME='ix_catalog_stock'
            AND GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX)='stock_id,merchant_id')
        OR (INDEX_NAME='ix_catalog_target'
            AND GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX)='target_id,scene,merchant_id')
    ) verified_indexes
) = 2, 'SELECT 1', 'ALTER TABLE catalog_projection
    ADD stock_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '''',
    ADD target_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '''',
    ADD INDEX ix_catalog_stock (stock_id,merchant_id),
    ADD INDEX ix_catalog_target (target_id,scene,merchant_id)');
PREPARE catalog_keys FROM @catalog_keys_ddl;
EXECUTE catalog_keys;
DEALLOCATE PREPARE catalog_keys;

-- SQL-only installations need the same one-time Java backfill as managed databases.
CREATE TABLE IF NOT EXISTS catalog_rebuild_state (
    generation INT NOT NULL PRIMARY KEY,
    ready BOOLEAN NOT NULL
) ENGINE=InnoDB;
INSERT INTO catalog_rebuild_state(generation,ready) VALUES(1,FALSE)
ON DUPLICATE KEY UPDATE generation=1;
