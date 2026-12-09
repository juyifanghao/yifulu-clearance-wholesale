package com.yifulu.market.infrastructure.mybatis.identity;

import com.yifulu.market.domain.identity.adapter.repository.UserAccountRelationalRepository;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccountLifecycleState;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * {@link UserAccountRelationalRepository} 的受控原生 MyBatis 实现。
 *
 * <p>登录名与微信 OpenID 均通过 {@link FieldCryptoSupport} 绑定 {@code (tableName, primaryKey, columnName)} AAD
 * 执行 AES-256-GCM 加解密，并维护配套 HMAC 盲索引列以实现 O(1) 索引精确检索。
 */
public final class MyBatisUserAccountRelationalRepository implements UserAccountRelationalRepository {
    private static final int MAX_PAGE_SIZE = 200;

    private final SpringMyBatisTx tx;
    private final FieldCryptoSupport cryptoSupport;
    private final Clock clock;

    public MyBatisUserAccountRelationalRepository(
            SqlSessionFactory sessionFactory,
            FieldCryptoSupport cryptoSupport,
            Clock clock) {
        this(SpringMyBatisTx.of(sessionFactory), cryptoSupport, clock);
    }

    public MyBatisUserAccountRelationalRepository(
            SpringMyBatisTx tx,
            FieldCryptoSupport cryptoSupport,
            Clock clock) {
        this.tx = Objects.requireNonNull(tx, "tx");
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    @Override
    public Optional<UserAccount> findById(String userId) {
        String normalizedUserId = Checks.text(userId, "USER_ID", 80);
        try {
            return tx.inSingleRead(session -> {
                UserAccountRow row = session.getMapper(UserAccountMapper.class).selectById(normalizedUserId);
                return Optional.ofNullable(row).map(this::toDomain);
            });
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public Optional<UserAccount> findByLogin(String login) {
        String normalizedLogin = Checks.text(login, "LOGIN", 100);
        String loginBidx = cryptoSupport.blindIndex(BlindIndexScope.LOGIN, normalizedLogin);
        try {
            return tx.inSingleRead(session -> {
                UserAccountRow row = session.getMapper(UserAccountMapper.class).selectByLoginBlindIndex(loginBidx);
                return Optional.ofNullable(row).map(this::toDomain);
            });
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public Optional<UserAccount> findByWechatOpenId(String openId) {
        String normalizedOpenId = Checks.text(openId, "OPENID", 160);
        String openIdBidx = cryptoSupport.blindIndex(BlindIndexScope.OPEN_ID, normalizedOpenId);
        try {
            return tx.inSingleRead(session -> {
                UserAccountRow row = session.getMapper(UserAccountMapper.class).selectByOpenIdBlindIndex(openIdBidx);
                return Optional.ofNullable(row).map(this::toDomain);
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
        EncryptedIdentity encrypted = encryptIdentity(account);
        LocalDateTime now = IdentityMyBatisSupport.toUtcDateTime(clock.instant());
        try {
            return tx.inWriteTransaction(session -> {
                session.getMapper(UserAccountMapper.class).insert(
                        account.id(),
                        account.version(),
                        encrypted.loginEnc(),
                        encrypted.loginBidx(),
                        normalizePasswordHash(account.passwordHash()),
                        encrypted.openIdEnc(),
                        encrypted.openIdBidx(),
                        account.enabled(),
                        now,
                        now);
                return new UserAccount(
                        account.id(),
                        account.version(),
                        account.login(),
                        normalizePasswordHash(account.passwordHash()),
                        normalizeOpenIdForDomain(account.openId()),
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
        EncryptedIdentity encrypted = encryptIdentity(account);
        LocalDateTime now = IdentityMyBatisSupport.toUtcDateTime(clock.instant());
        String passwordHash = normalizePasswordHash(account.passwordHash());
        try {
            return tx.inWriteTransaction(session -> {
                int updated = session.getMapper(UserAccountMapper.class).updateOptimistic(
                        account.id(),
                        encrypted.loginEnc(),
                        encrypted.loginBidx(),
                        passwordHash,
                        encrypted.openIdEnc(),
                        encrypted.openIdBidx(),
                        account.enabled(),
                        now,
                        expectedVersion);
                if (updated != 1) {
                    throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
                }
                return new UserAccount(
                        account.id(),
                        expectedVersion + 1,
                        account.login(),
                        passwordHash,
                        normalizeOpenIdForDomain(account.openId()),
                        Set.of(),
                        account.enabled());
            });
        } catch (BusinessException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    private EncryptedIdentity encryptIdentity(UserAccount account) {
        FieldCryptoSupport.EncryptedField loginField = cryptoSupport.encryptWithBlindIndex(
                IdentityMyBatisSupport.TABLE_USER_ACCOUNT,
                account.id(),
                IdentityMyBatisSupport.COL_LOGIN_ENC,
                BlindIndexScope.LOGIN,
                account.login());
        String rawOpenId = account.openId();
        if (rawOpenId == null || rawOpenId.isBlank()) {
            return new EncryptedIdentity(loginField.ciphertext(), loginField.blindIndex(), null, null);
        }
        FieldCryptoSupport.EncryptedField openIdField = cryptoSupport.encryptWithBlindIndex(
                IdentityMyBatisSupport.TABLE_USER_ACCOUNT,
                account.id(),
                IdentityMyBatisSupport.COL_OPEN_ID_ENC,
                BlindIndexScope.OPEN_ID,
                rawOpenId);
        return new EncryptedIdentity(
                loginField.ciphertext(),
                loginField.blindIndex(),
                openIdField.ciphertext(),
                openIdField.blindIndex());
    }

    private UserAccount toDomain(UserAccountRow row) {
        String login = cryptoSupport.decryptField(
                IdentityMyBatisSupport.TABLE_USER_ACCOUNT,
                row.id(),
                IdentityMyBatisSupport.COL_LOGIN_ENC,
                row.loginEnc());
        String openId = cryptoSupport.decryptNullableField(
                IdentityMyBatisSupport.TABLE_USER_ACCOUNT,
                row.id(),
                IdentityMyBatisSupport.COL_OPEN_ID_ENC,
                row.openIdEnc());
        return new UserAccount(
                row.id(),
                row.version(),
                login,
                normalizePasswordHash(row.passwordHash()),
                normalizeOpenIdForDomain(openId),
                Set.of(),
                row.enabled());
    }

    private static String normalizePasswordHash(String passwordHash) {
        return passwordHash == null ? "" : passwordHash;
    }

    private static String normalizeOpenIdForDomain(String openId) {
        return (openId == null || openId.isBlank()) ? "" : openId;
    }

    private record EncryptedIdentity(String loginEnc, String loginBidx, String openIdEnc, String openIdBidx) {}
}
