package com.yifulu.market.infrastructure.mybatis.merchant;

import com.yifulu.market.domain.merchant.adapter.repository.SupplierRelationalRepository;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.SupplierState;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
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
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 代发供应商（{@link Supplier}）受控 MyBatis 关系型仓储适配器。
 *
 * <p>核心防线：
 * <ul>
 *   <li>联系人姓名、电话、API Key 哈希与内部备注均按 {@code ("supplier", supplierId, columnName)} AAD 加密；</li>
 *   <li>{@link #findActiveByApiKeyHash(String)} 走 {@code uk_supplier_api_key_bidx} 精确反查后，
 *       对解密哈希执行 {@link MessageDigest#isEqual(byte[], byte[])} 常量时间比对，拒绝停用或已吊销密钥供应商；</li>
 *   <li>{@code supplier_member} 成员子表随写入同事务原子维护，列表查询采用批量 {@code IN} 消除 N+1。</li>
 * </ul>
 */
public final class MyBatisSupplierRelationalRepository implements SupplierRelationalRepository {
    static final String TABLE_NAME = "supplier";
    private static final String COL_CONTACT_NAME = "contact_name_enc";
    private static final String COL_CONTACT_PHONE = "contact_phone_enc";
    private static final String COL_API_KEY_HASH = "api_key_hash_enc";
    private static final String COL_NOTE = "note_enc";
    private static final List<String> API_KEY_UNIQUE_HINTS = List.of("uk_supplier_api_key_bidx", "api_key_hash_bidx");

    private final SqlSessionFactory sessionFactory;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisSupplierRelationalRepository(
            SqlSessionFactory sessionFactory,
            FieldCryptoSupport cryptoSupport) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<Supplier> findById(String supplierId) {
        if (supplierId == null || supplierId.isBlank()) {
            return Optional.empty();
        }
        try (SqlSession session = sessionFactory.openSession(true)) {
            SupplierMapper mapper = session.getMapper(SupplierMapper.class);
            SupplierRow row = mapper.selectById(supplierId.strip());
            return row == null ? Optional.empty() : Optional.of(toDomain(row, loadMembers(mapper, row.id())));
        }
    }

    @Override
    public Optional<Supplier> findByIdAndMerchantId(String supplierId, String merchantId) {
        if (supplierId == null || supplierId.isBlank() || merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        try (SqlSession session = sessionFactory.openSession(true)) {
            SupplierMapper mapper = session.getMapper(SupplierMapper.class);
            SupplierRow row = mapper.selectByIdAndMerchantId(supplierId.strip(), merchantId.strip());
            return row == null ? Optional.empty() : Optional.of(toDomain(row, loadMembers(mapper, row.id())));
        }
    }

    @Override
    public Optional<Supplier> findActiveByApiKeyHash(String apiKeyHash) {
        if (apiKeyHash == null || apiKeyHash.isBlank()) {
            return Optional.empty();
        }
        String candidateHash = apiKeyHash.strip();
        String bidx = cryptoSupport.blindIndex(BlindIndexScope.API_KEY_HASH, candidateHash);
        try (SqlSession session = sessionFactory.openSession(true)) {
            SupplierMapper mapper = session.getMapper(SupplierMapper.class);
            SupplierRow row = mapper.selectActiveByApiKeyHashBidx(bidx);
            if (row == null || row.apiKeyHashEnc() == null || !SupplierState.parse(row.state()).isActive()) {
                return Optional.empty();
            }
            String storedHash = cryptoSupport.decryptField(TABLE_NAME, row.id(), COL_API_KEY_HASH, row.apiKeyHashEnc());
            if (storedHash.isBlank() || !MessageDigest.isEqual(
                    storedHash.getBytes(StandardCharsets.UTF_8),
                    candidateHash.getBytes(StandardCharsets.UTF_8))) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row, loadMembers(mapper, row.id())));
        }
    }

    @Override
    public void insert(Supplier supplier) {
        Objects.requireNonNull(supplier, "supplier");
        MerchantSqlErrors.requireInitialVersion(supplier.version());
        EncryptedSupplierFields enc = encryptFields(supplier);
        try (SqlSession session = sessionFactory.openSession(false)) {
            try {
                SupplierMapper mapper = session.getMapper(SupplierMapper.class);
                mapper.insertSupplier(
                        supplier.id(),
                        supplier.version(),
                        supplier.merchantId(),
                        supplier.name(),
                        enc.contactNameEnc(),
                        enc.contactPhoneEnc(),
                        supplier.state(),
                        enc.apiKeyHashEnc(),
                        enc.apiKeyHashBidx(),
                        supplier.apiKeyPrefix(),
                        enc.noteEnc());
                writeMembers(mapper, supplier.id(), supplier.memberUserIds(), false);
                session.commit();
            } catch (RuntimeException ex) {
                session.rollback();
                throw MerchantSqlErrors.translate(
                        ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, API_KEY_UNIQUE_HINTS);
            }
        }
    }

    @Override
    public void updateWithOptimisticLock(Supplier supplier, long expectedVersion) {
        Objects.requireNonNull(supplier, "supplier");
        MerchantSqlErrors.requireNextVersion(supplier.version(), expectedVersion);
        EncryptedSupplierFields enc = encryptFields(supplier);
        try (SqlSession session = sessionFactory.openSession(false)) {
            try {
                SupplierMapper mapper = session.getMapper(SupplierMapper.class);
                int updated = mapper.updateSupplierOptimistic(
                        supplier.id(),
                        supplier.merchantId(),
                        supplier.name(),
                        enc.contactNameEnc(),
                        enc.contactPhoneEnc(),
                        supplier.state(),
                        enc.apiKeyHashEnc(),
                        enc.apiKeyHashBidx(),
                        supplier.apiKeyPrefix(),
                        enc.noteEnc(),
                        expectedVersion);
                BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                writeMembers(mapper, supplier.id(), supplier.memberUserIds(), true);
                session.commit();
            } catch (RuntimeException ex) {
                session.rollback();
                throw MerchantSqlErrors.translate(
                        ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, API_KEY_UNIQUE_HINTS);
            }
        }
    }

    @Override
    public List<Supplier> listByMerchant(String merchantId, String state, int limit) {
        String normalizedMerchantId = MerchantSqlErrors.requireNonBlank(merchantId, "merchantId");
        int maxRows = MerchantSqlErrors.requirePageLimit(limit);
        String normalizedState = (state == null || state.isBlank()) ? null : SupplierState.parse(state).name();
        try (SqlSession session = sessionFactory.openSession(true)) {
            SupplierMapper mapper = session.getMapper(SupplierMapper.class);
            List<SupplierRow> rows = normalizedState == null
                    ? mapper.selectByMerchantAllStates(normalizedMerchantId, maxRows)
                    : mapper.selectByMerchantAndState(normalizedMerchantId, normalizedState, maxRows);
            return hydrateBatch(mapper, rows);
        }
    }

    @Override
    public List<Supplier> listActiveByMemberUserId(String userId) {
        if (userId == null || userId.isBlank()) {
            return List.of();
        }
        try (SqlSession session = sessionFactory.openSession(true)) {
            SupplierMapper mapper = session.getMapper(SupplierMapper.class);
            List<SupplierRow> rows = mapper.selectActiveByMemberUserId(userId.strip());
            return hydrateBatch(mapper, rows);
        }
    }

    private EncryptedSupplierFields encryptFields(Supplier supplier) {
        String id = supplier.id();
        String contactNameEnc = encryptOptional(id, COL_CONTACT_NAME, supplier.contactName());
        String contactPhoneEnc = encryptOptional(id, COL_CONTACT_PHONE, supplier.contactPhone());
        String noteEnc = encryptOptional(id, COL_NOTE, supplier.note());
        String apiKeyHash = supplier.apiKeyHash();
        if (apiKeyHash == null || apiKeyHash.isBlank()) {
            return new EncryptedSupplierFields(contactNameEnc, contactPhoneEnc, null, null, noteEnc);
        }
        FieldCryptoSupport.EncryptedField apiKeyEnc = cryptoSupport.encryptWithBlindIndex(
                TABLE_NAME, id, COL_API_KEY_HASH, BlindIndexScope.API_KEY_HASH, apiKeyHash.strip());
        return new EncryptedSupplierFields(
                contactNameEnc, contactPhoneEnc, apiKeyEnc.ciphertext(), apiKeyEnc.blindIndex(), noteEnc);
    }

    private String encryptOptional(String supplierId, String columnName, String plaintext) {
        if (plaintext == null || plaintext.isBlank()) {
            return null;
        }
        return cryptoSupport.encryptField(TABLE_NAME, supplierId, columnName, plaintext);
    }

    private static void writeMembers(
            SupplierMapper mapper, String supplierId, Set<String> memberUserIds, boolean clearExisting) {
        if (clearExisting) {
            mapper.deleteMembersBySupplierId(supplierId);
        }
        for (String userId : new TreeSet<>(memberUserIds)) {
            mapper.insertMember(supplierId, userId);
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

    private Supplier toDomain(SupplierRow row, Set<String> memberUserIds) {
        String id = row.id();
        String contactName = decryptOptional(id, COL_CONTACT_NAME, row.contactNameEnc());
        String contactPhone = decryptOptional(id, COL_CONTACT_PHONE, row.contactPhoneEnc());
        String apiKeyHash = decryptOptional(id, COL_API_KEY_HASH, row.apiKeyHashEnc());
        String note = decryptOptional(id, COL_NOTE, row.noteEnc());
        return new Supplier(
                id,
                row.version(),
                row.merchantId(),
                row.name(),
                contactName,
                contactPhone,
                row.state(),
                memberUserIds,
                apiKeyHash,
                row.apiKeyPrefix(),
                note);
    }

    private String decryptOptional(String supplierId, String columnName, String ciphertext) {
        if (ciphertext == null) {
            return "";
        }
        return cryptoSupport.decryptField(TABLE_NAME, supplierId, columnName, ciphertext);
    }

    private record EncryptedSupplierFields(
            String contactNameEnc,
            String contactPhoneEnc,
            String apiKeyHashEnc,
            String apiKeyHashBidx,
            String noteEnc) {}
}
