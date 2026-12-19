package com.yifulu.market.infrastructure.mybatis.trade;

import com.yifulu.market.domain.trade.adapter.repository.BuyerAddressStore;
import com.yifulu.market.domain.trade.model.valobj.BuyerAddress;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.mybatis.spring.SqlSessionTemplate;

/**
 * 买家云端收货地址簿（{@code buyer_address}）MyBatis 持久化实现。
 *
 * <p>收货手机号强制使用 {@link FieldCryptoSupport}（AES-256-GCM + AAD 绑定主键 {@code id}）加密存储于
 * {@code phone_enc} 列，严禁明文落盘。
 */
public final class MyBatisBuyerAddressStore implements BuyerAddressStore {
    private static final String TABLE_NAME = "buyer_address";
    private static final String PHONE_COLUMN = "phone_enc";

    private final SqlSessionTemplate sqlSession;
    private final FieldCryptoSupport crypto;

    public MyBatisBuyerAddressStore(SqlSessionTemplate sqlSession, FieldCryptoSupport crypto) {
        this.sqlSession = Objects.requireNonNull(sqlSession, "sqlSession");
        this.crypto = Objects.requireNonNull(crypto, "crypto");
    }

    @Override
    public List<BuyerAddress> listByOwner(String ownerId) {
        if (ownerId == null || ownerId.isBlank()) {
            return List.of();
        }
        return sqlSession.getMapper(BuyerAddressMapper.class)
                .selectByOwner(ownerId.strip())
                .stream()
                .map(this::toDomain)
                .toList();
    }

    @Override
    public Optional<BuyerAddress> findByIdAndOwner(String id, String ownerId) {
        if (id == null || id.isBlank() || ownerId == null || ownerId.isBlank()) {
            return Optional.empty();
        }
        BuyerAddressRow row = sqlSession.getMapper(BuyerAddressMapper.class)
                .selectByIdAndOwner(id.strip(), ownerId.strip());
        if (row == null || !id.strip().equals(row.id())) {
            return Optional.empty();
        }
        return Optional.of(toDomain(row));
    }

    @Override
    public int countByOwner(String ownerId) {
        if (ownerId == null || ownerId.isBlank()) {
            return 0;
        }
        return sqlSession.getMapper(BuyerAddressMapper.class).countByOwner(ownerId.strip());
    }

    @Override
    public void insert(BuyerAddress address) {
        Objects.requireNonNull(address, "address");
        String phoneEnc = crypto.encryptField(TABLE_NAME, address.id(), PHONE_COLUMN, address.phone());
        LocalDateTime createdAt = TradeMyBatisSupport.toUtcDateTime(address.createdAt());
        LocalDateTime updatedAt = TradeMyBatisSupport.toUtcDateTime(address.updatedAt());
        sqlSession.getMapper(BuyerAddressMapper.class).insertAddress(
                address.id(),
                address.version(),
                address.ownerId(),
                address.receiver(),
                phoneEnc,
                address.address(),
                address.isDefault() ? 1 : 0,
                createdAt,
                updatedAt);
    }

    @Override
    public boolean updateOptimistic(BuyerAddress address, long expectedVersion) {
        Objects.requireNonNull(address, "address");
        String phoneEnc = crypto.encryptField(TABLE_NAME, address.id(), PHONE_COLUMN, address.phone());
        LocalDateTime updatedAt = TradeMyBatisSupport.toUtcDateTime(address.updatedAt());
        return sqlSession.getMapper(BuyerAddressMapper.class).updateAddressOptimistic(
                address.id(),
                address.ownerId(),
                address.receiver(),
                phoneEnc,
                address.address(),
                address.isDefault() ? 1 : 0,
                updatedAt,
                expectedVersion) == 1;
    }

    @Override
    public void clearDefaultByOwner(String ownerId, String excludeId) {
        if (ownerId == null || ownerId.isBlank()) {
            return;
        }
        sqlSession.getMapper(BuyerAddressMapper.class).clearDefaultByOwner(
                ownerId.strip(), excludeId == null ? "" : excludeId.strip());
    }

    @Override
    public void markDefaultByIdAndOwner(String id, String ownerId, Instant updatedAt) {
        if (id == null || id.isBlank() || ownerId == null || ownerId.isBlank()) {
            return;
        }
        sqlSession.getMapper(BuyerAddressMapper.class).markDefaultByIdAndOwner(
                id.strip(), ownerId.strip(), TradeMyBatisSupport.toUtcDateTime(updatedAt));
    }

    @Override
    public boolean deleteByIdAndOwner(String id, String ownerId) {
        if (id == null || id.isBlank() || ownerId == null || ownerId.isBlank()) {
            return false;
        }
        return sqlSession.getMapper(BuyerAddressMapper.class)
                .deleteByIdAndOwner(id.strip(), ownerId.strip()) == 1;
    }

    @Override
    public int deleteAllByOwner(String ownerId) {
        if (ownerId == null || ownerId.isBlank()) {
            return 0;
        }
        return sqlSession.getMapper(BuyerAddressMapper.class).deleteAllByOwner(ownerId.strip());
    }

    private BuyerAddress toDomain(BuyerAddressRow row) {
        String phone = crypto.decryptField(TABLE_NAME, row.id(), PHONE_COLUMN, row.phoneEnc());
        return new BuyerAddress(
                row.id(),
                row.version(),
                row.ownerId(),
                row.receiver(),
                phone,
                row.address(),
                row.isDefault(),
                TradeMyBatisSupport.toInstant(row.createdAt()),
                TradeMyBatisSupport.toInstant(row.updatedAt()));
    }
}
