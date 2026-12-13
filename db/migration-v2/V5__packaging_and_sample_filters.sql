-- Slice-2D: 双层包装计量换算（PackagingRule）与批发拿样策略（SamplePolicy）增量列
ALTER TABLE wholesale_offer
    ADD COLUMN base_unit VARCHAR(30) NOT NULL DEFAULT '' COMMENT '基础最小物理计量单位(空代表同unit)',
    ADD COLUMN units_per_package INT NOT NULL DEFAULT 1 COMMENT '每销售单位含基础单位换算整数比',
    ADD COLUMN sample_unit_price_cents BIGINT NULL COMMENT '拿样单价(分,NULL代表不支持拿样)',
    ADD COLUMN max_sample_qty INT NOT NULL DEFAULT 0 COMMENT '单次最大拿样件数',
    ADD CONSTRAINT ck_wholesale_packaging CHECK (units_per_package >= 1 AND max_sample_qty >= 0 AND (sample_unit_price_cents IS NULL OR sample_unit_price_cents > 0));

ALTER TABLE clearance_lot
    ADD COLUMN base_unit VARCHAR(30) NOT NULL DEFAULT '' COMMENT '基础最小物理计量单位',
    ADD COLUMN units_per_package INT NOT NULL DEFAULT 1 COMMENT '每销售单位含基础单位换算整数比',
    ADD CONSTRAINT ck_clearance_packaging CHECK (units_per_package >= 1);
