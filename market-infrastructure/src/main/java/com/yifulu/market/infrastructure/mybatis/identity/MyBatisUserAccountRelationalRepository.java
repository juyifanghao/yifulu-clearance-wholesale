package com.yifulu.market.infrastructure.mybatis.identity;

import com.yifulu.market.domain.identity.adapter.repository.UserAccountRelationalRepository;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccountLifecycleState;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * {@link UserAccountRelationalRepository} 的受控原生 MyBatis 实现。
 *
 * <p>基于 V1 透明基线：登录名与微信 OpenID 明文落盘并由表级唯一索引 {@code uk_user_account_login}
 * 与 {@code uk_user_account_open_id} 保障全局唯一与 O(1) 精确检索，静态加密交由云 RDS TDE 兜底。
 */
public final class MyBatisUserAccountRelationalRepository implements UserAccountRelationalRepository {
    private static final int MAX_PAGE_SIZE = 200;

    private final SpringMyBatisTx tx;
    private final Clock clock;

    public MyBatisUserAccountRelationalRepository(SqlSessionFactory sessionFactory, Clock clock) {
        this(SpringMyBatisTx.of(sessionFactory), clock);
    }

    public MyBatisUserAccountRelationalRepository(
            SqlSessionFactory sessionFactory,
            FieldCryptoSupport cryptoSupport,
            Clock clock) {
        this(SpringMyBatisTx.of(sessionFactory), clock);
    }

    public MyBatisUserAccountRelationalRepository(SpringMyBatisTx tx, Clock clock) {
        this.tx = Objects.requireNonNull(tx, "tx");
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    public MyBatisUserAccountRelationalRepository(
            SpringMyBatisTx tx,
            FieldCryptoSupport cryptoSupport,
            Clock clock) {
        this(tx, clock);
    }

    @Override
    public Optional<UserAccount> findById(String userId) {
        String normalizedUserId = Checks.text(userId, "USER_ID", 80);
        try {
            return tx.inSingleRead(session -> {
                UserAccountRow row = session.getMapper(UserAccountMapper.class).selectById(normalizedUserId);
                return Optional.ofNullable(row).map(MyBatisUserAccountRelationalRepository::toDomain);
            });
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public Optional<UserAccount> findByLogin(String login) {
        String normalizedLogin = normalizeLogin(login);
        try {
            return tx.inSingleRead(session -> {
                UserAccountRow row = session.getMapper(UserAccountMapper.class).selectByLogin(normalizedLogin);
                return Optional.ofNullable(row).map(MyBatisUserAccountRelationalRepository::toDomain);
            });
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public Optional<UserAccount> findByWechatOpenId(String openId) {
        String normalizedOpenId = Checks.text(openId, "OPENID", 160);
        try {
            return tx.inSingleRead(session -> {
                UserAccountRow row = session.getMapper(UserAccountMapper.class).selectByOpenId(normalizedOpenId);
                return Optional.ofNullable(row).map(MyBatisUserAccountRelationalRepository::toDomain);
            });
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public List<UserAccount> findByState(AccountLifecycleState state, int limit, int offset) {
        Objects.requireNonNull(state, "state");
        if (limit < 1 || limit > MAX_PAGE_SIZE) {
            throw new IllegalArgumentException("limit 必须在 1.." + MAX_PAGE_SIZE + " 之间");
        }
        if (offset < 0) {
            throw new IllegalArgumentException("offset 不能为负数");
        }
        boolean enabled = state == AccountLifecycleState.ACTIVE;
        try {
            return tx.inSingleRead(session -> {
                List<UserAccountRow> rows = session.getMapper(UserAccountMapper.class)
                        .selectByEnabledPage(enabled, limit, offset);
                var accounts = new ArrayList<UserAccount>(rows.size());
                for (UserAccountRow row : rows) {
                    accounts.add(toDomain(row));
                }
                return List.copyOf(accounts);
            });
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public UserAccount insert(UserAccount account) {
        Objects.requireNonNull(account, "account");
        String login = normalizeLogin(account.login());
        String passwordHash = normalizePasswordHash(account.passwordHash());
        String openId = normalizeNullableOpenId(account.openId());
        LocalDateTime now = IdentityMyBatisSupport.toUtcDateTime(clock.instant());
        try {
            return tx.inWriteTransaction(session -> {
                session.getMapper(UserAccountMapper.class).insert(
                        account.id(),
                        account.version(),
                        login,
                        passwordHash,
                        openId,
                        account.enabled(),
                        now,
                        now);
                return new UserAccount(
                        account.id(),
                        account.version(),
                        login,
                        passwordHash,
                        normalizeOpenIdForDomain(openId),
                        Set.of(),
                        account.enabled());
            });
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public UserAccount updateWithOptimisticLock(UserAccount account, long expectedVersion) {
        Objects.requireNonNull(account, "account");
        String login = normalizeLogin(account.login());
        String passwordHash = normalizePasswordHash(account.passwordHash());
        String openId = normalizeNullableOpenId(account.openId());
        LocalDateTime now = IdentityMyBatisSupport.toUtcDateTime(clock.instant());
        try {
            return tx.inWriteTransaction(session -> {
                int updated = session.getMapper(UserAccountMapper.class).updateOptimistic(
                        account.id(),
                        login,
                        passwordHash,
                        openId,
                        account.enabled(),
                        now,
                        expectedVersion);
                if (updated != 1) {
                    throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
                }
                return new UserAccount(
                        account.id(),
                        expectedVersion + 1,
                        login,
                        passwordHash,
                        normalizeOpenIdForDomain(openId),
                        Set.of(),
                        account.enabled());
            });
        } catch (BusinessException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    public static UserAccount toDomain(UserAccountRow row) {
        return new UserAccount(
                row.id(),
                row.version(),
                row.login(),
                normalizePasswordHash(row.passwordHash()),
                normalizeOpenIdForDomain(row.openId()),
                Set.of(),
                row.enabled());
    }

    private static String normalizeLogin(String login) {
        return Checks.text(login, "LOGIN", 100).toLowerCase(Locale.ROOT);
    }

    private static String normalizePasswordHash(String passwordHash) {
        return passwordHash == null ? "" : passwordHash;
    }

    private static String normalizeNullableOpenId(String openId) {
        if (openId == null || openId.isBlank()) {
            return null;
        }
        return openId.strip();
    }

    private static String normalizeOpenIdForDomain(String openId) {
        return (openId == null || openId.isBlank()) ? "" : openId;
    }
}
