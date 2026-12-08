-- ============================================================================
-- V4：预约看货、凭证元数据、审核快照、对账报告、幂等回执、Outbox/Inbox、审计日志、调度租约与唯一占位（MySQL 8.0 InnoDB）
-- 设计原则：
--   1. 将高频运维表（command_receipt / outbox_event / inbox_entry / audit_log / scheduler_lease）彻底独立建表；
--   2. 敏感回执结果、审核快照、对账备注密文落列，元数据明文建索引；
--   3. 保留通用 unique_claim(claim_namespace, claim_key) 作为跨聚合业务唯一占位兜底表。
-- ============================================================================

-- 30. 清仓现场看货预约单（Appointment）
CREATE TABLE appointment (
    id              VARCHAR(80)   NOT NULL COMMENT '预约单主键 ID',
    version         BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id        VARCHAR(80)   NOT NULL COMMENT '买家用户 ID',
    merchant_id     VARCHAR(80)   NOT NULL COMMENT '商家 ID',
    lot_id          VARCHAR(80)   NOT NULL COMMENT '关联清仓批次 ID',
    requested_at    DATETIME(3)   NOT NULL COMMENT '预约看货时间（UTC）',
    message_enc     TEXT          NOT NULL COMMENT '买家预约留言密文',
    state           VARCHAR(20)   NOT NULL COMMENT '状态（REQUESTED / ACCEPTED / DECLINED / CANCELLED）',
    reply_enc       TEXT          NULL     COMMENT '商家回复内容密文',
    updated_at      DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_appointment_merchant_state (merchant_id, state, requested_at DESC, id DESC),
    KEY ix_appointment_owner_state (owner_id, state, requested_at DESC, id DESC),
    CONSTRAINT fk_appointment_owner FOREIGN KEY (owner_id) REFERENCES user_account (id),
    CONSTRAINT fk_appointment_merchant FOREIGN KEY (merchant_id) REFERENCES merchant (id),
    CONSTRAINT fk_appointment_lot FOREIGN KEY (lot_id) REFERENCES clearance_lot (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='清仓现场看货预约表（对应聚合 Appointment）';

-- 31. 受控业务凭证元数据（Evidence；二进制文件存于私有 OSS/本地 Blob）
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

-- 32. 不可变审核快照记录（ReviewRecord）
CREATE TABLE review_record (
    id              VARCHAR(80)   NOT NULL COMMENT '审核记录主键 ID',
    version         BIGINT        NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id        VARCHAR(80)   NOT NULL COMMENT '审核操作人 ID',
    merchant_id     VARCHAR(80)   NOT NULL DEFAULT '' COMMENT '关联商家 ID',
    target_type     VARCHAR(40)   NOT NULL COMMENT '审核目标类型（MERCHANT / LISTING 等）',
    target_id       VARCHAR(80)   NOT NULL COMMENT '审核目标 ID',
    target_version  BIGINT        NOT NULL COMMENT '审核时目标版本号',
    decision        VARCHAR(30)   NOT NULL COMMENT '审核决定（APPROVED / REJECTED 等）',
    reason          VARCHAR(1000) NOT NULL DEFAULT '' COMMENT '审核理由',
    snapshot_enc    MEDIUMTEXT    NOT NULL COMMENT '审核时目标不可变快照密文',
    reviewed_at     DATETIME(3)   NOT NULL COMMENT '审核时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_review_record_target (target_type, target_id, reviewed_at DESC, id DESC),
    KEY ix_review_record_merchant (merchant_id, reviewed_at DESC, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='不可变审核快照记录表（对应聚合 ReviewRecord）';

-- 33. 资金流水窗口对账报告（Reconciliation）
CREATE TABLE reconciliation (
    id                VARCHAR(80)  NOT NULL COMMENT '对账报告主键 ID',
    version           BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id          VARCHAR(80)  NOT NULL COMMENT '发起对账操作人 ID',
    merchant_id       VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '关联商家 ID（平台级为空串）',
    created_at        DATETIME(3)  NOT NULL COMMENT '对账执行时间（UTC）',
    source_reference  VARCHAR(200) NOT NULL COMMENT '外部账单来源引用',
    compared_rows     INT          NOT NULL DEFAULT 0 COMMENT '总核对行数',
    period_start      DATETIME(3)  NULL     COMMENT '账单窗口起始时间（UTC）',
    period_end        DATETIME(3)  NULL     COMMENT '账单窗口截止时间（UTC）',
    channel           VARCHAR(20)  NULL     COMMENT '支付通道',
    payee_ref_enc     VARCHAR(1024) NULL     COMMENT '收款主体引用密文',
    payee_ref_bidx    CHAR(64)      NULL     COMMENT '收款主体盲索引',
    compared_payments INT           NOT NULL DEFAULT 0 COMMENT '核对支付笔数',
    compared_refunds  INT           NOT NULL DEFAULT 0 COMMENT '核对退款笔数',
    status            VARCHAR(30)   NOT NULL COMMENT '对账状态（MATCHED / MISMATCH_DETECTED）',
    PRIMARY KEY (id),
    KEY ix_reconciliation_status_created (status, created_at DESC, id DESC),
    KEY ix_reconciliation_merchant_created (merchant_id, created_at DESC, id DESC),
    CONSTRAINT ck_reconciliation_counts CHECK (compared_rows >= 0 AND compared_payments >= 0 AND compared_refunds >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='资金流水对账报告主表（对应聚合 Reconciliation）';

-- 33b. 对账差异明细子表
CREATE TABLE reconciliation_mismatch (
    id                BIGINT        NOT NULL AUTO_INCREMENT COMMENT '自增差异行主键',
    reconciliation_id VARCHAR(80)   NOT NULL COMMENT '所属对账报告 ID',
    seq_no            INT           NOT NULL COMMENT '报告内序号',
    detail_enc        TEXT          NOT NULL COMMENT '差异明细密文',
    PRIMARY KEY (id),
    UNIQUE KEY uk_reconciliation_mismatch_seq (reconciliation_id, seq_no),
    CONSTRAINT fk_recon_mismatch_report FOREIGN KEY (reconciliation_id) REFERENCES reconciliation (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='资金对账差异明细表';

-- 34. 写命令幂等回执表（CommandReceipt；独立表，结果载荷字段级加密）
CREATE TABLE command_receipt (
    id              VARCHAR(160) NOT NULL COMMENT '幂等回执键（owner+command+idempotencyKey 派生）',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    owner_id        VARCHAR(80)  NOT NULL COMMENT '命令调用人 ID',
    command         VARCHAR(80)  NOT NULL COMMENT '命令名称',
    fingerprint     CHAR(64)     NOT NULL COMMENT '规范化请求体 SHA-256 指纹',
    result_type     VARCHAR(160) NOT NULL COMMENT '返回 DTO/聚合类型标识',
    result_enc      MEDIUMTEXT   NOT NULL COMMENT '回执结果 JSON 密文（AES-256-GCM + AAD）',
    created_at      DATETIME(3)  NOT NULL COMMENT '回执写入时间（UTC，供保留期清理）',
    PRIMARY KEY (id),
    KEY ix_command_receipt_owner_created (owner_id, created_at DESC),
    KEY ix_command_receipt_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='写命令幂等回执表（对应聚合 CommandReceipt）';

-- 35. 事务性可靠事件发件箱（OutboxEvent；不含 PII 敏感明文）
CREATE TABLE outbox_event (
    id                VARCHAR(80)  NOT NULL COMMENT '事件主键 ID',
    version           BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    merchant_id       VARCHAR(80)  NOT NULL DEFAULT '' COMMENT '关联商家 ID',
    event_type        VARCHAR(80)  NOT NULL COMMENT '事件类型编码',
    aggregate_type    VARCHAR(60)  NOT NULL COMMENT '源聚合类型',
    aggregate_id      VARCHAR(80)  NOT NULL COMMENT '源聚合 ID',
    aggregate_version BIGINT       NOT NULL COMMENT '源聚合版本号',
    actor_id          VARCHAR(80)  NOT NULL COMMENT '触发操作人 ID',
    occurred_at       DATETIME(3)  NOT NULL COMMENT '事件产生时间（UTC）',
    payload_json      JSON         NOT NULL COMMENT '非敏感结构化事件载荷',
    state             VARCHAR(20)  NOT NULL COMMENT '投递状态（NEW / SENT / DEAD）',
    attempts          INT          NOT NULL DEFAULT 0 COMMENT '失败重试次数',
    next_attempt_at   DATETIME(3)  NOT NULL COMMENT '下次投递时间（UTC）',
    updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '更新时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_outbox_event_poll (state, next_attempt_at, id),
    KEY ix_outbox_event_aggregate (aggregate_type, aggregate_id, aggregate_version),
    CONSTRAINT ck_outbox_attempts CHECK (attempts >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='事务性发件箱表（对应聚合 OutboxEvent）';

-- 36. 异步通知收件箱（InboxEntry）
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='异步通知收件箱表（对应聚合 InboxEntry）';

-- 37. 业务与安全审计日志（AuditEntry；不含凭证/地址/令牌明文）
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

-- 38. 分布式调度租约表（SchedulerLease；协调多实例后台任务与外呼互斥）
CREATE TABLE scheduler_lease (
    id              VARCHAR(100) NOT NULL COMMENT '租约名称主键',
    version         BIGINT       NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
    holder_id       VARCHAR(120) NOT NULL COMMENT '当前持有实例令牌',
    leased_until    DATETIME(3)  NOT NULL COMMENT '租约到期时间（UTC）',
    updated_at      DATETIME(3)  NOT NULL COMMENT '最近续约/释放时间（UTC）',
    PRIMARY KEY (id),
    KEY ix_scheduler_lease_until (leased_until)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='分布式调度租约表（对应聚合 SchedulerLease）';

-- 39. 通用跨聚合业务唯一占位兜底表（UniqueClaim；配合各业务表唯一索引共同保障全局防重）
CREATE TABLE unique_claim (
    claim_namespace VARCHAR(64)  NOT NULL COMMENT '命名空间（如 physicalAsset / merchantPayee / taxInvoiceNo 等）',
    claim_key       VARCHAR(160) NOT NULL COMMENT '命名空间内唯一业务键或哈希',
    owner_id        VARCHAR(120) NOT NULL COMMENT '占位归属对象 ID',
    created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '占位时间（UTC）',
    PRIMARY KEY (claim_namespace, claim_key),
    KEY ix_unique_claim_owner (claim_namespace, owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='跨聚合通用唯一占位防重表';
