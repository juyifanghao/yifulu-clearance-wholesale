package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/** 业务与安全审计日志表（{@code audit_log}）原生受控 MyBatis Mapper。 */
public interface AuditLogMapper {

    /** 按主键点查审计日志（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   command,
                   target_type,
                   target_id,
                   request_key,
                   occurred_at
            FROM audit_log
            WHERE id = #{id}
            """)
    AuditLogRow selectById(@Param("id") String id);

    /**
     * 按全局时间+主键游标倒序分页查询审计日志（显式 {@code FORCE INDEX (ix_audit_log_time)}，
     * 确保首页哨兵游标与翻页游标稳定走 {@code range} 倒序早停扫描，杜绝全表/全索引扫描与 filesort）。
     */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   command,
                   target_type,
                   target_id,
                   request_key,
                   occurred_at
            FROM audit_log FORCE INDEX (ix_audit_log_time)
            WHERE occurred_at <= #{cursorOccurredAt}
              AND (occurred_at < #{cursorOccurredAt} OR id < #{cursorId})
            ORDER BY occurred_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AuditLogRow> selectAllKeyset(
            @Param("cursorOccurredAt") LocalDateTime cursorOccurredAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 追加写入不可变审计日志（零版本校验、零行锁）。 */
    @Insert("""
            INSERT INTO audit_log (
                id,
                version,
                owner_id,
                merchant_id,
                command,
                target_type,
                target_id,
                request_key,
                occurred_at
            ) VALUES (
                #{id},
                #{version},
                #{ownerId},
                #{merchantId},
                #{command},
                #{targetType},
                #{targetId},
                #{requestKey},
                #{occurredAt}
            )
            """)
    int insertAuditLog(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("command") String command,
            @Param("targetType") String targetType,
            @Param("targetId") String targetId,
            @Param("requestKey") String requestKey,
            @Param("occurredAt") LocalDateTime occurredAt);
}
