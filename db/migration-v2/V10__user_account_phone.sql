-- ============================================================================
-- V10：用户账号绑定手机号（微信 wx.getPhoneNumber 一键授权）
-- 设计原则：
--   1. 零新增表，维持 44 张业务表不变；
--   2. user_account.phone_enc 由应用层 FieldCipher AES-256-GCM + AAD 绑定主键 id 加密存储，
--      严禁明文落盘；账号注销时同步清零释放绑定；
--   3. user_account.phone_bidx 为独立 HMAC-SHA256 盲索引（BlindIndexScope.PHONE），
--      配合原生 UNIQUE KEY 保障单手机号仅绑定单一活跃账号并支持 O(1) 点查。
-- ============================================================================

ALTER TABLE user_account
    ADD COLUMN phone_enc  VARCHAR(384) NULL COMMENT '绑定手机号密文（AES-256-GCM + AAD 绑定主键 id，未绑定或注销后为 NULL）' AFTER open_id,
    ADD COLUMN phone_bidx CHAR(64)     NULL COMMENT '绑定手机号盲索引（HMAC-SHA256，用于唯一性约束与点查）' AFTER phone_enc,
    ADD UNIQUE KEY uk_user_account_phone_bidx (phone_bidx);
