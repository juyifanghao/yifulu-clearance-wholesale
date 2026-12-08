package com.yifulu.market.infrastructure.mybatis.identity;

import com.yifulu.market.domain.identity.adapter.repository.RbacRelationalRepository;
import com.yifulu.market.domain.identity.adapter.repository.RelationalAccessContext;
import com.yifulu.market.domain.identity.model.aggregate.PermissionRevision;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.valobj.MerchantScope;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.model.valobj.SupplierScope;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.Instant;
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
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.TransactionIsolationLevel;

/**
 * {@link RbacRelationalRepository} 的受控原生 MyBatis 实现。
 *
 * <p>核心能力：
 * <ul>
 *   <li>{@link RoleDefinition} 与 {@code role_definition_permission} 子表在单事务内原子写入与替换；</li>
 *   <li>{@link PermissionRevision} 通过原子 {@code ON DUPLICATE KEY UPDATE} + 锁冲突重试保障高并发严格单调递增；</li>
 *   <li>{@link #loadAccessContext(String)} 固定 ≤ 4 条索引 SQL 聚合 {@code /api/me} 全部权限与作用域，
 *       仅按需解密当前用户关联商家名称，彻底消灭全表扫描与 N+1 瓶颈。</li>
 * </ul>
 */
public final class MyBatisRbacRelationalRepository implements RbacRelationalRepository {
    private static final int MAX_BUMP_RETRY_ATTEMPTS = 12;
    private static final Set<String> ALL_MERCHANT_PERMISSIONS = PermissionCatalog.ALL.stream()
            .filter(code -> code.startsWith(RoleScopeType.MERCHANT.permissionPrefix()))
            .collect(java.util.stream.Collectors.toUnmodifiableSet());

    private final SqlSessionFactory sessionFactory;
    private final FieldCryptoSupport cryptoSupport;
    private final Clock clock;

    public MyBatisRbacRelationalRepository(
            SqlSessionFactory sessionFactory,
            FieldCryptoSupport cryptoSupport,
            Clock clock) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
        this.clock = Objects.requireNonNull(clock, "clock");
        MyBatisConfigurationGuard.verify(this.sessionFactory);
    }

    @Override
    public RoleDefinition insertRoleDefinition(RoleDefinition role) {
        Objects.requireNonNull(role, "role");
        LocalDateTime now = IdentityMyBatisSupport.toUtcDateTime(clock.instant());
        try (SqlSession session = sessionFactory.openSession(false)) {
            RbacMapper mapper = session.getMapper(RbacMapper.class);
            mapper.insertRoleDefinition(
                    role.id(), role.version(), role.scopeType(), role.scopeId(),
                    role.code(), role.name(), role.enabled(), now, now);
            insertRolePermissions(mapper, role.id(), role.permissions());
            session.commit();
            return role;
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public RoleDefinition updateRoleDefinitionWithOptimisticLock(RoleDefinition role, long expectedVersion) {
        Objects.requireNonNull(role, "role");
        LocalDateTime now = IdentityMyBatisSupport.toUtcDateTime(clock.instant());
        try (SqlSession session = sessionFactory.openSession(false)) {
            RbacMapper mapper = session.getMapper(RbacMapper.class);
            int updated = mapper.updateRoleDefinitionOptimistic(
                    role.id(), role.name(), role.enabled(), now, expectedVersion);
            if (updated != 1) {
                session.rollback();
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
            mapper.deleteRolePermissions(role.id());
            insertRolePermissions(mapper, role.id(), role.permissions());
            session.commit();
            return new RoleDefinition(
                    role.id(), expectedVersion + 1, role.scopeType(), role.scopeId(),
                    role.code(), role.name(), role.permissions(), role.enabled());
        } catch (BusinessException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public Optional<RoleDefinition> findRoleDefinitionById(String roleId) {
        String normalizedRoleId = Checks.text(roleId, "ROLE_ID", 80);
        try (SqlSession session = sessionFactory.openSession(true)) {
            List<RoleDefinitionFlatRow> rows = session.getMapper(RbacMapper.class)
                    .selectRoleDefinitionById(normalizedRoleId);
            List<RoleDefinition> aggregated = aggregateRoleDefinitions(rows);
            return aggregated.isEmpty() ? Optional.empty() : Optional.of(aggregated.get(0));
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public List<RoleDefinition> findRoleDefinitionsByScope(RoleScopeType scopeType, String scopeId) {
        Objects.requireNonNull(scopeType, "scopeType");
        String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
        try (SqlSession session = sessionFactory.openSession(true)) {
            List<RoleDefinitionFlatRow> rows = session.getMapper(RbacMapper.class)
                    .selectRoleDefinitionsByScope(scopeType.name(), normalizedScopeId);
            return aggregateRoleDefinitions(rows);
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public RoleBinding insertRoleBinding(RoleBinding binding) {
        Objects.requireNonNull(binding, "binding");
        LocalDateTime now = IdentityMyBatisSupport.toUtcDateTime(clock.instant());
        try (SqlSession session = sessionFactory.openSession(false)) {
            session.getMapper(RbacMapper.class).insertRoleBinding(
                    binding.id(), binding.version(), binding.ownerId(), binding.scopeType(),
                    binding.scopeId(), binding.roleId(), binding.enabled(), now, now);
            session.commit();
            return binding;
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public RoleBinding updateRoleBindingWithOptimisticLock(RoleBinding binding, long expectedVersion) {
        Objects.requireNonNull(binding, "binding");
        LocalDateTime now = IdentityMyBatisSupport.toUtcDateTime(clock.instant());
        try (SqlSession session = sessionFactory.openSession(false)) {
            int updated = session.getMapper(RbacMapper.class)
                    .updateRoleBindingOptimistic(binding.id(), binding.enabled(), now, expectedVersion);
            if (updated != 1) {
                session.rollback();
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
            session.commit();
            return new RoleBinding(
                    binding.id(), expectedVersion + 1, binding.ownerId(),
                    binding.scopeType(), binding.scopeId(), binding.roleId(), binding.enabled());
        } catch (BusinessException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public Optional<RoleBinding> findRoleBindingById(String bindingId) {
        String normalizedBindingId = Checks.text(bindingId, "BINDING_ID", 80);
        try (SqlSession session = sessionFactory.openSession(true)) {
            RoleBindingRow row = session.getMapper(RbacMapper.class).selectRoleBindingById(normalizedBindingId);
            return Optional.ofNullable(row).map(MyBatisRbacRelationalRepository::toRoleBinding);
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public List<RoleBinding> findActiveRoleBindingsByUser(String userId) {
        String normalizedUserId = Checks.text(userId, "USER_ID", 80);
        try (SqlSession session = sessionFactory.openSession(true)) {
            List<RoleBindingRow> rows = session.getMapper(RbacMapper.class)
                    .selectActiveRoleBindingsByUser(normalizedUserId);
            return toRoleBindings(rows);
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public List<RoleBinding> findRoleBindingsByScope(RoleScopeType scopeType, String scopeId) {
        Objects.requireNonNull(scopeType, "scopeType");
        String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
        try (SqlSession session = sessionFactory.openSession(true)) {
            List<RoleBindingRow> rows = session.getMapper(RbacMapper.class)
                    .selectRoleBindingsByScope(scopeType.name(), normalizedScopeId);
            return toRoleBindings(rows);
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public long findCurrentRevision(RoleScopeType scopeType, String scopeId) {
        return findPermissionRevision(scopeType, scopeId).map(PermissionRevision::revision).orElse(0L);
    }

    @Override
    public Optional<PermissionRevision> findPermissionRevision(RoleScopeType scopeType, String scopeId) {
        Objects.requireNonNull(scopeType, "scopeType");
        String revisionId = PermissionRevision.keyOf(scopeType, scopeId);
        try (SqlSession session = sessionFactory.openSession(true)) {
            PermissionRevisionRow row = session.getMapper(RbacMapper.class).selectPermissionRevisionById(revisionId);
            return Optional.ofNullable(row).map(MyBatisRbacRelationalRepository::toPermissionRevision);
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
    }

    @Override
    public PermissionRevision bumpRevision(RoleScopeType scopeType, String scopeId, Instant updatedAt) {
        Objects.requireNonNull(scopeType, "scopeType");
        Objects.requireNonNull(updatedAt, "updatedAt");
        String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
        String revisionId = PermissionRevision.keyOf(scopeType, normalizedScopeId);
        LocalDateTime utcUpdatedAt = IdentityMyBatisSupport.toUtcDateTime(updatedAt);
        RuntimeException lastFailure = null;
        for (int attempt = 1; attempt <= MAX_BUMP_RETRY_ATTEMPTS; attempt++) {
            try {
                return executeSingleBumpAttempt(revisionId, scopeType.name(), normalizedScopeId, utcUpdatedAt);
            } catch (RuntimeException ex) {
                if (!IdentityMyBatisSupport.isRetryableLockConflict(ex) || attempt == MAX_BUMP_RETRY_ATTEMPTS) {
                    throw IdentityMyBatisSupport.translatePersistenceError(ex);
                }
                lastFailure = ex;
                pauseBriefly(attempt);
            }
        }
        throw IdentityMyBatisSupport.translatePersistenceError(lastFailure);
    }

    @Override
    public Optional<RelationalAccessContext> loadAccessContext(String userId) {
        String normalizedUserId = Checks.text(userId, "USER_ID", 80);
        String platformRevId = PermissionRevision.keyOf(RoleScopeType.PLATFORM, "");
        AccessUserRow userRow;
        List<AccessBindingDetailRow> bindingRows;
        List<OwnedMerchantAccessRow> ownedRows;
        List<ActiveSupplierAccessRow> supplierRows;
        try (SqlSession session = sessionFactory.openSession(TransactionIsolationLevel.REPEATABLE_READ)) {
            Throwable primaryFailure = null;
            try {
                RbacMapper mapper = session.getMapper(RbacMapper.class);
                userRow = mapper.selectAccessUserWithPlatformRevision(normalizedUserId, platformRevId);
                if (userRow == null) {
                    return Optional.empty();
                }
                bindingRows = mapper.selectActiveAccessBindingsByUser(normalizedUserId);
                ownedRows = mapper.selectOwnedMerchantsByUser(normalizedUserId);
                supplierRows = mapper.selectActiveSuppliersByUser(normalizedUserId);
            } catch (RuntimeException ex) {
                primaryFailure = ex;
                throw ex;
            } finally {
                endReadOnlySnapshot(session, primaryFailure);
            }
        } catch (RuntimeException ex) {
            throw IdentityMyBatisSupport.translatePersistenceError(ex);
        }
        return Optional.of(assembleAccessContext(userRow, bindingRows, ownedRows, supplierRows));
    }

    private static void endReadOnlySnapshot(SqlSession session, Throwable primaryFailure) {
        try {
            session.rollback(true);
        } catch (RuntimeException rollbackEx) {
            if (primaryFailure != null) {
                primaryFailure.addSuppressed(rollbackEx);
            } else {
                throw rollbackEx;
            }
        }
    }

    private PermissionRevision executeSingleBumpAttempt(
            String revisionId, String scopeType, String scopeId, LocalDateTime utcUpdatedAt) {
        try (SqlSession session = sessionFactory.openSession(false)) {
            RbacMapper mapper = session.getMapper(RbacMapper.class);
            mapper.upsertBumpPermissionRevision(revisionId, scopeType, scopeId, utcUpdatedAt);
            PermissionRevisionRow row = mapper.selectPermissionRevisionById(revisionId);
            session.commit();
            return toPermissionRevision(Objects.requireNonNull(row, "permission_revision row"));
        }
    }

    private static void pauseBriefly(int attempt) {
        try {
            Thread.sleep(Math.min(25L, 2L * attempt));
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
    }

    private RelationalAccessContext assembleAccessContext(
            AccessUserRow userRow,
            List<AccessBindingDetailRow> bindingRows,
            List<OwnedMerchantAccessRow> ownedRows,
            List<ActiveSupplierAccessRow> supplierRows) {
        String login = cryptoSupport.decryptField(
                IdentityMyBatisSupport.TABLE_USER_ACCOUNT,
                userRow.id(),
                IdentityMyBatisSupport.COL_LOGIN_ENC,
                userRow.loginEnc());
        var platformRoles = new TreeSet<String>();
        var platformPermissions = new TreeSet<String>();
        var merchantBuckets = new TreeMap<String, MerchantBucket>();
        collectBindingRows(userRow.id(), bindingRows, platformRoles, platformPermissions, merchantBuckets);
        collectOwnedMerchantRows(ownedRows, merchantBuckets);
        Map<String, MerchantScope> merchants = buildMerchantScopes(merchantBuckets);
        Map<String, SupplierScope> suppliers = buildSupplierScopes(supplierRows);
        boolean admin = platformRoles.contains(PermissionCatalog.ROLE_ADMIN);
        return new RelationalAccessContext(
                userRow.id(),
                login,
                userRow.enabled(),
                admin,
                userRow.platformRevision(),
                platformRoles,
                platformPermissions,
                merchants,
                suppliers);
    }

    private static void collectBindingRows(
            String userId,
            List<AccessBindingDetailRow> bindingRows,
            Set<String> platformRoles,
            Set<String> platformPermissions,
            Map<String, MerchantBucket> merchantBuckets) {
        String platformPrefix = RoleScopeType.PLATFORM.permissionPrefix();
        String merchantPrefix = RoleScopeType.MERCHANT.permissionPrefix();
        for (AccessBindingDetailRow row : bindingRows) {
            RoleScopeType scope = RoleScopeType.parse(row.scopeType());
            if (scope.isPlatform()) {
                platformRoles.add(row.roleCode());
                addValidPermission(row.permissionCode(), platformPrefix, platformPermissions);
                continue;
            }
            if (row.merchantOwnerId() == null) {
                continue;
            }
            MerchantBucket bucket = merchantBuckets.computeIfAbsent(row.scopeId(),
                    id -> new MerchantBucket(
                            id,
                            row.merchantLegalNameEnc(),
                            row.merchantState(),
                            row.merchantSellerType(),
                            userId.equals(row.merchantOwnerId()),
                            row.merchantRevision()));
            bucket.roles.add(row.roleCode());
            addValidPermission(row.permissionCode(), merchantPrefix, bucket.permissions);
        }
    }

    private static void collectOwnedMerchantRows(
            List<OwnedMerchantAccessRow> ownedRows,
            Map<String, MerchantBucket> merchantBuckets) {
        for (OwnedMerchantAccessRow row : ownedRows) {
            MerchantBucket bucket = merchantBuckets.computeIfAbsent(row.merchantId(),
                    id -> new MerchantBucket(
                            id,
                            row.legalNameEnc(),
                            row.merchantState(),
                            row.sellerType(),
                            true,
                            row.merchantRevision()));
            bucket.owner = true;
        }
    }

    private Map<String, MerchantScope> buildMerchantScopes(Map<String, MerchantBucket> merchantBuckets) {
        var result = new LinkedHashMap<String, MerchantScope>(merchantBuckets.size());
        for (MerchantBucket bucket : merchantBuckets.values()) {
            String merchantName = cryptoSupport.decryptField(
                    IdentityMyBatisSupport.TABLE_MERCHANT,
                    bucket.merchantId,
                    IdentityMyBatisSupport.COL_LEGAL_NAME_ENC,
                    bucket.legalNameEnc);
            if (bucket.owner) {
                bucket.permissions.addAll(ALL_MERCHANT_PERMISSIONS);
            }
            result.put(bucket.merchantId, new MerchantScope(
                    bucket.merchantId,
                    merchantName,
                    bucket.merchantState,
                    SellerType.fromNullable(bucket.sellerType),
                    bucket.owner,
                    bucket.roles,
                    bucket.permissions,
                    bucket.revision));
        }
        return result;
    }

    private static Map<String, SupplierScope> buildSupplierScopes(List<ActiveSupplierAccessRow> supplierRows) {
        var result = new LinkedHashMap<String, SupplierScope>(supplierRows.size());
        for (ActiveSupplierAccessRow row : supplierRows) {
            result.put(row.supplierId(), new SupplierScope(
                    row.supplierId(), row.merchantId(), row.supplierName(), row.state()));
        }
        return result;
    }

    private static void addValidPermission(String permissionCode, String prefix, Set<String> sink) {
        if (permissionCode != null
                && PermissionCatalog.ALL.contains(permissionCode)
                && permissionCode.startsWith(prefix)) {
            sink.add(permissionCode);
        }
    }

    private static void insertRolePermissions(RbacMapper mapper, String roleId, Set<String> permissions) {
        var sorted = new TreeSet<>(permissions);
        for (String permissionCode : sorted) {
            mapper.insertRolePermission(roleId, permissionCode);
        }
    }

    private static List<RoleDefinition> aggregateRoleDefinitions(List<RoleDefinitionFlatRow> rows) {
        var buckets = new LinkedHashMap<String, RoleBucket>();
        for (RoleDefinitionFlatRow row : rows) {
            RoleBucket bucket = buckets.computeIfAbsent(row.id(), ignored -> new RoleBucket(row));
            if (row.permissionCode() != null) {
                bucket.permissions.add(row.permissionCode());
            }
        }
        var result = new ArrayList<RoleDefinition>(buckets.size());
        for (RoleBucket bucket : buckets.values()) {
            RoleDefinitionFlatRow h = bucket.header;
            result.add(new RoleDefinition(
                    h.id(), h.version(), h.scopeType(), h.scopeId(),
                    h.code(), h.name(), bucket.permissions, h.enabled()));
        }
        return List.copyOf(result);
    }

    private static List<RoleBinding> toRoleBindings(List<RoleBindingRow> rows) {
        var result = new ArrayList<RoleBinding>(rows.size());
        for (RoleBindingRow row : rows) {
            result.add(toRoleBinding(row));
        }
        return List.copyOf(result);
    }

    private static RoleBinding toRoleBinding(RoleBindingRow row) {
        return new RoleBinding(
                row.id(), row.version(), row.userId(), row.scopeType(),
                row.scopeId(), row.roleId(), row.enabled());
    }

    private static PermissionRevision toPermissionRevision(PermissionRevisionRow row) {
        return new PermissionRevision(
                row.id(),
                row.version(),
                row.scopeType(),
                row.scopeId(),
                row.revision(),
                IdentityMyBatisSupport.fromUtcDateTime(row.updatedAt()));
    }

    private static final class RoleBucket {
        final RoleDefinitionFlatRow header;
        final Set<String> permissions = new TreeSet<>();

        RoleBucket(RoleDefinitionFlatRow header) {
            this.header = header;
        }
    }

    private static final class MerchantBucket {
        final String merchantId;
        final String legalNameEnc;
        final String merchantState;
        final String sellerType;
        final long revision;
        boolean owner;
        final Set<String> roles = new TreeSet<>();
        final Set<String> permissions = new TreeSet<>();

        MerchantBucket(
                String merchantId,
                String legalNameEnc,
                String merchantState,
                String sellerType,
                boolean owner,
                long revision) {
            this.merchantId = merchantId;
            this.legalNameEnc = legalNameEnc;
            this.merchantState = merchantState;
            this.sellerType = sellerType;
            this.owner = owner;
            this.revision = revision;
        }
    }
}
