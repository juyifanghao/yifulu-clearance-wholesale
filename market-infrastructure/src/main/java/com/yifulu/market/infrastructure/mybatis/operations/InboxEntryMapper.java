package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/** 异步通知收件箱表（{@code inbox_entry}）原生受控 MyBatis Mapper。 */
public interface InboxEntryMapper {

    /** 按主键点查收件箱条目（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   event_type,
                   target_id,
                   occurred_at
            FROM inbox_entry
            WHERE id = #{id}
            """)
    InboxEntryRow selectById(@Param("id") String id);

    /** 按接收用户 ID 倒序查询首页（命中 ix_inbox_entry_owner_time）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   event_type,
                   target_id,
                   occurred_at
            FROM inbox_entry
            WHERE owner_id = #{ownerId}
            ORDER BY occurred_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InboxEntryRow> selectByOwnerFirstPage(
            @Param("ownerId") String ownerId,
            @Param("limit") int limit);

    /** 按接收用户 ID 执行复合游标下一页查询（命中 ix_inbox_entry_owner_time）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   event_type,
                   target_id,
                   occurred_at
            FROM inbox_entry
            WHERE owner_id = #{ownerId}
              AND occurred_at <= #{cursorOccurredAt}
              AND (occurred_at < #{cursorOccurredAt} OR id < #{cursorId})
            ORDER BY occurred_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InboxEntryRow> selectByOwnerNextPage(
            @Param("ownerId") String ownerId,
            @Param("cursorOccurredAt") LocalDateTime cursorOccurredAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 按商家 ID 倒序查询首页（命中 ix_inbox_entry_merchant_time）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   event_type,
                   target_id,
                   occurred_at
            FROM inbox_entry
            WHERE merchant_id = #{merchantId}
            ORDER BY occurred_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InboxEntryRow> selectByMerchantFirstPage(
            @Param("merchantId") String merchantId,
            @Param("limit") int limit);

    /** 按商家 ID 执行复合游标下一页查询（命中 ix_inbox_entry_merchant_time）。 */
    @Select("""
            SELECT id,
                   version,
                   owner_id,
                   merchant_id,
                   event_type,
                   target_id,
                   occurred_at
            FROM inbox_entry
            WHERE merchant_id = #{merchantId}
              AND occurred_at <= #{cursorOccurredAt}
              AND (occurred_at < #{cursorOccurredAt} OR id < #{cursorId})
            ORDER BY occurred_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<InboxEntryRow> selectByMerchantNextPage(
            @Param("merchantId") String merchantId,
            @Param("cursorOccurredAt") LocalDateTime cursorOccurredAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 写入异步通知收件箱条目。 */
    @Insert("""
            INSERT INTO inbox_entry (
                id,
                version,
                owner_id,
                merchant_id,
                event_type,
                target_id,
                occurred_at
            ) VALUES (
                #{id},
                #{version},
                #{ownerId},
                #{merchantId},
                #{eventType},
                #{targetId},
                #{occurredAt}
            )
            """)
    int insertInboxEntry(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("eventType") String eventType,
            @Param("targetId") String targetId,
            @Param("occurredAt") LocalDateTime occurredAt);
}
