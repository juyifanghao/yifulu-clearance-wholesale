package com.yifulu.market.infrastructure.mybatis.engine;

import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisSessionRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisAuditLogRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisCommandReceiptRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisEvidenceRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisInboxEntryRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisOutboxEventRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisReconciliationRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisReviewRecordRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisSchedulerLeaseRelationalRepository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Collection;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.apache.ibatis.session.SqlSession;

/**
 * 运维、审计与基础设施记录持久化适配器。
 *
 * <p>将基础运行态与审计/消息记录（{@code Session}、{@code Evidence}、{@code ReviewRecord}、{@code Reconciliation}、
 * {@code CommandReceipt}、{@code OutboxEvent}、{@code InboxEntry}、{@code AuditEntry}、{@code SchedulerLease}）
 * 与核心商业聚合清晰隔离，避免基础设施技术记录污染核心交易/商品仓储路径。
 */
final class OperationsInfrastructureAdapter implements SubdomainAggregateAdapter {
    static final Set<Class<? extends Aggregate>> SUPPORTED_TYPES = Set.of(
            Session.class,
            Evidence.class,
            ReviewRecord.class,
            Reconciliation.class,
            CommandReceipt.class,
            OutboxEvent.class,
            InboxEntry.class,
            AuditEntry.class,
            SchedulerLease.class);

    private final MyBatisSessionRelationalRepository sessions;
    private final MyBatisEvidenceRelationalRepository evidences;
    private final MyBatisReviewRecordRelationalRepository reviewRecords;
    private final MyBatisReconciliationRelationalRepository reconciliations;
    private final MyBatisCommandReceiptRelationalRepository commandReceipts;
    private final MyBatisOutboxEventRelationalRepository outboxEvents;
    private final MyBatisInboxEntryRelationalRepository inboxEntries;
    private final MyBatisAuditLogRelationalRepository auditLogs;
    private final MyBatisSchedulerLeaseRelationalRepository schedulerLeases;
    private final RelationalBatchHydrator batchHydrator;

    OperationsInfrastructureAdapter(
            TransactionBoundSqlSessionFactory boundFactory,
            FieldCryptoSupport cryptoSupport,
            Clock clock,
            RelationalBatchHydrator batchHydrator) {
        Objects.requireNonNull(boundFactory, "boundFactory");
        Objects.requireNonNull(cryptoSupport, "cryptoSupport");
        Objects.requireNonNull(clock, "clock");
        this.batchHydrator = Objects.requireNonNull(batchHydrator, "batchHydrator");
        this.sessions = new MyBatisSessionRelationalRepository(boundFactory, clock);
        this.evidences = new MyBatisEvidenceRelationalRepository(boundFactory);
        this.reviewRecords = new MyBatisReviewRecordRelationalRepository(boundFactory, cryptoSupport);
        this.reconciliations = new MyBatisReconciliationRelationalRepository(boundFactory, cryptoSupport);
        this.commandReceipts = new MyBatisCommandReceiptRelationalRepository(boundFactory, cryptoSupport);
        this.outboxEvents = new MyBatisOutboxEventRelationalRepository(boundFactory);
        this.inboxEntries = new MyBatisInboxEntryRelationalRepository(boundFactory);
        this.auditLogs = new MyBatisAuditLogRelationalRepository(boundFactory);
        this.schedulerLeases = new MyBatisSchedulerLeaseRelationalRepository(boundFactory);
    }

    @Override
    public Set<Class<? extends Aggregate>> supportedTypes() {
        return SUPPORTED_TYPES;
    }

    @Override
    @SuppressWarnings("unchecked")
    public <T extends Aggregate> Optional<T> find(SqlSession session, Class<T> type, String id) {
        requireSupported(type);
        if (id == null || id.isBlank()) {
            return Optional.empty();
        }
        Optional<? extends Aggregate> found = switch (RelationalAggregateTable.of(type)) {
            case SESSION -> sessions.findById(id);
            case EVIDENCE -> evidences.findById(id);
            case REVIEW_RECORD -> reviewRecords.findById(id);
            case RECONCILIATION -> reconciliations.findById(id);
            case COMMAND_RECEIPT -> commandReceipts.findById(id);
            case OUTBOX_EVENT -> outboxEvents.findById(id);
            case INBOX_ENTRY -> inboxEntries.findById(id);
            case AUDIT_ENTRY -> auditLogs.findById(id);
            case SCHEDULER_LEASE -> schedulerLeases.findById(id);
            default -> throw new IllegalArgumentException(
                    "Unsupported operations/infrastructure aggregate: " + type.getName());
        };
        return (Optional<T>) found;
    }

    @Override
    @SuppressWarnings("unchecked")
    public <T extends Aggregate> Optional<T> findForUpdate(SqlSession session, Class<T> type, String id) {
        requireSupported(type);
        if (id == null || id.isBlank()) {
            return Optional.empty();
        }
        if (RelationalAggregateTable.of(type) == RelationalAggregateTable.OUTBOX_EVENT) {
            return (Optional<T>) outboxEvents.findByIdForUpdate(id);
        }
        return SubdomainAggregateAdapter.super.findForUpdate(session, type, id);
    }

    @Override
    public <T extends Aggregate> Map<String, T> findAllByIds(
            SqlSession session, Class<T> type, Collection<String> ids) {
        requireSupported(type);
        return batchHydrator.findAllByIds(session, type, ids, this::find);
    }

    @Override
    public void save(SqlSession session, Aggregate aggregate, long expectedVersion) {
        requireSupported(aggregate.getClass());
        boolean isInsert = expectedVersion == -1L;
        switch (RelationalAggregateTable.of(aggregate.getClass())) {
            case SESSION -> {
                Session userSession = (Session) aggregate;
                if (isInsert) {
                    sessions.insert(userSession);
                } else {
                    sessions.updateWithOptimisticLock(userSession, expectedVersion);
                }
            }
            case EVIDENCE -> {
                BusinessException.require(isInsert, CommonErrorCode.VERSION_CONFLICT);
                evidences.insert((Evidence) aggregate);
            }
            case REVIEW_RECORD -> {
                BusinessException.require(isInsert, CommonErrorCode.VERSION_CONFLICT);
                reviewRecords.insert((ReviewRecord) aggregate);
            }
            case RECONCILIATION -> {
                BusinessException.require(isInsert, CommonErrorCode.VERSION_CONFLICT);
                reconciliations.insert((Reconciliation) aggregate);
            }
            case COMMAND_RECEIPT -> {
                CommandReceipt receipt = (CommandReceipt) aggregate;
                if (isInsert) {
                    boolean inserted = commandReceipts.insertIfAbsent(receipt);
                    BusinessException.require(inserted, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT);
                } else {
                    commandReceipts.updateWithOptimisticLock(receipt, expectedVersion);
                }
            }
            case OUTBOX_EVENT -> {
                OutboxEvent event = (OutboxEvent) aggregate;
                if (isInsert) {
                    outboxEvents.insert(event);
                } else {
                    outboxEvents.updateWithOptimisticLock(event, expectedVersion);
                }
            }
            case INBOX_ENTRY -> {
                BusinessException.require(isInsert, CommonErrorCode.VERSION_CONFLICT);
                inboxEntries.insert((InboxEntry) aggregate);
            }
            case AUDIT_ENTRY -> {
                BusinessException.require(isInsert, CommonErrorCode.VERSION_CONFLICT);
                auditLogs.insert((AuditEntry) aggregate);
            }
            case SCHEDULER_LEASE -> saveSchedulerLease(session, (SchedulerLease) aggregate, expectedVersion);
            default -> throw new IllegalArgumentException(
                    "Unsupported operations/infrastructure aggregate: " + aggregate.getClass().getName());
        }
    }

    private void saveSchedulerLease(SqlSession session, SchedulerLease lease, long expectedVersion) {
        RelationalEngineWriteMapper mapper = session.getMapper(RelationalEngineWriteMapper.class);
        LocalDateTime leasedUntilUtc = toUtcDateTime(lease.leasedUntil());
        LocalDateTime updatedAtUtc = toUtcDateTime(lease.updatedAt());
        if (expectedVersion == -1L) {
            mapper.insertSchedulerLease(
                    lease.id(), lease.version(), lease.holderId(), leasedUntilUtc, updatedAtUtc);
            return;
        }
        int updated = mapper.updateSchedulerLeaseOptimistic(
                lease.id(), lease.version(), lease.holderId(), leasedUntilUtc, updatedAtUtc, expectedVersion);
        BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
    }

    private static LocalDateTime toUtcDateTime(Instant instant) {
        return LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    private static void requireSupported(Class<? extends Aggregate> type) {
        if (!SUPPORTED_TYPES.contains(type)) {
            throw new IllegalArgumentException(
                    "Unsupported operations/infrastructure aggregate: " + type.getName());
        }
    }
}
