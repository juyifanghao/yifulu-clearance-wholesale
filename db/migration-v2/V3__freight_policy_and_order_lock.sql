-- Slice-2B 增量迁移：六模式运费策略配置、大宗协商运费锁单快照与清仓瑕疵知情确认留痕（零新增表，维持 42 张业务表不变）

ALTER TABLE storefront
    ADD COLUMN freight_config_json JSON NULL COMMENT '店铺与单品六模式运费策略JSON';

ALTER TABLE trade_order
    ADD COLUMN freight_mode VARCHAR(32) NOT NULL DEFAULT 'FIXED' COMMENT '运费模式快照',
    ADD COLUMN freight_settlement VARCHAR(32) NOT NULL DEFAULT 'PREPAID_ONLINE' COMMENT '运费结算口径(PREPAID_ONLINE/COLLECT_ON_DELIVERY)',
    ADD COLUMN freight_note VARCHAR(500) NOT NULL DEFAULT '' COMMENT '运费与装卸条款说明快照',
    ADD COLUMN purchase_purpose VARCHAR(32) NOT NULL DEFAULT 'ENTERPRISE_PROCUREMENT' COMMENT '买家采购用途声明',
    ADD COLUMN disclosure_ack_digest VARCHAR(128) NOT NULL DEFAULT '' COMMENT '清仓瑕疵披露买家知情确认摘要',
    ADD COLUMN disclosure_ack_at DATETIME(3) NULL COMMENT '清仓瑕疵知情勾选时间(UTC)';
