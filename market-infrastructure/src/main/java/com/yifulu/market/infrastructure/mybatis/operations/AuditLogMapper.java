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

    /** 按商家 ID 倒序查询审计日志首页（命中 ix_audit_log_merchant_time）。 */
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
            WHERE merchant_id = #{merchantId}
            ORDER BY occurred_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AuditLogRow> selectByMerchantFirstPage(
            @Param("merchantId") String merchantId,
            @Param("limit") int limit);

    /** 按商家 ID 执行审计日志复合游标下一页查询（命中 ix_audit_log_merchant_time）。 */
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
            WHERE merchant_id = #{merchantId}
              AND occurred_at <= #{cursorOccurredAt}
              AND (occurred_at < #{cursorOccurredAt} OR id < #{cursorId})
            ORDER BY occurred_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AuditLogRow> selectByMerchantNextPage(
            @Param("merchantId") String merchantId,
            @Param("cursorOccurredAt") LocalDateTime cursorOccurredAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 按目标资源类型与资源 ID 倒序查询审计轨迹（命中 ix_audit_log_target_time）。 */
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
            WHERE target_type = #{targetType}
              AND target_id = #{targetId}
            ORDER BY occurred_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AuditLogRow> selectByTarget(
            @Param("targetType") String targetType,
            @Param("targetId") String targetId,
            @Param("limit") int limit);

    /**
     * 按全局时间+主键游标倒序分页查询审计日志（显式 {@code FORCE INDEX (ix_audit_log_time)}，
     * 确保首页哨兵游标与翻页游标在任意表规模下均稳定走 {@code range} 倒序早停扫描，杜绝退化为全表/全索引扫描）。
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

    /** 追加写入不可变审计日志。 */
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
