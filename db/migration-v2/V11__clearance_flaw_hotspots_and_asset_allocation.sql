ALTER TABLE clearance_lot
    ADD COLUMN flaw_hotspots_json JSON NULL COMMENT '清仓实拍瑕疵坐标点位 JSON 数组（id/xPct/yPct/grade/part/note/evidenceId）' AFTER images_json;

ALTER TABLE clearance_lot_asset
    ADD COLUMN allocated_price_cents BIGINT NULL COMMENT '子资产分摊净值（分）；整批分摊时全批次求和须等于 unit_or_lot_price_cents' AFTER unit;
