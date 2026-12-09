package com.yifulu.market.domain.operations.adapter.repository;

import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import java.time.Instant;
import java.util.Optional;

/**
 * 业务与安全审计日志（{@link AuditEntry}）强类型持久化端口（纯 JDK 零框架依赖）。
 *
 * <p>审计日志严格不可变仅追加、零版本校验、零行锁；实现层通过 Spring 托管事务连接与业务写原子提交/回滚。
 */
public interface AuditLogStore {

    /** 追加写入不可变审计日志。 */
    void append(AuditEntry entry);

    /** 按审计主键点查审计日志（命中 PRIMARY，严格大小写核验）。 */
    Optional<AuditEntry> findById(String auditId);

    /** 按全局时间+主键倒序执行复合游标分页查询（命中 {@code ix_audit_log_time}）。 */
    OperationsKeysetPage<AuditEntry> listKeyset(Instant cursorOccurredAt, String cursorId, int limit);
}
