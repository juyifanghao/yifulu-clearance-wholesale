package com.yifulu.market.infrastructure.mybatis.operations;

import com.yifulu.market.domain.operations.adapter.repository.SchedulerLeaseRelationalRepository;
import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.function.ToIntFunction;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 分布式调度租约（{@link SchedulerLease}）原生受控 MyBatis 关系型仓储适配器（零 Spring 依赖）。
 *
 * <p>核心防线：
 * <ul>
 *   <li>抢占、续期与释放均采用独立自动提交的原子单句执行，避免跨语句保留间隙锁/共享锁诱发 InnoDB 死锁；</li>
 *   <li>已存在租约优先走单原子条件更新 {@code WHERE id = #{id} AND (holder_id COLLATE utf8mb4_bin = #{holderId} OR leased_until <= #{now})}，
 *       仅未命中时独立尝试 {@code INSERT IGNORE} 首次落行；</li>
 *   <li>所有更新均递增 {@code version = version + 1}，完全兼容 {@code useAffectedRows=true}。</li>
 * </ul>
 */
public final class MyBatisSchedulerLeaseRelationalRepository implements SchedulerLeaseRelationalRepository {
    private static final int MAX_LEASE_ID_LENGTH = 100;
    private static final int MAX_HOLDER_ID_LENGTH = 120;

    private final SqlSessionFactory sessionFactory;

    public MyBatisSchedulerLeaseRelationalRepository(SqlSessionFactory sessionFactory) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
    }

    @Override
    public Optional<SchedulerLease> findById(String leaseId) {
        if (leaseId == null || leaseId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = leaseId.strip();
        return OperationsWriteTx.inReadSnapshot(sessionFactory, session -> {
            SchedulerLeaseRow row = session.getMapper(SchedulerLeaseMapper.class).selectById(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public boolean tryAcquireOrRenew(String leaseId, String holderId, Instant now, Instant leasedUntil) {
        String normalizedId = OperationsSqlErrors.requireNonBlankWithMaxLen(
                leaseId, "leaseId", MAX_LEASE_ID_LENGTH);
        String normalizedHolder = OperationsSqlErrors.requireNonBlankWithMaxLen(
                holderId, "holderId", MAX_HOLDER_ID_LENGTH);
        Objects.requireNonNull(now, "now");
        Objects.requireNonNull(leasedUntil, "leasedUntil");
        LocalDateTime nowDt = OperationsSqlErrors.toUtcDateTime(now);
        LocalDateTime leasedUntilDt = OperationsSqlErrors.toUtcDateTime(leasedUntil);
        if (!leasedUntilDt.isAfter(nowDt)) {
            throw new IllegalArgumentException("租约到期时间 leasedUntil 截断至毫秒精度后必须晚于当前时间 now");
        }
        try {
            // 第一步：针对已存在租约执行独立自动提交的单原子条件更新（本人续期或过期接管）
            int updated = executeAutoCommit(session -> session.getMapper(SchedulerLeaseMapper.class)
                    .tryRenewOrTakeover(normalizedId, normalizedHolder, nowDt, leasedUntilDt));
            if (updated == 1) {
                return true;
            }
            // 第二步：独立自动提交尝试首次抢占（与上一步隔离会话，彻底杜绝 InnoDB 间隙锁升级死锁）
            int inserted = executeAutoCommit(session -> session.getMapper(SchedulerLeaseMapper.class)
                    .insertIgnoreLease(normalizedId, normalizedHolder, leasedUntilDt, nowDt));
            return inserted == 1;
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, List.of());
        }
    }

    @Override
    public boolean release(String leaseId, String holderId, Instant now) {
        String normalizedId = OperationsSqlErrors.requireNonBlankWithMaxLen(
                leaseId, "leaseId", MAX_LEASE_ID_LENGTH);
        String normalizedHolder = OperationsSqlErrors.requireNonBlankWithMaxLen(
                holderId, "holderId", MAX_HOLDER_ID_LENGTH);
        LocalDateTime nowDt = OperationsSqlErrors.toUtcDateTime(Objects.requireNonNull(now, "now"));
        try {
            int updated = executeAutoCommit(session -> session.getMapper(SchedulerLeaseMapper.class)
                    .releaseOwnedLease(normalizedId, normalizedHolder, nowDt));
            return updated == 1;
        } catch (RuntimeException ex) {
            throw OperationsSqlErrors.translate(ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, List.of());
        }
    }

    private int executeAutoCommit(ToIntFunction<SqlSession> operation) {
        try (SqlSession session = sessionFactory.openSession(true)) {
            return operation.applyAsInt(session);
        }
    }

    private static SchedulerLease toDomain(SchedulerLeaseRow row) {
        return new SchedulerLease(
                row.id(),
                row.version(),
                row.holderId(),
                OperationsSqlErrors.fromUtcDateTime(row.leasedUntil()),
                OperationsSqlErrors.fromUtcDateTime(row.updatedAt()));
    }
}
