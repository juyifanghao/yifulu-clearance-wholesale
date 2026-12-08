package com.yifulu.market.infrastructure.mybatis.merchant;

import com.yifulu.market.domain.merchant.adapter.repository.KeysetPage;
import com.yifulu.market.domain.merchant.adapter.repository.PickupPointRelationalRepository;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 卖家自提网点（{@link PickupPoint}）受控 MyBatis 关系型仓储适配器。
 *
 * <p>核心防线：
 * <ul>
 *   <li>{@link #findByIdAndMerchantId(String, String)} 在 SQL 层显式限定 {@code merchant_id}，阻断跨商家越权；</li>
 *   <li>{@link #listEnabledByMerchantKeyset(String, String, int)} 单次仅执行 1 条 SQL 命中
 *       {@code ix_pickup_point_merchant_enabled (merchant_id, enabled, id)}，仅解密当前页记录；</li>
 *   <li>地址与联系电话严格绑定 {@code ("pickup_point", id, columnName)} AAD 加解密。</li>
 * </ul>
 */
public final class MyBatisPickupPointRelationalRepository implements PickupPointRelationalRepository {
    static final String TABLE_NAME = "pickup_point";
    private static final String COL_ADDRESS = "address_enc";
    private static final String COL_CONTACT_PHONE = "contact_phone_enc";

    private final SqlSessionFactory sessionFactory;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisPickupPointRelationalRepository(
            SqlSessionFactory sessionFactory,
            FieldCryptoSupport cryptoSupport) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<PickupPoint> findById(String pickupPointId) {
        if (pickupPointId == null || pickupPointId.isBlank()) {
            return Optional.empty();
        }
        try (SqlSession session = sessionFactory.openSession(true)) {
            PickupPointEntityRow row = session.getMapper(PickupPointMapper.class).selectById(pickupPointId.strip());
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        }
    }

    @Override
    public Optional<PickupPoint> findByIdAndMerchantId(String pickupPointId, String merchantId) {
        if (pickupPointId == null || pickupPointId.isBlank() || merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        try (SqlSession session = sessionFactory.openSession(true)) {
            PickupPointEntityRow row = session.getMapper(PickupPointMapper.class)
                    .selectByIdAndMerchantId(pickupPointId.strip(), merchantId.strip());
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        }
    }

    @Override
    public void insert(PickupPoint pickupPoint) {
        Objects.requireNonNull(pickupPoint, "pickupPoint");
        MerchantSqlErrors.requireInitialVersion(pickupPoint.version());
        String addressEnc = cryptoSupport.encryptField(
                TABLE_NAME, pickupPoint.id(), COL_ADDRESS, pickupPoint.address());
        String phoneEnc = cryptoSupport.encryptField(
                TABLE_NAME, pickupPoint.id(), COL_CONTACT_PHONE, pickupPoint.contactPhone());
        LocalDateTime updatedAtUtc = MerchantSqlErrors.toUtcDateTime(pickupPoint.updatedAt());

        try (SqlSession session = sessionFactory.openSession(false)) {
            try {
                session.getMapper(PickupPointMapper.class).insertPickupPoint(
                        pickupPoint.id(),
                        pickupPoint.version(),
                        pickupPoint.merchantId(),
                        pickupPoint.name(),
                        addressEnc,
                        phoneEnc,
                        pickupPoint.businessHours(),
                        pickupPoint.enabled(),
                        updatedAtUtc);
                session.commit();
            } catch (RuntimeException ex) {
                session.rollback();
                throw MerchantSqlErrors.translate(ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, List.of());
            }
        }
    }

    @Override
    public void updateWithOptimisticLock(PickupPoint pickupPoint, long expectedVersion) {
        Objects.requireNonNull(pickupPoint, "pickupPoint");
        MerchantSqlErrors.requireNextVersion(pickupPoint.version(), expectedVersion);
        String addressEnc = cryptoSupport.encryptField(
                TABLE_NAME, pickupPoint.id(), COL_ADDRESS, pickupPoint.address());
        String phoneEnc = cryptoSupport.encryptField(
                TABLE_NAME, pickupPoint.id(), COL_CONTACT_PHONE, pickupPoint.contactPhone());
        LocalDateTime updatedAtUtc = MerchantSqlErrors.toUtcDateTime(pickupPoint.updatedAt());

        try (SqlSession session = sessionFactory.openSession(false)) {
            try {
                int updated = session.getMapper(PickupPointMapper.class).updatePickupPointOptimistic(
                        pickupPoint.id(),
                        pickupPoint.merchantId(),
                        pickupPoint.name(),
                        addressEnc,
                        phoneEnc,
                        pickupPoint.businessHours(),
                        pickupPoint.enabled(),
                        updatedAtUtc,
                        expectedVersion);
                BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                session.commit();
            } catch (RuntimeException ex) {
                session.rollback();
                throw MerchantSqlErrors.translate(ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, List.of());
            }
        }
    }

    @Override
    public KeysetPage<PickupPoint> listEnabledByMerchantKeyset(String merchantId, String afterId, int limit) {
        String normalizedMerchantId = MerchantSqlErrors.requireNonBlank(merchantId, "merchantId");
        int pageSize = MerchantSqlErrors.requirePageLimit(limit);
        String safeAfterId = afterId == null ? "" : afterId;
        try (SqlSession session = sessionFactory.openSession(true)) {
            List<PickupPointEntityRow> fetched = session.getMapper(PickupPointMapper.class)
                    .selectEnabledByMerchantKeyset(normalizedMerchantId, safeAfterId, pageSize + 1);
            if (fetched.isEmpty()) {
                return KeysetPage.empty();
            }
            boolean hasMore = fetched.size() > pageSize;
            List<PickupPointEntityRow> pageRows = hasMore ? fetched.subList(0, pageSize) : fetched;
            var items = new ArrayList<PickupPoint>(pageRows.size());
            for (PickupPointEntityRow row : pageRows) {
                items.add(toDomain(row));
            }
            String nextCursor = hasMore ? pageRows.get(pageRows.size() - 1).id() : null;
            return new KeysetPage<>(items, nextCursor, hasMore);
        }
    }

    @Override
    public long countEnabledByMerchant(String merchantId) {
        String normalizedMerchantId = MerchantSqlErrors.requireNonBlank(merchantId, "merchantId");
        try (SqlSession session = sessionFactory.openSession(true)) {
            return session.getMapper(PickupPointMapper.class).countEnabledByMerchant(normalizedMerchantId);
        }
    }

    private PickupPoint toDomain(PickupPointEntityRow row) {
        String id = row.id();
        String address = cryptoSupport.decryptField(TABLE_NAME, id, COL_ADDRESS, row.addressEnc());
        String contactPhone = cryptoSupport.decryptField(TABLE_NAME, id, COL_CONTACT_PHONE, row.contactPhoneEnc());
        return new PickupPoint(
                id,
                row.version(),
                row.merchantId(),
                row.name(),
                address,
                contactPhone,
                row.businessHours(),
                row.enabled(),
                MerchantSqlErrors.fromUtcDateTime(row.updatedAt()));
    }
}
