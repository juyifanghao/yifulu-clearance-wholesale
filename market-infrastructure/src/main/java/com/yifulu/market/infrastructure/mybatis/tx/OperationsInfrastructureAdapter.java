package com.yifulu.market.infrastructure.mybatis.tx;

import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisCommandReceiptRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisReconciliationRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisSchedulerLeaseRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.SchedulerLeaseMapper;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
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
 * 运维与协同基础设施持久化适配器（覆盖现役 3 张运维聚合表：{@code Reconciliation}、
 * {@code CommandReceipt}、{@code SchedulerLease}；站内信已改同事务直写 {@code inbox_entry}）。
 */
final class OperationsInfrastructureAdapter implements SubdomainAggregateAdapter {
    static final Set<Class<? extends Aggregate>> SUPPORTED_TYPES = Set.of(
            Reconciliation.class,
            CommandReceipt.class,
            SchedulerLease.class);

    private final MyBatisReconciliationRelationalRepository reconciliations;
    private final MyBatisCommandReceiptRelationalRepository commandReceipts;
    private final MyBatisSchedulerLeaseRelationalRepository schedulerLeases;
    private final RelationalBatchHydrator batchHydrator;

    OperationsInfrastructureAdapter(
            SpringMyBatisTx tx,
            FieldCryptoSupport cryptoSupport,
            RelationalBatchHydrator batchHydrator) {
        Objects.requireNonNull(tx, "tx");
        Objects.requireNonNull(cryptoSupport, "cryptoSupport");
        this.batchHydrator = Objects.requireNonNull(batchHydrator, "batchHydrator");
        this.reconciliations = new MyBatisReconciliationRelationalRepository(tx, cryptoSupport);
        this.commandReceipts = new MyBatisCommandReceiptRelationalRepository(tx, cryptoSupport);
        this.schedulerLeases = new MyBatisSchedulerLeaseRelationalRepository(tx);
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
            case RECONCILIATION -> reconciliations.findById(id);
            case COMMAND_RECEIPT -> commandReceipts.findById(id);
            case SCHEDULER_LEASE -> schedulerLeases.findById(id);
            default -> throw new IllegalArgumentException(
                    "Unsupported operations/infrastructure aggregate: " + type.getName());
        };
        return (Optional<T>) found;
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
            case SCHEDULER_LEASE -> saveSchedulerLease(session, (SchedulerLease) aggregate, expectedVersion);
            default -> throw new IllegalArgumentException(
                    "Unsupported operations/infrastructure aggregate: " + aggregate.getClass().getName());
        }
    }

    private void saveSchedulerLease(SqlSession session, SchedulerLease lease, long expectedVersion) {
        SchedulerLeaseMapper mapper = session.getMapper(SchedulerLeaseMapper.class);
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
