package com.yifulu.market.domain.operations.adapter.repository;

import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * 业务与安全审计日志（{@link AuditEntry}）关系型仓储端口。
 *
 * <p>纯领域契约，零 Spring/MyBatis/SQL 依赖；审计日志严格仅追加不可变。
 */
public interface AuditLogRelationalRepository {

    /** 按审计主键查询审计记录（命中 PRIMARY）。 */
    Optional<AuditEntry> findById(String auditId);

    /** 按商家 ID 执行审计日志复合游标分页查询（命中 {@code ix_audit_log_merchant_time}）。 */
    OperationsKeysetPage<AuditEntry> listByMerchantKeyset(
            String merchantId, Instant cursorOccurredAt, String cursorId, int limit);

    /** 按目标资源类型与资源 ID 倒序查询审计轨迹（命中 {@code ix_audit_log_target_time}）。 */
    List<AuditEntry> listByTarget(String targetType, String targetId, int limit);

    /** 按全局时间倒序执行审计日志复合游标分页查询（命中 {@code ix_audit_log_time}）。 */
    OperationsKeysetPage<AuditEntry> listAllKeyset(
            Instant cursorOccurredAt, String cursorId, int limit);

    /** 追加写入不可变审计日志（仅支持初始版本 0）。 */
    void insert(AuditEntry entry);
}
