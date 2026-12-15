package com.yifulu.market.infrastructure.mybatis.merchant;

import com.yifulu.market.domain.merchant.adapter.repository.KeysetPage;
import com.yifulu.market.domain.merchant.adapter.repository.PickupPointRelationalRepository;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 卖家自提网点（{@link PickupPoint}）受控 MyBatis 关系型仓储适配器。
 */
public final class MyBatisPickupPointRelationalRepository implements PickupPointRelationalRepository {
    private final SpringMyBatisTx tx;

    public MyBatisPickupPointRelationalRepository(SqlSessionFactory sessionFactory) {
        this(SpringMyBatisTx.of(sessionFactory));
    }

    public MyBatisPickupPointRelationalRepository(
            SqlSessionFactory sessionFactory,
            FieldCryptoSupport cryptoSupport) {
        this(SpringMyBatisTx.of(sessionFactory));
    }

    public MyBatisPickupPointRelationalRepository(SpringMyBatisTx tx) {
        this.tx = Objects.requireNonNull(tx, "tx");
    }

    public MyBatisPickupPointRelationalRepository(
            SpringMyBatisTx tx,
            FieldCryptoSupport cryptoSupport) {
        this(tx);
    }

    @Override
    public Optional<PickupPoint> findById(String pickupPointId) {
        if (pickupPointId == null || pickupPointId.isBlank()) {
            return Optional.empty();
        }
        return tx.inSingleRead(session -> {
            PickupPointEntityRow row = session.getMapper(PickupPointMapper.class).selectById(pickupPointId.strip());
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<PickupPoint> findByIdAndMerchantId(String pickupPointId, String merchantId) {
        if (pickupPointId == null || pickupPointId.isBlank() || merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        return tx.inSingleRead(session -> {
            PickupPointEntityRow row = session.getMapper(PickupPointMapper.class)
                    .selectByIdAndMerchantId(pickupPointId.strip(), merchantId.strip());
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public void insert(PickupPoint pickupPoint) {
        Objects.requireNonNull(pickupPoint, "pickupPoint");
        MerchantSqlErrors.requireInitialVersion(pickupPoint.version());
        LocalDateTime updatedAtUtc = MerchantSqlErrors.toUtcDateTime(pickupPoint.updatedAt());
        try {
            tx.inWriteTransaction(session -> {
                session.getMapper(PickupPointMapper.class).insertPickupPoint(
                        pickupPoint.id(),
                        pickupPoint.version(),
                        pickupPoint.merchantId(),
                        pickupPoint.name(),
                        pickupPoint.address(),
                        pickupPoint.contactPhone(),
                        pickupPoint.businessHours(),
                        pickupPoint.enabled(),
                        updatedAtUtc,
                        pickupPoint.supportsHeavyClearance());
                return null;
            });
        } catch (RuntimeException ex) {
            throw MerchantSqlErrors.translate(ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, List.of());
        }
    }

    @Override
    public void updateWithOptimisticLock(PickupPoint pickupPoint, long expectedVersion) {
        Objects.requireNonNull(pickupPoint, "pickupPoint");
        MerchantSqlErrors.requireNextVersion(pickupPoint.version(), expectedVersion);
        LocalDateTime updatedAtUtc = MerchantSqlErrors.toUtcDateTime(pickupPoint.updatedAt());
        try {
            tx.inWriteTransaction(session -> {
                int updated = session.getMapper(PickupPointMapper.class).updatePickupPointOptimistic(
                        pickupPoint.id(),
                        pickupPoint.merchantId(),
                        pickupPoint.name(),
                        pickupPoint.address(),
                        pickupPoint.contactPhone(),
                        pickupPoint.businessHours(),
                        pickupPoint.enabled(),
                        updatedAtUtc,
                        pickupPoint.supportsHeavyClearance(),
                        expectedVersion);
                BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                return null;
            });
        } catch (RuntimeException ex) {
            throw MerchantSqlErrors.translate(ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, List.of());
        }
    }

    @Override
    public KeysetPage<PickupPoint> listEnabledByMerchantKeyset(String merchantId, String afterId, int limit) {
        String normalizedMerchantId = MerchantSqlErrors.requireNonBlank(merchantId, "merchantId");
        int pageSize = MerchantSqlErrors.requirePageLimit(limit);
        String safeAfterId = afterId == null ? "" : afterId;
        return tx.inSingleRead(session -> {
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
        });
    }

    @Override
    public long countEnabledByMerchant(String merchantId) {
        String normalizedMerchantId = MerchantSqlErrors.requireNonBlank(merchantId, "merchantId");
        return tx.inSingleRead(session -> session.getMapper(PickupPointMapper.class)
                .countEnabledByMerchant(normalizedMerchantId));
    }

    public static PickupPoint toDomain(PickupPointEntityRow row) {
        return new PickupPoint(
                row.id(),
                row.version(),
                row.merchantId(),
                row.name(),
                row.address(),
                row.contactPhone(),
                row.businessHours(),
                row.enabled(),
                MerchantSqlErrors.fromUtcDateTime(row.updatedAt()),
                row.supportsHeavyClearance());
    }
}
