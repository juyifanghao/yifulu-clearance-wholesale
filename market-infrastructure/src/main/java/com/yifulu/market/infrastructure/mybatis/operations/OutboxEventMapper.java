package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 事务性可靠事件发件箱表（{@code outbox_event}）原生受控 MyBatis Mapper。 */
public interface OutboxEventMapper {

    /** 按主键点查发件箱事件（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   event_type,
                   aggregate_type,
                   aggregate_id,
                   aggregate_version,
                   actor_id,
                   occurred_at,
                   payload_json,
                   state,
                   attempts,
                   next_attempt_at
            FROM outbox_event
            WHERE id = #{id}
            """)
    OutboxEventRow selectById(@Param("id") String id);

    /** 按主键加排他行锁查询发件箱事件（仅允许在活跃写事务中调用，命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   event_type,
                   aggregate_type,
                   aggregate_id,
                   aggregate_version,
                   actor_id,
                   occurred_at,
                   payload_json,
                   state,
                   attempts,
                   next_attempt_at
            FROM outbox_event
            WHERE id = #{id}
            FOR UPDATE
            """)
    OutboxEventRow selectByIdForUpdate(@Param("id") String id);

    /** 按源聚合类型与聚合 ID 升序查询发件箱事件（命中 ix_outbox_event_aggregate）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   event_type,
                   aggregate_type,
                   aggregate_id,
                   aggregate_version,
                   actor_id,
                   occurred_at,
                   payload_json,
                   state,
                   attempts,
                   next_attempt_at
            FROM outbox_event
            WHERE aggregate_type = #{aggregateType}
              AND aggregate_id = #{aggregateId}
            ORDER BY aggregate_version ASC, id ASC
            """)
    List<OutboxEventRow> selectByAggregate(
            @Param("aggregateType") String aggregateType,
            @Param("aggregateId") String aggregateId);

    /** 按状态与到期时间顺序拉取待投递事件（命中 ix_outbox_event_poll）。 */
    @Select("""
            SELECT id,
                   version,
                   merchant_id,
                   event_type,
                   aggregate_type,
                   aggregate_id,
                   aggregate_version,
                   actor_id,
                   occurred_at,
                   payload_json,
                   state,
                   attempts,
                   next_attempt_at
            FROM outbox_event
            WHERE state = 'NEW'
              AND next_attempt_at <= #{now}
            ORDER BY next_attempt_at ASC, id ASC
            LIMIT #{limit}
            """)
    List<OutboxEventRow> selectDueForDispatch(
            @Param("now") LocalDateTime now,
            @Param("limit") int limit);

    /** 写入新发件箱事件。 */
    @Insert("""
            INSERT INTO outbox_event (
                id,
                version,
                merchant_id,
                event_type,
                aggregate_type,
                aggregate_id,
                aggregate_version,
                actor_id,
                occurred_at,
                payload_json,
                state,
                attempts,
                next_attempt_at
            ) VALUES (
                #{id},
                #{version},
                #{merchantId},
                #{eventType},
                #{aggregateType},
                #{aggregateId},
                #{aggregateVersion},
                #{actorId},
                #{occurredAt},
                #{payloadJson},
                #{state},
                #{attempts},
                #{nextAttemptAt}
            )
            """)
    int insertOutboxEvent(
            @Param("id") String id,
            @Param("version") long version,
            @Param("merchantId") String merchantId,
            @Param("eventType") String eventType,
            @Param("aggregateType") String aggregateType,
            @Param("aggregateId") String aggregateId,
            @Param("aggregateVersion") long aggregateVersion,
            @Param("actorId") String actorId,
            @Param("occurredAt") LocalDateTime occurredAt,
            @Param("payloadJson") String payloadJson,
            @Param("state") String state,
            @Param("attempts") int attempts,
            @Param("nextAttemptAt") LocalDateTime nextAttemptAt);

    /** 基于显式预期版本号执行发件箱事件乐观锁更新（兼容 useAffectedRows=true，命中 PRIMARY）。 */
    @Update("""
            UPDATE outbox_event
            SET version = version + 1,
                state = #{state},
                attempts = #{attempts},
                next_attempt_at = #{nextAttemptAt}
            WHERE id = #{id}
              AND id COLLATE utf8mb4_bin = #{id}
              AND version = #{expectedVersion}
            """)
    int updateOptimistic(
            @Param("id") String id,
            @Param("state") String state,
            @Param("attempts") int attempts,
            @Param("nextAttemptAt") LocalDateTime nextAttemptAt,
            @Param("expectedVersion") long expectedVersion);
}
