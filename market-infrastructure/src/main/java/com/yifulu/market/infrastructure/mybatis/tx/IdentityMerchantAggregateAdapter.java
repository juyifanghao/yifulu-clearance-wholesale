package com.yifulu.market.infrastructure.mybatis.tx;

import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.mybatis.identity.ActiveSupplierAccessRow;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisUserAccountRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.identity.UserAccountMapper;
import com.yifulu.market.infrastructure.mybatis.identity.UserRoleMapper;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisMerchantRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisPickupPointRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisStorefrontRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisSupplierRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.PickupPointEntityRow;
import com.yifulu.market.infrastructure.mybatis.merchant.PickupPointMapper;
import java.time.Clock;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.apache.ibatis.session.SqlSession;

/**
 * 身份与商家主数据子域聚合持久化适配器。
 *
 * <p>基于 V1 透明基线，负责 {@code UserAccount}、{@code Merchant}、{@code Storefront}、
 * {@code PickupPoint}、{@code Supplier} 及用户唯一键点查、启用自提点列表与代发供应商归属查询。
 */
public final class IdentityMerchantAggregateAdapter implements SubdomainAggregateAdapter {
    static final Set<Class<? extends Aggregate>> SUPPORTED_TYPES = Set.of(
            UserAccount.class,
            Merchant.class,
            Storefront.class,
            PickupPoint.class,
            Supplier.class);

    private final FieldCryptoSupport cryptoSupport;
    private final MyBatisUserAccountRelationalRepository users;
    private final MyBatisMerchantRelationalRepository merchants;
    private final MyBatisStorefrontRelationalRepository storefronts;
    private final MyBatisPickupPointRelationalRepository pickupPoints;
    private final MyBatisSupplierRelationalRepository suppliers;
    private final RelationalBatchHydrator batchHydrator;

    IdentityMerchantAggregateAdapter(
            SpringMyBatisTx tx,
            FieldCryptoSupport cryptoSupport,
            Clock clock,
            RelationalBatchHydrator batchHydrator) {
        Objects.requireNonNull(tx, "tx");
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
        Objects.requireNonNull(clock, "clock");
        this.batchHydrator = Objects.requireNonNull(batchHydrator, "batchHydrator");
        this.users = new MyBatisUserAccountRelationalRepository(tx, cryptoSupport, clock);
        this.merchants = new MyBatisMerchantRelationalRepository(tx, cryptoSupport);
        this.storefronts = new MyBatisStorefrontRelationalRepository(tx, cryptoSupport);
        this.pickupPoints = new MyBatisPickupPointRelationalRepository(tx, cryptoSupport);
        this.suppliers = new MyBatisSupplierRelationalRepository(tx, cryptoSupport);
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
            case MERCHANT -> merchants.findById(id);
            case STOREFRONT -> storefronts.findByMerchantId(id);
            case PICKUP_POINT -> pickupPoints.findById(id);
            case SUPPLIER -> suppliers.findById(id);
            default -> throw new IllegalArgumentException("Unsupported identity/merchant aggregate: " + type.getName());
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
        Optional<? extends Aggregate> nativeLocked = switch (RelationalAggregateTable.of(type)) {
            case USER_ACCOUNT -> users.findByIdForUpdate(id);
            case MERCHANT -> merchants.findByIdForUpdate(id);
            default -> null;
        };
        if (nativeLocked != null) {
            return (Optional<T>) nativeLocked;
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
            case USER_ACCOUNT -> {
                UserAccount account = (UserAccount) aggregate;
                if (isInsert) {
                    users.insert(account);
                } else {
                    users.updateWithOptimisticLock(account, expectedVersion);
                }
            }
            case MERCHANT -> {
                Merchant merchant = (Merchant) aggregate;
                if (isInsert) {
                    merchants.insert(merchant);
                } else {
                    merchants.updateWithOptimisticLock(merchant, expectedVersion);
                }
            }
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

    Optional<String> findUserIdByLogin(SqlSession session, String normalizedLogin) {
        if (normalizedLogin == null || normalizedLogin.isBlank()) {
            return Optional.empty();
        }
        return Optional.ofNullable(session.getMapper(UserAccountMapper.class)
                .selectIdByLogin(normalizedLogin.strip().toLowerCase(Locale.ROOT)));
    }

    Optional<String> findUserIdByOpenId(SqlSession session, String openId) {
        if (openId == null || openId.isBlank()) {
            return Optional.empty();
        }
        return Optional.ofNullable(session.getMapper(UserAccountMapper.class).selectIdByOpenId(openId.strip()));
    }

    Optional<String> findUserIdByPhone(SqlSession session, String phone) {
        if (phone == null || phone.isBlank()) {
            return Optional.empty();
        }
        String phoneBidx = cryptoSupport.blindIndex(BlindIndexScope.PHONE, phone.strip());
        return Optional.ofNullable(session.getMapper(UserAccountMapper.class).selectIdByPhoneBidx(phoneBidx));
    }

    Set<String> findActiveSupplierIdsByUser(SqlSession session, String userId) {
        List<ActiveSupplierAccessRow> rows = session.getMapper(UserRoleMapper.class)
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

    public List<PickupPoint> listEnabledPickupPointsPage(
            SqlSession session, String merchantId, String afterId, int limit) {
        List<PickupPointEntityRow> rows = session.getMapper(PickupPointMapper.class)
                .selectEnabledByMerchantKeyset(merchantId, afterId, limit);
        if (rows.isEmpty()) {
            return List.of();
        }
        var result = new ArrayList<PickupPoint>(rows.size());
        for (PickupPointEntityRow row : rows) {
            result.add(MyBatisPickupPointRelationalRepository.toDomain(row));
        }
        return List.copyOf(result);
    }

    private static void requireSupported(Class<? extends Aggregate> type) {
        if (!SUPPORTED_TYPES.contains(type)) {
            throw new IllegalArgumentException("Unsupported identity/merchant aggregate: " + type.getName());
        }
    }
}
