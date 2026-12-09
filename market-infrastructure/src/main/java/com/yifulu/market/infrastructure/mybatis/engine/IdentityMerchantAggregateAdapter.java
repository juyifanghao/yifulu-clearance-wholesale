package com.yifulu.market.infrastructure.mybatis.engine;

import com.yifulu.market.domain.identity.adapter.repository.RelationalAccessContext;
import com.yifulu.market.domain.identity.model.aggregate.PermissionRevision;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.identity.ActiveSupplierAccessRow;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisRbacRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisUserAccountRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.identity.PermissionRevisionRow;
import com.yifulu.market.infrastructure.mybatis.identity.RbacMapper;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantMapper;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantRow;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisPickupPointRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisStorefrontRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisSupplierRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.PickupPointEntityRow;
import com.yifulu.market.infrastructure.mybatis.merchant.PickupPointMapper;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import org.apache.ibatis.session.SqlSession;

/**
 * 身份权限与商家主数据子域聚合持久化适配器。
 *
 * <p>仅依赖身份与商家子域 MyBatis 仓储，负责 {@code UserAccount}、{@code RoleDefinition}、{@code RoleBinding}、
 * {@code PermissionRevision}、{@code Merchant}、{@code Storefront}、{@code PickupPoint}、{@code Supplier}
 * 及其权限上下文与启用自提点列表查询。
 */
final class IdentityMerchantAggregateAdapter implements SubdomainAggregateAdapter {
    private static final String TABLE_MERCHANT = "merchant";
    private static final String COL_LEGAL_NAME = "legal_name_enc";
    private static final String COL_QUALIFICATION = "qualification_ref_enc";
    private static final String COL_PAYEE_REF = "payee_ref_enc";

    static final Set<Class<? extends Aggregate>> SUPPORTED_TYPES = Set.of(
            UserAccount.class,
            RoleDefinition.class,
            RoleBinding.class,
            PermissionRevision.class,
            Merchant.class,
            Storefront.class,
            PickupPoint.class,
            Supplier.class);

    private final FieldCryptoSupport cryptoSupport;
    private final MyBatisUserAccountRelationalRepository users;
    private final MyBatisRbacRelationalRepository rbac;
    private final MyBatisStorefrontRelationalRepository storefronts;
    private final MyBatisPickupPointRelationalRepository pickupPoints;
    private final MyBatisSupplierRelationalRepository suppliers;
    private final RelationalBatchHydrator batchHydrator;

    IdentityMerchantAggregateAdapter(
            TransactionBoundSqlSessionFactory boundFactory,
            FieldCryptoSupport cryptoSupport,
            Clock clock,
            RelationalBatchHydrator batchHydrator) {
        Objects.requireNonNull(boundFactory, "boundFactory");
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
        Objects.requireNonNull(clock, "clock");
        this.batchHydrator = Objects.requireNonNull(batchHydrator, "batchHydrator");
        this.users = new MyBatisUserAccountRelationalRepository(boundFactory, cryptoSupport, clock);
        this.rbac = new MyBatisRbacRelationalRepository(boundFactory, cryptoSupport, clock);
        this.storefronts = new MyBatisStorefrontRelationalRepository(boundFactory, cryptoSupport);
        this.pickupPoints = new MyBatisPickupPointRelationalRepository(boundFactory, cryptoSupport);
        this.suppliers = new MyBatisSupplierRelationalRepository(boundFactory, cryptoSupport);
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
            case USER_ACCOUNT -> users.findById(id);
            case ROLE_DEFINITION -> rbac.findRoleDefinitionById(id);
            case ROLE_BINDING -> rbac.findRoleBindingById(id);
            case PERMISSION_REVISION -> findPermissionRevisionById(session, id);
            case MERCHANT -> findMerchantById(session, id);
            case STOREFRONT -> storefronts.findByMerchantId(id);
            case PICKUP_POINT -> pickupPoints.findById(id);
            case SUPPLIER -> suppliers.findById(id);
            default -> throw new IllegalArgumentException("Unsupported identity/merchant aggregate: " + type.getName());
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
            case USER_ACCOUNT -> {
                UserAccount account = (UserAccount) aggregate;
                if (isInsert) {
                    users.insert(account);
                } else {
                    users.updateWithOptimisticLock(account, expectedVersion);
                }
            }
            case ROLE_DEFINITION -> {
                RoleDefinition role = (RoleDefinition) aggregate;
                if (isInsert) {
                    rbac.insertRoleDefinition(role);
                } else {
                    rbac.updateRoleDefinitionWithOptimisticLock(role, expectedVersion);
                }
            }
            case ROLE_BINDING -> {
                RoleBinding binding = (RoleBinding) aggregate;
                if (isInsert) {
                    rbac.insertRoleBinding(binding);
                } else {
                    rbac.updateRoleBindingWithOptimisticLock(binding, expectedVersion);
                }
            }
            case PERMISSION_REVISION ->
                savePermissionRevision(session, (PermissionRevision) aggregate, expectedVersion);
            case MERCHANT -> saveMerchant(session, (Merchant) aggregate, expectedVersion);
            case STOREFRONT -> storefronts.upsertWithOptimisticLock((Storefront) aggregate, expectedVersion);
            case PICKUP_POINT -> {
                PickupPoint point = (PickupPoint) aggregate;
                if (isInsert) {
                    pickupPoints.insert(point);
                } else {
                    pickupPoints.updateWithOptimisticLock(point, expectedVersion);
                }
            }
            case SUPPLIER -> {
                Supplier supplier = (Supplier) aggregate;
                if (isInsert) {
                    suppliers.insert(supplier);
                } else {
                    suppliers.updateWithOptimisticLock(supplier, expectedVersion);
                }
            }
            default -> throw new IllegalArgumentException(
                    "Unsupported identity/merchant aggregate: " + aggregate.getClass().getName());
        }
    }

    Optional<RelationalAccessContext> loadAccessContext(String userId) {
        return rbac.loadAccessContext(userId);
    }

    Set<String> findActiveSupplierIdsByUser(SqlSession session, String userId) {
        List<ActiveSupplierAccessRow> rows = session.getMapper(RbacMapper.class)
                .selectActiveSuppliersByUser(userId);
        if (rows.isEmpty()) {
            return Set.of();
        }
        var ids = new LinkedHashSet<String>(rows.size());
        for (ActiveSupplierAccessRow row : rows) {
            ids.add(row.supplierId());
        }
        return Collections.unmodifiableSet(ids);
    }

    List<PickupPoint> listEnabledPickupPointsPage(
            SqlSession session, String merchantId, String afterId, int limit) {
        List<PickupPointEntityRow> rows = session.getMapper(PickupPointMapper.class)
                .selectEnabledByMerchantKeyset(merchantId, afterId, limit);
        if (rows.isEmpty()) {
            return List.of();
        }
        var result = new ArrayList<PickupPoint>(rows.size());
        for (PickupPointEntityRow row : rows) {
            result.add(RelationalBatchConverters.toPickupPoint(cryptoSupport, row));
        }
        return List.copyOf(result);
    }

    private Optional<PermissionRevision> findPermissionRevisionById(SqlSession session, String id) {
        PermissionRevisionRow row = session.getMapper(RbacMapper.class).selectPermissionRevisionById(id);
        if (row == null) {
            return Optional.empty();
        }
        Instant updatedAt = row.updatedAt().toInstant(ZoneOffset.UTC);
        return Optional.of(new PermissionRevision(
                row.id(), row.version(), row.scopeType(), row.scopeId(), row.revision(), updatedAt));
    }

    private void savePermissionRevision(
            SqlSession session, PermissionRevision revision, long expectedVersion) {
        RelationalEngineWriteMapper mapper = session.getMapper(RelationalEngineWriteMapper.class);
        LocalDateTime updatedAtUtc = toUtcDateTime(revision.updatedAt());
        if (expectedVersion == -1L) {
            mapper.insertPermissionRevision(
                    revision.id(),
                    revision.version(),
                    revision.scopeType(),
                    revision.scopeId(),
                    revision.revision(),
                    updatedAtUtc);
            return;
        }
        int updated = mapper.updatePermissionRevisionOptimistic(
                revision.id(), revision.version(), revision.revision(), updatedAtUtc, expectedVersion);
        BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
    }

    private Optional<Merchant> findMerchantById(SqlSession session, String merchantId) {
        MerchantMapper mapper = session.getMapper(MerchantMapper.class);
        MerchantRow row = mapper.selectById(merchantId);
        if (row == null) {
            return Optional.empty();
        }
        List<String> codes = mapper.selectCategoriesByMerchantId(row.id());
        Set<String> categories = codes.isEmpty() ? Set.of() : Collections.unmodifiableSet(new LinkedHashSet<>(codes));
        String legalName = cryptoSupport.decryptField(TABLE_MERCHANT, row.id(), COL_LEGAL_NAME, row.legalNameEnc());
        String qualification = cryptoSupport.decryptField(
                TABLE_MERCHANT, row.id(), COL_QUALIFICATION, row.qualificationRefEnc());
        String payeeRef = row.payeeRefEnc() == null
                ? ""
                : cryptoSupport.decryptField(TABLE_MERCHANT, row.id(), COL_PAYEE_REF, row.payeeRefEnc());
        SellerType sellerType = SellerType.parse(row.sellerType());
        return Optional.of(new Merchant(
                row.id(),
                row.version(),
                row.ownerId(),
                legalName,
                qualification,
                categories,
                Map.of(),
                row.state(),
                row.reason() == null ? "" : row.reason(),
                payeeRef,
                sellerType == SellerType.SELF_OPERATED,
                sellerType));
    }

    private void saveMerchant(SqlSession session, Merchant merchant, long expectedVersion) {
        // 商家收款主体唯一占位由用例层 MerchantPayeeBindings 经 unique_claim 管理，此处不覆盖或删除用例层占位键。
        MerchantMapper mapper = session.getMapper(MerchantMapper.class);
        String id = merchant.id();
        String legalNameEnc = cryptoSupport.encryptField(TABLE_MERCHANT, id, COL_LEGAL_NAME, merchant.legalName());
        String qualificationEnc = cryptoSupport.encryptField(
                TABLE_MERCHANT, id, COL_QUALIFICATION, merchant.qualificationRef());
        String payeeEnc = null;
        String payeeBidx = null;
        if (merchant.payeeRef() != null && !merchant.payeeRef().isBlank()) {
            FieldCryptoSupport.EncryptedField encrypted = cryptoSupport.encryptWithBlindIndex(
                    TABLE_MERCHANT, id, COL_PAYEE_REF, BlindIndexScope.PAYEE_REF, merchant.payeeRef().strip());
            payeeEnc = encrypted.ciphertext();
            payeeBidx = encrypted.blindIndex();
        }
        String reason = merchant.reason() == null ? "" : merchant.reason();
        if (expectedVersion == -1L) {
            mapper.insertMerchant(
                    id, merchant.version(), merchant.ownerId(), legalNameEnc, qualificationEnc,
                    merchant.state(), reason, payeeEnc, payeeBidx, merchant.sellerType().name());
            writeMerchantCategories(mapper, id, merchant.categories(), false);
            return;
        }
        int updated = mapper.updateMerchantOptimistic(
                id, legalNameEnc, qualificationEnc, merchant.state(), reason,
                payeeEnc, payeeBidx, merchant.sellerType().name(), expectedVersion);
        BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
        writeMerchantCategories(mapper, id, merchant.categories(), true);
    }

    private static void writeMerchantCategories(
            MerchantMapper mapper, String merchantId, Set<String> categories, boolean replaceExisting) {
        if (replaceExisting) {
            mapper.deleteCategoriesByMerchantId(merchantId);
        }
        for (String categoryCode : new TreeSet<>(categories)) {
            mapper.insertCategory(merchantId, categoryCode);
        }
    }

    private static LocalDateTime toUtcDateTime(Instant instant) {
        return LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    private static void requireSupported(Class<? extends Aggregate> type) {
        if (!SUPPORTED_TYPES.contains(type)) {
            throw new IllegalArgumentException("Unsupported identity/merchant aggregate: " + type.getName());
        }
    }
}
