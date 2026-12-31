package com.yifulu.market.infrastructure.mybatis.identity;

import com.yifulu.market.domain.identity.adapter.repository.RelationalAccessContext;
import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.identity.model.valobj.MerchantScope;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.model.valobj.SupplierScope;
import com.yifulu.market.domain.identity.model.valobj.UserRole;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.types.Checks;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 用户静态角色绑定表（{@code user_role}）直连 Spring {@link SqlSessionTemplate} 的极薄 MyBatis 持久化实现。
 */
public final class MyBatisUserRoleStore implements UserRoleStore {
    private static final Set<String> ALL_MERCHANT_PERMISSIONS = PermissionCatalog.merchantAll();
    private static final String USER_TABLE_NAME = "user_account";
    private static final String PHONE_COLUMN = "phone_enc";

    private final SqlSessionTemplate sqlSession;
    private final Clock clock;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisUserRoleStore(SqlSessionTemplate sqlSession, Clock clock) {
        this(sqlSession, clock, null);
    }

    public MyBatisUserRoleStore(SqlSessionTemplate sqlSession, Clock clock, FieldCryptoSupport cryptoSupport) {
        this.sqlSession = Objects.requireNonNull(sqlSession, "sqlSession");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.cryptoSupport = cryptoSupport;
    }

    @Override
    public boolean grant(String userId, RoleScopeType scopeType, String scopeId, String roleCode) {
        requireWritableTransaction();
        Objects.requireNonNull(scopeType, "scopeType");
        String normalizedUserId = Checks.text(userId, "USER_ID", 80);
        String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
        Role role = Role.parse(scopeType, roleCode);
        LocalDateTime now = IdentityMyBatisSupport.toUtcDateTime(clock.instant());
        try {
            return sqlSession.getMapper(UserRoleMapper.class)
                    .insertIgnore(normalizedUserId, scopeType.name(), normalizedScopeId, role.code(), now) > 0;
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public boolean revoke(String userId, RoleScopeType scopeType, String scopeId, String roleCode) {
        requireWritableTransaction();
        Objects.requireNonNull(scopeType, "scopeType");
        String normalizedUserId = Checks.text(userId, "USER_ID", 80);
        String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
        String normalizedRoleCode = Checks.text(roleCode, "ROLE_CODE", 32);
        try {
            return sqlSession.getMapper(UserRoleMapper.class)
                    .deleteOne(normalizedUserId, scopeType.name(), normalizedScopeId, normalizedRoleCode) > 0;
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public int revokeAllByUser(String userId) {
        requireWritableTransaction();
        String normalizedUserId = Checks.text(userId, "USER_ID", 80);
        try {
            return sqlSession.getMapper(UserRoleMapper.class).deleteAllByUser(normalizedUserId);
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public List<UserRole> findByUser(String userId) {
        String normalizedUserId = Checks.text(userId, "USER_ID", 80);
        try {
            return toDomainList(sqlSession.getMapper(UserRoleMapper.class).selectByUser(normalizedUserId));
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public List<UserRole> findByUserAndScope(String userId, RoleScopeType scopeType, String scopeId) {
        Objects.requireNonNull(scopeType, "scopeType");
        String normalizedUserId = Checks.text(userId, "USER_ID", 80);
        String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
        try {
            return toDomainList(sqlSession.getMapper(UserRoleMapper.class)
                    .selectByUserAndScope(normalizedUserId, scopeType.name(), normalizedScopeId));
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public List<UserRole> findByScope(RoleScopeType scopeType, String scopeId) {
        Objects.requireNonNull(scopeType, "scopeType");
        String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
        try {
            return toDomainList(sqlSession.getMapper(UserRoleMapper.class)
                    .selectByScope(scopeType.name(), normalizedScopeId));
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public List<String> findUserIdsByRole(RoleScopeType scopeType, String scopeId, String roleCode) {
        Objects.requireNonNull(scopeType, "scopeType");
        String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
        String normalizedRoleCode = Checks.text(roleCode, "ROLE_CODE", 32);
        try {
            return List.copyOf(sqlSession.getMapper(UserRoleMapper.class)
                    .selectUserIdsByRole(scopeType.name(), normalizedScopeId, normalizedRoleCode));
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public List<String> findUserIdsByRoleForUpdate(RoleScopeType scopeType, String scopeId, String roleCode) {
        requireWritableTransaction();
        Objects.requireNonNull(scopeType, "scopeType");
        String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
        String normalizedRoleCode = Checks.text(roleCode, "ROLE_CODE", 32);
        try {
            return List.copyOf(sqlSession.getMapper(UserRoleMapper.class)
                    .selectUserIdsByRoleForUpdate(scopeType.name(), normalizedScopeId, normalizedRoleCode));
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public Optional<RelationalAccessContext> loadAccessContext(String userId) {
        String normalizedUserId = Checks.text(userId, "USER_ID", 80);
        try {
            UserRoleMapper mapper = sqlSession.getMapper(UserRoleMapper.class);
            AccessUserRow userRow = mapper.selectAccessUser(normalizedUserId);
            if (userRow == null) {
                return Optional.empty();
            }
            List<AccessBindingDetailRow> roleRows = mapper.selectAccessRolesByUser(normalizedUserId);
            List<OwnedMerchantAccessRow> ownedRows = mapper.selectOwnedMerchantsByUser(normalizedUserId);
            List<ActiveSupplierAccessRow> supplierRows = mapper.selectActiveSuppliersByUser(normalizedUserId);
            return Optional.of(assembleAccessContext(userRow, roleRows, ownedRows, supplierRows, cryptoSupport));
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    private static RelationalAccessContext assembleAccessContext(
            AccessUserRow userRow,
            List<AccessBindingDetailRow> roleRows,
            List<OwnedMerchantAccessRow> ownedRows,
            List<ActiveSupplierAccessRow> supplierRows,
            FieldCryptoSupport cryptoSupport) {
        var platformRoles = new TreeSet<String>();
        var platformPermissions = new TreeSet<String>();
        var merchantBuckets = new TreeMap<String, MerchantBucket>();

        for (AccessBindingDetailRow row : roleRows) {
            RoleScopeType scope = RoleScopeType.parse(row.scopeType());
            Optional<Role> roleOpt = Role.tryParse(scope, row.roleCode());
            if (roleOpt.isEmpty()) {
                continue;
            }
            Role role = roleOpt.get();
            if (scope.isPlatform()) {
                platformRoles.add(role.code());
                platformPermissions.addAll(role.permissions());
                continue;
            }
            if (row.merchantOwnerId() == null) {
                continue;
            }
            MerchantBucket bucket = merchantBuckets.computeIfAbsent(row.scopeId(),
                    id -> new MerchantBucket(
                            id,
                            row.merchantLegalName(),
                            row.merchantState(),
                            row.merchantSellerType(),
                            userRow.id().equals(row.merchantOwnerId())));
            bucket.roles.add(role.code());
            bucket.permissions.addAll(role.permissions());
        }

        for (OwnedMerchantAccessRow row : ownedRows) {
            MerchantBucket bucket = merchantBuckets.computeIfAbsent(row.merchantId(),
                    id -> new MerchantBucket(
                            id,
                            row.legalName(),
                            row.merchantState(),
                            row.sellerType(),
                            true));
            bucket.owner = true;
        }

        var merchants = new LinkedHashMap<String, MerchantScope>(merchantBuckets.size());
        for (MerchantBucket bucket : merchantBuckets.values()) {
            if (bucket.owner) {
                bucket.permissions.addAll(ALL_MERCHANT_PERMISSIONS);
            }
            merchants.put(bucket.merchantId, new MerchantScope(
                    bucket.merchantId,
                    bucket.legalName,
                    bucket.merchantState,
                    SellerType.fromNullable(bucket.sellerType),
                    bucket.owner,
                    bucket.roles,
                    bucket.permissions,
                    0L));
        }

        var suppliers = new LinkedHashMap<String, SupplierScope>(supplierRows.size());
        for (ActiveSupplierAccessRow row : supplierRows) {
            suppliers.put(row.supplierId(), new SupplierScope(
                    row.supplierId(), row.merchantId(), row.supplierName(), row.state()));
        }

        boolean admin = platformRoles.contains(PermissionCatalog.ROLE_ADMIN);
        String phone = decryptPhone(userRow.id(), userRow.phoneEnc(), cryptoSupport);
        return new RelationalAccessContext(
                userRow.id(),
                userRow.login(),
                phone,
                userRow.enabled(),
                admin,
                0L,
                platformRoles,
                platformPermissions,
                merchants,
                suppliers);
    }

    private static String decryptPhone(String userId, String phoneEnc, FieldCryptoSupport cryptoSupport) {
        if (phoneEnc == null || phoneEnc.isBlank()) {
            return "";
        }
        if (cryptoSupport == null) {
            throw new IllegalStateException("FieldCryptoSupport is required to decrypt user_account.phone_enc");
        }
        return cryptoSupport.decryptField(USER_TABLE_NAME, userId, PHONE_COLUMN, phoneEnc);
    }

    private static List<UserRole> toDomainList(List<UserRoleRow> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        var result = new ArrayList<UserRole>(rows.size());
        for (UserRoleRow row : rows) {
            result.add(new UserRole(
                    row.userId(),
                    row.scopeType(),
                    row.scopeId(),
                    row.roleCode(),
                    IdentityMyBatisSupport.fromUtcDateTime(row.createdAt())));
        }
        return List.copyOf(result);
    }

    private static void requireWritableTransaction() {
        if (TransactionSynchronizationManager.isActualTransactionActive()
                && TransactionSynchronizationManager.isCurrentTransactionReadOnly()) {
            throw new IllegalStateException("只读快照事务内禁止执行数据库写操作");
        }
    }

    private static final class MerchantBucket {
        final String merchantId;
        final String legalName;
        final String merchantState;
        final String sellerType;
        boolean owner;
        final Set<String> roles = new TreeSet<>();
        final Set<String> permissions = new TreeSet<>();

        MerchantBucket(String merchantId, String legalName, String merchantState, String sellerType, boolean owner) {
            this.merchantId = merchantId;
            this.legalName = legalName;
            this.merchantState = merchantState;
            this.sellerType = sellerType;
            this.owner = owner;
        }
    }
}
