-- Slice-2C/V4-fix: 下单时固化卖家税票政策快照，确保历史订单可开票金额口径与《采购订单确认单》承诺/防伪摘要不可篡改
ALTER TABLE trade_order
    ADD COLUMN tax_supported_invoice_types VARCHAR(60) NULL COMMENT '下单时卖家支持票种快照',
    ADD COLUMN tax_price_inclusive TINYINT NULL COMMENT '下单时卖家报价是否含税快照',
    ADD COLUMN tax_freight_invoicable TINYINT NULL COMMENT '下单时卖家运费是否可开票快照',
    ADD COLUMN tax_issue_lead_days INT NULL COMMENT '下单时卖家承诺开票工作日快照';
