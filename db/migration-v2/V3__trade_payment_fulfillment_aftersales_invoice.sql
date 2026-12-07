-- ============================================================================
-- V3：交易订单、支付、水单、退款、代发派单、包裹、微信发货同步、售后与发票（MySQL 8.0 InnoDB）
-- 设计原则：
--   1. 全链路金额列均为 BIGINT（单位：分，*_cents；除领域可空的 supplier_cost_cents 与红冲待核验态 invoice_document.amount_cents 外均为 NOT NULL），严禁 FLOAT/DOUBLE/DECIMAL；
--   2. 业务状态、金额、租户 ID、order_id、时间戳全部明文建复合覆盖索引，根治 W6 100k 全表扫描；
--   3. 直接在 trade_order / payment_order / refund_order / fulfillment_dispatch 建看板与对账覆盖索引，
--      彻底退役旧 V7/V8 手工投影与 CONSISTENCY_WATERMARK_SQL；
--   4. 彻底剔除 legacyRestockSource / historical_* / tracksDocumentsFromCreation 等历史包袱。
-- ============================================================================

-- 20. 交易订单主表（TradeOrder）
CREATE TABLE trade_order (
    id                     VARCHAR(80)   NOT NULL COMMENT '订单主键 ID',
    version                BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id               VARCHAR(80)   NOT NULL COMMENT '买家用户 ID',
    merchant_id            VARCHAR(80)   NOT NULL COMMENT '卖家商家 ID',
    scene                  VARCHAR(20)   NOT NULL COMMENT '交易场景（CLEARANCE / WHOLESALE）',
    seller_type            VARCHAR(30)   NOT NULL DEFAULT '' COMMENT '卖家身份类型快照',
    source_quote_id        VARCHAR(80)   NULL     COMMENT '来源结算快照 ID（全局唯一防重复转单）',
    goods_cents            BIGINT        NOT NULL COMMENT '商品总额（分）',
    freight_cents          BIGINT        NOT NULL COMMENT '运费总额（分）',
    total_cents            BIGINT        NOT NULL COMMENT '订单总金额（分）',
    freight_held_cents     BIGINT        NOT NULL DEFAULT 0 COMMENT '退款在途冻结运费（分）',
    freight_paid_cents     BIGINT        NOT NULL DEFAULT 0 COMMENT '累计已退运费（分）',
    delivery_method        VARCHAR(20)   NOT NULL COMMENT '交付方式（SHIP / PICKUP）',
    receiver_enc           VARCHAR(640)  NOT NULL COMMENT '收货人姓名密文（不可变快照）',
    phone_enc              VARCHAR(384)  NOT NULL COMMENT '收货手机号密文（不可变快照）',
    phone_bidx             CHAR(64)      NOT NULL COMMENT '收货手机号盲索引（支持客服/商家精确检索）',
    address_enc            TEXT          NOT NULL COMMENT '收货详细地址密文（不可变快照）',
    pickup_point_id        VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '自提网点 ID 快照',
    pickup_point_name      VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '自提网点名称快照',
    pickup_point_phone_enc VARCHAR(384)  NULL     COMMENT '自提网点电话密文快照',
    pickup_point_hours     VARCHAR(120)  NOT NULL DEFAULT '' COMMENT '自提网点营业时间快照',
    payee_ref_enc          VARCHAR(1024) NOT NULL COMMENT '合法收款主体引用密文快照',
    state                  VARCHAR(30)   NOT NULL COMMENT '订单状态（PENDING_PAYMENT / CLOSING / ACTIVE / COMPLETED / CLOSED / CANCELLED / PAYMENT_EXCEPTION）',
    payment_state          VARCHAR(30)   NOT NULL COMMENT '支付状态（UNPAID / PAID / CAPTURED_EXCEPTION / REFUNDED_EXCEPTION）',
    paid_at                DATETIME(3)   NULL     COMMENT '付款确认时间（UTC，供 7 日看板索引直查）',
    created_at             DATETIME(3)   NOT NULL COMMENT '下单时间（UTC）',
    expires_at             DATETIME(3)   NOT NULL COMMENT '未付款关闭截止时间（UTC）',
    updated_at             DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_trade_order_source_quote (source_quote_id),
    KEY ix_trade_order_merchant_state_created (merchant_id, state, created_at DESC, id DESC),
    KEY ix_trade_order_owner_state_created (owner_id, state, created_at DESC, id DESC),
    KEY ix_trade_order_state_created (state, created_at DESC, id DESC),
    KEY ix_trade_order_merchant_state_paid (merchant_id, state, paid_at, total_cents),
    KEY ix_trade_order_state_paid (state, paid_at, total_cents),
    KEY ix_trade_order_state_expires (state, expires_at),
    KEY ix_trade_order_phone_bidx (phone_bidx),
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

-- 20b. 交易订单行子表（固化价格、成本、披露快照以及逐行履约/多池退款预算账本）
CREATE TABLE trade_order_line (
    order_id                VARCHAR(80)  NOT NULL COMMENT '订单 ID',
    line_id                 VARCHAR(80)  NOT NULL COMMENT '订单行 ID',
    listing_id              VARCHAR(80)  NOT NULL COMMENT '挂牌 ID',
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

-- 21. 支付单（PaymentOrder；含按 order_id 点查索引与 7 日看板覆盖索引）
CREATE TABLE payment_order (
    id                       VARCHAR(80)  NOT NULL COMMENT '支付单主键 ID',
    version                  BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id                 VARCHAR(80)  NOT NULL COMMENT '买家用户 ID',
    merchant_id              VARCHAR(80)  NOT NULL COMMENT '商家 ID',
    order_id                 VARCHAR(80)  NOT NULL COMMENT '关联交易订单 ID',
    channel                  VARCHAR(20)  NOT NULL COMMENT '支付渠道（WECHAT / BANK / TEST）',
    payee_ref_enc            VARCHAR(1024) NOT NULL COMMENT '合法收款主体引用密文',
    payee_ref_bidx           CHAR(64)      NOT NULL COMMENT '收款主体盲索引',
    amount_cents             BIGINT        NOT NULL COMMENT '支付金额（分，严格等于订单总额）',
    refunded_cents           BIGINT        NOT NULL DEFAULT 0 COMMENT '累计已成功退款金额（分）',
    state                    VARCHAR(20)   NOT NULL COMMENT '状态（PENDING / SUCCEEDED / CLOSED）',
    provider_trade_no        VARCHAR(160)  NULL     COMMENT '外部支付流水号',
    provider_claim_bidx      CHAR(64)      NULL     COMMENT '外部流水号全局防重盲索引（channel+payee+tradeNo 唯一）',
    wx_out_trade_no          VARCHAR(80)   NULL     COMMENT '微信外部商户单号（全局唯一）',
    paid_at                  DATETIME(3)   NULL     COMMENT '实际支付成功时间（UTC）',
    voucher_deadline_at      DATETIME(3)   NULL     COMMENT '对公水单提交截止时间（UTC）',
    verification_deadline_at DATETIME(3)   NULL     COMMENT '财务核验截止时间（UTC）',
    prepay_requested_at      DATETIME(3)   NULL     COMMENT '微信预下单请求时间（UTC，用于 120s 保护窗）',
    payer_open_id_enc        VARCHAR(1024) NULL     COMMENT '付款人微信 OpenID 密文',
    payer_open_id_bidx       CHAR(64)     NULL     COMMENT '付款人 OpenID 盲索引',
    created_at               DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at               DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_payment_provider_claim (provider_claim_bidx),
    UNIQUE KEY uk_payment_wx_out_trade_no (wx_out_trade_no),
    KEY ix_payment_order_order_id (order_id, created_at DESC, id DESC),
    KEY ix_payment_order_merchant_state_created (merchant_id, state, created_at DESC, id DESC),
    KEY ix_payment_order_owner_state_created (owner_id, state, created_at DESC, id DESC),
    KEY ix_payment_order_merchant_state_paid (merchant_id, state, paid_at, amount_cents, refunded_cents),
    KEY ix_payment_order_state_paid (state, paid_at, amount_cents, refunded_cents),
    CONSTRAINT fk_payment_order_trade FOREIGN KEY (order_id) REFERENCES trade_order (id),
    CONSTRAINT fk_payment_order_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT ck_payment_amounts CHECK (amount_cents > 0 AND refunded_cents >= 0 AND refunded_cents <= amount_cents)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='支付单表（对应聚合 PaymentOrder）';

-- 22. 对公转账水单（PaymentVoucher）
CREATE TABLE payment_voucher (
    id                 VARCHAR(80)   NOT NULL COMMENT '水单主键 ID',
    version            BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id           VARCHAR(80)   NOT NULL COMMENT '买家用户 ID',
    merchant_id        VARCHAR(80)   NOT NULL COMMENT '商家 ID',
    payment_id         VARCHAR(80)   NOT NULL COMMENT '关联支付单 ID',
    payer_note_enc      TEXT          NOT NULL COMMENT '付款附言/回单备注密文',
    state               VARCHAR(20)   NOT NULL COMMENT '状态（SUBMITTED / VERIFIED / REJECTED / CLOSED）',
    reviewed_by         VARCHAR(80)   NULL     COMMENT '复核财务操作人 ID（独立双人复核）',
    bank_reference_enc  VARCHAR(1024) NULL     COMMENT '银行流水参考号密文',
    bank_reference_bidx CHAR(64)     NULL     COMMENT '银行流水参考号盲索引',
    submitted_at       DATETIME(3)   NOT NULL COMMENT '提交时间（UTC）',
    updated_at         DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_payment_voucher_payment (payment_id, submitted_at DESC),
    KEY ix_payment_voucher_merchant_state (merchant_id, state, submitted_at DESC, id DESC),
    KEY ix_payment_voucher_bank_ref_bidx (bank_reference_bidx),
    CONSTRAINT fk_payment_voucher_payment FOREIGN KEY (payment_id) REFERENCES payment_order (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='对公转账水单表（对应聚合 PaymentVoucher）';

-- 22b. 水单凭证附件子表
CREATE TABLE payment_voucher_evidence (
    voucher_id      VARCHAR(80) NOT NULL COMMENT '水单 ID',
    seq_no          INT         NOT NULL COMMENT '附件顺序号',
    evidence_id     VARCHAR(80) NOT NULL COMMENT '凭证记录 ID',
    PRIMARY KEY (voucher_id, seq_no),
    CONSTRAINT fk_voucher_evidence_voucher FOREIGN KEY (voucher_id) REFERENCES payment_voucher (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='水单附件凭证关联表';

-- 23. 退款单（RefundOrder；含按 order_id 点查索引与 7 日看板覆盖索引）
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
    provider_claim_bidx  CHAR(64)     NULL     COMMENT '外部退款流水全局防重盲索引',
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
    UNIQUE KEY uk_refund_provider_claim (provider_claim_bidx),
    UNIQUE KEY uk_refund_wx_out_refund_no (wx_out_refund_no),
    KEY ix_refund_order_order_id (order_id, created_at DESC, id DESC),
    KEY ix_refund_order_payment_state (payment_id, state),
    KEY ix_refund_order_merchant_state_created (merchant_id, state, created_at DESC, id DESC),
    KEY ix_refund_order_owner_state_created (owner_id, state, created_at DESC, id DESC),
    KEY ix_refund_order_merchant_state_confirmed (merchant_id, state, confirmed_at, amount_cents),
    KEY ix_refund_order_state_confirmed (state, confirmed_at, amount_cents),
    CONSTRAINT fk_refund_order_trade FOREIGN KEY (order_id) REFERENCES trade_order (id),
    CONSTRAINT fk_refund_order_payment FOREIGN KEY (payment_id) REFERENCES payment_order (id),
    CONSTRAINT ck_refund_amount CHECK (amount_cents > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='退款单表（对应聚合 RefundOrder）';

-- 24. 供应商代发派单（FulfillmentDispatch；(order_id, supplier_id) 唯一约束落实 CONS-FUL-03）
CREATE TABLE fulfillment_dispatch (
    id              VARCHAR(80)   NOT NULL COMMENT '代发派单主键 ID',
    version         BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    merchant_id     VARCHAR(80)   NOT NULL COMMENT '商家 ID',
    order_id        VARCHAR(80)   NOT NULL COMMENT '关联交易订单 ID',
    supplier_id     VARCHAR(80)   NOT NULL COMMENT '代发供应商 ID',
    scene           VARCHAR(20)   NOT NULL COMMENT '交易场景',
    receiver_enc    VARCHAR(640)  NOT NULL COMMENT '收货人姓名密文',
    phone_enc       VARCHAR(384)  NOT NULL COMMENT '收货人手机号密文',
    address_enc     TEXT          NOT NULL COMMENT '收货人地址密文',
    state           VARCHAR(30)   NOT NULL COMMENT '状态（PENDING / PARTIALLY_SHIPPED / SHIPPED / CANCELLED）',
    created_at      DATETIME(3)   NOT NULL COMMENT '派单时间（UTC）',
    updated_at      DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_dispatch_order_supplier (order_id, supplier_id),
    KEY ix_dispatch_supplier_state_updated (supplier_id, state, updated_at DESC, id DESC),
    KEY ix_dispatch_merchant_supplier_created (merchant_id, supplier_id, state, created_at DESC, id DESC),
    KEY ix_dispatch_merchant_state_created (merchant_id, state, created_at DESC, id DESC),
    CONSTRAINT fk_dispatch_order FOREIGN KEY (order_id) REFERENCES trade_order (id),
    CONSTRAINT fk_dispatch_supplier FOREIGN KEY (supplier_id) REFERENCES supplier (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='供应商代发派单主表（对应聚合 FulfillmentDispatch）';

-- 24b. 代发派单商品明细子表
CREATE TABLE fulfillment_dispatch_line (
    dispatch_id         VARCHAR(80)  NOT NULL COMMENT '派单 ID',
    line_id             VARCHAR(80)  NOT NULL COMMENT '对应订单行 ID',
    listing_id          VARCHAR(80)  NOT NULL COMMENT '挂牌 ID',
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

-- 25. 物流/自提包裹（Shipment；通过 ix_shipment_supplier_state_updated 根治供应商全库扫包裹）
CREATE TABLE shipment (
    id                        VARCHAR(80)   NOT NULL COMMENT '包裹主键 ID',
    version                   BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id                  VARCHAR(80)   NOT NULL COMMENT '买家用户 ID',
    merchant_id               VARCHAR(80)   NOT NULL COMMENT '商家 ID',
    order_id                  VARCHAR(80)   NOT NULL COMMENT '关联交易订单 ID',
    method                    VARCHAR(20)   NOT NULL COMMENT '履约方式（SHIP / PICKUP）',
    carrier                   VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '承运商名称',
    tracking_no               VARCHAR(120)  NOT NULL DEFAULT '' COMMENT '快递单号',
    pickup_location_enc       TEXT          NULL     COMMENT '自提地点密文',
    pickup_expires_at         DATETIME(3)   NULL     COMMENT '自提码过期时间（UTC）',
    pickup_hash               VARCHAR(128)  NOT NULL DEFAULT '' COMMENT '自提核销码哈希',
    state                     VARCHAR(30)   NOT NULL COMMENT '状态（READY / SHIPPED / PARTIALLY_RECEIVED / RECEIVED / REFUNDED / CANCELLED）',
    fulfillment_mode          VARCHAR(30)   NOT NULL DEFAULT 'COMPANY_WAREHOUSE' COMMENT '履约主体类型',
    supplier_id               VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '代发供应商 ID（公司仓为空串）',
    dispatch_id               VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '关联代发派单 ID',
    tracking_source           VARCHAR(30)   NOT NULL DEFAULT 'OPS_MANUAL' COMMENT '单号来源（OPS_MANUAL / SUPPLIER_PORTAL / SUPPLIER_API / E_WAYBILL）',
    carrier_code              VARCHAR(40)   NOT NULL DEFAULT '' COMMENT '标准承运商编码',
    external_shipment_no      VARCHAR(100)  NOT NULL DEFAULT '' COMMENT '外部面单/供应商发货单号',
    tracking_correction_count INT           NOT NULL DEFAULT 0 COMMENT '单号改错次数（0 或 1）',
    previous_carrier          VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '改错前承运商',
    previous_tracking_no      VARCHAR(120)  NOT NULL DEFAULT '' COMMENT '改错前快递单号',
    created_at                DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at                DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_shipment_order_id (order_id, created_at DESC, id DESC),
    KEY ix_shipment_supplier_state_updated (supplier_id, state, updated_at DESC, id DESC),
    KEY ix_shipment_merchant_supplier_order (merchant_id, supplier_id, order_id),
    KEY ix_shipment_merchant_state_created (merchant_id, state, created_at DESC, id DESC),
    KEY ix_shipment_owner_state_created (owner_id, state, created_at DESC, id DESC),
    KEY ix_shipment_dispatch_id (dispatch_id),
    CONSTRAINT fk_shipment_order FOREIGN KEY (order_id) REFERENCES trade_order (id),
    CONSTRAINT ck_shipment_correction CHECK (tracking_correction_count >= 0 AND tracking_correction_count <= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='物流与自提包裹主表（对应聚合 Shipment）';

-- 25b. 包裹商品明细子表（落实 CONS-FUL-02 包裹级收货与在途退款守恒）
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

-- 26. 微信小程序发货信息同步状态（WechatShippingSync；按 shipment_id 唯一幂等）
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
    express_company           VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '微信标准快递公司编码（无法映射时回退承运商名称）',
    tracking_no               VARCHAR(120)  NOT NULL DEFAULT '' COMMENT '快递单号',
    state                     VARCHAR(40)   NOT NULL COMMENT '状态（PENDING / SYNCED / SKIPPED_NON_WECHAT / SKIPPED_NOT_CONFIGURED / FAILED / DEAD）',
    attempts                  INT           NOT NULL DEFAULT 0 COMMENT '已尝试上传次数',
    last_error                VARCHAR(500)  NOT NULL DEFAULT '' COMMENT '最近错误或锁占位标记',
    provider_trace_id         VARCHAR(120)  NOT NULL DEFAULT '' COMMENT '微信响应追踪号',
    next_attempt_at           DATETIME(3)   NOT NULL COMMENT '下次可执行时间（UTC）',
    synced_at                 DATETIME(3)   NULL     COMMENT '同步成功时间（UTC）',
    updated_at                DATETIME(3)   NOT NULL COMMENT '更新时间（UTC）',
    payer_open_id_enc         VARCHAR(1024) NULL     COMMENT '付款人 OpenID 密文',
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

-- 27. 售后工单主表（AfterSalesCase；彻底剔除 legacyRestockSource 与历史人工归属包袱）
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
    CONSTRAINT fk_after_sales_order FOREIGN KEY (order_id) REFERENCES trade_order (id),
    CONSTRAINT ck_after_sales_amounts CHECK (freight_cents >= 0 AND total_refund_cents > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='售后工单主表（对应聚合 AfterSalesCase）';

-- 27b. 售后商品行与多池来源绑定子表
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

-- 27c. 售后凭证附件子表
CREATE TABLE after_sales_evidence (
    case_id         VARCHAR(80) NOT NULL COMMENT '售后单 ID',
    seq_no          INT         NOT NULL COMMENT '附件顺序号',
    evidence_id     VARCHAR(80) NOT NULL COMMENT '凭证 ID',
    PRIMARY KEY (case_id, seq_no),
    CONSTRAINT fk_after_sales_ev_case FOREIGN KEY (case_id) REFERENCES after_sales_case (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='售后凭证附件关联表';

-- 27d. 售后时间线子表
CREATE TABLE after_sales_timeline (
    id              BIGINT        NOT NULL AUTO_INCREMENT COMMENT '自增时间线主键',
    case_id         VARCHAR(80)   NOT NULL COMMENT '售后单 ID',
    seq_no          INT           NOT NULL COMMENT '单内顺序号',
    occurred_at     DATETIME(3)   NOT NULL COMMENT '发生时间（UTC）',
    actor_id        VARCHAR(80)   NOT NULL COMMENT '操作人 ID',
    actor_role      VARCHAR(30)   NOT NULL COMMENT '操作人角色',
    action          VARCHAR(60)   NOT NULL COMMENT '动作编码',
    target_state    VARCHAR(40)   NOT NULL COMMENT '迁移目标状态',
    note            VARCHAR(1000) NOT NULL DEFAULT '' COMMENT '备注说明',
    PRIMARY KEY (id),
    UNIQUE KEY uk_after_sales_timeline_seq (case_id, seq_no),
    CONSTRAINT fk_after_sales_tl_case FOREIGN KEY (case_id) REFERENCES after_sales_case (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='售后流转时间线表';

-- 28. 买家发票抬头档案（InvoiceProfile；税号、银行账号、注册地址与电话全字段加密 + 盲索引）
CREATE TABLE invoice_profile (
    id                   VARCHAR(80)   NOT NULL COMMENT '抬头主键 ID',
    version              BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id             VARCHAR(80)   NOT NULL COMMENT '归属买家用户 ID',
    invoice_type         VARCHAR(20)   NOT NULL COMMENT '发票类型（NORMAL / SPECIAL）',
    buyer_kind           VARCHAR(20)   NOT NULL COMMENT '抬头类型（ENTERPRISE / PERSONAL）',
    title_enc            VARCHAR(1024) NOT NULL COMMENT '发票抬头名称密文',
    tax_id_enc           VARCHAR(384)  NULL     COMMENT '纳税人识别号密文',
    tax_id_bidx          CHAR(64)      NULL     COMMENT '税号归一化盲索引',
    email_enc            VARCHAR(1024) NULL     COMMENT '收票邮箱密文',
    bank_name_enc        VARCHAR(1024) NULL     COMMENT '开户银行密文',
    bank_account_enc     VARCHAR(512)  NULL     COMMENT '银行账号密文',
    bank_account_bidx    CHAR(64)      NULL     COMMENT '银行账号归一化盲索引',
    register_address_enc TEXT          NULL     COMMENT '企业注册地址密文',
    register_phone_enc   VARCHAR(384)  NULL     COMMENT '企业注册电话密文',
    state                VARCHAR(20)   NOT NULL DEFAULT 'ACTIVE' COMMENT '状态（ACTIVE / DELETED）',
    updated_at           DATETIME(3)   NOT NULL COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_invoice_profile_owner_state (owner_id, state, updated_at DESC, id DESC),
    KEY ix_invoice_profile_tax_bidx (tax_id_bidx),
    CONSTRAINT fk_invoice_profile_owner FOREIGN KEY (owner_id) REFERENCES user_account (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='买家发票抬头档案表（对应聚合 InvoiceProfile）';

-- 29. 自营订单开票申请（InvoiceRequest；彻底移除 tracksDocumentsFromCreation，消除万次旧发票扫描）
CREATE TABLE invoice_request (
    id                    VARCHAR(80)   NOT NULL COMMENT '开票申请主键 ID',
    version               BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id              VARCHAR(80)   NOT NULL COMMENT '买家用户 ID',
    merchant_id           VARCHAR(80)   NOT NULL COMMENT '自营商家 ID',
    order_id              VARCHAR(80)   NOT NULL COMMENT '关联交易订单 ID（一单唯一）',
    amount_cents          BIGINT        NOT NULL COMMENT '发票金额（分）',
    invoice_type          VARCHAR(20)   NOT NULL COMMENT '发票类型快照',
    buyer_kind            VARCHAR(20)   NOT NULL COMMENT '抬头类型快照',
    title_enc             VARCHAR(1024) NOT NULL COMMENT '发票抬头密文快照',
    tax_id_enc            VARCHAR(384)  NULL     COMMENT '税号密文快照',
    tax_id_bidx           CHAR(64)      NULL     COMMENT '税号盲索引',
    email_enc             VARCHAR(1024) NULL     COMMENT '邮箱密文快照',
    bank_name_enc         VARCHAR(1024) NULL     COMMENT '开户行密文快照',
    bank_account_enc      VARCHAR(512)  NULL     COMMENT '银行账号密文快照',
    register_address_enc  TEXT          NULL     COMMENT '注册地址密文快照',
    register_phone_enc    VARCHAR(384)  NULL     COMMENT '注册电话密文快照',
    state                 VARCHAR(40)   NOT NULL COMMENT '状态（REQUESTED / ISSUED / REJECTED / RED_FLUSH_REQUIRED / RED_FLUSH_PENDING_VERIFICATION / RED_FLUSHED）',
    invoice_no            VARCHAR(80)   NULL     COMMENT '当前蓝票号码（全局唯一）',
    evidence_id           VARCHAR(80)   NULL     COMMENT '当前蓝票电子文件凭证 ID（全局唯一）',
    issued_by             VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '开票财务操作人 ID',
    issued_at             DATETIME(3)   NULL     COMMENT '开票时间（UTC）',
    reject_reason         VARCHAR(500)  NOT NULL DEFAULT '' COMMENT '驳回理由',
    red_flush_reason      VARCHAR(500)  NOT NULL DEFAULT '' COMMENT '要求红冲原因',
    red_flush_invoice_no  VARCHAR(80)   NULL     COMMENT '红冲发票号码（全局唯一）',
    red_flush_evidence_id VARCHAR(80)   NULL     COMMENT '红冲文件凭证 ID（全局唯一）',
    red_flushed_by        VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '红冲财务操作人 ID',
    red_flushed_at        DATETIME(3)   NULL     COMMENT '红冲时间（UTC）',
    created_at            DATETIME(3)   NOT NULL COMMENT '申请时间（UTC）',
    updated_at            DATETIME(3)   NOT NULL COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_invoice_request_order (order_id),
    UNIQUE KEY uk_invoice_request_blue_no (invoice_no),
    UNIQUE KEY uk_invoice_request_blue_ev (evidence_id),
    UNIQUE KEY uk_invoice_request_red_no (red_flush_invoice_no),
    UNIQUE KEY uk_invoice_request_red_ev (red_flush_evidence_id),
    KEY ix_invoice_request_merchant_state (merchant_id, state, created_at DESC, id DESC),
    KEY ix_invoice_request_owner_state (owner_id, state, created_at DESC, id DESC),
    CONSTRAINT fk_invoice_request_order FOREIGN KEY (order_id) REFERENCES trade_order (id),
    CONSTRAINT ck_invoice_amount CHECK (amount_cents > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='自营开票申请主表（对应聚合 InvoiceRequest）';

-- 29b. 税务蓝/红票归档文档子表（票号、凭证 ID 与文件 SHA-256 数据库级全局唯一）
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
