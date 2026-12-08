package com.yifulu.market.infrastructure.mybatis.merchant;

import com.yifulu.market.domain.merchant.adapter.repository.StorefrontRelationalRepository;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 商家公开店铺展示资料（{@link Storefront}）受控 MyBatis 关系型仓储适配器。
 *
 * <p>客服电话（{@code service_phone_enc}）与默认自提地址（{@code pickup_address_enc}）
 * 严格按 {@code ("storefront", merchantId, columnName)} 绑定 AAD 加解密。
 */
public final class MyBatisStorefrontRelationalRepository implements StorefrontRelationalRepository {
    static final String TABLE_NAME = "storefront";
    private static final String COL_SERVICE_PHONE = "service_phone_enc";
    private static final String COL_PICKUP_ADDRESS = "pickup_address_enc";

    private final SqlSessionFactory sessionFactory;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisStorefrontRelationalRepository(
            SqlSessionFactory sessionFactory,
            FieldCryptoSupport cryptoSupport) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<Storefront> findByMerchantId(String merchantId) {
        if (merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        try (SqlSession session = sessionFactory.openSession(true)) {
            StorefrontRow row = session.getMapper(StorefrontMapper.class).selectByMerchantId(merchantId.strip());
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        }
    }

    @Override
    public void upsertWithOptimisticLock(Storefront storefront, long expectedVersion) {
        Objects.requireNonNull(storefront, "storefront");
        String merchantId = storefront.merchantId();
        String servicePhoneEnc = encryptOptional(merchantId, COL_SERVICE_PHONE, storefront.servicePhone());
        String pickupAddressEnc = encryptOptional(merchantId, COL_PICKUP_ADDRESS, storefront.pickupAddress());
        LocalDateTime updatedAtUtc = MerchantSqlErrors.toUtcDateTime(storefront.updatedAt());

        if (expectedVersion < 0L) {
            insertInitial(storefront, servicePhoneEnc, pickupAddressEnc, updatedAtUtc);
        } else {
            updateExisting(storefront, expectedVersion, servicePhoneEnc, pickupAddressEnc, updatedAtUtc);
        }
    }

    private void insertInitial(
            Storefront storefront,
            String servicePhoneEnc,
            String pickupAddressEnc,
            LocalDateTime updatedAtUtc) {
        MerchantSqlErrors.requireInitialVersion(storefront.version());
        try (SqlSession session = sessionFactory.openSession(false)) {
            try {
                session.getMapper(StorefrontMapper.class).insertStorefront(
                        storefront.merchantId(),
                        storefront.version(),
                        storefront.ownerId(),
                        storefront.shopName(),
                        storefront.logoRef(),
                        storefront.intro(),
                        servicePhoneEnc,
                        pickupAddressEnc,
                        updatedAtUtc);
                session.commit();
            } catch (RuntimeException ex) {
                session.rollback();
                throw MerchantSqlErrors.translate(ex, CommonErrorCode.VERSION_CONFLICT, List.of());
            }
        }
    }

    private void updateExisting(
            Storefront storefront,
            long expectedVersion,
            String servicePhoneEnc,
            String pickupAddressEnc,
            LocalDateTime updatedAtUtc) {
        MerchantSqlErrors.requireNextVersion(storefront.version(), expectedVersion);
        try (SqlSession session = sessionFactory.openSession(false)) {
            try {
                int updated = session.getMapper(StorefrontMapper.class).updateStorefrontOptimistic(
                        storefront.merchantId(),
                        storefront.shopName(),
                        storefront.logoRef(),
                        storefront.intro(),
                        servicePhoneEnc,
                        pickupAddressEnc,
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

    private String encryptOptional(String merchantId, String columnName, String plaintext) {
        if (plaintext == null || plaintext.isBlank()) {
            return null;
        }
        return cryptoSupport.encryptField(TABLE_NAME, merchantId, columnName, plaintext);
    }

    private Storefront toDomain(StorefrontRow row) {
        String merchantId = row.merchantId();
        String servicePhone = row.servicePhoneEnc() == null
                ? ""
                : cryptoSupport.decryptField(TABLE_NAME, merchantId, COL_SERVICE_PHONE, row.servicePhoneEnc());
        String pickupAddress = row.pickupAddressEnc() == null
                ? ""
                : cryptoSupport.decryptField(TABLE_NAME, merchantId, COL_PICKUP_ADDRESS, row.pickupAddressEnc());
        return new Storefront(
                merchantId,
                row.version(),
                row.ownerId(),
                merchantId,
                row.shopName(),
                row.logoRef(),
                row.intro(),
                servicePhone,
                pickupAddress,
                MerchantSqlErrors.fromUtcDateTime(row.updatedAt()));
    }
}
