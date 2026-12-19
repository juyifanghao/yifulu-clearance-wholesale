-- ============================================================================
-- V9：公开商品目录 MySQL 8.4 ngram FULLTEXT 全文检索索引
-- 设计原则：
--   1. 零新增表，维持现有 44 张业务表不变；
--   2. 为批发/清仓商品检索及店铺名/法人名检索建立 InnoDB ngram 全文索引（默认 ngram_token_size=2），
--      消除前导通配符 LIKE '%kw%' 全表扫描与跨表 OR 导致的索引失效。
-- ============================================================================

ALTER TABLE wholesale_offer
    ADD FULLTEXT INDEX ft_wholesale_offer_search (title, sku_code, description) WITH PARSER ngram;

ALTER TABLE clearance_lot
    ADD FULLTEXT INDEX ft_clearance_lot_search (title, disclosure_defects, disclosure_public_location) WITH PARSER ngram;

ALTER TABLE storefront
    ADD FULLTEXT INDEX ft_storefront_shop_name (shop_name) WITH PARSER ngram;

ALTER TABLE merchant
    ADD FULLTEXT INDEX ft_merchant_legal_name (legal_name) WITH PARSER ngram;
