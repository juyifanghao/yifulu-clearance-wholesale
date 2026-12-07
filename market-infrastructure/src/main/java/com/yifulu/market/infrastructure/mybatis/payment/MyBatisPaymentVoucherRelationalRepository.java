package com.yifulu.market.infrastructure.mybatis.payment;

import com.yifulu.market.domain.payment.adapter.repository.PaymentKeysetCursor;
import com.yifulu.market.domain.payment.adapter.repository.PaymentKeysetPage;
import com.yifulu.market.domain.payment.adapter.repository.PaymentVoucherRelationalRepository;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.valobj.PaymentVoucherState;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 对公银行转账水单（{@link PaymentVoucher}）受控原生 MyBatis 关系型仓储适配器（零 Spring 依赖）。
 *
 * <p>严格遵守：
 * <ul>
 *   <li>主表 {@code payment_voucher} 与附件子表 {@code payment_voucher_evidence} 在单次
 *       {@code REPEATABLE_READ} 快照内完成读取，杜绝跨事务读漂移；</li>
 *   <li>{@link #findByIdForUpdate(String)} 主子表双 {@code FOR UPDATE} 当前读，防止
 *       {@code REPEATABLE_READ} 下主表可见而附件子表缺失；</li>
 *   <li>{@code payer_note_enc} 与 {@code bank_reference_enc} 严格绑定 {@code ("payment_voucher", id, col)} AAD。</li>
 * </ul>
 */
public final class MyBatisPaymentVoucherRelationalRepository implements PaymentVoucherRelationalRepository {
    static final String TABLE_NAME = "payment_voucher";
    private static final String COL_PAYER_NOTE = "payer_note_enc";
    private static final String COL_BANK_REFERENCE = "bank_reference_enc";
    private static final List<String> NO_UNIQUE_CLAIM_HINTS = List.of();

    private final SqlSessionFactory sessionFactory;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisPaymentVoucherRelationalRepository(
            SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<PaymentVoucher> findById(String voucherId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(voucherId);
        if (normalizedId == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeReadSnapshot(sessionFactory, session -> {
            PaymentVoucherMapper mapper = session.getMapper(PaymentVoucherMapper.class);
            PaymentVoucherRow row = mapper.selectById(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            List<String> evidenceIds = mapper.selectEvidenceIdsByVoucherId(row.id());
            return Optional.of(toDomain(row, evidenceIds));
        });
    }

    @Override
    public Optional<PaymentVoucher> findByIdForUpdate(String voucherId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(voucherId);
        if (normalizedId == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeReadSnapshot(sessionFactory, session -> {
            PaymentVoucherMapper mapper = session.getMapper(PaymentVoucherMapper.class);
            PaymentVoucherRow row = mapper.selectByIdForUpdate(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            // 主表与附件子表同为 FOR UPDATE 当前读，防止 REPEATABLE_READ 读视图滞后漏读新提交附件
            List<String> evidenceIds = mapper.selectEvidenceIdsByVoucherIdForUpdate(row.id());
            return Optional.of(toDomain(row, evidenceIds));
        });
    }

    @Override
    public Optional<PaymentVoucher> findByIdAndMerchantId(String voucherId, String merchantId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(voucherId);
        String normalizedMerchant = PaymentSqlErrors.normalizeNullable(merchantId);
        if (normalizedId == null || normalizedMerchant == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeReadSnapshot(sessionFactory, session -> {
            PaymentVoucherMapper mapper = session.getMapper(PaymentVoucherMapper.class);
            PaymentVoucherRow row = mapper.selectByIdAndMerchantId(normalizedId, normalizedMerchant);
            if (row == null
                    || !normalizedId.equals(row.id())
                    || !normalizedMerchant.equals(row.merchantId())) {
                return Optional.empty();
            }
            List<String> evidenceIds = mapper.selectEvidenceIdsByVoucherId(row.id());
            return Optional.of(toDomain(row, evidenceIds));
        });
    }

    @Override
    public Optional<PaymentVoucher> findByIdAndOwnerId(String voucherId, String ownerId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(voucherId);
        String normalizedOwner = PaymentSqlErrors.normalizeNullable(ownerId);
        if (normalizedId == null || normalizedOwner == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeReadSnapshot(sessionFactory, session -> {
            PaymentVoucherMapper mapper = session.getMapper(PaymentVoucherMapper.class);
            PaymentVoucherRow row = mapper.selectByIdAndOwnerId(normalizedId, normalizedOwner);
            if (row == null
                    || !normalizedId.equals(row.id())
                    || !normalizedOwner.equals(row.ownerId())) {
                return Optional.empty();
            }
            List<String> evidenceIds = mapper.selectEvidenceIdsByVoucherId(row.id());
            return Optional.of(toDomain(row, evidenceIds));
        });
    }

    @Override
    public List<PaymentVoucher> listByPaymentId(String paymentId) {
        String normalizedPaymentId = PaymentSqlErrors.normalizeNullable(paymentId);
        if (normalizedPaymentId == null) {
            return List.of();
        }
        return PaymentSqlSessionContext.executeReadSnapshot(sessionFactory, session -> {
            PaymentVoucherMapper mapper = session.getMapper(PaymentVoucherMapper.class);
            List<PaymentVoucherRow> rows = mapper.selectByPaymentId(normalizedPaymentId);
            var matched = new ArrayList<PaymentVoucherRow>(rows.size());
            for (PaymentVoucherRow row : rows) {
                if (normalizedPaymentId.equals(row.paymentId())) {
                    matched.add(row);
                }
            }
            return assembleBatch(mapper, matched);
        });
    }

    @Override
    public PaymentKeysetPage<PaymentVoucher> listByMerchantKeyset(
            String merchantId, PaymentVoucherState state, PaymentKeysetCursor cursor, int limit) {
        String normalizedMerchant = PaymentSqlErrors.requireNonBlank(merchantId, "merchantId");
        Objects.requireNonNull(state, "state");
        int pageSize = PaymentSqlErrors.requirePageLimit(limit);
        return PaymentSqlSessionContext.executeReadSnapshot(sessionFactory, session -> {
            PaymentVoucherMapper mapper = session.getMapper(PaymentVoucherMapper.class);
            List<PaymentVoucherRow> fetched = cursor == null
                    ? mapper.selectByMerchantFirstPage(normalizedMerchant, state.name(), pageSize + 1)
                    : mapper.selectByMerchantAfterCursor(
                            normalizedMerchant,
                            state.name(),
                            PaymentSqlErrors.toUtcDateTime(cursor.timestamp()),
                            cursor.id(),
                            pageSize + 1);
            return buildKeysetPage(mapper, fetched, pageSize, normalizedMerchant, state.name());
        });
    }

    @Override
    public List<PaymentVoucher> findByBankReference(String normalizedBankRef) {
        String trimmedRef = PaymentSqlErrors.normalizeNullable(normalizedBankRef);
        if (trimmedRef == null) {
            return List.of();
        }
        String expectedRef = BlindIndexScope.BANK_REFERENCE.normalize(trimmedRef);
        String refBidx = cryptoSupport.blindIndex(BlindIndexScope.BANK_REFERENCE, trimmedRef);
        return PaymentSqlSessionContext.executeReadSnapshot(sessionFactory, session -> {
            PaymentVoucherMapper mapper = session.getMapper(PaymentVoucherMapper.class);
            List<PaymentVoucherRow> candidates = mapper.selectByBankReferenceBidx(refBidx);
            var verified = new ArrayList<PaymentVoucherRow>(candidates.size());
            for (PaymentVoucherRow row : candidates) {
                if (row.bankReferenceEnc() == null) {
                    continue;
                }
                String decryptedRef = cryptoSupport.decryptField(
                        TABLE_NAME, row.id(), COL_BANK_REFERENCE, row.bankReferenceEnc());
                if (expectedRef.equals(BlindIndexScope.BANK_REFERENCE.normalize(decryptedRef))) {
                    verified.add(row);
                }
            }
            return assembleBatch(mapper, verified);
        });
    }

    @Override
    public void insert(PaymentVoucher voucher) {
        Objects.requireNonNull(voucher, "voucher");
        String id = PaymentSqlErrors.requireNonBlank(voucher.id(), "voucherId");
        PaymentSqlErrors.requireInitialVersion(voucher.version());
        EncryptedVoucherFields enc = encryptFields(voucher, id);
        try {
            PaymentSqlSessionContext.executeWrite(sessionFactory, session -> {
                PaymentVoucherMapper mapper = session.getMapper(PaymentVoucherMapper.class);
                mapper.insertVoucher(
                        id,
                        voucher.version(),
                        PaymentSqlErrors.requireNonBlank(voucher.ownerId(), "ownerId"),
                        PaymentSqlErrors.requireNonBlank(voucher.merchantId(), "merchantId"),
                        PaymentSqlErrors.requireNonBlank(voucher.paymentId(), "paymentId"),
                        enc.payerNoteEnc(),
                        voucher.state(),
                        PaymentSqlErrors.normalizeNullable(voucher.reviewedBy()),
                        enc.bankReferenceEnc(),
                        enc.bankReferenceBidx(),
                        PaymentSqlErrors.toUtcDateTime(voucher.submittedAt()));
                writeEvidences(mapper, id, voucher.evidenceIds(), false);
                return null;
            });
        } catch (RuntimeException ex) {
            throw PaymentSqlErrors.translate(
                    ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, NO_UNIQUE_CLAIM_HINTS);
        }
    }

    @Override
    public void updateWithOptimisticLock(PaymentVoucher voucher, long expectedVersion) {
        Objects.requireNonNull(voucher, "voucher");
        String id = PaymentSqlErrors.requireNonBlank(voucher.id(), "voucherId");
        PaymentSqlErrors.requireNextVersion(voucher.version(), expectedVersion);
        EncryptedVoucherFields enc = encryptFields(voucher, id);
        try {
            PaymentSqlSessionContext.executeWrite(sessionFactory, session -> {
                PaymentVoucherMapper mapper = session.getMapper(PaymentVoucherMapper.class);
                int updated = mapper.updateVoucherOptimistic(
                        id,
                        enc.payerNoteEnc(),
                        voucher.state(),
                        PaymentSqlErrors.normalizeNullable(voucher.reviewedBy()),
                        enc.bankReferenceEnc(),
                        enc.bankReferenceBidx(),
                        expectedVersion);
                BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                writeEvidences(mapper, id, voucher.evidenceIds(), true);
                return null;
            });
        } catch (RuntimeException ex) {
            throw PaymentSqlErrors.translate(
                    ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, NO_UNIQUE_CLAIM_HINTS);
        }
    }

    private EncryptedVoucherFields encryptFields(PaymentVoucher voucher, String id) {
        String payerNoteEnc = cryptoSupport.encryptField(TABLE_NAME, id, COL_PAYER_NOTE, voucher.payerNote());
        String rawBankRef = PaymentSqlErrors.normalizeNullable(voucher.bankReference());
        if (rawBankRef == null) {
            return new EncryptedVoucherFields(payerNoteEnc, null, null);
        }
        FieldCryptoSupport.EncryptedField encryptedRef = cryptoSupport.encryptWithBlindIndex(
                TABLE_NAME, id, COL_BANK_REFERENCE, BlindIndexScope.BANK_REFERENCE, rawBankRef);
        return new EncryptedVoucherFields(
                payerNoteEnc, encryptedRef.ciphertext(), encryptedRef.blindIndex());
    }

    private static void writeEvidences(
            PaymentVoucherMapper mapper, String voucherId, List<String> evidenceIds, boolean clearExisting) {
        if (clearExisting) {
            mapper.deleteEvidencesByVoucherId(voucherId);
        }
        for (int index = 0; index < evidenceIds.size(); index++) {
            String evidenceId = PaymentSqlErrors.requireNonBlank(evidenceIds.get(index), "evidenceId");
            mapper.insertEvidence(voucherId, index + 1, evidenceId);
        }
    }

    private PaymentKeysetPage<PaymentVoucher> buildKeysetPage(
            PaymentVoucherMapper mapper,
            List<PaymentVoucherRow> fetched,
            int pageSize,
            String expectedMerchantId,
            String expectedState) {
        var matched = new ArrayList<PaymentVoucherRow>(fetched.size());
        for (PaymentVoucherRow row : fetched) {
            if (expectedMerchantId.equals(row.merchantId()) && expectedState.equals(row.state())) {
                matched.add(row);
            }
        }
        if (matched.isEmpty()) {
            return PaymentKeysetPage.empty();
        }
        boolean hasMore = matched.size() > pageSize;
        List<PaymentVoucherRow> pageRows = hasMore ? matched.subList(0, pageSize) : matched;
        List<PaymentVoucher> items = assembleBatch(mapper, pageRows);
        PaymentVoucherRow last = pageRows.get(pageRows.size() - 1);
        PaymentKeysetCursor nextCursor = hasMore
                ? new PaymentKeysetCursor(PaymentSqlErrors.fromUtcDateTime(last.submittedAt()), last.id())
                : null;
        return new PaymentKeysetPage<>(items, nextCursor, hasMore);
    }

    private List<PaymentVoucher> assembleBatch(PaymentVoucherMapper mapper, List<PaymentVoucherRow> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        Map<String, List<String>> evidencesByVoucher = loadEvidencesBatch(mapper, rows);
        var items = new ArrayList<PaymentVoucher>(rows.size());
        for (PaymentVoucherRow row : rows) {
            items.add(toDomain(row, evidencesByVoucher.getOrDefault(row.id(), List.of())));
        }
        return List.copyOf(items);
    }

    private static Map<String, List<String>> loadEvidencesBatch(
            PaymentVoucherMapper mapper, List<PaymentVoucherRow> rows) {
        List<String> voucherIds = rows.stream().map(PaymentVoucherRow::id).toList();
        List<PaymentVoucherEvidenceRow> evidenceRows = mapper.selectEvidencesByVoucherIds(voucherIds);
        var grouped = new LinkedHashMap<String, List<String>>(voucherIds.size());
        for (PaymentVoucherEvidenceRow evidenceRow : evidenceRows) {
            grouped.computeIfAbsent(evidenceRow.voucherId(), ignored -> new ArrayList<>())
                    .add(evidenceRow.evidenceId());
        }
        return grouped;
    }

    private PaymentVoucher toDomain(PaymentVoucherRow row, List<String> evidenceIds) {
        String id = row.id();
        String payerNote = cryptoSupport.decryptField(TABLE_NAME, id, COL_PAYER_NOTE, row.payerNoteEnc());
        String bankReference = row.bankReferenceEnc() == null
                ? null
                : cryptoSupport.decryptField(TABLE_NAME, id, COL_BANK_REFERENCE, row.bankReferenceEnc());
        return new PaymentVoucher(
                id,
                row.version(),
                row.ownerId(),
                row.merchantId(),
                row.paymentId(),
                evidenceIds,
                payerNote,
                row.state(),
                row.reviewedBy(),
                bankReference,
                PaymentSqlErrors.fromUtcDateTime(row.submittedAt()));
    }

    private record EncryptedVoucherFields(
            String payerNoteEnc, String bankReferenceEnc, String bankReferenceBidx) {}
}
