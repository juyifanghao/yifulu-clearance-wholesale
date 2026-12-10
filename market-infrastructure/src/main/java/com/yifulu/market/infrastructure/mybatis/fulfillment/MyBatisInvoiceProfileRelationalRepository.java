package com.yifulu.market.infrastructure.mybatis.fulfillment;

import com.yifulu.market.domain.invoice.adapter.repository.InvoiceProfileRelationalRepository;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 买家发票抬头档案（{@link InvoiceProfile}）受控 MyBatis 关系型仓储适配器（应用层仅加密 {@code bank_account_enc} + 盲索引）。
 */
public final class MyBatisInvoiceProfileRelationalRepository implements InvoiceProfileRelationalRepository {
    static final String TABLE_NAME = "invoice_profile";
    private static final String COL_BANK_ACCOUNT = "bank_account_enc";

    private final SpringMyBatisTx tx;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisInvoiceProfileRelationalRepository(
            SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this(SpringMyBatisTx.of(sessionFactory), cryptoSupport);
    }

    public MyBatisInvoiceProfileRelationalRepository(
            SpringMyBatisTx tx, FieldCryptoSupport cryptoSupport) {
        this.tx = Objects.requireNonNull(tx, "tx");
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<InvoiceProfile> findById(String profileId) {
        if (profileId == null || profileId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = profileId.strip();
        return tx.inReadSnapshot(session -> {
            InvoiceProfileRow row = session.getMapper(InvoiceProfileMapper.class).selectById(normalizedId);
            return row == null ? Optional.empty() : Optional.of(toDomain(cryptoSupport, row));
        });
    }

    @Override
    public Optional<InvoiceProfile> findByIdAndOwnerId(String profileId, String ownerId) {
        if (profileId == null || profileId.isBlank() || ownerId == null || ownerId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = profileId.strip();
        String normalizedOwner = ownerId.strip();
        return tx.inReadSnapshot(session -> {
            InvoiceProfileRow row = session.getMapper(InvoiceProfileMapper.class).selectByIdAndOwnerId(normalizedId,
                    normalizedOwner);
            return row == null ? Optional.empty() : Optional.of(toDomain(cryptoSupport, row));
        });
    }

    @Override
    public List<InvoiceProfile> findByTaxId(String normalizedTaxId, int limit) {
        if (normalizedTaxId == null || normalizedTaxId.isBlank()) {
            return List.of();
        }
        int maxRows = FulfillmentSqlErrors.requirePageLimit(limit);
        String trimmedTaxId = normalizedTaxId.strip();
        return tx.inReadSnapshot(session -> {
            List<InvoiceProfileRow> rows = session.getMapper(InvoiceProfileMapper.class)
                    .selectByTaxId(trimmedTaxId, maxRows);
            return rows.stream().map(row -> toDomain(cryptoSupport, row)).toList();
        });
    }

    @Override
    public KeysetPage listActiveByOwnerKeyset(
            String ownerId, Instant cursorUpdatedAt, String cursorId, int limit) {
        String normalizedOwner = FulfillmentSqlErrors.requireNonBlank(ownerId, "ownerId");
        int pageSize = FulfillmentSqlErrors.requirePageLimit(limit);
        FulfillmentSqlErrors.validateKeysetCursor(cursorUpdatedAt, cursorId);
        return tx.inReadSnapshot(session -> {
            InvoiceProfileMapper mapper = session.getMapper(InvoiceProfileMapper.class);
            List<InvoiceProfileRow> rows = cursorUpdatedAt == null
                    ? mapper.selectActiveByOwnerFirstPage(normalizedOwner, pageSize + 1)
                    : mapper.selectActiveByOwnerAfterCursor(
                            normalizedOwner,
                            FulfillmentSqlErrors.toUtcDateTime(cursorUpdatedAt),
                            cursorId.strip(),
                            pageSize + 1);
            return toKeysetPage(rows, pageSize);
        });
    }

    @Override
    public void insert(InvoiceProfile profile) {
        Objects.requireNonNull(profile, "profile");
        FulfillmentSqlErrors.requireInitialVersion(profile.version());
        String bankAccountEnc = encryptOptional(profile.id(), profile.bankAccount());
        String bankAccountBidx = cryptoSupport.blindIndexNullable(BlindIndexScope.BANK_ACCOUNT, profile.bankAccount());
        FulfillmentSqlErrors.writeInTransaction(
                tx,
                session -> {
                    session.getMapper(InvoiceProfileMapper.class).insertProfile(
                            profile.id(),
                            profile.version(),
                            profile.ownerId(),
                            profile.invoiceType(),
                            profile.buyerKind(),
                            profile.title(),
                            FulfillmentSqlErrors.nullIfBlank(profile.taxId()),
                            FulfillmentSqlErrors.nullIfBlank(profile.email()),
                            FulfillmentSqlErrors.nullIfBlank(profile.bankName()),
                            bankAccountEnc,
                            bankAccountBidx,
                            FulfillmentSqlErrors.nullIfBlank(profile.registerAddress()),
                            FulfillmentSqlErrors.nullIfBlank(profile.registerPhone()),
                            profile.state(),
                            FulfillmentSqlErrors.toUtcDateTime(profile.updatedAt()));
                    return null;
                },
                ex -> FulfillmentSqlErrors.translate(ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, Map.of()));
    }

    @Override
    public void updateWithOptimisticLock(InvoiceProfile profile, long expectedVersion) {
        Objects.requireNonNull(profile, "profile");
        FulfillmentSqlErrors.requireNextVersion(profile.version(), expectedVersion);
        String bankAccountEnc = encryptOptional(profile.id(), profile.bankAccount());
        String bankAccountBidx = cryptoSupport.blindIndexNullable(BlindIndexScope.BANK_ACCOUNT, profile.bankAccount());
        FulfillmentSqlErrors.writeInTransaction(
                tx,
                session -> {
                    int updated = session.getMapper(InvoiceProfileMapper.class).updateProfileOptimistic(
                            profile.id(),
                            profile.ownerId(),
                            profile.invoiceType(),
                            profile.buyerKind(),
                            profile.title(),
                            FulfillmentSqlErrors.nullIfBlank(profile.taxId()),
                            FulfillmentSqlErrors.nullIfBlank(profile.email()),
                            FulfillmentSqlErrors.nullIfBlank(profile.bankName()),
                            bankAccountEnc,
                            bankAccountBidx,
                            FulfillmentSqlErrors.nullIfBlank(profile.registerAddress()),
                            FulfillmentSqlErrors.nullIfBlank(profile.registerPhone()),
                            profile.state(),
                            FulfillmentSqlErrors.toUtcDateTime(profile.updatedAt()),
                            expectedVersion);
                    BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                    return null;
                },
                ex -> FulfillmentSqlErrors.translate(ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, Map.of()));
    }

    private KeysetPage toKeysetPage(List<InvoiceProfileRow> fetched, int pageSize) {
        if (fetched.isEmpty()) {
            return KeysetPage.empty();
        }
        boolean hasMore = fetched.size() > pageSize;
        List<InvoiceProfileRow> pageRows = hasMore ? fetched.subList(0, pageSize) : fetched;
        List<InvoiceProfile> items = pageRows.stream().map(row -> toDomain(cryptoSupport, row)).toList();
        if (!hasMore) {
            return new KeysetPage(items, null, null, false);
        }
        InvoiceProfileRow last = pageRows.get(pageRows.size() - 1);
        return new KeysetPage(items, FulfillmentSqlErrors.fromUtcDateTime(last.updatedAt()), last.id(), true);
    }

    private String encryptOptional(String profileId, String plaintext) {
        if (plaintext == null || plaintext.isBlank()) {
            return null;
        }
        return cryptoSupport.encryptField(TABLE_NAME, profileId, COL_BANK_ACCOUNT, plaintext);
    }

    public static InvoiceProfile toDomain(FieldCryptoSupport cryptoSupport, InvoiceProfileRow row) {
        String bankAccount = row.bankAccountEnc() == null
                ? ""
                : cryptoSupport.decryptField(TABLE_NAME, row.id(), COL_BANK_ACCOUNT, row.bankAccountEnc());
        return new InvoiceProfile(
                row.id(),
                row.version(),
                row.ownerId(),
                row.invoiceType(),
                row.buyerKind(),
                row.title(),
                FulfillmentSqlErrors.emptyIfNull(row.taxId()),
                FulfillmentSqlErrors.emptyIfNull(row.email()),
                FulfillmentSqlErrors.emptyIfNull(row.bankName()),
                bankAccount,
                FulfillmentSqlErrors.emptyIfNull(row.registerAddress()),
                FulfillmentSqlErrors.emptyIfNull(row.registerPhone()),
                row.state(),
                FulfillmentSqlErrors.fromUtcDateTime(row.updatedAt()));
    }
}
