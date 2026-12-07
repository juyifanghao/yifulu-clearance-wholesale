-- ============================================================================
-- V1：身份认证、RBAC 权限与商家/店铺/自提点/供应商关系表基线（MySQL 8.0 InnoDB）
-- 设计原则：
--   1. 彻底取消 aggregate_snapshot 全量加密 JSON Blob 与所有 legacy_*/historical_* 兼容列；
--   2. 敏感 PII/凭据字段采用应用层 AES-256-GCM + AAD 加密列（*_enc），精确检索配 64 位 HMAC 盲索引列（*_bidx）；
--   3. 租户作用域、状态、时间戳一律明文落列并建立覆盖索引，根治 /api/me 与自提点全表扫描瓶颈；
--   4. 全部可变聚合根表配备乐观锁 version 列。
-- ============================================================================

-- 1. 用户账号（UserAccount；彻底移除历史 platformRoles 兼容字段，授权唯一来源于 role_binding）
CREATE TABLE user_account (
    id              VARCHAR(80)  NOT NULL COMMENT '用户主键 ID',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    login_enc       VARCHAR(768)  NOT NULL COMMENT '登录名密文（AES-256-GCM + AAD）',
    login_bidx      CHAR(64)      NOT NULL COMMENT '登录名归一化 HMAC-SHA256 盲索引（全局唯一）',
    password_hash   VARCHAR(255)  NOT NULL DEFAULT '' COMMENT 'PBKDF2 密码哈希（已注销账号置空）',
    open_id_enc     VARCHAR(1024) NULL     COMMENT '微信 OpenID 密文（未绑定为 NULL）',
    open_id_bidx    CHAR(64)     NULL     COMMENT '微信 OpenID HMAC-SHA256 盲索引（绑定时全局唯一）',
    enabled         TINYINT      NOT NULL DEFAULT 1 COMMENT '账号启用标记（1=ACTIVE，0=DISABLED）',
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_user_account_login_bidx (login_bidx),
    UNIQUE KEY uk_user_account_open_id_bidx (open_id_bidx),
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

-- 3. 角色定义（RoleDefinition）
CREATE TABLE role_definition (
    id              VARCHAR(80)  NOT NULL COMMENT '角色主键 ID',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    scope_type      VARCHAR(20)  NOT NULL COMMENT '作用域类型（PLATFORM / MERCHANT）',
    scope_id        VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '作用域 ID（PLATFORM 为空串，MERCHANT 为商家 ID）',
    code            VARCHAR(80)  NOT NULL COMMENT '角色编码（大写规范码）',
    name            VARCHAR(120) NOT NULL COMMENT '角色显示名称',
    enabled         TINYINT      NOT NULL DEFAULT 1 COMMENT '是否启用（1=ACTIVE，0=DISABLED）',
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_role_definition_scope_code (scope_type, scope_id, code),
    KEY ix_role_definition_scope_enabled (scope_type, scope_id, enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='角色定义表（对应聚合 RoleDefinition）';

-- 3b. 角色权限明细子表（替代 RoleDefinition.permissions 集合 JSON）
CREATE TABLE role_definition_permission (
    role_id         VARCHAR(80)  NOT NULL COMMENT '角色 ID',
    permission_code VARCHAR(80)  NOT NULL COMMENT '受控权限码（来自 PermissionCatalog）',
    PRIMARY KEY (role_id, permission_code),
    CONSTRAINT fk_role_perm_role FOREIGN KEY (role_id) REFERENCES role_definition (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='角色权限关联明细表';

-- 4. 角色绑定（RoleBinding；通过 ix_role_binding_user_enabled_scope 消除 /api/me 全表扫描）
CREATE TABLE role_binding (
    id              VARCHAR(80)  NOT NULL COMMENT '绑定主键 ID',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    user_id         VARCHAR(80)  NOT NULL COMMENT '被授权用户 ID',
    scope_type      VARCHAR(20)  NOT NULL COMMENT '作用域类型（PLATFORM / MERCHANT）',
    scope_id        VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '作用域 ID（商家 ID 或空串）',
    role_id         VARCHAR(80)  NOT NULL COMMENT '绑定的角色 ID',
    enabled         TINYINT      NOT NULL DEFAULT 1 COMMENT '是否生效（1=ACTIVE，0=DISABLED）',
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_role_binding_user_scope_role (user_id, scope_type, scope_id, role_id),
    KEY ix_role_binding_user_enabled_scope (user_id, enabled, scope_type, scope_id, role_id),
    KEY ix_role_binding_scope_enabled (scope_type, scope_id, enabled, role_id),
    CONSTRAINT fk_role_binding_user FOREIGN KEY (user_id) REFERENCES user_account (id),
    CONSTRAINT fk_role_binding_role FOREIGN KEY (role_id) REFERENCES role_definition (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='用户角色绑定表（对应聚合 RoleBinding）';

-- 5. 权限修订号（PermissionRevision；支撑会话/缓存按作用域失效）
CREATE TABLE permission_revision (
    id              VARCHAR(100) NOT NULL COMMENT '修订键（PLATFORM 或 MERCHANT:<merchantId>）',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    scope_type      VARCHAR(20)  NOT NULL COMMENT '作用域类型（PLATFORM / MERCHANT）',
    scope_id        VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '作用域 ID',
    revision        BIGINT       NOT NULL DEFAULT 1 COMMENT '单调递增权限修订号（>= 1）',
    updated_at      DATETIME(3)  NOT NULL COMMENT '最近变更时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_permission_revision_scope (scope_type, scope_id),
    CONSTRAINT ck_permission_revision_positive CHECK (revision >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='权限作用域修订号表（对应聚合 PermissionRevision）';

-- 6. 经营主体商家（Merchant；彻底移除历史 members 映射与冗余 selfOperated 标记）
CREATE TABLE merchant (
    id                    VARCHAR(80)  NOT NULL COMMENT '商家主键 ID',
    version               BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id              VARCHAR(80)  NOT NULL COMMENT '店主用户 ID',
    legal_name_enc        VARCHAR(1024) NOT NULL COMMENT '主体法定名称密文',
    qualification_ref_enc VARCHAR(1024) NOT NULL COMMENT '资质凭证引用密文',
    state                 VARCHAR(30)   NOT NULL COMMENT '状态（APPLIED / ACTIVE / REJECTED / SUSPENDED）',
    reason                VARCHAR(500)  NOT NULL DEFAULT '' COMMENT '审核或状态变更说明',
    payee_ref_enc         VARCHAR(1024) NULL     COMMENT '合法收款主体引用密文（未审核通过为 NULL）',
    payee_ref_bidx        CHAR(64)     NULL     COMMENT '收款主体归一化盲索引（配合 unique_claim 保障在营独占）',
    seller_type           VARCHAR(30)  NOT NULL DEFAULT 'MERCHANT' COMMENT '卖家身份类型（SELF_OPERATED / FACTORY / MERCHANT）',
    created_at            DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at            DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_merchant_owner_state (owner_id, state, id),
    KEY ix_merchant_state_updated (state, updated_at DESC, id DESC),
    KEY ix_merchant_payee_bidx (payee_ref_bidx),
    CONSTRAINT fk_merchant_owner FOREIGN KEY (owner_id) REFERENCES user_account (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='经营主体商家表（对应聚合 Merchant）';

-- 6b. 商家经营类目许可子表
CREATE TABLE merchant_category (
    merchant_id     VARCHAR(80)  NOT NULL COMMENT '商家 ID',
    category_code   VARCHAR(40)  NOT NULL COMMENT '允许经营的商品类目编码',
    PRIMARY KEY (merchant_id, category_code),
    KEY ix_merchant_category_code (category_code, merchant_id),
    CONSTRAINT fk_merchant_category_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='商家经营类目关联表';

-- 7. 商家公开店铺资料（Storefront；与 merchant 一对一）
CREATE TABLE storefront (
    merchant_id        VARCHAR(80)   NOT NULL COMMENT '商家 ID（同时作为主键）',
    version            BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id           VARCHAR(80)   NOT NULL COMMENT '店主用户 ID',
    shop_name          VARCHAR(120)  NOT NULL COMMENT '公开店铺名称',
    logo_ref           VARCHAR(120)  NOT NULL DEFAULT '' COMMENT '店铺 Logo 资源引用',
    intro              VARCHAR(1000) NOT NULL DEFAULT '' COMMENT '店铺简介',
    service_phone_enc  VARCHAR(384)  NULL     COMMENT '客服联系电话密文',
    pickup_address_enc TEXT          NULL     COMMENT '默认自提地址密文',
    updated_at         DATETIME(3)   NOT NULL COMMENT '更新时间（UTC）',
    PRIMARY KEY (merchant_id),
    CONSTRAINT fk_storefront_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT fk_storefront_owner FOREIGN KEY (owner_id) REFERENCES user_account (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='商家公开店铺展示表（对应聚合 Storefront）';

-- 8. 卖家自提网点（PickupPoint；按 (merchant_id, enabled, id) 分页读取，根治 9 万自提点全拉）
CREATE TABLE pickup_point (
    id                VARCHAR(80)   NOT NULL COMMENT '自提点主键 ID',
    version           BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    merchant_id       VARCHAR(80)   NOT NULL COMMENT '归属商家 ID',
    name              VARCHAR(80)   NOT NULL COMMENT '自提点名称',
    address_enc       TEXT          NOT NULL COMMENT '详细地址密文',
    contact_phone_enc VARCHAR(384)  NOT NULL COMMENT '联系电话密文',
    business_hours    VARCHAR(120)  NOT NULL DEFAULT '' COMMENT '营业时间说明',
    enabled           TINYINT       NOT NULL DEFAULT 1 COMMENT '是否启用（1=ACTIVE，0=DISABLED）',
    updated_at        DATETIME(3)   NOT NULL COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_pickup_point_merchant_enabled (merchant_id, enabled, id),
    CONSTRAINT fk_pickup_point_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='卖家自提网点表（对应聚合 PickupPoint）';

-- 9. 供应商档案（Supplier）
CREATE TABLE supplier (
    id               VARCHAR(80)   NOT NULL COMMENT '供应商主键 ID',
    version          BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    merchant_id      VARCHAR(80)   NOT NULL COMMENT '所属商家 ID',
    name             VARCHAR(120)  NOT NULL COMMENT '供应商名称',
    contact_name_enc  VARCHAR(640)  NULL     COMMENT '联系人姓名密文',
    contact_phone_enc VARCHAR(384)  NULL     COMMENT '联系人电话密文',
    state             VARCHAR(30)   NOT NULL DEFAULT 'ACTIVE' COMMENT '状态（ACTIVE / DISABLED）',
    api_key_hash_enc  VARCHAR(1024) NULL     COMMENT '供应商 API 密钥哈希密文',
    api_key_hash_bidx CHAR(64)      NULL     COMMENT '供应商 API 密钥哈希盲索引（精确反查且全局唯一）',
    api_key_prefix    VARCHAR(40)   NOT NULL DEFAULT '' COMMENT 'API 密钥展示前缀',
    note_enc          TEXT          NULL     COMMENT '内部协作备注密文',
    created_at       DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间（UTC）',
    updated_at       DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    UNIQUE KEY uk_supplier_api_key_bidx (api_key_hash_bidx),
    KEY ix_supplier_merchant_state (merchant_id, state, id),
    CONSTRAINT fk_supplier_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='代发供应商档案表（对应聚合 Supplier）';

-- 9b. 供应商成员子表（通过 ix_supplier_member_user 让 /api/me O(1) 反查用户归属供应商）
CREATE TABLE supplier_member (
    supplier_id     VARCHAR(80)  NOT NULL COMMENT '供应商 ID',
    user_id         VARCHAR(80)  NOT NULL COMMENT '成员用户 ID',
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '绑定时间（UTC）',
    PRIMARY KEY (supplier_id, user_id),
    KEY ix_supplier_member_user (user_id, supplier_id),
    CONSTRAINT fk_supplier_member_supplier FOREIGN KEY (supplier_id) REFERENCES supplier (id) ON DELETE CASCADE,
    CONSTRAINT fk_supplier_member_user FOREIGN KEY (user_id) REFERENCES user_account (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='供应商成员关系表';
