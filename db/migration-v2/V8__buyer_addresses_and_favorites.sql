-- ============================================================================
-- V8：买家云端收货地址簿与商品收藏表
-- 设计原则：
--   1. buyer_address.phone_enc 严禁明文存储手机号，必须由应用层 FieldCipher AES-256-GCM + AAD 绑定主键 id 加密；
--   2. buyer_address / buyer_favorite 均通过外键关联 user_account(id)，并建齐买家维度的覆盖/排序复合索引；
--   3. 单买家上限（地址 12 条、收藏 60 条）与默认地址切换在业务层事务内强制校验。
-- ============================================================================

CREATE TABLE buyer_address (
    id          VARCHAR(80)  NOT NULL COMMENT '收货地址主键 ID',
    version     BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id    VARCHAR(80)  NOT NULL COMMENT '买家用户 ID',
    receiver    VARCHAR(80)  NOT NULL COMMENT '收货人姓名',
    phone_enc   VARCHAR(384) NOT NULL COMMENT '收货手机号密文（AES-256-GCM + AAD 绑定主键 id）',
    address     VARCHAR(500) NOT NULL COMMENT '收货详细地址',
    is_default  TINYINT      NOT NULL DEFAULT 0 COMMENT '是否默认地址（1=默认，0=非默认）',
    created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_buyer_address_owner_sort (owner_id, is_default DESC, updated_at DESC, id DESC),
    CONSTRAINT fk_buyer_address_owner FOREIGN KEY (owner_id) REFERENCES user_account (id),
    CONSTRAINT ck_buyer_address_default CHECK (is_default IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='买家云端收货地址簿表';

CREATE TABLE buyer_favorite (
    owner_id    VARCHAR(80)  NOT NULL COMMENT '买家用户 ID',
    listing_id  VARCHAR(80)  NOT NULL COMMENT '收藏商品 ID（wholesale_offer 或 clearance_lot）',
    created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '收藏时间（UTC）',
    PRIMARY KEY (owner_id, listing_id),
    KEY ix_buyer_favorite_owner_created (owner_id, created_at DESC, listing_id DESC),
    CONSTRAINT fk_buyer_favorite_owner FOREIGN KEY (owner_id) REFERENCES user_account (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='买家云端商品收藏表';
