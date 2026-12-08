package com.yifulu.market.domain.operations.adapter.repository;

import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * 事务性可靠事件发件箱（{@link OutboxEvent}）关系型仓储端口。
 *
 * <p>纯领域契约，零 Spring/MyBatis/SQL 依赖；实现层负责 {@code payload_json} 结构化编解码、
 * 活跃写事务内的 {@code FOR UPDATE} 守卫以及按到期时间顺序的索引化拉取。
 */
public interface OutboxEventRelationalRepository {

    /** 按事件主键查询发件箱记录（命中 PRIMARY）。 */
    Optional<OutboxEvent> findById(String eventId);

    /**
     * 按事件主键加排他行锁查询（{@code SELECT ... FOR UPDATE}，命中 PRIMARY）。
     *
     * <p>调用方必须处于活跃写事务中，否则实现层立即抛出 {@link IllegalStateException}（fail-fast）。
     */
    Optional<OutboxEvent> findByIdForUpdate(String eventId);

    /** 按源聚合类型与聚合 ID 升序查询关联事件（命中 {@code ix_outbox_event_aggregate}）。 */
    List<OutboxEvent> listByAggregate(String aggregateType, String aggregateId);

    /**
     * 查询当前到期可投递的待发事件（{@code state = 'NEW' AND next_attempt_at <= now}，
     * 按 {@code next_attempt_at ASC, id ASC} 排序，命中 {@code ix_outbox_event_poll}）。
     */
    List<OutboxEvent> listDueForDispatch(Instant now, int limit);

    /** 写入新发件箱事件（仅支持初始版本 0）。 */
    void insert(OutboxEvent event);

    /** 基于显式预期版本号执行乐观锁更新（投递成功转 {@code SENT} 或退避重试/死信流转）。 */
    void updateWithOptimisticLock(OutboxEvent event, long expectedVersion);
}
