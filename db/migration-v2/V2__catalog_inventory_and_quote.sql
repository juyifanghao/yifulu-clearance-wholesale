-- ============================================================================
-- V2：商品类目、挂牌、清仓批次、批发供货、库存、预占、进货车、议价与结算快照（MySQL 8.0 InnoDB）
-- 设计原则：
--   1. 全链路金额一律使用 BIGINT（单位：分，*_cents；除领域可空的 supplier_cost_cents 外均为 NOT NULL），零浮点类型；
--   2. 彻底剔除 InventoryItem 的 legacy_stocktake / frozen_legacy_restock_quota 等历史兼容列；
--   3. 库存三量守恒（on_hand >= reserved >= 0, sold >= 0, refund_restock_quota <= sold）直接下沉 CHECK 约束；
--   4. 公开目录浏览与商家库存统计直接使用关系表覆盖索引，退役旧 catalog_projection 同步冗余表。
-- ============================================================================

-- 10. 受控商品类目字典（Category）
CREATE TABLE category (
    code            VARCHAR(40)  NOT NULL COMMENT '类目编码（同时为主键）',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    name            VARCHAR(80)  NOT NULL COMMENT '类目中文名称',
    parent_code     VARCHAR(40)  NOT NULL DEFAULT '' COMMENT '上级类目编码（顶层为空串）',
    sort_order      INT          NOT NULL DEFAULT 0 COMMENT '排序值（0..100000）',
    enabled         TINYINT      NOT NULL DEFAULT 1 COMMENT '是否启用（1=ACTIVE，0=DISABLED）',
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (code),
    KEY ix_category_enabled_sort (enabled, sort_order, code),
    CONSTRAINT ck_category_sort_order CHECK (sort_order >= 0 AND sort_order <= 100000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='商品类目字典表（对应聚合 Category）';

-- 10b. 类目适用场景子表
CREATE TABLE category_scene (
    category_code   VARCHAR(40)  NOT NULL COMMENT '类目编码',
    scene           VARCHAR(20)  NOT NULL COMMENT '适用场景（CLEARANCE / WHOLESALE）',
    PRIMARY KEY (category_code, scene),
    KEY ix_category_scene_lookup (scene, category_code),
    CONSTRAINT fk_category_scene_category FOREIGN KEY (category_code) REFERENCES category (code) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='类目适用市场场景表';

-- 11. 库存项（InventoryItem；彻底清除 legacySnapshot / legacyStocktake / frozenLegacyRestockQuota）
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

-- 12. 商品上架审核与发布状态（Listing；预留 spu_id 支撑阶段 3 SPU/SKU 演进）
CREATE TABLE listing (
    id              VARCHAR(80)  NOT NULL COMMENT '挂牌主键 ID',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    merchant_id     VARCHAR(80)  NOT NULL COMMENT '归属商家 ID',
    scene           VARCHAR(20)  NOT NULL COMMENT '交易场景（CLEARANCE / WHOLESALE）',
    target_id       VARCHAR(80)  NOT NULL COMMENT '关联清仓批次 ID 或批发供货 ID',
    stock_id        VARCHAR(80)  NOT NULL COMMENT '关联库存项 ID',
    spu_id          VARCHAR(80)  NOT NULL DEFAULT '' COMMENT 'SPU 分组编码（批发使用，预留阶段 3 扩展）',
    category_code   VARCHAR(40)  NOT NULL COMMENT '商品类目编码',
    title           VARCHAR(160) NOT NULL COMMENT '商品标题（公开展示明文）',
    min_price_cents BIGINT       NOT NULL DEFAULT 0 COMMENT '最低起售价（分，用于公开目录排序筛选）',
    content_version BIGINT       NOT NULL DEFAULT 0 COMMENT '审核绑定的商品内容版本号（防 TOCTOU）',
    state           VARCHAR(30)  NOT NULL COMMENT '审核发布状态（PENDING_REVIEW / PUBLISHED / REJECTED / SUSPENDED）',
    review_reason   VARCHAR(500) NOT NULL DEFAULT '' COMMENT '审核或下架理由',
    published_at    DATETIME(3)  NULL     COMMENT '发布时间（UTC）',
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_listing_scene_target (scene, target_id),
    KEY ix_listing_public_browse (state, scene, category_code, published_at DESC, id DESC),
    KEY ix_listing_public_price (state, scene, min_price_cents, id),
    KEY ix_listing_merchant_state (merchant_id, state, updated_at DESC, id DESC),
    KEY ix_listing_stock (stock_id),
    CONSTRAINT fk_listing_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT fk_listing_stock FOREIGN KEY (stock_id) REFERENCES inventory_item (id),
    CONSTRAINT ck_listing_min_price CHECK (min_price_cents >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='商品挂牌与审核表（对应聚合 Listing）';

-- 13. 清仓批次定义（ClearanceLot）
CREATE TABLE clearance_lot (
    id                              VARCHAR(80)   NOT NULL COMMENT '清仓批次主键 ID',
    version                         BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    merchant_id                     VARCHAR(80)   NOT NULL COMMENT '归属商家 ID',
    title                           VARCHAR(160)  NOT NULL COMMENT '清仓标题',
    category_code                   VARCHAR(40)   NOT NULL COMMENT '类目编码',
    sale_mode                       VARCHAR(20)   NOT NULL COMMENT '销售模式（TAKE_ALL / PIECE）',
    unit_or_lot_price_cents         BIGINT        NOT NULL COMMENT '单价或整批总价（分）',
    negotiable                      TINYINT       NOT NULL DEFAULT 0 COMMENT '是否接受清仓议价',
    disclosure_condition            VARCHAR(40)   NOT NULL COMMENT '披露成色枚举',
    disclosure_defects              VARCHAR(2000) NOT NULL COMMENT '瑕疵披露说明',
    disclosure_manufacture_year     INT           NULL     COMMENT '生产年份（1900..2100）',
    disclosure_public_location      VARCHAR(200)  NOT NULL COMMENT '公开所在区域（不含私人门牌）',
    disclosure_handover_terms       VARCHAR(2000) NOT NULL COMMENT '交接条款',
    disclosure_after_sales_terms    VARCHAR(2000) NOT NULL COMMENT '售后条款',
    disclosure_policy_version       VARCHAR(80)   NOT NULL COMMENT '披露规则版本',
    disclosure_ownership_declaration VARCHAR(500) NOT NULL COMMENT '权属合法处置声明',
    supports_ship                   TINYINT       NOT NULL DEFAULT 1 COMMENT '支持快递/物流发货',
    supports_pickup                 TINYINT       NOT NULL DEFAULT 0 COMMENT '支持门店自提（代发严禁开启）',
    delivery_fee_cents              BIGINT        NOT NULL DEFAULT 0 COMMENT '发货运费（分）',
    expires_at                      DATETIME(3)   NOT NULL COMMENT '批次有效期截止时间（UTC）',
    fulfillment_mode                VARCHAR(30)   NOT NULL DEFAULT 'COMPANY_WAREHOUSE' COMMENT '履约模式（COMPANY_WAREHOUSE / SUPPLIER_DROPSHIP）',
    supplier_id                     VARCHAR(80)   NULL     COMMENT '代发供应商 ID（公司仓为 NULL）',
    supplier_sku_code               VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '供应商货号',
    supplier_cost_cents             BIGINT        NULL     COMMENT '内部采购结算成本（分，禁止暴露给买家）',
    created_at                      DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at                      DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_clearance_lot_merchant_expires (merchant_id, expires_at, id),
    KEY ix_clearance_lot_supplier (supplier_id, id),
    CONSTRAINT fk_clearance_lot_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT fk_clearance_lot_supplier FOREIGN KEY (supplier_id) REFERENCES supplier (id),
    CONSTRAINT ck_clearance_price CHECK (unit_or_lot_price_cents > 0),
    CONSTRAINT ck_clearance_fee CHECK (delivery_fee_cents >= 0),
    CONSTRAINT ck_clearance_cost CHECK (supplier_cost_cents IS NULL OR supplier_cost_cents >= 0),
    CONSTRAINT ck_clearance_dropship_pickup CHECK (fulfillment_mode <> 'SUPPLIER_DROPSHIP' OR supports_pickup = 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='清仓批次定义表（对应聚合 ClearanceLot）';

-- 13b. 清仓物理资产清单子表（配合 unique_claim['physicalAsset'] 防止重复建批）
CREATE TABLE clearance_lot_asset (
    lot_id          VARCHAR(80)  NOT NULL COMMENT '清仓批次 ID',
    seq_no          INT          NOT NULL COMMENT '资产行序号（从 1 开始）',
    asset_ref       VARCHAR(100) NOT NULL COMMENT '实物资产原始编号',
    asset_ref_norm  VARCHAR(100) NOT NULL COMMENT '归一化大写资产编号（批次内唯一）',
    name            VARCHAR(200) NOT NULL COMMENT '资产名称',
    quantity        INT          NOT NULL COMMENT '数量',
    unit            VARCHAR(30)  NOT NULL COMMENT '计量单位',
    PRIMARY KEY (lot_id, seq_no),
    UNIQUE KEY uk_clearance_lot_asset_ref (lot_id, asset_ref_norm),
    CONSTRAINT fk_clearance_asset_lot FOREIGN KEY (lot_id) REFERENCES clearance_lot (id) ON DELETE CASCADE,
    CONSTRAINT ck_clearance_asset_qty CHECK (quantity > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='清仓批次物理资产明细表';

-- 13c. 清仓披露公开图片子表
CREATE TABLE clearance_lot_image (
    lot_id          VARCHAR(80)  NOT NULL COMMENT '清仓批次 ID',
    seq_no          INT          NOT NULL COMMENT '图片顺序号',
    image_ref       VARCHAR(200) NOT NULL COMMENT '公开图片资源引用',
    PRIMARY KEY (lot_id, seq_no),
    CONSTRAINT fk_clearance_image_lot FOREIGN KEY (lot_id) REFERENCES clearance_lot (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='清仓披露公开图片表';

-- 14. 混批政策（MixedBatchPolicy）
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

-- 15. 批发供货（WholesaleOffer）
CREATE TABLE wholesale_offer (
    id                  VARCHAR(80)   NOT NULL COMMENT '批发供货主键 ID',
    version             BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    merchant_id         VARCHAR(80)   NOT NULL COMMENT '归属商家 ID',
    spu_id              VARCHAR(80)   NOT NULL COMMENT 'SPU 分组编码',
    sku_code            VARCHAR(80)   NOT NULL COMMENT 'SKU 编码',
    title               VARCHAR(160)  NOT NULL COMMENT '商品标题',
    category_code       VARCHAR(40)   NOT NULL COMMENT '类目编码',
    unit                VARCHAR(30)   NOT NULL COMMENT '销售计量单位',
    min_order_qty       INT           NOT NULL COMMENT '最小起订量',
    purchase_step       INT           NOT NULL COMMENT '采购递增步长',
    mixed_group_id      VARCHAR(80)   NULL     COMMENT '所属混批政策 ID（可空）',
    supports_ship       TINYINT       NOT NULL DEFAULT 1 COMMENT '支持物流发货',
    supports_pickup     TINYINT       NOT NULL DEFAULT 0 COMMENT '支持门店自提（代发严禁开启）',
    delivery_fee_cents  BIGINT        NOT NULL DEFAULT 0 COMMENT '基础运费（分）',
    description         VARCHAR(3000) NOT NULL COMMENT '商品规格说明',
    fulfillment_mode    VARCHAR(30)   NOT NULL DEFAULT 'COMPANY_WAREHOUSE' COMMENT '履约模式',
    supplier_id         VARCHAR(80)   NULL     COMMENT '代发供应商 ID',
    supplier_sku_code   VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '供应商货号',
    supplier_cost_cents BIGINT        NULL     COMMENT '内部采购结算成本（分）',
    created_at          DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at          DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_wholesale_merchant_spu (merchant_id, spu_id, id),
    KEY ix_wholesale_mixed_group (mixed_group_id, id),
    KEY ix_wholesale_supplier (supplier_id, id),
    CONSTRAINT fk_wholesale_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT fk_wholesale_mixed FOREIGN KEY (mixed_group_id) REFERENCES mixed_batch_policy (id),
    CONSTRAINT fk_wholesale_supplier FOREIGN KEY (supplier_id) REFERENCES supplier (id),
    CONSTRAINT ck_wholesale_moq CHECK (min_order_qty > 0 AND purchase_step > 0),
    CONSTRAINT ck_wholesale_fee CHECK (delivery_fee_cents >= 0),
    CONSTRAINT ck_wholesale_cost CHECK (supplier_cost_cents IS NULL OR supplier_cost_cents >= 0),
    CONSTRAINT ck_wholesale_dropship_pickup CHECK (fulfillment_mode <> 'SUPPLIER_DROPSHIP' OR supports_pickup = 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='批发供货政策表（对应聚合 WholesaleOffer）';

-- 15b. 批发阶梯价子表
CREATE TABLE wholesale_offer_tier (
    offer_id         VARCHAR(80) NOT NULL COMMENT '批发供货 ID',
    threshold        INT         NOT NULL COMMENT '起批数量门槛（首档固定为 1）',
    unit_price_cents BIGINT      NOT NULL COMMENT '阶梯单价（分）',
    PRIMARY KEY (offer_id, threshold),
    CONSTRAINT fk_wholesale_tier_offer FOREIGN KEY (offer_id) REFERENCES wholesale_offer (id) ON DELETE CASCADE,
    CONSTRAINT ck_wholesale_tier_vals CHECK (threshold > 0 AND unit_price_cents > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='批发阶梯价格明细表';

-- 15c. 批发公开图片子表
CREATE TABLE wholesale_offer_image (
    offer_id        VARCHAR(80)  NOT NULL COMMENT '批发供货 ID',
    seq_no          INT          NOT NULL COMMENT '图片顺序号',
    image_ref       VARCHAR(200) NOT NULL COMMENT '公开图片资源引用',
    PRIMARY KEY (offer_id, seq_no),
    CONSTRAINT fk_wholesale_image_offer FOREIGN KEY (offer_id) REFERENCES wholesale_offer (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='批发公开图片表';

-- 15d. 批发规格属性子表
CREATE TABLE wholesale_offer_spec (
    offer_id        VARCHAR(80) NOT NULL COMMENT '批发供货 ID',
    spec_key        VARCHAR(40) NOT NULL COMMENT '规格名称',
    spec_value      VARCHAR(80) NOT NULL COMMENT '规格值',
    PRIMARY KEY (offer_id, spec_key),
    CONSTRAINT fk_wholesale_spec_offer FOREIGN KEY (offer_id) REFERENCES wholesale_offer (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='批发 SKU 规格键值表';

-- 16. 库存预占单（StockReservation；彻底清除 legacy stocktakeCandidates）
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

-- 16b. 库存预占明细子表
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

-- 17b. 进货车商品行子表
CREATE TABLE cart_item (
    cart_id         VARCHAR(80) NOT NULL COMMENT '进货车 ID',
    listing_id      VARCHAR(80) NOT NULL COMMENT '挂牌 ID',
    merchant_id     VARCHAR(80) NOT NULL COMMENT '商家 ID',
    quantity        INT         NOT NULL COMMENT '采购数量',
    seen_version    BIGINT      NOT NULL DEFAULT 0 COMMENT '买家加车时看到的挂牌版本',
    selected        TINYINT     NOT NULL DEFAULT 1 COMMENT '是否勾选参与结算',
    updated_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (cart_id, listing_id),
    KEY ix_cart_item_merchant (cart_id, merchant_id, selected),
    CONSTRAINT fk_cart_item_cart FOREIGN KEY (cart_id) REFERENCES cart (id) ON DELETE CASCADE,
    CONSTRAINT ck_cart_item_qty CHECK (quantity > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='进货车明细表';

-- 18. 清仓议价报价单（Quotation；order_id 唯一约束保证一张报价最多消费转单一次）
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
    message_enc       TEXT          NOT NULL COMMENT '议价留言密文',
    state             VARCHAR(20)   NOT NULL COMMENT '状态（REQUESTED / ISSUED / ACCEPTED / CONSUMED / WITHDRAWN）',
    expires_at        DATETIME(3)   NULL     COMMENT '报价有效期（UTC）',
    order_id          VARCHAR(80)   NULL     COMMENT '转单后的订单 ID（数据库唯一防重消费）',
    created_at        DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at        DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_quotation_order_id (order_id),
    KEY ix_quotation_owner_state (owner_id, state, created_at DESC, id DESC),
    KEY ix_quotation_merchant_state (merchant_id, state, created_at DESC, id DESC),
    KEY ix_quotation_lot_state (lot_id, state),
    CONSTRAINT fk_quotation_owner FOREIGN KEY (owner_id) REFERENCES user_account (id),
    CONSTRAINT fk_quotation_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT fk_quotation_lot FOREIGN KEY (lot_id) REFERENCES clearance_lot (id),
    CONSTRAINT ck_quotation_qty_amount CHECK (quantity > 0 AND goods_total_cents >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='清仓议价报价单表（对应聚合 Quotation）';

-- 19. 结算预览快照（CheckoutQuote；consumed_order_id 唯一约束保证单次转单）
CREATE TABLE checkout_quote (
    id                     VARCHAR(80)   NOT NULL COMMENT '结算快照主键 ID',
    version                BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id               VARCHAR(80)   NOT NULL COMMENT '买家用户 ID',
    merchant_id            VARCHAR(80)   NOT NULL COMMENT '商家 ID',
    scene                  VARCHAR(20)   NOT NULL COMMENT '交易场景（CLEARANCE / WHOLESALE）',
    seller_type            VARCHAR(30)   NOT NULL DEFAULT '' COMMENT '卖家类型快照',
    goods_cents            BIGINT        NOT NULL COMMENT '商品小计金额（分）',
    freight_cents          BIGINT        NOT NULL COMMENT '运费金额（分）',
    total_cents            BIGINT        NOT NULL COMMENT '应付总金额（分）',
    delivery_method        VARCHAR(20)   NOT NULL COMMENT '交付方式（SHIP / PICKUP）',
    receiver_enc           VARCHAR(640)  NOT NULL COMMENT '收货人姓名密文',
    phone_enc              VARCHAR(384)  NOT NULL COMMENT '收货手机号密文',
    address_enc            TEXT          NOT NULL COMMENT '收货详细地址密文',
    pickup_point_id        VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '自提点 ID 快照',
    pickup_point_name      VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '自提点名称快照',
    pickup_point_phone_enc VARCHAR(384)  NULL     COMMENT '自提点电话密文快照',
    pickup_point_hours     VARCHAR(120)  NOT NULL DEFAULT '' COMMENT '自提点营业时间快照',
    payee_ref_enc          VARCHAR(1024) NOT NULL COMMENT '合法收款主体引用密文',
    expires_at             DATETIME(3)   NOT NULL COMMENT '预览有效期（UTC）',
    from_cart              TINYINT       NOT NULL DEFAULT 0 COMMENT '是否来源于进货车结算',
    consumed_order_id      VARCHAR(80)   NULL     COMMENT '转单生成的订单 ID（唯一防重转单）',
    created_at             DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_checkout_quote_order (consumed_order_id),
    KEY ix_checkout_quote_owner_created (owner_id, created_at DESC, id DESC),
    KEY ix_checkout_quote_expires (expires_at),
    CONSTRAINT fk_checkout_quote_owner FOREIGN KEY (owner_id) REFERENCES user_account (id),
    CONSTRAINT fk_checkout_quote_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT ck_checkout_quote_amounts CHECK (goods_cents >= 0 AND freight_cents >= 0 AND total_cents = goods_cents + freight_cents)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='结算预览快照主表（对应聚合 CheckoutQuote）';

-- 19b. 结算快照商品行与定价明细子表
CREATE TABLE checkout_quote_line (
    quote_id               VARCHAR(80)   NOT NULL COMMENT '结算快照 ID',
    line_id                VARCHAR(80)   NOT NULL COMMENT '行号 ID',
    listing_id             VARCHAR(80)   NOT NULL COMMENT '挂牌 ID',
    stock_id               VARCHAR(80)   NOT NULL COMMENT '库存项 ID',
    content_version        BIGINT        NOT NULL COMMENT '商品内容版本号快照',
    title                  VARCHAR(160)  NOT NULL COMMENT '商品标题快照',
    quantity               INT           NOT NULL COMMENT '采购数量',
    unit_price_cents       BIGINT        NOT NULL COMMENT '命中单价（分）',
    goods_cents            BIGINT        NOT NULL COMMENT '行商品金额（分）',
    price_basis            VARCHAR(120)  NOT NULL DEFAULT '' COMMENT '计价依据摘要',
    rule_code              VARCHAR(60)   NOT NULL DEFAULT '' COMMENT '命中的定价规则编码',
    min_order_qty          INT           NOT NULL DEFAULT 1 COMMENT '起订量快照',
    purchase_step          INT           NOT NULL DEFAULT 1 COMMENT '步长快照',
    matched_tier_threshold INT           NOT NULL DEFAULT 1 COMMENT '命中的阶梯门槛',
    mixed_group_id         VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '命中的混批政策 ID',
    waive_sku_minimum      TINYINT       NOT NULL DEFAULT 0 COMMENT '是否触发混批起订量豁免',
    pricing_explanation    VARCHAR(500)  NOT NULL DEFAULT '' COMMENT '定价规则解释文本',
    disclosure_snapshot    MEDIUMTEXT    NOT NULL COMMENT '成交披露不可变快照（脱敏 JSON）',
    quotation_id           VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '关联清仓议价单 ID',
    fulfillment_mode       VARCHAR(30)   NOT NULL DEFAULT 'COMPANY_WAREHOUSE' COMMENT '履约模式快照',
    supplier_id            VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '代发供应商 ID 快照',
    supplier_sku_code      VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '供应商货号快照',
    supplier_cost_cents    BIGINT        NULL     COMMENT '内部采购成本快照（分）',
    PRIMARY KEY (quote_id, line_id),
    CONSTRAINT fk_checkout_line_quote FOREIGN KEY (quote_id) REFERENCES checkout_quote (id) ON DELETE CASCADE,
    CONSTRAINT ck_checkout_line_vals CHECK (quantity > 0 AND unit_price_cents >= 0 AND goods_cents > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='结算预览快照商品行与定价明细表';

-- 19c. 结算快照版本绑定子表（下单复核防陈旧版本成交）
CREATE TABLE checkout_quote_bound_version (
    quote_id        VARCHAR(80)  NOT NULL COMMENT '结算快照 ID',
    bound_key       VARCHAR(160) NOT NULL COMMENT '绑定对象键（如 listing:<id> / offer:<id> / lot:<id>）',
    bound_version   BIGINT       NOT NULL COMMENT '预览时读取的版本号',
    PRIMARY KEY (quote_id, bound_key),
    CONSTRAINT fk_checkout_bv_quote FOREIGN KEY (quote_id) REFERENCES checkout_quote (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='结算快照绑定版本明细表';
