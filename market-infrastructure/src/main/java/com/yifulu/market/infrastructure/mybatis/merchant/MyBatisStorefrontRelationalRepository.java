package com.yifulu.market.infrastructure.mybatis.merchant;

import com.fasterxml.jackson.core.type.TypeReference;
import com.yifulu.market.domain.merchant.adapter.repository.StorefrontRelationalRepository;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.trade.model.valobj.FreightPolicy;
import com.yifulu.market.domain.trade.model.valobj.StorefrontFreightConfig;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisJson;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 商家公开店铺展示资料（{@link Storefront}）受控 MyBatis 关系型仓储适配器。
 */
public final class MyBatisStorefrontRelationalRepository implements StorefrontRelationalRepository {
    private static final TypeReference<PersistedFreightConfig> FREIGHT_CONFIG_TYPE = new TypeReference<>() {
    };

    private record PersistedFreightConfig(
            FreightPolicy defaultPolicy,
            Map<String, FreightPolicy> listingPolicies) {}

    private final SpringMyBatisTx tx;

    public MyBatisStorefrontRelationalRepository(SqlSessionFactory sessionFactory) {
        this(SpringMyBatisTx.of(sessionFactory));
    }

    public MyBatisStorefrontRelationalRepository(
            SqlSessionFactory sessionFactory,
            FieldCryptoSupport cryptoSupport) {
        this(SpringMyBatisTx.of(sessionFactory));
    }

    public MyBatisStorefrontRelationalRepository(SpringMyBatisTx tx) {
        this.tx = Objects.requireNonNull(tx, "tx");
    }

    public MyBatisStorefrontRelationalRepository(
            SpringMyBatisTx tx,
            FieldCryptoSupport cryptoSupport) {
        this(tx);
    }

    @Override
    public Optional<Storefront> findByMerchantId(String merchantId) {
        if (merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        return tx.inSingleRead(session -> {
            StorefrontRow row = session.getMapper(StorefrontMapper.class).selectByMerchantId(merchantId.strip());
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public void upsertWithOptimisticLock(Storefront storefront, long expectedVersion) {
        Objects.requireNonNull(storefront, "storefront");
        String servicePhone = nullableText(storefront.servicePhone());
        String pickupAddress = nullableText(storefront.pickupAddress());
        LocalDateTime updatedAtUtc = MerchantSqlErrors.toUtcDateTime(storefront.updatedAt());
        String freightConfigJson = serializeFreightConfig(storefront.freightConfig());

        if (expectedVersion < 0L) {
            insertInitial(storefront, servicePhone, pickupAddress, updatedAtUtc, freightConfigJson);
        } else {
            updateExisting(storefront, expectedVersion, servicePhone, pickupAddress, updatedAtUtc, freightConfigJson);
        }
    }

    private void insertInitial(
            Storefront storefront,
            String servicePhone,
            String pickupAddress,
            LocalDateTime updatedAtUtc,
            String freightConfigJson) {
        MerchantSqlErrors.requireInitialVersion(storefront.version());
        try {
            tx.inWriteTransaction(session -> {
                session.getMapper(StorefrontMapper.class).insertStorefront(
                        storefront.merchantId(),
                        storefront.version(),
                        storefront.ownerId(),
                        storefront.shopName(),
                        storefront.logoRef(),
                        storefront.intro(),
                        servicePhone,
                        pickupAddress,
                        updatedAtUtc,
                        freightConfigJson);
                return null;
            });
        } catch (RuntimeException ex) {
            throw MerchantSqlErrors.translate(ex, CommonErrorCode.VERSION_CONFLICT, List.of());
        }
    }

    private void updateExisting(
            Storefront storefront,
            long expectedVersion,
            String servicePhone,
            String pickupAddress,
            LocalDateTime updatedAtUtc,
            String freightConfigJson) {
        MerchantSqlErrors.requireNextVersion(storefront.version(), expectedVersion);
        try {
            tx.inWriteTransaction(session -> {
                int updated = session.getMapper(StorefrontMapper.class).updateStorefrontOptimistic(
                        storefront.merchantId(),
                        storefront.shopName(),
                        storefront.logoRef(),
                        storefront.intro(),
                        servicePhone,
                        pickupAddress,
                        updatedAtUtc,
                        freightConfigJson,
                        expectedVersion);
                BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                return null;
            });
        } catch (RuntimeException ex) {
            throw MerchantSqlErrors.translate(ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, List.of());
        }
    }

    private static String nullableText(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        return value;
    }

    static String serializeFreightConfig(StorefrontFreightConfig config) {
        if (config == null || config.isEmpty()) {
            return null;
        }
        return MyBatisJson.writeValue(
                new PersistedFreightConfig(config.defaultPolicy(), config.listingPolicies()));
    }

    static StorefrontFreightConfig deserializeFreightConfig(String json) {
        if (json == null || json.isBlank()) {
            return StorefrontFreightConfig.empty();
        }
        PersistedFreightConfig persisted = MyBatisJson.readValue(json, FREIGHT_CONFIG_TYPE);
        if (persisted == null) {
            return StorefrontFreightConfig.empty();
        }
        return new StorefrontFreightConfig(persisted.defaultPolicy(), persisted.listingPolicies());
    }

    public static Storefront toDomain(StorefrontRow row) {
        String merchantId = row.merchantId();
        return new Storefront(
                merchantId,
                row.version(),
                row.ownerId(),
                merchantId,
                row.shopName(),
                row.logoRef(),
                row.intro(),
                row.servicePhone() == null ? "" : row.servicePhone(),
                row.pickupAddress() == null ? "" : row.pickupAddress(),
                MerchantSqlErrors.fromUtcDateTime(row.updatedAt()),
                deserializeFreightConfig(row.freightConfigJson()));
    }
}
