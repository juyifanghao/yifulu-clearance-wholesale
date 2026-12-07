package com.yifulu.market.infrastructure.mybatis.fulfillment;

import com.yifulu.market.domain.invoice.adapter.repository.InvoiceProfileRelationalRepository;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 买家发票抬头档案（{@link InvoiceProfile}）受控 MyBatis 关系型仓储适配器。
 *
 * <p>全部 7 个敏感文本列严格绑定 {@code ("invoice_profile", id, col)} AAD 加密，
 * 同步写入 {@code tax_id_bidx}（{@link BlindIndexScope#TAX_ID}）与 {@code bank_account_bidx}
 * （{@link BlindIndexScope#BANK_ACCOUNT}）盲索引。
 */
public final class MyBatisInvoiceProfileRelationalRepository implements InvoiceProfileRelationalRepository {
    static final String TABLE_NAME = "invoice_profile";
    private static final String COL_TITLE = "title_enc";
    private static final String COL_TAX_ID = "tax_id_enc";
    private static final String COL_EMAIL = "email_enc";
    private static final String COL_BANK_NAME = "bank_name_enc";
    private static final String COL_BANK_ACCOUNT = "bank_account_enc";
    private static final String COL_REGISTER_ADDRESS = "register_address_enc";
    private static final String COL_REGISTER_PHONE = "register_phone_enc";

    private final SqlSessionFactory sessionFactory;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisInvoiceProfileRelationalRepository(
            SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<InvoiceProfile> findById(String profileId) {
        if (profileId == null || profileId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = profileId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            InvoiceProfileRow row = session.getMapper(InvoiceProfileMapper.class).selectById(normalizedId);
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<InvoiceProfile> findByIdAndOwnerId(String profileId, String ownerId) {
        if (profileId == null || profileId.isBlank() || ownerId == null || ownerId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = profileId.strip();
        String normalizedOwner = ownerId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            InvoiceProfileRow row = session.getMapper(InvoiceProfileMapper.class).selectByIdAndOwnerId(normalizedId,
                    normalizedOwner);
            return row == null ? Optional.empty() : Optional.of(toDomain(row));
        });
    }

    @Override
    public List<InvoiceProfile> findByTaxId(String normalizedTaxId, int limit) {
        if (normalizedTaxId == null || normalizedTaxId.isBlank()) {
            return List.of();
        }
        int maxRows = FulfillmentSqlErrors.requirePageLimit(limit);
        String expectedNorm = BlindIndexScope.TAX_ID.normalize(normalizedTaxId);
        if (expectedNorm.isEmpty()) {
            return List.of();
        }
        String taxIdBidx = cryptoSupport.blindIndex(BlindIndexScope.TAX_ID, expectedNorm);
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            List<InvoiceProfileRow> rows = session.getMapper(InvoiceProfileMapper.class).selectByTaxIdBidx(taxIdBidx,
                    maxRows);
            var matched = new ArrayList<InvoiceProfile>(rows.size());
            for (InvoiceProfileRow row : rows) {
                InvoiceProfile profile = toDomain(row);
                if (expectedNorm.equals(BlindIndexScope.TAX_ID.normalize(profile.taxId()))) {
                    matched.add(profile);
                }
            }
            return List.copyOf(matched);
        });
    }

    @Override
    public KeysetPage listActiveByOwnerKeyset(
            String ownerId, Instant cursorUpdatedAt, String cursorId, int limit) {
        String normalizedOwner = FulfillmentSqlErrors.requireNonBlank(ownerId, "ownerId");
        int pageSize = FulfillmentSqlErrors.requirePageLimit(limit);
        FulfillmentSqlErrors.validateKeysetCursor(cursorUpdatedAt, cursorId);
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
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
        EncryptedProfileFields enc = encryptFields(profile);
        FulfillmentSessionContext.writeInTransaction(
                sessionFactory,
                session -> {
                    session.getMapper(InvoiceProfileMapper.class).insertProfile(
                            profile.id(),
                            profile.version(),
                            profile.ownerId(),
                            profile.invoiceType(),
                            profile.buyerKind(),
                            enc.titleEnc(),
                            enc.taxIdEnc(),
                            enc.taxIdBidx(),
                            enc.emailEnc(),
                            enc.bankNameEnc(),
                            enc.bankAccountEnc(),
                            enc.bankAccountBidx(),
                            enc.registerAddressEnc(),
                            enc.registerPhoneEnc(),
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
        EncryptedProfileFields enc = encryptFields(profile);
        FulfillmentSessionContext.writeInTransaction(
                sessionFactory,
                session -> {
                    int updated = session.getMapper(InvoiceProfileMapper.class).updateProfileOptimistic(
                            profile.id(),
                            profile.ownerId(),
                            profile.invoiceType(),
                            profile.buyerKind(),
                            enc.titleEnc(),
                            enc.taxIdEnc(),
                            enc.taxIdBidx(),
                            enc.emailEnc(),
                            enc.bankNameEnc(),
                            enc.bankAccountEnc(),
                            enc.bankAccountBidx(),
                            enc.registerAddressEnc(),
                            enc.registerPhoneEnc(),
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
        List<InvoiceProfile> items = pageRows.stream().map(this::toDomain).toList();
        if (!hasMore) {
            return new KeysetPage(items, null, null, false);
        }
        InvoiceProfileRow last = pageRows.get(pageRows.size() - 1);
        return new KeysetPage(items, FulfillmentSqlErrors.fromUtcDateTime(last.updatedAt()), last.id(), true);
    }

    private EncryptedProfileFields encryptFields(InvoiceProfile profile) {
        String id = profile.id();
        String titleEnc = cryptoSupport.encryptField(TABLE_NAME, id, COL_TITLE, profile.title());
        String taxIdEnc = encryptOptional(id, COL_TAX_ID, profile.taxId());
        String taxIdBidx = cryptoSupport.blindIndexNullable(BlindIndexScope.TAX_ID, profile.taxId());
        String emailEnc = encryptOptional(id, COL_EMAIL, profile.email());
        String bankNameEnc = encryptOptional(id, COL_BANK_NAME, profile.bankName());
        String bankAccountEnc = encryptOptional(id, COL_BANK_ACCOUNT, profile.bankAccount());
        String bankAccountBidx = cryptoSupport.blindIndexNullable(BlindIndexScope.BANK_ACCOUNT, profile.bankAccount());
        String registerAddressEnc = encryptOptional(id, COL_REGISTER_ADDRESS, profile.registerAddress());
        String registerPhoneEnc = encryptOptional(id, COL_REGISTER_PHONE, profile.registerPhone());
        return new EncryptedProfileFields(
                titleEnc,
                taxIdEnc,
                taxIdBidx,
                emailEnc,
                bankNameEnc,
                bankAccountEnc,
                bankAccountBidx,
                registerAddressEnc,
                registerPhoneEnc);
    }

    private String encryptOptional(String profileId, String columnName, String plaintext) {
        if (plaintext == null || plaintext.isBlank()) {
            return null;
        }
        return cryptoSupport.encryptField(TABLE_NAME, profileId, columnName, plaintext);
    }

    private String decryptOptional(String profileId, String columnName, String ciphertext) {
        if (ciphertext == null) {
            return "";
        }
        return cryptoSupport.decryptField(TABLE_NAME, profileId, columnName, ciphertext);
    }

    private InvoiceProfile toDomain(InvoiceProfileRow row) {
        String id = row.id();
        return new InvoiceProfile(
                id,
                row.version(),
                row.ownerId(),
                row.invoiceType(),
                row.buyerKind(),
                cryptoSupport.decryptField(TABLE_NAME, id, COL_TITLE, row.titleEnc()),
                decryptOptional(id, COL_TAX_ID, row.taxIdEnc()),
                decryptOptional(id, COL_EMAIL, row.emailEnc()),
                decryptOptional(id, COL_BANK_NAME, row.bankNameEnc()),
                decryptOptional(id, COL_BANK_ACCOUNT, row.bankAccountEnc()),
                decryptOptional(id, COL_REGISTER_ADDRESS, row.registerAddressEnc()),
                decryptOptional(id, COL_REGISTER_PHONE, row.registerPhoneEnc()),
                row.state(),
                FulfillmentSqlErrors.fromUtcDateTime(row.updatedAt()));
    }

    private record EncryptedProfileFields(
            String titleEnc,
            String taxIdEnc,
            String taxIdBidx,
            String emailEnc,
            String bankNameEnc,
            String bankAccountEnc,
            String bankAccountBidx,
            String registerAddressEnc,
            String registerPhoneEnc) {}
}
