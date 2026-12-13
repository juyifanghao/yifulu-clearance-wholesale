-- Slice-2C: 商家税票政策披露列与多主体开票义务路由列（零新增表，保持 42 张业务表不变）
ALTER TABLE merchant
    ADD COLUMN supported_invoice_types VARCHAR(60) NOT NULL DEFAULT '' COMMENT '支持开具的发票类型逗号分隔(NORMAL,SPECIAL)',
    ADD COLUMN price_tax_inclusive TINYINT NOT NULL DEFAULT 1 COMMENT '报价是否含税',
    ADD COLUMN freight_invoicable TINYINT NOT NULL DEFAULT 1 COMMENT '运费是否可一并开票',
    ADD COLUMN invoice_lead_days INT NOT NULL DEFAULT 7 COMMENT '承诺开票工作日数';

ALTER TABLE invoice_request
    ADD COLUMN issuer_mode VARCHAR(32) NOT NULL DEFAULT 'PLATFORM_SELF_OPERATED' COMMENT '开票义务主体模式(PLATFORM_SELF_OPERATED/MERCHANT_DIRECT)';
