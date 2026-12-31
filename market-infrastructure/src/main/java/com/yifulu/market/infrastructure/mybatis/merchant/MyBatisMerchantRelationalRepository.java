package com.yifulu.market.infrastructure.mybatis.merchant;

import com.yifulu.market.domain.merchant.adapter.repository.KeysetPage;
import com.yifulu.market.domain.merchant.adapter.repository.MerchantRelationalRepository;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.merchant.model.valobj.MerchantTaxPolicy;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisJson;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 经营主体商家（{@link Merchant}）受控 MyBatis 关系型仓储适配器。
 *
 * <p>基于 V1–V4 关系基线：经营类目内聚为 {@code categories_json}，店主唯一与合法收款主体唯一均由
 * {@code uk_merchant_owner} / {@code uk_merchant_payee_ref} 原生唯一索引保障。
 */
public final class MyBatisMerchantRelationalRepository implements MerchantRelationalRepository {
    private static final List<String> UNIQUE_CLAIM_HINTS = List.of(
            "uk_merchant_payee_ref", "uk_merchant_owner", "payee_ref");

    private final SpringMyBatisTx tx;

    public MyBatisMerchantRelationalRepository(SqlSessionFactory sessionFactory) {
        this(SpringMyBatisTx.of(sessionFactory));
    }

    public MyBatisMerchantRelationalRepository(
            SqlSessionFactory sessionFactory,
            FieldCryptoSupport cryptoSupport) {
        this(SpringMyBatisTx.of(sessionFactory));
    }

    public MyBatisMerchantRelationalRepository(SpringMyBatisTx tx) {
        this.tx = Objects.requireNonNull(tx, "tx");
    }

    public MyBatisMerchantRelationalRepository(
            SpringMyBatisTx tx,
            FieldCryptoSupport cryptoSupport) {
        this(tx);
    }

    @Override
    public Optional<Merchant> findById(String merchantId) {
        if (merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        return tx.inReadSnapshot(session -> {
            MerchantRow row = session.getMapper(MerchantMapper.class).selectById(merchantId.strip());
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    public Optional<Merchant> findByIdForUpdate(String merchantId) {
        return tx.inActiveWriteSession(session -> {
            if (merchantId == null || merchantId.isBlank()) {
                return Optional.empty();
            }
            MerchantRow row = session.getMapper(MerchantMapper.class).selectByIdForUpdate(merchantId.strip());
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<Merchant> findByOwnerUserId(String ownerUserId) {
        if (ownerUserId == null || ownerUserId.isBlank()) {
            return Optional.empty();
        }
        return tx.inReadSnapshot(session -> {
            MerchantRow row = session.getMapper(MerchantMapper.class).selectByOwnerId(ownerUserId.strip());
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<Merchant> findByPayeeRef(String normalizedPayeeRef) {
        if (normalizedPayeeRef == null || normalizedPayeeRef.isBlank()) {
            return Optional.empty();
        }
        return tx.inReadSnapshot(session -> {
            MerchantRow row = session.getMapper(MerchantMapper.class).selectByPayeeRef(normalizedPayeeRef.strip());
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public void insert(Merchant merchant) {
        Objects.requireNonNull(merchant, "merchant");
        MerchantSqlErrors.requireInitialVersion(merchant.version());
        String categoriesJson = MyBatisJson.writeStringSet(merchant.categories());
        String payeeRef = normalizeNullablePayee(merchant.payeeRef());
        MerchantTaxPolicy taxPolicy = merchant.taxPolicy();
        try {
            tx.inWriteTransaction(session -> {
                session.getMapper(MerchantMapper.class).insertMerchant(
                        merchant.id(),
                        merchant.version(),
                        merchant.ownerId(),
                        merchant.legalName(),
                        merchant.qualificationRef(),
                        categoriesJson,
                        merchant.state(),
                        safeReason(merchant.reason()),
                        payeeRef,
                        merchant.sellerType().name(),
                        taxPolicy.toCsv(),
                        taxPolicy.priceTaxInclusive(),
                        taxPolicy.freightInvoicable(),
                        taxPolicy.issueLeadDays());
                return null;
            });
        } catch (RuntimeException ex) {
            throw MerchantSqlErrors.translate(
                    ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, UNIQUE_CLAIM_HINTS);
        }
    }

    @Override
    public void updateWithOptimisticLock(Merchant merchant, long expectedVersion) {
        Objects.requireNonNull(merchant, "merchant");
        MerchantSqlErrors.requireNextVersion(merchant.version(), expectedVersion);
        String categoriesJson = MyBatisJson.writeStringSet(merchant.categories());
        String payeeRef = normalizeNullablePayee(merchant.payeeRef());
        MerchantTaxPolicy taxPolicy = merchant.taxPolicy();
        try {
            tx.inWriteTransaction(session -> {
                int updated = session.getMapper(MerchantMapper.class).updateMerchantOptimistic(
                        merchant.id(),
                        merchant.legalName(),
                        merchant.qualificationRef(),
                        categoriesJson,
                        merchant.state(),
                        safeReason(merchant.reason()),
                        payeeRef,
                        merchant.sellerType().name(),
                        taxPolicy.toCsv(),
                        taxPolicy.priceTaxInclusive(),
                        taxPolicy.freightInvoicable(),
                        taxPolicy.issueLeadDays(),
                        expectedVersion);
                BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                return null;
            });
        } catch (RuntimeException ex) {
            throw MerchantSqlErrors.translate(
                    ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, UNIQUE_CLAIM_HINTS);
        }
    }

    @Override
    public KeysetPage<Merchant> listByState(MerchantState state, String cursorId, int limit) {
        Objects.requireNonNull(state, "state");
        int pageSize = MerchantSqlErrors.requirePageLimit(limit);
        String afterId = cursorId == null ? "" : cursorId;
        return tx.inReadSnapshot(session -> {
            List<MerchantRow> fetched = session.getMapper(MerchantMapper.class)
                    .selectByStateKeyset(state.name(), afterId, pageSize + 1);
            if (fetched.isEmpty()) {
                return KeysetPage.empty();
            }
            boolean hasMore = fetched.size() > pageSize;
            List<MerchantRow> pageRows = hasMore ? fetched.subList(0, pageSize) : fetched;
            var items = new ArrayList<Merchant>(pageRows.size());
            for (MerchantRow row : pageRows) {
                items.add(toDomain(row));
            }
            String nextCursor = hasMore ? pageRows.get(pageRows.size() - 1).id() : null;
            return new KeysetPage<>(items, nextCursor, hasMore);
        });
    }

    public static Merchant toDomain(MerchantRow row) {
        Set<String> categories = MyBatisJson.readStringSet(row.categoriesJson());
        SellerType sellerType = SellerType.parse(row.sellerType());
        String payeeRef = row.payeeRef() == null ? "" : row.payeeRef();
        MerchantTaxPolicy taxPolicy = MerchantTaxPolicy.fromColumns(
                sellerType,
                row.supportedInvoiceTypes(),
                row.priceTaxInclusive(),
                row.freightInvoicable(),
                row.invoiceLeadDays());
        return new Merchant(
                row.id(),
                row.version(),
                row.ownerId(),
                row.legalName(),
                row.qualificationRef(),
                categories,
                Map.of(),
                row.state(),
                safeReason(row.reason()),
                payeeRef,
                sellerType == SellerType.SELF_OPERATED,
                sellerType,
                taxPolicy);
    }

    private static String normalizeNullablePayee(String payeeRef) {
        if (payeeRef == null || payeeRef.isBlank()) {
            return null;
        }
        return payeeRef.strip();
    }

    private static String safeReason(String reason) {
        return reason == null ? "" : reason;
    }
}
