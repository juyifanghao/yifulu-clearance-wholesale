package com.yifulu.market.infrastructure.mybatis.identity;

import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.types.Checks;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.Optional;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 用户会话表（{@code user_session}）直连 Spring {@link SqlSessionTemplate} 的极薄 MyBatis 持久化实现。
 *
 * <p>无需乐观锁：{@code INSERT}、直接 {@code UPDATE revoked = 1}（单条/按用户全量）与按过期时间分批清理，
 * 在外层 Spring 事务中自动共享同一 JDBC Connection。
 */
public final class MyBatisUserSessionStore implements UserSessionStore {
    private static final int MAX_DELETE_BATCH = 10_000;

    private final SqlSessionTemplate sqlSession;
    private final Clock clock;

    public MyBatisUserSessionStore(SqlSessionTemplate sqlSession, Clock clock) {
        this.sqlSession = Objects.requireNonNull(sqlSession, "sqlSession");
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    @Override
    public void insert(Session target) {
        Objects.requireNonNull(target, "session");
        requireWritableTransaction();
        String normalizedSessionId = Checks.text(target.id(), "SESSION_ID", 64);
        String normalizedOwnerId = Checks.text(target.ownerId(), "USER_ID", 80);
        Instant truncatedExpiresAt = Objects.requireNonNull(target.expiresAt(), "expiresAt")
                .truncatedTo(ChronoUnit.MILLIS);
        LocalDateTime now = IdentityMyBatisSupport.toUtcDateTime(clock.instant());
        try {
            sqlSession.getMapper(UserSessionMapper.class).insert(
                    normalizedSessionId,
                    target.version(),
                    normalizedOwnerId,
                    IdentityMyBatisSupport.toUtcDateTime(truncatedExpiresAt),
                    target.revoked(),
                    now,
                    now);
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public Optional<Session> findById(String tokenHash) {
        if (tokenHash == null || tokenHash.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = tokenHash.strip();
        try {
            UserSessionRow row = sqlSession.getMapper(UserSessionMapper.class).selectById(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public Optional<AuthSnapshot> findAuthSnapshotById(String tokenHash) {
        if (tokenHash == null || tokenHash.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = tokenHash.strip();
        try {
            UserSessionAuthRow row = sqlSession.getMapper(UserSessionMapper.class)
                    .selectAuthSnapshotById(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(new AuthSnapshot(
                    row.id(),
                    row.version(),
                    row.userId(),
                    IdentityMyBatisSupport.fromUtcDateTime(row.expiresAt()),
                    row.revoked(),
                    row.userEnabled(),
                    row.userLogin()));
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public boolean revokeById(String tokenHash) {
        requireWritableTransaction();
        String normalizedId = Checks.text(tokenHash, "SESSION_ID", 64);
        LocalDateTime now = IdentityMyBatisSupport.toUtcDateTime(clock.instant());
        try {
            return sqlSession.getMapper(UserSessionMapper.class).revokeById(normalizedId, now) > 0;
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public int revokeAllByUserId(String userId) {
        requireWritableTransaction();
        String normalizedUserId = Checks.text(userId, "USER_ID", 80);
        LocalDateTime now = IdentityMyBatisSupport.toUtcDateTime(clock.instant());
        try {
            return sqlSession.getMapper(UserSessionMapper.class)
                    .revokeAllActiveAndExpiredByUserId(normalizedUserId, now);
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public int deleteExpiredBefore(Instant cutoff, int limit) {
        Objects.requireNonNull(cutoff, "cutoff");
        requireWritableTransaction();
        if (limit < 1 || limit > MAX_DELETE_BATCH) {
            throw new IllegalArgumentException("limit 必须在 1.." + MAX_DELETE_BATCH + " 之间");
        }
        LocalDateTime utcCutoff = IdentityMyBatisSupport.toUtcDateTime(cutoff);
        try {
            return sqlSession.getMapper(UserSessionMapper.class).deleteExpiredBefore(utcCutoff, limit);
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    private static void requireWritableTransaction() {
        if (TransactionSynchronizationManager.isActualTransactionActive()
                && TransactionSynchronizationManager.isCurrentTransactionReadOnly()) {
            throw new IllegalStateException("只读快照事务内禁止执行数据库写操作");
        }
    }

    private static Session toDomain(UserSessionRow row) {
        return new Session(
                row.id(),
                row.version(),
                row.userId(),
                IdentityMyBatisSupport.fromUtcDateTime(row.expiresAt()),
                row.revoked());
    }
}
