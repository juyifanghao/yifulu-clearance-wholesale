-- V2: 整批清仓（TAKE_ALL）部分折价与定额协商赔偿（SDD-017 Slice-2A）
-- 保持全库 42 张业务表不变，仅对 after_sales_case 与 after_sales_line 做向后兼容增量演进。

ALTER TABLE after_sales_case
    ADD COLUMN resolution_mode VARCHAR(32) NOT NULL DEFAULT 'QUANTITY_REFUND' COMMENT '售后赔付模式',
    ADD COLUMN counter_amounts_json JSON NULL COMMENT '商家协商还价行金额JSON',
    ADD COLUMN asset_claims_json JSON NULL COMMENT '清仓受损子资产索赔明细JSON';

ALTER TABLE after_sales_line
    DROP CHECK ck_after_sales_line_vals,
    ADD CONSTRAINT ck_after_sales_line_vals CHECK (
        ((quantity > 0 AND amount_cents >= 0) OR (quantity = 0 AND amount_cents > 0))
        AND unshipped_qty >= 0
        AND post_receipt_qty >= 0
        AND in_transit_qty >= 0
        AND settled_unshipped_qty >= 0
        AND settled_unshipped_qty <= quantity
    );
