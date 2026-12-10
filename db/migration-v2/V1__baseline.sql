-- ============================================================================
-- V1：易富路 B2B 平台透明关系型数据库基线（MySQL 8.0 InnoDB / 42 张表）
-- 设计原则：
--   1. 全链路金额一律使用 BIGINT（单位：分，*_cents），全库零 FLOAT / DOUBLE / DECIMAL；
--   2. 彻底移除历史废弃表（outbox_event / unique_claim / 动态 RBAC 4 表 / checkout_quote* 3 表 / listing）；
--   3. 动态 RBAC 压平为极简 user_role 表 + Java Role 固定枚举，保留平台/商家/代发全部权限语义；
--   4. 商品审核发布状态直接内聚在 clearance_lot 与 wholesale_offer，并建齐公开目录与审核排序复合索引；
--   5. 静态数据加密交由云 RDS TDE 兜底，应用层 FieldCryptoSupport 仅保留核心敏感列加密：
--      - trade_order.phone_enc (+ phone_bidx) / fulfillment_dispatch.phone_enc（收货人手机号）
--      - invoice_profile.bank_account_enc (+ bank_account_bidx) / invoice_request.bank_account_enc（银行账号）
--      - shipment.pickup_code_enc (+ pickup_code_hash + ix_shipment_merchant_pickup 复合索引，P0-4 彻底解绑 PICKUP_SECRET）；
--   6. 业务唯一性约束全部交由各业务表原生 UNIQUE KEY 保障，库存/订单/履约/退款守恒下沉 MySQL 8 CHECK 约束；
--   7. cart_item 采用显式 sort_order 保序，彻底废除伪造未来时间戳。
-- ============================================================================

-- ============================================================================
-- 一、身份认证、极简 RBAC 与商家/店铺/自提点/供应商档案（8 张表）
-- ============================================================================

-- 1. 用户账号（UserAccount）
CREATE TABLE user_account (
    id              VARCHAR(80)  NOT NULL COMMENT '用户主键 ID',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    login           VARCHAR(80)  NOT NULL COMMENT '归一化登录名（全局唯一，注销后改为 deleted_<id> 自动释放）',
    password_hash   VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'PBKDF2 密码哈希（已注销账号置空）',
    open_id         VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL COMMENT '微信 OpenID（区分大小写，未绑定或注销后为 NULL）',
    enabled         TINYINT      NOT NULL DEFAULT 1 COMMENT '账号启用标记（1=ACTIVE，0=DISABLED）',
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_user_account_login (login),
    UNIQUE KEY uk_user_account_open_id (open_id),
    KEY ix_user_account_enabled_updated (enabled, updated_at DESC, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='用户账号表（对应聚合 UserAccount）';

-- 2. 会话表（Session；主键为随机 Bearer Token 的 SHA-256 十六进制摘要，数据库不存明文令牌）
CREATE TABLE user_session (
    id              CHAR(64)     NOT NULL COMMENT 'Bearer Token 的 SHA-256 摘要',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    user_id         VARCHAR(80)  NOT NULL COMMENT '归属用户 ID',
    expires_at      DATETIME(3)  NOT NULL COMMENT '过期时间（UTC）',
    revoked         TINYINT      NOT NULL DEFAULT 0 COMMENT '是否已吊销（0=有效，1=已吊销）',
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '签发时间（UTC）',
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_user_session_user_active (user_id, revoked, expires_at),
    KEY ix_user_session_expires (expires_at),
    CONSTRAINT fk_user_session_user FOREIGN KEY (user_id) REFERENCES user_account (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='用户会话表（对应聚合 Session）';

-- 3. 用户角色授权表（替代动态 RBAC 4 表，配合 Java Role 枚举实现 O(1) 权限映射）
CREATE TABLE user_role (
    user_id         VARCHAR(80)  NOT NULL COMMENT '被授权用户 ID',
    scope_type      VARCHAR(20)  NOT NULL COMMENT '作用域类型（PLATFORM / MERCHANT）',
    scope_id        VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '作用域 ID（PLATFORM 为空串，MERCHANT 为商家 ID）',
    role_code       VARCHAR(40)  NOT NULL COMMENT '固定枚举角色编码（ADMIN/REVIEWER/FINANCE/SUPPORT/CATALOG/FULFILLMENT/AFTERSALES）',
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '授权时间（UTC）',
    PRIMARY KEY (user_id, scope_type, scope_id, role_code),
    KEY ix_user_role_scope (scope_type, scope_id, role_code, user_id),
    CONSTRAINT fk_user_role_user FOREIGN KEY (user_id) REFERENCES user_account (id) ON DELETE CASCADE,
    CONSTRAINT ck_user_role_scope CHECK (
        (scope_type = 'PLATFORM' AND scope_id = '')
        OR (scope_type = 'MERCHANT' AND scope_id <> '')
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='用户角色授权表（配合 Java Role 枚举）';

-- 4. 经营主体商家（Merchant）
CREATE TABLE merchant (
    id                VARCHAR(80)  NOT NULL COMMENT '商家主键 ID',
    version           BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id          VARCHAR(80)  NOT NULL COMMENT '店主用户 ID（一人一主体全局唯一）',
    legal_name        VARCHAR(200) NOT NULL COMMENT '主体法定名称',
    qualification_ref VARCHAR(200) NOT NULL COMMENT '资质凭证引用',
    categories_json   JSON         NOT NULL COMMENT '允许经营的商品类目编码 JSON 数组',
    state             VARCHAR(30)  NOT NULL COMMENT '状态（APPLIED / ACTIVE / REJECTED / SUSPENDED）',
    reason            VARCHAR(500) NOT NULL DEFAULT '' COMMENT '审核或状态变更说明',
    payee_ref         VARCHAR(120) NULL     COMMENT '合法收款主体引用（在营/暂停全局唯一，未通过为 NULL）',
    seller_type       VARCHAR(30)  NOT NULL DEFAULT 'MERCHANT' COMMENT '卖家身份类型（SELF_OPERATED / FACTORY / MERCHANT）',
    created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_merchant_owner (owner_id),
    UNIQUE KEY uk_merchant_payee_ref (payee_ref),
    KEY ix_merchant_owner_state (owner_id, state, id),
    KEY ix_merchant_state_updated (state, updated_at DESC, id DESC),
    CONSTRAINT fk_merchant_owner FOREIGN KEY (owner_id) REFERENCES user_account (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='经营主体商家表（对应聚合 Merchant）';

-- 5. 商家公开店铺资料（Storefront；与 merchant 一对一）
CREATE TABLE storefront (
    merchant_id     VARCHAR(80)   NOT NULL COMMENT '商家 ID（同时作为主键）',
    version         BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id        VARCHAR(80)   NOT NULL COMMENT '店主用户 ID',
    shop_name       VARCHAR(120)  NOT NULL COMMENT '公开店铺名称',
    logo_ref        VARCHAR(120)  NOT NULL DEFAULT '' COMMENT '店铺 Logo 资源引用',
    intro           VARCHAR(1000) NOT NULL DEFAULT '' COMMENT '店铺简介',
    service_phone   VARCHAR(40)   NULL     COMMENT '客服联系电话',
    pickup_address  VARCHAR(500)  NULL     COMMENT '默认自提地址',
    updated_at      DATETIME(3)   NOT NULL COMMENT '更新时间（UTC）',
    PRIMARY KEY (merchant_id),
    CONSTRAINT fk_storefront_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT fk_storefront_owner FOREIGN KEY (owner_id) REFERENCES user_account (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='商家公开店铺展示表（对应聚合 Storefront）';

-- 6. 卖家自提网点（PickupPoint；按 (merchant_id, enabled, id) 分页读取）
CREATE TABLE pickup_point (
    id              VARCHAR(80)  NOT NULL COMMENT '自提点主键 ID',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    merchant_id     VARCHAR(80)  NOT NULL COMMENT '归属商家 ID',
    name            VARCHAR(80)  NOT NULL COMMENT '自提点名称',
    address         VARCHAR(500) NOT NULL COMMENT '详细地址',
    contact_phone   VARCHAR(40)  NOT NULL COMMENT '联系电话',
    business_hours  VARCHAR(120) NOT NULL DEFAULT '' COMMENT '营业时间说明',
    enabled         TINYINT      NOT NULL DEFAULT 1 COMMENT '是否启用（1=ACTIVE，0=DISABLED）',
    updated_at      DATETIME(3)  NOT NULL COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_pickup_point_merchant_enabled (merchant_id, enabled, id),
    CONSTRAINT fk_pickup_point_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='卖家自提网点表（对应聚合 PickupPoint）';

-- 7. 供应商档案（Supplier）
CREATE TABLE supplier (
    id              VARCHAR(80)   NOT NULL COMMENT '供应商主键 ID',
    version         BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    merchant_id     VARCHAR(80)   NOT NULL COMMENT '所属商家 ID',
    name            VARCHAR(120)  NOT NULL COMMENT '供应商名称',
    contact_name    VARCHAR(80)   NULL     COMMENT '联系人姓名',
    contact_phone   VARCHAR(40)   NULL     COMMENT '联系人电话',
    state           VARCHAR(30)   NOT NULL DEFAULT 'ACTIVE' COMMENT '状态（ACTIVE / DISABLED）',
    api_key_hash    CHAR(64)      NULL     COMMENT '供应商 API 密钥 SHA-256 摘要（全局唯一）',
    api_key_prefix  VARCHAR(40)   NOT NULL DEFAULT '' COMMENT 'API 密钥展示前缀',
    note            VARCHAR(1000) NULL     COMMENT '内部协作备注',
    created_at      DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at      DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_supplier_api_key_hash (api_key_hash),
    KEY ix_supplier_merchant_state (merchant_id, state, id),
    CONSTRAINT fk_supplier_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='代发供应商档案表（对应聚合 Supplier）';

-- 8. 供应商成员关系表（通过 ix_supplier_member_user 让 /api/me O(1) 反查用户归属供应商）
CREATE TABLE supplier_member (
    supplier_id     VARCHAR(80)  NOT NULL COMMENT '供应商 ID',
    user_id         VARCHAR(80)  NOT NULL COMMENT '成员用户 ID',
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '绑定时间（UTC）',
    PRIMARY KEY (supplier_id, user_id),
    KEY ix_supplier_member_user (user_id, supplier_id),
    CONSTRAINT fk_supplier_member_supplier FOREIGN KEY (supplier_id) REFERENCES supplier (id) ON DELETE CASCADE,
    CONSTRAINT fk_supplier_member_user FOREIGN KEY (user_id) REFERENCES user_account (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='供应商成员关系表';


-- ============================================================================
-- 二、商品类目、库存、清仓批次、批发供货、混批、预占、进货车与议价（11 张表）
-- ============================================================================

-- 9. 受控商品类目字典（Category）
CREATE TABLE category (
    code            VARCHAR(40)  NOT NULL COMMENT '类目编码（同时为主键）',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    name            VARCHAR(80)  NOT NULL COMMENT '类目中文名称',
    parent_code     VARCHAR(40)  NOT NULL DEFAULT '' COMMENT '上级类目编码（顶层为空串）',
    scenes_json     JSON         NOT NULL COMMENT '适用场景 JSON 数组（CLEARANCE / WHOLESALE）',
    sort_order      INT          NOT NULL DEFAULT 0 COMMENT '排序值（0..100000）',
    enabled         TINYINT      NOT NULL DEFAULT 1 COMMENT '是否启用（1=ACTIVE，0=DISABLED）',
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (code),
    KEY ix_category_enabled_sort (enabled, sort_order, code),
    CONSTRAINT ck_category_sort_order CHECK (sort_order >= 0 AND sort_order <= 100000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='商品类目字典表（对应聚合 Category）';

-- 10. 实物库存项（InventoryItem）
CREATE TABLE inventory_item (
    id                   VARCHAR(80) NOT NULL COMMENT '库存主键 ID（通常与 lotId/offerId 对齐）',
    version              BIGINT      NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    merchant_id          VARCHAR(80) NOT NULL COMMENT '归属商家 ID',
    on_hand              INT         NOT NULL COMMENT '在库可售+已预占总量',
    reserved             INT         NOT NULL DEFAULT 0 COMMENT '未支付订单预占量',
    sold                 INT         NOT NULL DEFAULT 0 COMMENT '已付款累计已售量',
    replenishable        TINYINT     NOT NULL COMMENT '是否允许正向补货（批发=1，清仓=0）',
    refund_restock_quota INT         NOT NULL DEFAULT 0 COMMENT '退货返仓可调增配额（仅清仓使用）',
    updated_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_inventory_merchant_avail (merchant_id, on_hand, reserved, id),
    CONSTRAINT fk_inventory_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT ck_inventory_on_hand CHECK (on_hand >= 0),
    CONSTRAINT ck_inventory_reserved CHECK (reserved >= 0 AND reserved <= on_hand),
    CONSTRAINT ck_inventory_sold CHECK (sold >= 0),
    CONSTRAINT ck_inventory_restock_quota CHECK (refund_restock_quota >= 0 AND refund_restock_quota <= sold)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='实物库存表（对应聚合 InventoryItem）';

-- 11. 清仓批次定义与审核发布状态（ClearanceLot；合并原 listing 审核与发布列）
CREATE TABLE clearance_lot (
    id                               VARCHAR(80)   NOT NULL COMMENT '清仓批次主键 ID',
    version                          BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    merchant_id                      VARCHAR(80)   NOT NULL COMMENT '归属商家 ID',
    stock_id                         VARCHAR(80)   NOT NULL COMMENT '关联库存项 ID',
    title                            VARCHAR(160)  NOT NULL COMMENT '清仓标题',
    category_code                    VARCHAR(40)   NOT NULL COMMENT '类目编码',
    sale_mode                        VARCHAR(20)   NOT NULL COMMENT '销售模式（TAKE_ALL / PIECE）',
    unit_or_lot_price_cents          BIGINT        NOT NULL COMMENT '单价或整批总价（分）',
    negotiable                       TINYINT       NOT NULL DEFAULT 0 COMMENT '是否接受清仓议价',
    disclosure_condition             VARCHAR(40)   NOT NULL COMMENT '披露成色枚举',
    disclosure_defects               VARCHAR(2000) NOT NULL COMMENT '瑕疵披露说明',
    disclosure_manufacture_year      INT           NULL     COMMENT '生产年份（1900..2100）',
    disclosure_public_location       VARCHAR(200)  NOT NULL COMMENT '公开所在区域（不含私人门牌）',
    disclosure_handover_terms        VARCHAR(2000) NOT NULL COMMENT '交接条款',
    disclosure_after_sales_terms     VARCHAR(2000) NOT NULL COMMENT '售后条款',
    disclosure_policy_version        VARCHAR(80)   NOT NULL COMMENT '披露规则版本',
    disclosure_ownership_declaration VARCHAR(500)  NOT NULL COMMENT '权属合法处置声明',
    images_json                      JSON          NOT NULL COMMENT '公开实拍图片资源引用 JSON 数组',
    supports_ship                    TINYINT       NOT NULL DEFAULT 1 COMMENT '支持快递/物流发货',
    supports_pickup                  TINYINT       NOT NULL DEFAULT 0 COMMENT '支持门店自提（代发严禁开启）',
    delivery_fee_cents               BIGINT        NOT NULL DEFAULT 0 COMMENT '发货运费（分）',
    expires_at                       DATETIME(3)   NOT NULL COMMENT '批次有效期截止时间（UTC）',
    fulfillment_mode                 VARCHAR(30)   NOT NULL DEFAULT 'COMPANY_WAREHOUSE' COMMENT '履约模式（COMPANY_WAREHOUSE / SUPPLIER_DROPSHIP）',
    supplier_id                      VARCHAR(80)   NULL     COMMENT '代发供应商 ID（公司仓为 NULL）',
    supplier_sku_code                VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '供应商货号',
    supplier_cost_cents              BIGINT        NULL     COMMENT '内部采购结算成本（分，禁止暴露给买家）',
    state                            VARCHAR(30)   NOT NULL DEFAULT 'PENDING_REVIEW' COMMENT '审核发布状态（PENDING_REVIEW / PUBLISHED / REJECTED / SUSPENDED）',
    review_reason                    VARCHAR(500)  NOT NULL DEFAULT '' COMMENT '审核或下架理由',
    published_at                     DATETIME(3)   NULL     COMMENT '发布时间（UTC）',
    created_at                       DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at                       DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_clearance_lot_public_browse (state, category_code, expires_at, published_at DESC, id DESC),
    KEY ix_clearance_lot_public_price (state, unit_or_lot_price_cents, id),
    KEY ix_clearance_lot_state_expires (state, expires_at, id),
    KEY ix_clearance_lot_merchant_state (merchant_id, state, updated_at DESC, id DESC),
    KEY ix_clearance_lot_merchant_expires (merchant_id, expires_at, id),
    KEY ix_clearance_lot_supplier (supplier_id, id),
    KEY ix_clearance_lot_stock (stock_id),
    KEY ix_clearance_lot_id_expires (id, expires_at),
    CONSTRAINT fk_clearance_lot_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT fk_clearance_lot_supplier FOREIGN KEY (supplier_id) REFERENCES supplier (id),
    CONSTRAINT ck_clearance_price CHECK (unit_or_lot_price_cents > 0),
    CONSTRAINT ck_clearance_fee CHECK (delivery_fee_cents >= 0),
    CONSTRAINT ck_clearance_cost CHECK (supplier_cost_cents IS NULL OR supplier_cost_cents >= 0),
    CONSTRAINT ck_clearance_dropship_pickup CHECK (fulfillment_mode <> 'SUPPLIER_DROPSHIP' OR supports_pickup = 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='清仓批次定义与审核发布表（对应聚合 ClearanceLot）';

-- 12. 清仓物理资产明细子表（原生 UNIQUE KEY 保障同商家物理资产编号不重复建批）
CREATE TABLE clearance_lot_asset (
    lot_id          VARCHAR(80)  NOT NULL COMMENT '清仓批次 ID',
    merchant_id     VARCHAR(80)  NOT NULL COMMENT '归属商家 ID（用于原生唯一约束）',
    seq_no          INT          NOT NULL COMMENT '资产行序号（从 1 开始）',
    asset_ref       VARCHAR(100) NOT NULL COMMENT '实物资产原始编号',
    asset_ref_norm  VARCHAR(100) NOT NULL COMMENT '归一化大写资产编号（商家内全局唯一）',
    name            VARCHAR(200) NOT NULL COMMENT '资产名称',
    quantity        INT          NOT NULL COMMENT '数量',
    unit            VARCHAR(30)  NOT NULL COMMENT '计量单位',
    PRIMARY KEY (lot_id, seq_no),
    UNIQUE KEY uk_clearance_lot_asset_ref (lot_id, asset_ref_norm),
    UNIQUE KEY uk_clearance_asset_merchant_ref (merchant_id, asset_ref_norm),
    CONSTRAINT fk_clearance_asset_lot FOREIGN KEY (lot_id) REFERENCES clearance_lot (id) ON DELETE CASCADE,
    CONSTRAINT ck_clearance_asset_qty CHECK (quantity > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='清仓批次物理资产明细表';

-- 13. 混批政策（MixedBatchPolicy）
CREATE TABLE mixed_batch_policy (
    id                VARCHAR(80) NOT NULL COMMENT '混批政策主键 ID',
    version           BIGINT      NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    merchant_id       VARCHAR(80) NOT NULL COMMENT '归属商家 ID',
    threshold_type    VARCHAR(20) NOT NULL COMMENT '门槛类型（AMOUNT / QUANTITY）',
    minimum_value     BIGINT      NOT NULL COMMENT '门槛下限（金额为分，数量为件数）',
    waive_sku_minimum TINYINT     NOT NULL DEFAULT 0 COMMENT '满 2 个 SKU 时是否豁免单 SKU 起订量',
    quantity_unit     VARCHAR(30) NOT NULL DEFAULT '' COMMENT '数量门槛统一计量单位',
    enabled           TINYINT     NOT NULL DEFAULT 1 COMMENT '是否启用',
    created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_mixed_policy_merchant_enabled (merchant_id, enabled, id),
    CONSTRAINT fk_mixed_policy_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT ck_mixed_policy_min CHECK (minimum_value > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='批发混批政策表（对应聚合 MixedBatchPolicy）';

-- 14. 批发供货与审核发布状态（WholesaleOffer；合并原 listing 审核与发布列，原生 UNIQUE KEY 保障店内 SKU 唯一）
CREATE TABLE wholesale_offer (
    id                  VARCHAR(80)   NOT NULL COMMENT '批发供货主键 ID',
    version             BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    merchant_id         VARCHAR(80)   NOT NULL COMMENT '归属商家 ID',
    stock_id            VARCHAR(80)   NOT NULL COMMENT '关联库存项 ID',
    spu_id              VARCHAR(80)   NOT NULL COMMENT 'SPU 分组编码',
    sku_code            VARCHAR(80)   NOT NULL COMMENT 'SKU 展示编码',
    sku_code_norm       VARCHAR(80)   NOT NULL COMMENT '归一化大写 SKU 编码（店内唯一）',
    title               VARCHAR(160)  NOT NULL COMMENT '商品标题',
    category_code       VARCHAR(40)   NOT NULL COMMENT '类目编码',
    unit                VARCHAR(30)   NOT NULL COMMENT '销售计量单位',
    min_order_qty       INT           NOT NULL COMMENT '最小起订量',
    purchase_step       INT           NOT NULL COMMENT '采购递增步长',
    min_price_cents     BIGINT        NOT NULL COMMENT '最低阶梯起售价（分，用于公开目录排序筛选）',
    tiers_json          JSON          NOT NULL COMMENT '批发阶梯价格 JSON 数组',
    images_json         JSON          NOT NULL COMMENT '公开图片资源引用 JSON 数组',
    specs_json          JSON          NOT NULL COMMENT 'SKU 规格键值 JSON 对象',
    mixed_group_id      VARCHAR(80)   NULL     COMMENT '所属混批政策 ID（可空）',
    supports_ship       TINYINT       NOT NULL DEFAULT 1 COMMENT '支持物流发货',
    supports_pickup     TINYINT       NOT NULL DEFAULT 0 COMMENT '支持门店自提（代发严禁开启）',
    delivery_fee_cents  BIGINT        NOT NULL DEFAULT 0 COMMENT '基础运费（分）',
    description         VARCHAR(3000) NOT NULL COMMENT '商品规格说明',
    fulfillment_mode    VARCHAR(30)   NOT NULL DEFAULT 'COMPANY_WAREHOUSE' COMMENT '履约模式',
    supplier_id         VARCHAR(80)   NULL     COMMENT '代发供应商 ID',
    supplier_sku_code   VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '供应商货号',
    supplier_cost_cents BIGINT        NULL     COMMENT '内部采购结算成本（分）',
    state               VARCHAR(30)   NOT NULL DEFAULT 'PENDING_REVIEW' COMMENT '审核发布状态（PENDING_REVIEW / PUBLISHED / REJECTED / SUSPENDED）',
    review_reason       VARCHAR(500)  NOT NULL DEFAULT '' COMMENT '审核或下架理由',
    published_at        DATETIME(3)   NULL     COMMENT '发布时间（UTC）',
    created_at          DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at          DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_wholesale_merchant_sku (merchant_id, sku_code_norm),
    KEY ix_wholesale_offer_public_browse (state, category_code, published_at DESC, id DESC),
    KEY ix_wholesale_offer_public_price (state, min_price_cents, id),
    KEY ix_wholesale_offer_merchant_state (merchant_id, state, updated_at DESC, id DESC),
    KEY ix_wholesale_merchant_spu (merchant_id, spu_id, id),
    KEY ix_wholesale_mixed_group (mixed_group_id, id),
    KEY ix_wholesale_supplier (supplier_id, id),
    KEY ix_wholesale_offer_stock (stock_id),
    CONSTRAINT fk_wholesale_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT fk_wholesale_mixed FOREIGN KEY (mixed_group_id) REFERENCES mixed_batch_policy (id),
    CONSTRAINT fk_wholesale_supplier FOREIGN KEY (supplier_id) REFERENCES supplier (id),
    CONSTRAINT ck_wholesale_moq CHECK (min_order_qty > 0 AND purchase_step > 0),
    CONSTRAINT ck_wholesale_min_price CHECK (min_price_cents > 0),
    CONSTRAINT ck_wholesale_fee CHECK (delivery_fee_cents >= 0),
    CONSTRAINT ck_wholesale_cost CHECK (supplier_cost_cents IS NULL OR supplier_cost_cents >= 0),
    CONSTRAINT ck_wholesale_dropship_pickup CHECK (fulfillment_mode <> 'SUPPLIER_DROPSHIP' OR supports_pickup = 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='批发供货政策与审核发布表（对应聚合 WholesaleOffer）';

-- 15. 库存预占单（StockReservation）
CREATE TABLE stock_reservation (
    id              VARCHAR(80) NOT NULL COMMENT '预占单主键 ID（与关联订单 ID 对应）',
    version         BIGINT      NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id        VARCHAR(80) NOT NULL COMMENT '买家用户 ID',
    merchant_id     VARCHAR(80) NOT NULL COMMENT '商家 ID',
    expires_at      DATETIME(3) NOT NULL COMMENT '预占过期时间（UTC）',
    state           VARCHAR(20) NOT NULL COMMENT '状态（RESERVED / CONFIRMED / RELEASED）',
    created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_stock_reservation_state_expires (state, expires_at, id),
    KEY ix_stock_reservation_merchant_state (merchant_id, state, id),
    CONSTRAINT fk_stock_res_owner FOREIGN KEY (owner_id) REFERENCES user_account (id),
    CONSTRAINT fk_stock_res_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='库存预占主表（对应聚合 StockReservation）';

-- 16. 库存预占明细子表
CREATE TABLE stock_reservation_line (
    reservation_id  VARCHAR(80) NOT NULL COMMENT '预占单 ID',
    stock_id        VARCHAR(80) NOT NULL COMMENT '库存项 ID',
    quantity        INT         NOT NULL COMMENT '预占数量',
    PRIMARY KEY (reservation_id, stock_id),
    KEY ix_stock_res_line_stock (stock_id, reservation_id),
    CONSTRAINT fk_stock_res_line_res FOREIGN KEY (reservation_id) REFERENCES stock_reservation (id) ON DELETE CASCADE,
    CONSTRAINT fk_stock_res_line_item FOREIGN KEY (stock_id) REFERENCES inventory_item (id),
    CONSTRAINT ck_stock_res_line_qty CHECK (quantity > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='库存预占明细表';

-- 17. 批发进货车（Cart）
CREATE TABLE cart (
    id              VARCHAR(80) NOT NULL COMMENT '进货车主键 ID',
    version         BIGINT      NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id        VARCHAR(80) NOT NULL COMMENT '买家用户 ID（一人一车）',
    updated_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_cart_owner (owner_id),
    CONSTRAINT fk_cart_owner FOREIGN KEY (owner_id) REFERENCES user_account (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='买家进货车主表（对应聚合 Cart）';

-- 18. 进货车商品行子表（新增 sort_order 显式保序，彻底替代伪造未来时间戳）
CREATE TABLE cart_item (
    cart_id         VARCHAR(80) NOT NULL COMMENT '进货车 ID',
    listing_id      VARCHAR(80) NOT NULL COMMENT '商品 ID（批发供货 ID）',
    merchant_id     VARCHAR(80) NOT NULL COMMENT '商家 ID',
    quantity        INT         NOT NULL COMMENT '采购数量',
    seen_version    BIGINT      NOT NULL DEFAULT 0 COMMENT '买家加车时看到的商品版本',
    selected        TINYINT     NOT NULL DEFAULT 1 COMMENT '是否勾选参与结算',
    sort_order      INT         NOT NULL DEFAULT 0 COMMENT '加购展示顺序（从 0 递增）',
    updated_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (cart_id, listing_id),
    KEY ix_cart_item_merchant (cart_id, merchant_id, selected),
    KEY ix_cart_item_order (cart_id, sort_order, listing_id),
    CONSTRAINT fk_cart_item_cart FOREIGN KEY (cart_id) REFERENCES cart (id) ON DELETE CASCADE,
    CONSTRAINT ck_cart_item_qty CHECK (quantity > 0),
    CONSTRAINT ck_cart_item_sort CHECK (sort_order >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='进货车明细表';

-- 19. 清仓议价报价单（Quotation；order_id 唯一约束保证一张报价最多消费转单一次）
CREATE TABLE quotation (
    id                VARCHAR(80)   NOT NULL COMMENT '议价单主键 ID',
    version           BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id          VARCHAR(80)   NOT NULL COMMENT '买家用户 ID',
    merchant_id       VARCHAR(80)   NOT NULL COMMENT '商家 ID',
    lot_id            VARCHAR(80)   NOT NULL COMMENT '清仓批次 ID',
    lot_version       BIGINT        NOT NULL COMMENT '绑定的清仓批次版本号',
    sale_mode         VARCHAR(20)   NOT NULL COMMENT '销售模式（TAKE_ALL / PIECE）',
    quantity          INT           NOT NULL COMMENT '议价数量',
    goods_total_cents BIGINT        NOT NULL COMMENT '议定商品总价（分，不含运费）',
    message           VARCHAR(1000) NOT NULL COMMENT '议价留言',
    state             VARCHAR(20)   NOT NULL COMMENT '状态（REQUESTED / ISSUED / ACCEPTED / CONSUMED / WITHDRAWN）',
    expires_at        DATETIME(3)   NULL     COMMENT '报价有效期（UTC）',
    order_id          VARCHAR(80)   NULL     COMMENT '转单后的订单 ID（数据库唯一防重消费）',
    created_at        DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at        DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_quotation_order_id (order_id),
    KEY ix_quotation_owner_state (owner_id, state, created_at DESC, id DESC),
    KEY ix_quotation_merchant_state (merchant_id, state, created_at DESC, id DESC),
    KEY ix_quotation_merchant_state_lot (merchant_id, state, lot_id, lot_version, expires_at),
    KEY ix_quotation_lot_state (lot_id, state),
    CONSTRAINT fk_quotation_owner FOREIGN KEY (owner_id) REFERENCES user_account (id),
    CONSTRAINT fk_quotation_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT fk_quotation_lot FOREIGN KEY (lot_id) REFERENCES clearance_lot (id),
    CONSTRAINT ck_quotation_qty_amount CHECK (quantity > 0 AND goods_total_cents >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='清仓议价报价单表（对应聚合 Quotation）';


-- ============================================================================
-- 三、交易订单、支付、水单、退款、代发、包裹、微信同步、售后与发票（15 张表）
-- ============================================================================

-- 20. 交易订单主表（TradeOrder；应用层仅加密收货人手机号 phone_enc + phone_bidx）
CREATE TABLE trade_order (
    id                  VARCHAR(80)  NOT NULL COMMENT '订单主键 ID',
    version             BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id            VARCHAR(80)  NOT NULL COMMENT '买家用户 ID',
    merchant_id         VARCHAR(80)  NOT NULL COMMENT '卖家商家 ID',
    scene               VARCHAR(20)  NOT NULL COMMENT '交易场景（CLEARANCE / WHOLESALE）',
    seller_type         VARCHAR(30)  NOT NULL DEFAULT '' COMMENT '卖家身份类型快照',
    goods_cents         BIGINT       NOT NULL COMMENT '商品总额（分）',
    freight_cents       BIGINT       NOT NULL COMMENT '运费总额（分）',
    total_cents         BIGINT       NOT NULL COMMENT '订单总金额（分）',
    freight_held_cents  BIGINT       NOT NULL DEFAULT 0 COMMENT '退款在途冻结运费（分）',
    freight_paid_cents  BIGINT       NOT NULL DEFAULT 0 COMMENT '累计已退运费（分）',
    delivery_method     VARCHAR(20)  NOT NULL COMMENT '交付方式（SHIP / PICKUP）',
    receiver            VARCHAR(80)  NOT NULL COMMENT '收货人姓名（不可变快照）',
    phone_enc           VARCHAR(384) NOT NULL COMMENT '收货手机号密文（AES-256-GCM + AAD）',
    phone_bidx          CHAR(64)     NOT NULL COMMENT '收货手机号 HMAC-SHA256 盲索引',
    address             VARCHAR(500) NOT NULL COMMENT '收货详细地址（不可变快照）',
    pickup_point_id     VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '自提网点 ID 快照',
    pickup_point_name   VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '自提网点名称快照',
    pickup_point_phone  VARCHAR(40)  NULL     COMMENT '自提网点电话快照',
    pickup_point_hours  VARCHAR(120) NOT NULL DEFAULT '' COMMENT '自提网点营业时间快照',
    payee_ref           VARCHAR(120) NOT NULL COMMENT '合法收款主体引用快照',
    state               VARCHAR(30)  NOT NULL COMMENT '订单状态（PENDING_PAYMENT / CLOSING / ACTIVE / COMPLETED / CLOSED / CANCELLED / PAYMENT_EXCEPTION）',
    payment_state       VARCHAR(30)  NOT NULL COMMENT '支付状态（UNPAID / PAID / CAPTURED_EXCEPTION / REFUNDED_EXCEPTION）',
    paid_at             DATETIME(3)  NULL     COMMENT '付款确认时间（UTC，供 7 日看板索引直查）',
    created_at          DATETIME(3)  NOT NULL COMMENT '下单时间（UTC）',
    expires_at          DATETIME(3)  NOT NULL COMMENT '未付款关闭截止时间（UTC）',
    updated_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_trade_order_merchant_state_created (merchant_id, state, created_at DESC, id DESC),
    KEY ix_trade_order_owner_state_created (owner_id, state, created_at DESC, id DESC),
    KEY ix_trade_order_state_created (state, created_at DESC, id DESC),
    KEY ix_trade_order_merchant_state_paid (merchant_id, state, paid_at, total_cents),
    KEY ix_trade_order_state_paid (state, paid_at, total_cents),
    KEY ix_trade_order_state_expires (state, expires_at),
    KEY ix_trade_order_phone_bidx (phone_bidx),
    KEY ix_trade_order_merchant_updated (merchant_id, updated_at DESC, id ASC),
    KEY ix_trade_order_merchant_state_updated (merchant_id, state, updated_at DESC, id ASC),
    KEY ix_trade_order_owner_updated (owner_id, updated_at DESC, id ASC),
    KEY ix_trade_order_id_merchant_paystate (id, merchant_id, payment_state),
    KEY ix_trade_order_state_freight_held (state, freight_held_cents, id),
    KEY ix_trade_order_merchant_state_freight_held (merchant_id, state, freight_held_cents, id),
    CONSTRAINT fk_trade_order_owner FOREIGN KEY (owner_id) REFERENCES user_account (id),
    CONSTRAINT fk_trade_order_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT ck_trade_order_amounts CHECK (
        goods_cents >= 0
        AND freight_cents >= 0
        AND total_cents = goods_cents + freight_cents
        AND freight_held_cents >= 0
        AND freight_paid_cents >= 0
        AND freight_held_cents + freight_paid_cents <= freight_cents
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='交易订单主表（对应聚合 TradeOrder）';

-- 21. 交易订单行子表（固化价格、成本、披露快照以及逐行履约/多池退款预算账本）
CREATE TABLE trade_order_line (
    order_id                VARCHAR(80)  NOT NULL COMMENT '订单 ID',
    line_id                 VARCHAR(80)  NOT NULL COMMENT '订单行 ID',
    listing_id              VARCHAR(80)  NOT NULL COMMENT '商品 ID',
    stock_id                VARCHAR(80)  NOT NULL COMMENT '库存项 ID',
    content_version         BIGINT       NOT NULL COMMENT '下单时商品内容版本号',
    title                   VARCHAR(160) NOT NULL COMMENT '商品标题不可变快照',
    quantity                INT          NOT NULL COMMENT '购买数量',
    goods_cents             BIGINT       NOT NULL COMMENT '行商品金额（分）',
    price_basis             VARCHAR(120) NOT NULL DEFAULT '' COMMENT '计价依据快照',
    disclosure_snapshot     MEDIUMTEXT   NOT NULL COMMENT '成交披露不可变快照',
    quotation_id            VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '关联清仓议价单 ID',
    fulfillment_mode        VARCHAR(30)  NOT NULL DEFAULT 'COMPANY_WAREHOUSE' COMMENT '履约模式快照',
    supplier_id             VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '代发供应商 ID 快照',
    supplier_sku_code       VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '供应商货号快照',
    supplier_cost_cents     BIGINT       NULL     COMMENT '下单时固化的内部采购成本（分）',
    shipped_qty             INT          NOT NULL DEFAULT 0 COMMENT '已发货数量',
    received_qty            INT          NOT NULL DEFAULT 0 COMMENT '已签收数量',
    held_qty                INT          NOT NULL DEFAULT 0 COMMENT '退款在途冻结数量',
    paid_refund_qty         INT          NOT NULL DEFAULT 0 COMMENT '累计已确认退款数量',
    held_cents              BIGINT       NOT NULL DEFAULT 0 COMMENT '退款在途冻结金额（分）',
    paid_refund_cents       BIGINT       NOT NULL DEFAULT 0 COMMENT '累计已确认退款金额（分）',
    unshipped_refunded_qty  INT          NOT NULL DEFAULT 0 COMMENT '未发货池已退数量',
    in_transit_refunded_qty INT          NOT NULL DEFAULT 0 COMMENT '在途包裹池已退数量',
    PRIMARY KEY (order_id, line_id),
    KEY ix_order_line_supplier (supplier_id, order_id),
    KEY ix_order_line_pending_ship (order_id, held_cents, fulfillment_mode, quantity, shipped_qty, unshipped_refunded_qty),
    CONSTRAINT fk_order_line_order FOREIGN KEY (order_id) REFERENCES trade_order (id) ON DELETE CASCADE,
    CONSTRAINT ck_order_line_conservation CHECK (
        quantity > 0
        AND goods_cents > 0
        AND shipped_qty >= 0
        AND received_qty >= 0
        AND unshipped_refunded_qty >= 0
        AND in_transit_refunded_qty >= 0
        AND shipped_qty + unshipped_refunded_qty <= quantity
        AND received_qty + in_transit_refunded_qty <= shipped_qty
        AND held_qty >= 0
        AND paid_refund_qty >= 0
        AND held_qty + paid_refund_qty <= quantity
        AND unshipped_refunded_qty + in_transit_refunded_qty <= paid_refund_qty
        AND held_cents >= 0
        AND paid_refund_cents >= 0
        AND held_cents + paid_refund_cents <= goods_cents
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='交易订单行与退款预算账本表';

-- 22. 支付单（PaymentOrder；原生 UNIQUE KEY 防外部流水重复与微信商户单号重复）
CREATE TABLE payment_order (
    id                       VARCHAR(80)  NOT NULL COMMENT '支付单主键 ID',
    version                  BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id                 VARCHAR(80)  NOT NULL COMMENT '买家用户 ID',
    merchant_id              VARCHAR(80)  NOT NULL COMMENT '商家 ID',
    order_id                 VARCHAR(80)  NOT NULL COMMENT '关联交易订单 ID',
    channel                  VARCHAR(20)  NOT NULL COMMENT '支付渠道（WECHAT / BANK / TEST）',
    payee_ref                VARCHAR(120) NOT NULL COMMENT '合法收款主体引用',
    amount_cents             BIGINT       NOT NULL COMMENT '支付金额（分，严格等于订单总额）',
    refunded_cents           BIGINT       NOT NULL DEFAULT 0 COMMENT '累计已成功退款金额（分）',
    state                    VARCHAR(20)  NOT NULL COMMENT '状态（PENDING / SUCCEEDED / CLOSED）',
    provider_trade_no        VARCHAR(160) NULL     COMMENT '外部支付流水号',
    provider_claim_key       CHAR(64)     NULL     COMMENT '外部流水号全局防重摘要（channel:payee:tradeNo 唯一）',
    wx_out_trade_no          VARCHAR(80)  NULL     COMMENT '微信外部商户单号（全局唯一）',
    paid_at                  DATETIME(3)  NULL     COMMENT '实际支付成功时间（UTC）',
    voucher_deadline_at      DATETIME(3)  NULL     COMMENT '对公水单提交截止时间（UTC）',
    verification_deadline_at DATETIME(3)  NULL     COMMENT '财务核验截止时间（UTC）',
    prepay_requested_at      DATETIME(3)  NULL     COMMENT '微信预下单请求时间（UTC，用于 120s 保护窗）',
    payer_open_id            VARCHAR(160) NULL     COMMENT '付款人微信 OpenID',
    created_at               DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at               DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_payment_provider_claim (provider_claim_key),
    UNIQUE KEY uk_payment_wx_out_trade_no (wx_out_trade_no),
    KEY ix_payment_order_order_id (order_id, created_at DESC, id DESC),
    KEY ix_payment_order_merchant_state_created (merchant_id, state, created_at DESC, id DESC),
    KEY ix_payment_order_owner_state_created (owner_id, state, created_at DESC, id DESC),
    KEY ix_payment_order_merchant_state_paid (merchant_id, state, paid_at, amount_cents, refunded_cents),
    KEY ix_payment_order_state_paid (state, paid_at, amount_cents, refunded_cents),
    KEY ix_payment_order_merchant_updated (merchant_id, updated_at DESC, id ASC),
    KEY ix_payment_order_owner_updated (owner_id, updated_at DESC, id ASC),
    KEY ix_payment_order_state_paid_cover (state, paid_at, order_id, merchant_id, amount_cents),
    KEY ix_payment_order_merchant_state_paid_cover (merchant_id, state, paid_at, order_id, amount_cents),
    KEY ix_payment_order_channel_state_id (channel, state, id),
    CONSTRAINT fk_payment_order_trade FOREIGN KEY (order_id) REFERENCES trade_order (id),
    CONSTRAINT fk_payment_order_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT ck_payment_amounts CHECK (amount_cents > 0 AND refunded_cents >= 0 AND refunded_cents <= amount_cents)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='支付单表（对应聚合 PaymentOrder）';

-- 23. 对公转账水单（PaymentVoucher）
CREATE TABLE payment_voucher (
    id                VARCHAR(80)   NOT NULL COMMENT '水单主键 ID',
    version           BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id          VARCHAR(80)   NOT NULL COMMENT '买家用户 ID',
    merchant_id       VARCHAR(80)   NOT NULL COMMENT '商家 ID',
    payment_id        VARCHAR(80)   NOT NULL COMMENT '关联支付单 ID',
    evidence_ids_json JSON          NOT NULL COMMENT '水单附件凭证 ID JSON 数组',
    payer_note        VARCHAR(1000) NOT NULL COMMENT '付款附言/回单备注',
    state             VARCHAR(20)   NOT NULL COMMENT '状态（SUBMITTED / VERIFIED / REJECTED / CLOSED）',
    reviewed_by       VARCHAR(80)   NULL     COMMENT '复核财务操作人 ID（独立双人复核）',
    bank_reference    VARCHAR(160)  NULL     COMMENT '银行流水参考号',
    submitted_at      DATETIME(3)   NOT NULL COMMENT '提交时间（UTC）',
    updated_at        DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_payment_voucher_payment (payment_id, submitted_at DESC),
    KEY ix_payment_voucher_merchant_state (merchant_id, state, submitted_at DESC, id DESC),
    KEY ix_payment_voucher_bank_ref (bank_reference),
    KEY ix_payment_voucher_state (state, id),
    CONSTRAINT fk_payment_voucher_payment FOREIGN KEY (payment_id) REFERENCES payment_order (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='对公转账水单表（对应聚合 PaymentVoucher）';

-- 24. 退款单（RefundOrder；原生 UNIQUE KEY 防外部退款流水重复与微信退款单号重复）
CREATE TABLE refund_order (
    id                   VARCHAR(80)  NOT NULL COMMENT '退款单主键 ID',
    version              BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id             VARCHAR(80)  NOT NULL COMMENT '买家用户 ID',
    merchant_id          VARCHAR(80)  NOT NULL COMMENT '商家 ID',
    order_id             VARCHAR(80)  NOT NULL COMMENT '关联交易订单 ID',
    payment_id           VARCHAR(80)  NOT NULL COMMENT '关联支付单 ID',
    after_sales_id       VARCHAR(80)  NULL     COMMENT '关联售后单 ID（异常退款可为空）',
    amount_cents         BIGINT       NOT NULL COMMENT '退款金额（分）',
    state                VARCHAR(20)  NOT NULL COMMENT '状态（REQUESTED / EXECUTING / UNKNOWN / ABNORMAL / SUCCEEDED / CANCELLED）',
    provider_refund_no   VARCHAR(160) NULL     COMMENT '外部渠道退款流水号',
    provider_claim_key   CHAR(64)     NULL     COMMENT '外部退款流水全局防重摘要',
    wx_out_refund_no     VARCHAR(80)  NULL     COMMENT '微信外部商户退款单号（UNKNOWN 不允许换单号重退）',
    confirmed_at         DATETIME(3)  NULL     COMMENT '退款确认成功时间（UTC）',
    requested_by         VARCHAR(100) NOT NULL DEFAULT '' COMMENT '发起申请人 ID',
    authorized_by        VARCHAR(100) NULL     COMMENT '复核授权人 ID（Maker-Checker）',
    authorized_at        DATETIME(3)  NULL     COMMENT '授权时间（UTC）',
    provider_refunded_at DATETIME(3)  NULL     COMMENT '渠道实际到账时间（UTC）',
    settlement_channel   VARCHAR(20)  NOT NULL DEFAULT '' COMMENT '实际结算通道',
    provider_status      VARCHAR(40)  NOT NULL DEFAULT '' COMMENT '渠道原始状态码',
    created_at           DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at           DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_refund_provider_claim (provider_claim_key),
    UNIQUE KEY uk_refund_wx_out_refund_no (wx_out_refund_no),
    KEY ix_refund_order_order_id (order_id, created_at DESC, id DESC),
    KEY ix_refund_order_payment_state (payment_id, state),
    KEY ix_refund_order_merchant_state_created (merchant_id, state, created_at DESC, id DESC),
    KEY ix_refund_order_owner_state_created (owner_id, state, created_at DESC, id DESC),
    KEY ix_refund_order_merchant_state_confirmed (merchant_id, state, confirmed_at, amount_cents),
    KEY ix_refund_order_state_confirmed (state, confirmed_at, amount_cents),
    KEY ix_refund_order_merchant_updated (merchant_id, updated_at DESC, id ASC),
    KEY ix_refund_order_owner_updated (owner_id, updated_at DESC, id ASC),
    KEY ix_refund_order_state_eff_cover (state, confirmed_at, provider_refunded_at, order_id, merchant_id, amount_cents),
    KEY ix_refund_order_merchant_state_eff_cover (merchant_id, state, confirmed_at, provider_refunded_at, order_id, amount_cents),
    KEY ix_refund_order_state_id_payment (state, id, payment_id),
    CONSTRAINT fk_refund_order_trade FOREIGN KEY (order_id) REFERENCES trade_order (id),
    CONSTRAINT fk_refund_order_payment FOREIGN KEY (payment_id) REFERENCES payment_order (id),
    CONSTRAINT ck_refund_amount CHECK (amount_cents > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='退款单表（对应聚合 RefundOrder）';

-- 25. 供应商代发派单（FulfillmentDispatch；(order_id, supplier_id) 原生唯一约束落实 CONS-FUL-03）
CREATE TABLE fulfillment_dispatch (
    id              VARCHAR(80)  NOT NULL COMMENT '代发派单主键 ID',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    merchant_id     VARCHAR(80)  NOT NULL COMMENT '商家 ID',
    order_id        VARCHAR(80)  NOT NULL COMMENT '关联交易订单 ID',
    supplier_id     VARCHAR(80)  NOT NULL COMMENT '代发供应商 ID',
    scene           VARCHAR(20)  NOT NULL COMMENT '交易场景',
    receiver        VARCHAR(80)  NOT NULL COMMENT '收货人姓名',
    phone_enc       VARCHAR(384) NOT NULL COMMENT '收货人手机号密文（AES-256-GCM + AAD）',
    address         VARCHAR(500) NOT NULL COMMENT '收货人地址',
    state           VARCHAR(30)  NOT NULL COMMENT '状态（PENDING / PARTIALLY_SHIPPED / SHIPPED / CANCELLED）',
    created_at      DATETIME(3)  NOT NULL COMMENT '派单时间（UTC）',
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_dispatch_order_supplier (order_id, supplier_id),
    KEY ix_dispatch_supplier_state_updated (supplier_id, state, updated_at DESC, id DESC),
    KEY ix_dispatch_merchant_supplier_created (merchant_id, supplier_id, state, created_at DESC, id DESC),
    KEY ix_dispatch_merchant_state_created (merchant_id, state, created_at DESC, id DESC),
    KEY ix_dispatch_merchant_updated (merchant_id, updated_at DESC, id ASC),
    KEY ix_dispatch_supplier_updated (supplier_id, updated_at DESC, id ASC),
    KEY ix_dispatch_supplier_state_updated_asc (supplier_id, state, updated_at DESC, id ASC),
    CONSTRAINT fk_dispatch_order FOREIGN KEY (order_id) REFERENCES trade_order (id),
    CONSTRAINT fk_dispatch_supplier FOREIGN KEY (supplier_id) REFERENCES supplier (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='供应商代发派单主表（对应聚合 FulfillmentDispatch）';

-- 26. 代发派单商品明细子表
CREATE TABLE fulfillment_dispatch_line (
    dispatch_id         VARCHAR(80)  NOT NULL COMMENT '派单 ID',
    line_id             VARCHAR(80)  NOT NULL COMMENT '对应订单行 ID',
    listing_id          VARCHAR(80)  NOT NULL COMMENT '商品 ID',
    title               VARCHAR(160) NOT NULL COMMENT '商品标题快照',
    supplier_sku_code   VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '供应商货号快照',
    quantity            INT          NOT NULL COMMENT '应发数量',
    supplier_cost_cents BIGINT       NULL     COMMENT '内部采购单价成本（分）',
    shipped_qty         INT          NOT NULL DEFAULT 0 COMMENT '已发数量',
    refunded_qty        INT          NOT NULL DEFAULT 0 COMMENT '未发已退数量',
    PRIMARY KEY (dispatch_id, line_id),
    CONSTRAINT fk_dispatch_line_dispatch FOREIGN KEY (dispatch_id) REFERENCES fulfillment_dispatch (id) ON DELETE CASCADE,
    CONSTRAINT ck_dispatch_line_qty CHECK (
        quantity > 0
        AND shipped_qty >= 0
        AND refunded_qty >= 0
        AND shipped_qty + refunded_qty <= quantity
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='供应商代发派单明细表';

-- 27. 物流/自提包裹（Shipment；P0-4 新增 pickup_code_enc / pickup_code_hash 与 ix_shipment_merchant_pickup 复合索引）
CREATE TABLE shipment (
    id                        VARCHAR(80)  NOT NULL COMMENT '包裹主键 ID',
    version                   BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id                  VARCHAR(80)  NOT NULL COMMENT '买家用户 ID',
    merchant_id               VARCHAR(80)  NOT NULL COMMENT '商家 ID',
    order_id                  VARCHAR(80)  NOT NULL COMMENT '关联交易订单 ID',
    method                    VARCHAR(20)  NOT NULL COMMENT '履约方式（SHIP / PICKUP）',
    carrier                   VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '承运商名称',
    tracking_no               VARCHAR(120) NOT NULL DEFAULT '' COMMENT '快递单号',
    pickup_location           VARCHAR(500) NULL     COMMENT '自提地点',
    pickup_expires_at         DATETIME(3)  NULL     COMMENT '自提码过期时间（UTC）',
    pickup_code_enc           VARCHAR(255) NULL     COMMENT '8 位随机自提取件码密文（AES-256-GCM + AAD，供买家查看）',
    pickup_code_hash          CHAR(64)     NOT NULL DEFAULT '' COMMENT '8 位自提取件码 SHA-256 摘要（与 PICKUP_SECRET 彻底解耦）',
    state                     VARCHAR(30)  NOT NULL COMMENT '状态（READY / SHIPPED / PARTIALLY_RECEIVED / RECEIVED / REFUNDED / CANCELLED）',
    fulfillment_mode          VARCHAR(30)  NOT NULL DEFAULT 'COMPANY_WAREHOUSE' COMMENT '履约主体类型',
    supplier_id               VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '代发供应商 ID（公司仓为空串）',
    dispatch_id               VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '关联代发派单 ID',
    tracking_source           VARCHAR(30)  NOT NULL DEFAULT 'OPS_MANUAL' COMMENT '单号来源（OPS_MANUAL / SUPPLIER_PORTAL / SUPPLIER_API / E_WAYBILL）',
    carrier_code              VARCHAR(40)  NOT NULL DEFAULT '' COMMENT '标准承运商编码',
    external_shipment_no      VARCHAR(100) NOT NULL DEFAULT '' COMMENT '外部面单/供应商发货单号',
    tracking_correction_count INT          NOT NULL DEFAULT 0 COMMENT '单号改错次数（0 或 1）',
    previous_carrier          VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '改错前承运商',
    previous_tracking_no      VARCHAR(120) NOT NULL DEFAULT '' COMMENT '改错前快递单号',
    created_at                DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at                DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_shipment_merchant_pickup (merchant_id, state, pickup_code_hash),
    KEY ix_shipment_order_id (order_id, created_at DESC, id DESC),
    KEY ix_shipment_supplier_state_updated (supplier_id, state, updated_at DESC, id DESC),
    KEY ix_shipment_merchant_supplier_order (merchant_id, supplier_id, order_id),
    KEY ix_shipment_merchant_state_created (merchant_id, state, created_at DESC, id DESC),
    KEY ix_shipment_owner_state_created (owner_id, state, created_at DESC, id DESC),
    KEY ix_shipment_dispatch_id (dispatch_id),
    KEY ix_shipment_merchant_updated (merchant_id, updated_at DESC, id ASC),
    KEY ix_shipment_owner_updated (owner_id, updated_at DESC, id ASC),
    KEY ix_shipment_supplier_mode_updated (supplier_id, fulfillment_mode, updated_at DESC, id ASC),
    KEY ix_shipment_supplier_mode_state_updated (supplier_id, fulfillment_mode, state, updated_at DESC, id ASC),
    KEY ix_shipment_state_method_created (state, method, created_at),
    KEY ix_shipment_state_method_pickup_expires (state, method, pickup_expires_at),
    CONSTRAINT fk_shipment_order FOREIGN KEY (order_id) REFERENCES trade_order (id),
    CONSTRAINT ck_shipment_correction CHECK (tracking_correction_count >= 0 AND tracking_correction_count <= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='物流与自提包裹主表（对应聚合 Shipment）';

-- 28. 包裹商品明细子表（落实 CONS-FUL-02 包裹级收货与在途退款守恒）
CREATE TABLE shipment_line (
    shipment_id             VARCHAR(80) NOT NULL COMMENT '包裹 ID',
    line_id                 VARCHAR(80) NOT NULL COMMENT '对应订单行 ID',
    quantity                INT         NOT NULL COMMENT '本包裹发货数量',
    received_qty            INT         NOT NULL DEFAULT 0 COMMENT '本包裹已签收数量',
    in_transit_refunded_qty INT         NOT NULL DEFAULT 0 COMMENT '本包裹在途已退数量',
    PRIMARY KEY (shipment_id, line_id),
    CONSTRAINT fk_shipment_line_shipment FOREIGN KEY (shipment_id) REFERENCES shipment (id) ON DELETE CASCADE,
    CONSTRAINT ck_shipment_line_conservation CHECK (
        quantity > 0
        AND received_qty >= 0
        AND in_transit_refunded_qty >= 0
        AND received_qty + in_transit_refunded_qty <= quantity
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='包裹商品行明细表';

-- 29. 微信小程序发货信息同步状态（WechatShippingSync；按 shipment_id 唯一幂等）
CREATE TABLE wechat_shipping_sync (
    id                        VARCHAR(100) NOT NULL COMMENT '同步任务主键 ID（wxship_<shipmentId>）',
    version                   BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    buyer_user_id             VARCHAR(80)  NOT NULL COMMENT '买家用户 ID',
    merchant_id               VARCHAR(80)  NOT NULL COMMENT '商家 ID',
    order_id                  VARCHAR(80)  NOT NULL COMMENT '关联交易订单 ID',
    shipment_id               VARCHAR(80)  NOT NULL COMMENT '关联包裹 ID（一对一唯一）',
    payment_id                VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '关联支付单 ID',
    transaction_id            VARCHAR(120) NOT NULL DEFAULT '' COMMENT '微信支付交易单号',
    logistics_type            TINYINT      NOT NULL COMMENT '微信物流模式（1=快递，4=用户自提）',
    express_company           VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '微信标准快递公司编码',
    tracking_no               VARCHAR(120) NOT NULL DEFAULT '' COMMENT '快递单号',
    state                     VARCHAR(40)  NOT NULL COMMENT '状态（PENDING / SYNCED / SKIPPED_NON_WECHAT / SKIPPED_NOT_CONFIGURED / FAILED / DEAD）',
    attempts                  INT          NOT NULL DEFAULT 0 COMMENT '已尝试上传次数',
    last_error                VARCHAR(500) NOT NULL DEFAULT '' COMMENT '最近错误或锁占位标记',
    provider_trace_id         VARCHAR(120) NOT NULL DEFAULT '' COMMENT '微信响应追踪号',
    next_attempt_at           DATETIME(3)  NOT NULL COMMENT '下次可执行时间（UTC）',
    synced_at                 DATETIME(3)  NULL     COMMENT '同步成功时间（UTC）',
    updated_at                DATETIME(3)  NOT NULL COMMENT '更新时间（UTC）',
    payer_open_id             VARCHAR(160) NULL     COMMENT '付款人微信 OpenID',
    reported_split_delivery   TINYINT      NOT NULL DEFAULT 0 COMMENT '是否已上报拆单发货',
    last_upload_all_delivered TINYINT      NULL     COMMENT '最近一次上报的 is_all_delivered 标志',
    final_report_only         TINYINT      NOT NULL DEFAULT 0 COMMENT '是否仅需补报最终完结标记',
    PRIMARY KEY (id),
    UNIQUE KEY uk_wx_ship_sync_shipment (shipment_id),
    KEY ix_wx_ship_sync_poll (state, next_attempt_at, id),
    KEY ix_wx_ship_sync_order (order_id),
    CONSTRAINT fk_wx_ship_sync_order FOREIGN KEY (order_id) REFERENCES trade_order (id),
    CONSTRAINT fk_wx_ship_sync_shipment FOREIGN KEY (shipment_id) REFERENCES shipment (id),
    CONSTRAINT ck_wx_ship_logistics_type CHECK (logistics_type IN (1, 4)),
    CONSTRAINT ck_wx_ship_attempts CHECK (attempts >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='微信发货信息同步表（对应聚合 WechatShippingSync）';

-- 30. 售后工单主表（AfterSalesCase）
CREATE TABLE after_sales_case (
    id                 VARCHAR(80)   NOT NULL COMMENT '售后单主键 ID',
    version            BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id           VARCHAR(80)   NOT NULL COMMENT '买家用户 ID',
    merchant_id        VARCHAR(80)   NOT NULL COMMENT '商家 ID',
    order_id           VARCHAR(80)   NOT NULL COMMENT '关联交易订单 ID',
    type               VARCHAR(30)   NOT NULL COMMENT '售后类型（REFUND_ONLY / RETURN_REFUND）',
    freight_cents      BIGINT        NOT NULL DEFAULT 0 COMMENT '申请退还运费金额（分）',
    total_refund_cents BIGINT        NOT NULL COMMENT '申请退款总金额（分，含运费）',
    reason             VARCHAR(1000) NOT NULL COMMENT '买家申请原因',
    evidence_ids_json  JSON          NOT NULL COMMENT '售后凭证 ID JSON 数组',
    timeline_json      JSON          NOT NULL COMMENT '售后流转时间线 JSON 数组',
    state              VARCHAR(30)   NOT NULL COMMENT '售后状态',
    decision_reason    VARCHAR(1000) NOT NULL DEFAULT '' COMMENT '审核或平台仲裁理由',
    return_carrier     VARCHAR(80)   NULL     COMMENT '买家退货物流承运商',
    return_tracking    VARCHAR(120)  NULL     COMMENT '买家退货快递单号',
    created_at         DATETIME(3)   NOT NULL COMMENT '申请时间（UTC）',
    review_deadline    DATETIME(3)   NULL     COMMENT '当前环节超时截止时间（UTC）',
    updated_at         DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_after_sales_order (order_id, created_at DESC, id DESC),
    KEY ix_after_sales_merchant_state_created (merchant_id, state, created_at DESC, id DESC),
    KEY ix_after_sales_owner_state_created (owner_id, state, created_at DESC, id DESC),
    KEY ix_after_sales_state_deadline (state, review_deadline),
    KEY ix_after_sales_merchant_updated (merchant_id, updated_at DESC, id ASC),
    KEY ix_after_sales_owner_updated (owner_id, updated_at DESC, id ASC),
    CONSTRAINT fk_after_sales_order FOREIGN KEY (order_id) REFERENCES trade_order (id),
    CONSTRAINT ck_after_sales_amounts CHECK (freight_cents >= 0 AND total_refund_cents > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='售后工单主表（对应聚合 AfterSalesCase）';

-- 31. 售后商品行与多池来源绑定子表
CREATE TABLE after_sales_line (
    case_id               VARCHAR(80) NOT NULL COMMENT '售后单 ID',
    line_id               VARCHAR(80) NOT NULL COMMENT '对应订单行 ID',
    quantity              INT         NOT NULL COMMENT '申请售后数量',
    amount_cents          BIGINT      NOT NULL COMMENT '申请退款商品金额（分）',
    unshipped_qty         INT         NOT NULL DEFAULT 0 COMMENT '归属未发货池数量',
    post_receipt_qty      INT         NOT NULL DEFAULT 0 COMMENT '归属已签收池数量',
    in_transit_qty        INT         NOT NULL DEFAULT 0 COMMENT '归属在途包裹池数量',
    target_shipment_id    VARCHAR(80) NOT NULL DEFAULT '' COMMENT '在途包裹池绑定的具体包裹 ID',
    settled_unshipped_qty INT         NOT NULL DEFAULT 0 COMMENT '结算落账时实扣未发数量',
    PRIMARY KEY (case_id, line_id),
    CONSTRAINT fk_after_sales_line_case FOREIGN KEY (case_id) REFERENCES after_sales_case (id) ON DELETE CASCADE,
    CONSTRAINT ck_after_sales_line_vals CHECK (
        quantity > 0
        AND amount_cents >= 0
        AND unshipped_qty >= 0
        AND post_receipt_qty >= 0
        AND in_transit_qty >= 0
        AND settled_unshipped_qty >= 0
        AND settled_unshipped_qty <= quantity
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='售后工单商品行与退款来源池表';

-- 32. 买家发票抬头档案（InvoiceProfile；应用层仅加密 bank_account_enc + bank_account_bidx）
CREATE TABLE invoice_profile (
    id                VARCHAR(80)  NOT NULL COMMENT '抬头主键 ID',
    version           BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id          VARCHAR(80)  NOT NULL COMMENT '归属买家用户 ID',
    invoice_type      VARCHAR(20)  NOT NULL COMMENT '发票类型（NORMAL / SPECIAL）',
    buyer_kind        VARCHAR(20)  NOT NULL COMMENT '抬头类型（ENTERPRISE / PERSONAL）',
    title             VARCHAR(200) NOT NULL COMMENT '发票抬头名称',
    tax_id            VARCHAR(64)  NULL     COMMENT '纳税人识别号',
    email             VARCHAR(160) NULL     COMMENT '收票邮箱',
    bank_name         VARCHAR(160) NULL     COMMENT '开户银行',
    bank_account_enc  VARCHAR(512) NULL     COMMENT '银行账号密文（AES-256-GCM + AAD）',
    bank_account_bidx CHAR(64)     NULL     COMMENT '银行账号归一化 HMAC-SHA256 盲索引',
    register_address  VARCHAR(500) NULL     COMMENT '企业注册地址',
    register_phone    VARCHAR(40)  NULL     COMMENT '企业注册电话',
    state             VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE' COMMENT '状态（ACTIVE / DELETED）',
    updated_at        DATETIME(3)  NOT NULL COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_invoice_profile_owner_state (owner_id, state, updated_at DESC, id DESC),
    KEY ix_invoice_profile_tax_id (tax_id),
    KEY ix_invoice_profile_bank_bidx (bank_account_bidx),
    CONSTRAINT fk_invoice_profile_owner FOREIGN KEY (owner_id) REFERENCES user_account (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='买家发票抬头档案表（对应聚合 InvoiceProfile）';

-- 33. 自营订单开票申请（InvoiceRequest；应用层仅加密 bank_account_enc）
CREATE TABLE invoice_request (
    id                    VARCHAR(80)  NOT NULL COMMENT '开票申请主键 ID',
    version               BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id              VARCHAR(80)  NOT NULL COMMENT '买家用户 ID',
    merchant_id           VARCHAR(80)  NOT NULL COMMENT '自营商家 ID',
    order_id              VARCHAR(80)  NOT NULL COMMENT '关联交易订单 ID（一单唯一）',
    amount_cents          BIGINT       NOT NULL COMMENT '发票金额（分）',
    invoice_type          VARCHAR(20)  NOT NULL COMMENT '发票类型快照',
    buyer_kind            VARCHAR(20)  NOT NULL COMMENT '抬头类型快照',
    title                 VARCHAR(200) NOT NULL COMMENT '发票抬头快照',
    tax_id                VARCHAR(64)  NULL     COMMENT '税号快照',
    email                 VARCHAR(160) NULL     COMMENT '邮箱快照',
    bank_name             VARCHAR(160) NULL     COMMENT '开户行快照',
    bank_account_enc      VARCHAR(512) NULL     COMMENT '银行账号密文快照（AES-256-GCM + AAD）',
    register_address      VARCHAR(500) NULL     COMMENT '注册地址快照',
    register_phone        VARCHAR(40)  NULL     COMMENT '注册电话快照',
    state                 VARCHAR(40)  NOT NULL COMMENT '状态（REQUESTED / ISSUED / REJECTED / RED_FLUSH_REQUIRED / RED_FLUSH_PENDING_VERIFICATION / RED_FLUSHED）',
    invoice_no            VARCHAR(80)  NULL     COMMENT '当前蓝票号码（全局唯一）',
    evidence_id           VARCHAR(80)  NULL     COMMENT '当前蓝票电子文件凭证 ID（全局唯一）',
    issued_by             VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '开票财务操作人 ID',
    issued_at             DATETIME(3)  NULL     COMMENT '开票时间（UTC）',
    reject_reason         VARCHAR(500) NOT NULL DEFAULT '' COMMENT '驳回理由',
    red_flush_reason      VARCHAR(500) NOT NULL DEFAULT '' COMMENT '要求红冲原因',
    red_flush_invoice_no  VARCHAR(80)  NULL     COMMENT '红冲发票号码（全局唯一）',
    red_flush_evidence_id VARCHAR(80)  NULL     COMMENT '红冲文件凭证 ID（全局唯一）',
    red_flushed_by        VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '红冲财务操作人 ID',
    red_flushed_at        DATETIME(3)  NULL     COMMENT '红冲时间（UTC）',
    created_at            DATETIME(3)  NOT NULL COMMENT '申请时间（UTC）',
    updated_at            DATETIME(3)  NOT NULL COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_invoice_request_order (order_id),
    UNIQUE KEY uk_invoice_request_blue_no (invoice_no),
    UNIQUE KEY uk_invoice_request_blue_ev (evidence_id),
    UNIQUE KEY uk_invoice_request_red_no (red_flush_invoice_no),
    UNIQUE KEY uk_invoice_request_red_ev (red_flush_evidence_id),
    KEY ix_invoice_request_merchant_state (merchant_id, state, created_at DESC, id DESC),
    KEY ix_invoice_request_owner_state (owner_id, state, created_at DESC, id DESC),
    KEY ix_invoice_request_state (state, id),
    CONSTRAINT fk_invoice_request_order FOREIGN KEY (order_id) REFERENCES trade_order (id),
    CONSTRAINT ck_invoice_amount CHECK (amount_cents > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='自营开票申请主表（对应聚合 InvoiceRequest）';

-- 34. 税务蓝/红票归档文档子表（票号、凭证 ID 与文件 SHA-256 数据库级全局唯一）
CREATE TABLE invoice_document (
    id                 BIGINT       NOT NULL AUTO_INCREMENT COMMENT '自增文档主键',
    invoice_request_id VARCHAR(80)  NOT NULL COMMENT '所属开票申请 ID',
    document_no        VARCHAR(80)  NOT NULL COMMENT '税务发票号码（蓝票或红票，全局唯一）',
    blue_invoice_no    VARCHAR(80)  NOT NULL COMMENT '对应蓝票号码',
    evidence_id        VARCHAR(80)  NULL     COMMENT '电子发票 PDF 凭证 ID（全局唯一）',
    file_sha256        CHAR(64)     NULL     COMMENT '电子发票 PDF 内容 SHA-256（全局唯一防重复上传）',
    amount_cents       BIGINT       NULL     COMMENT '票面金额（分；红冲待核验态 RED_FLUSH_PENDING_VERIFICATION 允许为 NULL）',
    registered_by      VARCHAR(80)  NOT NULL COMMENT '登记财务操作人 ID',
    registered_at      DATETIME(3)  NOT NULL COMMENT '登记时间（UTC）',
    verified_by        VARCHAR(80)  NULL     COMMENT '红冲金额复核人 ID',
    verified_at        DATETIME(3)  NULL     COMMENT '复核时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_invoice_doc_no (document_no),
    UNIQUE KEY uk_invoice_doc_evidence (evidence_id),
    UNIQUE KEY uk_invoice_doc_sha256 (file_sha256),
    KEY ix_invoice_doc_request (invoice_request_id, registered_at DESC),
    CONSTRAINT fk_invoice_doc_request FOREIGN KEY (invoice_request_id) REFERENCES invoice_request (id) ON DELETE CASCADE,
    CONSTRAINT ck_invoice_doc_amount CHECK (amount_cents IS NULL OR amount_cents > 0),
    CONSTRAINT ck_invoice_doc_verification CHECK ((verified_by IS NULL) = (verified_at IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='税务发票蓝红票归档明细表';


-- ============================================================================
-- 四、预约看货、凭证元数据、审核快照、对账、回执、站内信、审计日志与调度租约（8 张表）
-- ============================================================================

-- 35. 清仓现场看货预约单（Appointment）
CREATE TABLE appointment (
    id              VARCHAR(80)   NOT NULL COMMENT '预约单主键 ID',
    version         BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id        VARCHAR(80)   NOT NULL COMMENT '买家用户 ID',
    merchant_id     VARCHAR(80)   NOT NULL COMMENT '商家 ID',
    lot_id          VARCHAR(80)   NOT NULL COMMENT '关联清仓批次 ID',
    requested_at    DATETIME(3)   NOT NULL COMMENT '预约看货时间（UTC）',
    message         VARCHAR(1000) NOT NULL COMMENT '买家预约留言',
    state           VARCHAR(20)   NOT NULL COMMENT '状态（REQUESTED / ACCEPTED / DECLINED / CANCELLED）',
    reply           VARCHAR(1000) NULL     COMMENT '商家回复内容',
    updated_at      DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_appointment_merchant_state (merchant_id, state, requested_at DESC, id DESC),
    KEY ix_appointment_owner_state (owner_id, state, requested_at DESC, id DESC),
    CONSTRAINT fk_appointment_owner FOREIGN KEY (owner_id) REFERENCES user_account (id),
    CONSTRAINT fk_appointment_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT fk_appointment_lot FOREIGN KEY (lot_id) REFERENCES clearance_lot (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='清仓现场看货预约表（对应聚合 Appointment）';

-- 36. 受控业务凭证元数据（Evidence；二进制文件存于 OSS / 本地 Blob）
CREATE TABLE evidence (
    id              VARCHAR(80)  NOT NULL COMMENT '凭证主键 ID',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id        VARCHAR(80)  NOT NULL COMMENT '上传用户 ID',
    media_type      VARCHAR(80)  NOT NULL COMMENT 'MIME 类型',
    sha256          CHAR(64)     NOT NULL COMMENT '文件内容 SHA-256 十六进制摘要',
    size_bytes      BIGINT       NOT NULL COMMENT '文件字节大小',
    storage_key     VARCHAR(255) NOT NULL COMMENT '对象存储键',
    purpose         VARCHAR(40)  NOT NULL COMMENT '业务用途枚举（EvidencePurpose）',
    created_at      DATETIME(3)  NOT NULL COMMENT '上传时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_evidence_storage_key (storage_key),
    KEY ix_evidence_owner_purpose (owner_id, purpose, created_at DESC, id DESC),
    KEY ix_evidence_sha256 (sha256),
    CONSTRAINT fk_evidence_owner FOREIGN KEY (owner_id) REFERENCES user_account (id),
    CONSTRAINT ck_evidence_size CHECK (size_bytes > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='业务凭证元数据表（对应聚合 Evidence）';

-- 37. 不可变审核快照记录（ReviewRecord）
CREATE TABLE review_record (
    id              VARCHAR(80)   NOT NULL COMMENT '审核记录主键 ID',
    version         BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id        VARCHAR(80)   NOT NULL COMMENT '审核操作人 ID',
    merchant_id     VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '关联商家 ID',
    target_type     VARCHAR(40)   NOT NULL COMMENT '审核目标类型（MERCHANT / CLEARANCE_LISTING / WHOLESALE_LISTING 等）',
    target_id       VARCHAR(80)   NOT NULL COMMENT '审核目标 ID',
    target_version  BIGINT        NOT NULL COMMENT '审核时目标版本号',
    decision        VARCHAR(30)   NOT NULL COMMENT '审核决定（APPROVED / REJECTED 等）',
    reason          VARCHAR(1000) NOT NULL DEFAULT '' COMMENT '审核理由',
    snapshot_json   MEDIUMTEXT    NOT NULL COMMENT '审核时目标不可变 JSON 快照',
    reviewed_at     DATETIME(3)   NOT NULL COMMENT '审核时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_review_record_target (target_type, target_id, reviewed_at DESC, id DESC),
    KEY ix_review_record_merchant (merchant_id, reviewed_at DESC, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='不可变审核快照记录表（对应聚合 ReviewRecord）';

-- 38. 资金流水窗口对账报告（Reconciliation）
CREATE TABLE reconciliation (
    id                VARCHAR(80)  NOT NULL COMMENT '对账报告主键 ID',
    version           BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id          VARCHAR(80)  NOT NULL COMMENT '发起对账操作人 ID',
    merchant_id       VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '关联商家 ID（平台级为空串）',
    created_at        DATETIME(3)  NOT NULL COMMENT '对账执行时间（UTC）',
    source_reference  VARCHAR(300) NOT NULL COMMENT '外部账单来源引用',
    compared_rows     INT          NOT NULL DEFAULT 0 COMMENT '总核对行数',
    period_start      DATETIME(3)  NULL     COMMENT '账单窗口起始时间（UTC）',
    period_end        DATETIME(3)  NULL     COMMENT '账单窗口截止时间（UTC）',
    channel           VARCHAR(20)  NULL     COMMENT '支付通道',
    payee_ref         VARCHAR(120) NULL     COMMENT '收款主体引用',
    compared_payments INT          NOT NULL DEFAULT 0 COMMENT '核对支付笔数',
    compared_refunds  INT          NOT NULL DEFAULT 0 COMMENT '核对退款笔数',
    mismatches_json   JSON         NOT NULL COMMENT '对账差异明细 JSON 数组',
    status            VARCHAR(30)  NOT NULL COMMENT '对账状态（MATCHED / MISMATCH_DETECTED）',
    PRIMARY KEY (id),
    KEY ix_reconciliation_status_created (status, created_at DESC, id DESC),
    KEY ix_reconciliation_merchant_created (merchant_id, created_at DESC, id DESC),
    CONSTRAINT ck_reconciliation_counts CHECK (compared_rows >= 0 AND compared_payments >= 0 AND compared_refunds >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='资金流水对账报告表（对应聚合 Reconciliation）';

-- 39. 写命令幂等回执表（CommandReceipt）
CREATE TABLE command_receipt (
    id              VARCHAR(160) NOT NULL COMMENT '幂等回执键（owner+command+idempotencyKey 派生）',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id        VARCHAR(80)  NOT NULL COMMENT '命令调用人 ID',
    command         VARCHAR(80)  NOT NULL COMMENT '命令名称',
    fingerprint     CHAR(64)     NOT NULL COMMENT '规范化请求体 SHA-256 指纹',
    result_type     VARCHAR(160) NOT NULL COMMENT '返回 DTO/聚合类型标识',
    result_json     MEDIUMTEXT   NOT NULL COMMENT '回执结果 JSON 快照',
    created_at      DATETIME(3)  NOT NULL COMMENT '回执写入时间（UTC，供保留期清理）',
    PRIMARY KEY (id),
    KEY ix_command_receipt_owner_created (owner_id, created_at DESC),
    KEY ix_command_receipt_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='写命令幂等回执表（对应聚合 CommandReceipt）';

-- 40. 站内信通知收件箱（InboxEntry；与业务写同事务直写，彻底去除 outbox_event 30s 轮询）
CREATE TABLE inbox_entry (
    id              VARCHAR(80) NOT NULL COMMENT '通知主键 ID',
    version         BIGINT      NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id        VARCHAR(80) NOT NULL COMMENT '接收用户 ID',
    merchant_id     VARCHAR(80) NOT NULL DEFAULT '' COMMENT '关联商家 ID',
    event_type      VARCHAR(80) NOT NULL COMMENT '事件类型编码',
    target_id       VARCHAR(80) NOT NULL COMMENT '关联业务对象 ID',
    occurred_at     DATETIME(3) NOT NULL COMMENT '通知时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_inbox_entry_owner_time (owner_id, occurred_at DESC, id DESC),
    KEY ix_inbox_entry_merchant_time (merchant_id, occurred_at DESC, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='站内信通知收件箱表（对应聚合 InboxEntry）';

-- 41. 业务与安全审计日志（AuditEntry；不含凭证/地址/令牌明文）
CREATE TABLE audit_log (
    id              VARCHAR(80)  NOT NULL COMMENT '审计日志主键 ID',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id        VARCHAR(80)  NOT NULL COMMENT '操作人 ID',
    merchant_id     VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '关联商家 ID',
    command         VARCHAR(80)  NOT NULL COMMENT '触发命令或系统动作名称',
    target_type     VARCHAR(60)  NOT NULL COMMENT '目标资源类型',
    target_id       VARCHAR(120) NOT NULL COMMENT '目标资源 ID',
    request_key     VARCHAR(160) NOT NULL DEFAULT '' COMMENT '关联请求幂等键或追踪键',
    occurred_at     DATETIME(3)  NOT NULL COMMENT '发生时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_audit_log_merchant_time (merchant_id, occurred_at DESC, id DESC),
    KEY ix_audit_log_target_time (target_type, target_id, occurred_at DESC),
    KEY ix_audit_log_time (occurred_at DESC, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='业务操作审计日志表（对应聚合 AuditEntry）';

-- 42. 分布式调度租约表（SchedulerLease；主键天然保证租约名全局唯一）
CREATE TABLE scheduler_lease (
    id              VARCHAR(100) NOT NULL COMMENT '租约名称主键',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    holder_id       VARCHAR(120) NOT NULL COMMENT '当前持有实例令牌',
    leased_until    DATETIME(3)  NOT NULL COMMENT '租约到期时间（UTC）',
    updated_at      DATETIME(3)  NOT NULL COMMENT '最近续约/释放时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_scheduler_lease_until (leased_until)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='分布式调度租约表（对应聚合 SchedulerLease）';
