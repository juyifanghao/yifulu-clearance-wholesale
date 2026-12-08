package com.yifulu.market.infrastructure.mybatis.identity;

import com.yifulu.market.domain.identity.adapter.repository.SessionRelationalRepository;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * {@link SessionRelationalRepository} 的受控原生 MyBatis 实现。
 */
public final class MyBatisSessionRelationalRepository implements SessionRelationalRepository {
    private static final int MAX_DELETE_BATCH = 10_000;

    private final SqlSessionFactory sessionFactory;
    private final Clock clock;

    public MyBatisSessionRelationalRepository(SqlSessionFactory sessionFactory, Clock clock) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        this.clock = Objects.requireNonNull(clock, "clock");
        MyBatisConfigurationGuard.verify(this.sessionFactory);
    }

    @Override
    public Optional<Session> findByTokenHash(String tokenHash) {
        return findById(tokenHash);
    }

    @Override
    public Optional<Session> findById(String sessionId) {
        String normalizedSessionId = Checks.text(sessionId, "SESSION_ID", 64);
        try (SqlSession session = sessionFactory.openSession(true)) {
            UserSessionRow row = session.getMapper(UserSessionMapper.class).selectById(normalizedSessionId);
            return Optional.ofNullable(row).map(MyBatisSessionRelationalRepository::toDomain);
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public Session insert(Session target) {
        Objects.requireNonNull(target, "session");
        String normalizedSessionId = Checks.text(target.id(), "SESSION_ID", 64);
        String normalizedOwnerId = Checks.text(target.ownerId(), "USER_ID", 80);
        Instant truncatedExpiresAt = Objects.requireNonNull(target.expiresAt(), "expiresAt")
                .truncatedTo(ChronoUnit.MILLIS);
        LocalDateTime now = IdentityMyBatisSupport.toUtcDateTime(clock.instant());
        try (SqlSession session = sessionFactory.openSession(false)) {
            session.getMapper(UserSessionMapper.class).insert(
                    normalizedSessionId,
                    target.version(),
                    normalizedOwnerId,
                    IdentityMyBatisSupport.toUtcDateTime(truncatedExpiresAt),
                    target.revoked(),
                    now,
                    now);
            session.commit();
            return new Session(normalizedSessionId, target.version(), normalizedOwnerId, truncatedExpiresAt,
                    target.revoked());
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public Session updateWithOptimisticLock(Session target, long expectedVersion) {
        Objects.requireNonNull(target, "session");
        String normalizedSessionId = Checks.text(target.id(), "SESSION_ID", 64);
        Instant truncatedExpiresAt = Objects.requireNonNull(target.expiresAt(), "expiresAt")
                .truncatedTo(ChronoUnit.MILLIS);
        LocalDateTime now = IdentityMyBatisSupport.toUtcDateTime(clock.instant());
        try (SqlSession session = sessionFactory.openSession(false)) {
            int updated = session.getMapper(UserSessionMapper.class).updateOptimistic(
                    normalizedSessionId,
                    IdentityMyBatisSupport.toUtcDateTime(truncatedExpiresAt),
                    target.revoked(),
                    now,
                    expectedVersion);
            if (updated != 1) {
                session.rollback();
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
            session.commit();
            return new Session(normalizedSessionId, expectedVersion + 1, target.ownerId(), truncatedExpiresAt,
                    target.revoked());
        } catch (BusinessException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public int revokeAllActiveAndExpiredByUserId(String userId) {
        String normalizedUserId = Checks.text(userId, "USER_ID", 80);
        LocalDateTime now = IdentityMyBatisSupport.toUtcDateTime(clock.instant());
        try (SqlSession session = sessionFactory.openSession(false)) {
            int revokedCount = session.getMapper(UserSessionMapper.class)
                    .revokeAllActiveAndExpiredByUserId(normalizedUserId, now);
            session.commit();
            return revokedCount;
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public int deleteExpiredBefore(Instant cutoff, int limit) {
        Objects.requireNonNull(cutoff, "cutoff");
        if (limit < 1 || limit > MAX_DELETE_BATCH) {
            throw new IllegalArgumentException("limit 必须在 1.." + MAX_DELETE_BATCH + " 之间");
        }
        LocalDateTime utcCutoff = IdentityMyBatisSupport.toUtcDateTime(cutoff);
        try (SqlSession session = sessionFactory.openSession(false)) {
            int deleted = session.getMapper(UserSessionMapper.class).deleteExpiredBefore(utcCutoff, limit);
            session.commit();
            return deleted;
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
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
