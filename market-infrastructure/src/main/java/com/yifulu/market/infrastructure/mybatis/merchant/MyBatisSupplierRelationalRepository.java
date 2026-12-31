package com.yifulu.market.infrastructure.mybatis.merchant;

import com.yifulu.market.domain.merchant.adapter.repository.SupplierRelationalRepository;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.SupplierState;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 代发供应商（{@link Supplier}）受控 MyBatis 关系型仓储适配器。
 */
public final class MyBatisSupplierRelationalRepository implements SupplierRelationalRepository {
    private static final List<String> API_KEY_UNIQUE_HINTS = List.of("uk_supplier_api_key_hash", "api_key_hash");
    private static final int BATCH_SIZE = 200;

    private final SpringMyBatisTx tx;

    public MyBatisSupplierRelationalRepository(SqlSessionFactory sessionFactory) {
        this(SpringMyBatisTx.of(sessionFactory));
    }

    public MyBatisSupplierRelationalRepository(
            SqlSessionFactory sessionFactory,
            FieldCryptoSupport cryptoSupport) {
        this(SpringMyBatisTx.of(sessionFactory));
    }

    public MyBatisSupplierRelationalRepository(SpringMyBatisTx tx) {
        this.tx = Objects.requireNonNull(tx, "tx");
    }

    public MyBatisSupplierRelationalRepository(
            SpringMyBatisTx tx,
            FieldCryptoSupport cryptoSupport) {
        this(tx);
    }

    @Override
    public Optional<Supplier> findById(String supplierId) {
        if (supplierId == null || supplierId.isBlank()) {
            return Optional.empty();
        }
        return tx.inReadSnapshot(session -> {
            SupplierMapper mapper = session.getMapper(SupplierMapper.class);
            SupplierRow row = mapper.selectById(supplierId.strip());
            return row == null ? Optional.empty() : Optional.of(toDomain(row, loadMembers(mapper, row.id())));
        });
    }

    @Override
    public Optional<Supplier> findByIdAndMerchantId(String supplierId, String merchantId) {
        if (supplierId == null || supplierId.isBlank() || merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        return tx.inReadSnapshot(session -> {
            SupplierMapper mapper = session.getMapper(SupplierMapper.class);
            SupplierRow row = mapper.selectByIdAndMerchantId(supplierId.strip(), merchantId.strip());
            return row == null ? Optional.empty() : Optional.of(toDomain(row, loadMembers(mapper, row.id())));
        });
    }

    @Override
    public Optional<Supplier> findActiveByApiKeyHash(String apiKeyHash) {
        if (apiKeyHash == null || apiKeyHash.isBlank()) {
            return Optional.empty();
        }
        String candidateHash = apiKeyHash.strip().toLowerCase(Locale.ROOT);
        return tx.inReadSnapshot(session -> {
            SupplierMapper mapper = session.getMapper(SupplierMapper.class);
            SupplierRow row = mapper.selectActiveByApiKeyHash(candidateHash);
            if (row == null || row.apiKeyHash() == null || !SupplierState.parse(row.state()).isActive()) {
                return Optional.empty();
            }
            String storedHash = row.apiKeyHash().strip().toLowerCase(Locale.ROOT);
            if (storedHash.isBlank() || !MessageDigest.isEqual(
                    storedHash.getBytes(StandardCharsets.UTF_8),
                    candidateHash.getBytes(StandardCharsets.UTF_8))) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row, loadMembers(mapper, row.id())));
        });
    }

    @Override
    public void insert(Supplier supplier) {
        Objects.requireNonNull(supplier, "supplier");
        MerchantSqlErrors.requireInitialVersion(supplier.version());
        try {
            tx.inWriteTransaction(session -> {
                SupplierMapper mapper = session.getMapper(SupplierMapper.class);
                mapper.insertSupplier(
                        supplier.id(),
                        supplier.version(),
                        supplier.merchantId(),
                        supplier.name(),
                        nullableText(supplier.contactName()),
                        nullableText(supplier.contactPhone()),
                        supplier.state(),
                        normalizeApiKeyHash(supplier.apiKeyHash()),
                        supplier.apiKeyPrefix(),
                        nullableText(supplier.note()));
                insertMembers(mapper, supplier.id(), supplier.memberUserIds());
                return null;
            });
        } catch (RuntimeException ex) {
            throw MerchantSqlErrors.translate(
                    ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, API_KEY_UNIQUE_HINTS);
        }
    }

    @Override
    public void updateWithOptimisticLock(Supplier supplier, long expectedVersion) {
        Objects.requireNonNull(supplier, "supplier");
        MerchantSqlErrors.requireNextVersion(supplier.version(), expectedVersion);
        try {
            tx.inWriteTransaction(session -> {
                SupplierMapper mapper = session.getMapper(SupplierMapper.class);
                int updated = mapper.updateSupplierOptimistic(
                        supplier.id(),
                        supplier.merchantId(),
                        supplier.name(),
                        nullableText(supplier.contactName()),
                        nullableText(supplier.contactPhone()),
                        supplier.state(),
                        normalizeApiKeyHash(supplier.apiKeyHash()),
                        supplier.apiKeyPrefix(),
                        nullableText(supplier.note()),
                        expectedVersion);
                BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                syncMembersDiff(mapper, supplier.id(), supplier.memberUserIds());
                return null;
            });
        } catch (RuntimeException ex) {
            throw MerchantSqlErrors.translate(
                    ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, API_KEY_UNIQUE_HINTS);
        }
    }

    @Override
    public List<Supplier> listByMerchant(String merchantId, String state, int limit) {
        String normalizedMerchantId = MerchantSqlErrors.requireNonBlank(merchantId, "merchantId");
        int maxRows = MerchantSqlErrors.requirePageLimit(limit);
        String normalizedState = (state == null || state.isBlank()) ? null : SupplierState.parse(state).name();
        return tx.inReadSnapshot(session -> {
            SupplierMapper mapper = session.getMapper(SupplierMapper.class);
            List<SupplierRow> rows = normalizedState == null
                    ? mapper.selectByMerchantAllStates(normalizedMerchantId, maxRows)
                    : mapper.selectByMerchantAndState(normalizedMerchantId, normalizedState, maxRows);
            return hydrateBatch(mapper, rows);
        });
    }

    @Override
    public List<Supplier> listActiveByMemberUserId(String userId) {
        if (userId == null || userId.isBlank()) {
            return List.of();
        }
        return tx.inReadSnapshot(session -> {
            SupplierMapper mapper = session.getMapper(SupplierMapper.class);
            List<SupplierRow> rows = mapper.selectActiveByMemberUserId(userId.strip());
            return hydrateBatch(mapper, rows);
        });
    }

    private static String nullableText(String value) {
        return (value == null || value.isBlank()) ? null : value;
    }

    private static String normalizeApiKeyHash(String apiKeyHash) {
        if (apiKeyHash == null || apiKeyHash.isBlank()) {
            return null;
        }
        return apiKeyHash.strip().toLowerCase(Locale.ROOT);
    }

    private static void insertMembers(SupplierMapper mapper, String supplierId, Set<String> memberUserIds) {
        if (memberUserIds.isEmpty()) {
            return;
        }
        List<String> sorted = new ArrayList<>(new TreeSet<>(memberUserIds));
        for (int start = 0; start < sorted.size(); start += BATCH_SIZE) {
            mapper.insertMembers(supplierId, sorted.subList(start, Math.min(start + BATCH_SIZE, sorted.size())));
        }
    }

    private static void syncMembersDiff(SupplierMapper mapper, String supplierId, Set<String> memberUserIds) {
        Set<String> existing = new TreeSet<>(mapper.selectMemberUserIdsBySupplierId(supplierId));
        Set<String> desired = new TreeSet<>(memberUserIds);
        var toDelete = new ArrayList<String>();
        for (String userId : existing) {
            if (!desired.contains(userId)) {
                toDelete.add(userId);
            }
        }
        var toInsert = new ArrayList<String>();
        for (String userId : desired) {
            if (!existing.contains(userId)) {
                toInsert.add(userId);
            }
        }
        for (int start = 0; start < toDelete.size(); start += BATCH_SIZE) {
            mapper.deleteMembers(supplierId, toDelete.subList(start, Math.min(start + BATCH_SIZE, toDelete.size())));
        }
        for (int start = 0; start < toInsert.size(); start += BATCH_SIZE) {
            mapper.insertMembers(supplierId, toInsert.subList(start, Math.min(start + BATCH_SIZE, toInsert.size())));
        }
    }

    private static Set<String> loadMembers(SupplierMapper mapper, String supplierId) {
        List<String> userIds = mapper.selectMemberUserIdsBySupplierId(supplierId);
        return userIds.isEmpty() ? Set.of() : Collections.unmodifiableSet(new LinkedHashSet<>(userIds));
    }

    private List<Supplier> hydrateBatch(SupplierMapper mapper, List<SupplierRow> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        List<String> supplierIds = rows.stream().map(SupplierRow::id).toList();
        List<SupplierMemberRow> memberRows = mapper.selectMembersBySupplierIds(supplierIds);
        Map<String, Set<String>> membersBySupplier = new LinkedHashMap<>();
        for (SupplierMemberRow memberRow : memberRows) {
            membersBySupplier.computeIfAbsent(memberRow.supplierId(), ignored -> new LinkedHashSet<>())
                    .add(memberRow.userId());
        }
        var result = new ArrayList<Supplier>(rows.size());
        for (SupplierRow row : rows) {
            result.add(toDomain(row, membersBySupplier.getOrDefault(row.id(), Set.of())));
        }
        return List.copyOf(result);
    }

    public static Supplier toDomain(SupplierRow row, Set<String> memberUserIds) {
        return new Supplier(
                row.id(),
                row.version(),
                row.merchantId(),
                row.name(),
                row.contactName() == null ? "" : row.contactName(),
                row.contactPhone() == null ? "" : row.contactPhone(),
                row.state(),
                memberUserIds,
                row.apiKeyHash() == null ? "" : row.apiKeyHash(),
                row.apiKeyPrefix(),
                row.note() == null ? "" : row.note());
    }
}
