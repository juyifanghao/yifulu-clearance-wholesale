package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 写命令幂等回执表（{@code command_receipt}）原生受控 MyBatis Mapper。 */
public interface CommandReceiptMapper {

    /** 按主键点查幂等回执（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   command,
                   fingerprint,
                   result_type,
                   result_json,
                   created_at
            FROM command_receipt
            WHERE id = #{id}
            """)
    CommandReceiptRow selectById(@Param("id") String id);

    /** 按主键与操作人 ID 隔离点查幂等回执（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   command,
                   fingerprint,
                   result_type,
                   result_json,
                   created_at
            FROM command_receipt
            WHERE id = #{id}
              AND owner_id = #{ownerId}
            """)
    CommandReceiptRow selectByIdAndOwnerId(@Param("id") String id, @Param("ownerId") String ownerId);

    /** 按操作人 ID 倒序查询回执首页（命中 ix_command_receipt_owner_created）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   command,
                   fingerprint,
                   result_type,
                   result_json,
                   created_at
            FROM command_receipt
            WHERE owner_id = #{ownerId}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<CommandReceiptRow> selectByOwnerFirstPage(
            @Param("ownerId") String ownerId,
            @Param("limit") int limit);

    /** 按操作人 ID 执行回执复合游标下一页查询（命中 ix_command_receipt_owner_created）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   command,
                   fingerprint,
                   result_type,
                   result_json,
                   created_at
            FROM command_receipt
            WHERE owner_id = #{ownerId}
              AND created_at <= #{cursorCreatedAt}
              AND (created_at < #{cursorCreatedAt} OR id < #{cursorId})
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<CommandReceiptRow> selectByOwnerNextPage(
            @Param("ownerId") String ownerId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 写入新幂等回执（利用 PRIMARY 主键唯一约束实现并发防重占位）。 */
    @Insert("""
            INSERT INTO command_receipt (
                id,
                version,
                owner_id,
                command,
                fingerprint,
                result_type,
                result_json,
                created_at
            ) VALUES (
                #{id},
                #{version},
                #{ownerId},
                #{command},
                #{fingerprint},
                #{resultType},
                #{resultJson},
                #{createdAt}
            )
            """)
    int insertReceipt(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("command") String command,
            @Param("fingerprint") String fingerprint,
            @Param("resultType") String resultType,
            @Param("resultJson") String resultJson,
            @Param("createdAt") LocalDateTime createdAt);

    /** 基于显式预期版本号与操作人校验执行乐观锁更新（兼容 useAffectedRows=true，命中 PRIMARY）。 */
    @Update("""
            UPDATE command_receipt
            SET version = version + 1,
                result_type = #{resultType},
                result_json = #{resultJson}
            WHERE id = #{id}
              AND id COLLATE utf8mb4_bin = #{id}
              AND owner_id COLLATE utf8mb4_bin = #{ownerId}
              AND version = #{expectedVersion}
            """)
    int updateOptimistic(
            @Param("id") String id,
            @Param("ownerId") String ownerId,
            @Param("resultType") String resultType,
            @Param("resultJson") String resultJson,
            @Param("expectedVersion") long expectedVersion);

    /** 按创建时间上限分批清理过期回执（命中 ix_command_receipt_created）。 */
    @Delete("""
            DELETE FROM command_receipt
            WHERE created_at < #{cutoff}
            ORDER BY created_at ASC, id ASC
            LIMIT #{limit}
            """)
    int deleteCreatedBefore(@Param("cutoff") LocalDateTime cutoff, @Param("limit") int limit);
}
