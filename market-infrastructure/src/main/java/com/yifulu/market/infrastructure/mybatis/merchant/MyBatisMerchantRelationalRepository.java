package com.yifulu.market.infrastructure.mybatis.merchant;

import com.yifulu.market.domain.merchant.adapter.repository.KeysetPage;
import com.yifulu.market.domain.merchant.adapter.repository.MerchantRelationalRepository;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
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
 * 经营主体商家（{@link Merchant}）受控 MyBatis 关系型仓储适配器。
 *
 * <p>零 Spring 依赖：所有敏感字段按 {@code ("merchant", merchantId, columnName)} 绑定 AAD 加解密，
 * 在营/暂停态收款主体通过 {@code unique_claim('merchantPayee', payee_ref_bidx)} 实现数据库级防重。
 */
public final class MyBatisMerchantRelationalRepository implements MerchantRelationalRepository {
    static final String TABLE_NAME = "merchant";
    static final String PAYEE_CLAIM_NAMESPACE = "merchantPayee";
    private static final String COL_LEGAL_NAME = "legal_name_enc";
    private static final String COL_QUALIFICATION_REF = "qualification_ref_enc";
    private static final String COL_PAYEE_REF = "payee_ref_enc";
    private static final List<String> UNIQUE_CLAIM_HINTS = List.of("unique_claim", "payee_ref_bidx");

    private final SqlSessionFactory sessionFactory;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisMerchantRelationalRepository(
            SqlSessionFactory sessionFactory,
            FieldCryptoSupport cryptoSupport) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<Merchant> findById(String merchantId) {
        if (merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        try (SqlSession session = sessionFactory.openSession(true)) {
            MerchantMapper mapper = session.getMapper(MerchantMapper.class);
            MerchantRow row = mapper.selectById(merchantId.strip());
            if (row == null) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row, loadCategories(mapper, row.id())));
        }
    }

    @Override
    public Optional<Merchant> findByOwnerUserId(String ownerUserId) {
        if (ownerUserId == null || ownerUserId.isBlank()) {
            return Optional.empty();
        }
        try (SqlSession session = sessionFactory.openSession(true)) {
            MerchantMapper mapper = session.getMapper(MerchantMapper.class);
            MerchantRow row = mapper.selectByOwnerId(ownerUserId.strip());
            if (row == null) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row, loadCategories(mapper, row.id())));
        }
    }

    @Override
    public Optional<Merchant> findByPayeeRef(String normalizedPayeeRef) {
        if (normalizedPayeeRef == null || normalizedPayeeRef.isBlank()) {
            return Optional.empty();
        }
        String expectedNormalized = BlindIndexScope.PAYEE_REF.normalize(normalizedPayeeRef);
        String payeeBidx = cryptoSupport.blindIndex(BlindIndexScope.PAYEE_REF, normalizedPayeeRef);
        try (SqlSession session = sessionFactory.openSession(true)) {
            MerchantMapper mapper = session.getMapper(MerchantMapper.class);
            List<MerchantRow> rows = mapper.selectByPayeeRefBidx(payeeBidx);
            MerchantRow matched = selectMatchingPayeeRow(rows, expectedNormalized);
            if (matched == null) {
                return Optional.empty();
            }
            return Optional.of(toDomain(matched, loadCategories(mapper, matched.id())));
        }
    }

    @Override
    public void insert(Merchant merchant) {
        Objects.requireNonNull(merchant, "merchant");
        MerchantSqlErrors.requireInitialVersion(merchant.version());
        EncryptedMerchantFields enc = encryptFields(merchant);
        try (SqlSession session = sessionFactory.openSession(false)) {
            try {
                MerchantMapper mapper = session.getMapper(MerchantMapper.class);
                mapper.insertMerchant(
                        merchant.id(),
                        merchant.version(),
                        merchant.ownerId(),
                        enc.legalNameEnc(),
                        enc.qualificationRefEnc(),
                        merchant.state(),
                        safeReason(merchant.reason()),
                        enc.payeeRefEnc(),
                        enc.payeeRefBidx(),
                        merchant.sellerType().name());
                syncPayeeUniqueClaim(mapper, merchant, enc.payeeRefBidx());
                writeCategories(mapper, merchant.id(), merchant.categories(), false);
                session.commit();
            } catch (RuntimeException ex) {
                session.rollback();
                throw MerchantSqlErrors.translate(
                        ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, UNIQUE_CLAIM_HINTS);
            }
        }
    }

    @Override
    public void updateWithOptimisticLock(Merchant merchant, long expectedVersion) {
        Objects.requireNonNull(merchant, "merchant");
        MerchantSqlErrors.requireNextVersion(merchant.version(), expectedVersion);
        EncryptedMerchantFields enc = encryptFields(merchant);
        try (SqlSession session = sessionFactory.openSession(false)) {
            try {
                MerchantMapper mapper = session.getMapper(MerchantMapper.class);
                int updated = mapper.updateMerchantOptimistic(
                        merchant.id(),
                        enc.legalNameEnc(),
                        enc.qualificationRefEnc(),
                        merchant.state(),
                        safeReason(merchant.reason()),
                        enc.payeeRefEnc(),
                        enc.payeeRefBidx(),
                        merchant.sellerType().name(),
                        expectedVersion);
                BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                syncPayeeUniqueClaim(mapper, merchant, enc.payeeRefBidx());
                writeCategories(mapper, merchant.id(), merchant.categories(), true);
                session.commit();
            } catch (RuntimeException ex) {
                session.rollback();
                throw MerchantSqlErrors.translate(
                        ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, UNIQUE_CLAIM_HINTS);
            }
        }
    }

    @Override
    public KeysetPage<Merchant> listByState(MerchantState state, String cursorId, int limit) {
        Objects.requireNonNull(state, "state");
        int pageSize = MerchantSqlErrors.requirePageLimit(limit);
        String afterId = cursorId == null ? "" : cursorId;
        try (SqlSession session = sessionFactory.openSession(true)) {
            MerchantMapper mapper = session.getMapper(MerchantMapper.class);
            List<MerchantRow> fetched = mapper.selectByStateKeyset(state.name(), afterId, pageSize + 1);
            if (fetched.isEmpty()) {
                return KeysetPage.empty();
            }
            boolean hasMore = fetched.size() > pageSize;
            List<MerchantRow> pageRows = hasMore ? fetched.subList(0, pageSize) : fetched;
            Map<String, Set<String>> categoriesByMerchant = loadCategoriesBatch(mapper, pageRows);
            var items = new ArrayList<Merchant>(pageRows.size());
            for (MerchantRow row : pageRows) {
                items.add(toDomain(row, categoriesByMerchant.getOrDefault(row.id(), Set.of())));
            }
            String nextCursor = hasMore ? pageRows.get(pageRows.size() - 1).id() : null;
            return new KeysetPage<>(items, nextCursor, hasMore);
        }
    }

    private EncryptedMerchantFields encryptFields(Merchant merchant) {
        String id = merchant.id();
        String legalNameEnc = cryptoSupport.encryptField(TABLE_NAME, id, COL_LEGAL_NAME, merchant.legalName());
        String qualificationEnc = cryptoSupport.encryptField(
                TABLE_NAME, id, COL_QUALIFICATION_REF, merchant.qualificationRef());
        String payeeRef = merchant.payeeRef();
        if (payeeRef == null || payeeRef.isBlank()) {
            return new EncryptedMerchantFields(legalNameEnc, qualificationEnc, null, null);
        }
        String trimmedPayee = payeeRef.strip();
        FieldCryptoSupport.EncryptedField payeeEnc = cryptoSupport.encryptWithBlindIndex(
                TABLE_NAME, id, COL_PAYEE_REF, BlindIndexScope.PAYEE_REF, trimmedPayee);
        return new EncryptedMerchantFields(
                legalNameEnc, qualificationEnc, payeeEnc.ciphertext(), payeeEnc.blindIndex());
    }

    private void syncPayeeUniqueClaim(MerchantMapper mapper, Merchant merchant, String payeeRefBidx) {
        List<String> ownedKeys = mapper.selectUniqueClaimKeysByOwner(PAYEE_CLAIM_NAMESPACE, merchant.id());
        if (!merchant.stateEnum().reservesPayeeRef() || payeeRefBidx == null) {
            for (String oldKey : ownedKeys) {
                mapper.deleteUniqueClaimByKeyAndOwner(PAYEE_CLAIM_NAMESPACE, oldKey, merchant.id());
            }
            return;
        }
        if (ownedKeys.size() == 1 && payeeRefBidx.equals(ownedKeys.get(0))) {
            return;
        }
        String existingOwner = mapper.selectUniqueClaimOwner(PAYEE_CLAIM_NAMESPACE, payeeRefBidx);
        if (existingOwner != null) {
            BusinessException.require(existingOwner.equals(merchant.id()), CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
        }
        for (String oldKey : ownedKeys) {
            if (!oldKey.equals(payeeRefBidx)) {
                mapper.deleteUniqueClaimByKeyAndOwner(PAYEE_CLAIM_NAMESPACE, oldKey, merchant.id());
            }
        }
        if (ownedKeys.contains(payeeRefBidx)) {
            return;
        }
        try {
            mapper.insertUniqueClaim(PAYEE_CLAIM_NAMESPACE, payeeRefBidx, merchant.id());
        } catch (RuntimeException ex) {
            if (!MerchantSqlErrors.isDuplicateKey(ex)) {
                throw ex;
            }
            String concurrentOwner = mapper.selectUniqueClaimOwner(PAYEE_CLAIM_NAMESPACE, payeeRefBidx);
            BusinessException.require(
                    merchant.id().equals(concurrentOwner), CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
        }
    }

    private static void writeCategories(
            MerchantMapper mapper, String merchantId, Set<String> categories, boolean clearExisting) {
        if (clearExisting) {
            mapper.deleteCategoriesByMerchantId(merchantId);
        }
        for (String category : new TreeSet<>(categories)) {
            mapper.insertCategory(merchantId, category);
        }
    }

    private static Set<String> loadCategories(MerchantMapper mapper, String merchantId) {
        List<String> codes = mapper.selectCategoriesByMerchantId(merchantId);
        return codes.isEmpty() ? Set.of() : Collections.unmodifiableSet(new LinkedHashSet<>(codes));
    }

    private static Map<String, Set<String>> loadCategoriesBatch(MerchantMapper mapper, List<MerchantRow> rows) {
        List<String> merchantIds = rows.stream().map(MerchantRow::id).toList();
        List<MerchantCategoryRow> categoryRows = mapper.selectCategoriesByMerchantIds(merchantIds);
        var grouped = new LinkedHashMap<String, Set<String>>();
        for (MerchantCategoryRow categoryRow : categoryRows) {
            grouped.computeIfAbsent(categoryRow.merchantId(), ignored -> new LinkedHashSet<>())
                    .add(categoryRow.categoryCode());
        }
        return grouped;
    }

    private MerchantRow selectMatchingPayeeRow(List<MerchantRow> candidates, String expectedNormalized) {
        MerchantRow fallback = null;
        for (MerchantRow row : candidates) {
            if (row.payeeRefEnc() == null) {
                continue;
            }
            String decryptedPayee = cryptoSupport.decryptField(TABLE_NAME, row.id(), COL_PAYEE_REF, row.payeeRefEnc());
            if (!expectedNormalized.equals(BlindIndexScope.PAYEE_REF.normalize(decryptedPayee))) {
                continue;
            }
            if (MerchantState.parse(row.state()).reservesPayeeRef()) {
                return row;
            }
            if (fallback == null) {
                fallback = row;
            }
        }
        return fallback;
    }

    private Merchant toDomain(MerchantRow row, Set<String> categories) {
        String id = row.id();
        String legalName = cryptoSupport.decryptField(TABLE_NAME, id, COL_LEGAL_NAME, row.legalNameEnc());
        String qualification = cryptoSupport.decryptField(
                TABLE_NAME, id, COL_QUALIFICATION_REF, row.qualificationRefEnc());
        String payeeRef = row.payeeRefEnc() == null
                ? ""
                : cryptoSupport.decryptField(TABLE_NAME, id, COL_PAYEE_REF, row.payeeRefEnc());
        SellerType sellerType = SellerType.parse(row.sellerType());
        return new Merchant(
                id,
                row.version(),
                row.ownerId(),
                legalName,
                qualification,
                categories,
                Map.of(),
                row.state(),
                safeReason(row.reason()),
                payeeRef,
                sellerType == SellerType.SELF_OPERATED,
                sellerType);
    }

    private static String safeReason(String reason) {
        return reason == null ? "" : reason;
    }

    private record EncryptedMerchantFields(
            String legalNameEnc, String qualificationRefEnc, String payeeRefEnc, String payeeRefBidx) {}
}
