package com.yifulu.market.infrastructure.mybatis.operations;

import com.yifulu.market.domain.operations.adapter.repository.OutboxEventRelationalRepository;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 事务性可靠事件发件箱（{@link OutboxEvent}）原生受控 MyBatis 关系型仓储适配器（零 Spring 依赖）。
 *
 * <p>核心防线：
 * <ul>
 *   <li>{@link #findByIdForUpdate(String)} 强制校验当前线程已开启活跃写事务，否则 fail-fast 抛 {@link IllegalStateException}；</li>
 *   <li>{@link #listDueForDispatch(Instant, int)} 精确命中复合索引 {@code ix_outbox_event_poll(state, next_attempt_at, id)}；</li>
 *   <li>{@code payload_json} 使用零第三方依赖的 {@link RecordJsonCodec} 执行规范 JSON 编解码；</li>
 *   <li>乐观锁更新通过 {@code version = version + 1} 完全兼容 {@code useAffectedRows=true}。</li>
 * </ul>
 */
public final class MyBatisOutboxEventRelationalRepository implements OutboxEventRelationalRepository {
    private static final RecordJsonCodec JSON_CODEC = new RecordJsonCodec();

    private final SqlSessionFactory sessionFactory;

    public MyBatisOutboxEventRelationalRepository(SqlSessionFactory sessionFactory) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
    }

    @Override
    public Optional<OutboxEvent> findById(String eventId) {
        if (eventId == null || eventId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = eventId.strip();
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            OutboxEventRow row = session.getMapper(OutboxEventMapper.class).selectById(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<OutboxEvent> findByIdForUpdate(String eventId) {
        SqlSession activeSession = OperationsWriteTx.requireActiveWriteSession(sessionFactory);
        if (eventId == null || eventId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = eventId.strip();
        OutboxEventRow row = activeSession.getMapper(OutboxEventMapper.class).selectByIdForUpdate(normalizedId);
        if (row == null || !normalizedId.equals(row.id())) {
            return Optional.empty();
        }
        return Optional.of(toDomain(row));
    }

    @Override
    public List<OutboxEvent> listByAggregate(String aggregateType, String aggregateId) {
        String normalizedType = OperationsSqlErrors.requireNonBlank(aggregateType, "aggregateType");
        String normalizedAggId = OperationsSqlErrors.requireNonBlank(aggregateId, "aggregateId");
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            List<OutboxEventRow> rows = session.getMapper(OutboxEventMapper.class)
                    .selectByAggregate(normalizedType, normalizedAggId);
            return rows.stream().map(MyBatisOutboxEventRelationalRepository::toDomain).toList();
        });
    }

    @Override
    public List<OutboxEvent> listDueForDispatch(Instant now, int limit) {
        Objects.requireNonNull(now, "now");
        int maxRows = OperationsSqlErrors.requirePageLimit(limit);
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            List<OutboxEventRow> rows = session.getMapper(OutboxEventMapper.class)
                    .selectDueForDispatch(OperationsSqlErrors.toUtcDateTime(now), maxRows);
            return rows.stream().map(MyBatisOutboxEventRelationalRepository::toDomain).toList();
        });
    }

    @Override
    public void insert(OutboxEvent event) {
        Objects.requireNonNull(event, "event");
        OperationsSqlErrors.requireInitialVersion(event.version());
        String id = OperationsSqlErrors.requireNonBlank(event.id(), "id");
        String eventType = OperationsSqlErrors.requireNonBlank(event.eventType(), "eventType");
        String aggregateType = OperationsSqlErrors.requireNonBlank(event.aggregateType(), "aggregateType");
        String aggregateId = OperationsSqlErrors.requireNonBlank(event.aggregateId(), "aggregateId");
        String actorId = OperationsSqlErrors.requireNonBlank(event.actorId(), "actorId");
        if (event.attempts() < 0) {
            throw new IllegalArgumentException("attempts 不能为负数");
        }
        String payloadJson = JSON_CODEC.encode(event.payload());
        try {
            OperationsWriteTx.inWriteUnit(sessionFactory, session -> {
                session.getMapper(OutboxEventMapper.class).insertOutboxEvent(
                        id,
                        event.version(),
                        OperationsSqlErrors.normalizeOptionalId(event.merchantId()),
                        eventType,
                        aggregateType,
                        aggregateId,
                        event.aggregateVersion(),
                        actorId,
                        OperationsSqlErrors.toUtcDateTime(event.occurredAt()),
                        payloadJson,
                        event.state(),
                        event.attempts(),
                        OperationsSqlErrors.toUtcDateTime(event.nextAttemptAt()));
                return null;
            });
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(
                    ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, List.of());
        }
    }

    @Override
    public void updateWithOptimisticLock(OutboxEvent event, long expectedVersion) {
        Objects.requireNonNull(event, "event");
        OperationsSqlErrors.requireNextVersion(event.version(), expectedVersion);
        String id = OperationsSqlErrors.requireNonBlank(event.id(), "id");
        if (event.attempts() < 0) {
            throw new IllegalArgumentException("attempts 不能为负数");
        }
        try {
            OperationsWriteTx.inWriteUnit(sessionFactory, session -> {
                int updated = session.getMapper(OutboxEventMapper.class).updateOptimistic(
                        id,
                        event.state(),
                        event.attempts(),
                        OperationsSqlErrors.toUtcDateTime(event.nextAttemptAt()),
                        expectedVersion);
                BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                return null;
            });
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, List.of());
        }
    }

    private static OutboxEvent toDomain(OutboxEventRow row) {
        return new OutboxEvent(
                row.id(),
                row.version(),
                row.merchantId(),
                row.eventType(),
                row.aggregateType(),
                row.aggregateId(),
                row.aggregateVersion(),
                row.actorId(),
                OperationsSqlErrors.fromUtcDateTime(row.occurredAt()),
                decodePayload(row.payloadJson()),
                row.state(),
                row.attempts(),
                OperationsSqlErrors.fromUtcDateTime(row.nextAttemptAt()));
    }

    private static Map<String, String> decodePayload(String rawJson) {
        Object parsed = JSON_CODEC.parse(Objects.requireNonNull(rawJson, "payloadJson"));
        if (!(parsed instanceof Map<?, ?> rawMap)) {
            throw new IllegalStateException("outbox_event.payload_json 必须是 JSON 对象");
        }
        var payload = new LinkedHashMap<String, String>(rawMap.size());
        for (Map.Entry<?, ?> entry : rawMap.entrySet()) {
            if (!(entry.getKey() instanceof String key) || !(entry.getValue() instanceof String value)) {
                throw new IllegalStateException("outbox_event.payload_json 仅允许字符串键值映射");
            }
            payload.put(key, value);
        }
        return Collections.unmodifiableMap(payload);
    }
}
