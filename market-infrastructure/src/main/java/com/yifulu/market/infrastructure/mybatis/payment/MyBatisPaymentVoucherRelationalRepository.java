package com.yifulu.market.infrastructure.mybatis.payment;

import com.yifulu.market.domain.payment.adapter.repository.PaymentKeysetCursor;
import com.yifulu.market.domain.payment.adapter.repository.PaymentKeysetPage;
import com.yifulu.market.domain.payment.adapter.repository.PaymentVoucherRelationalRepository;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.valobj.PaymentVoucherState;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisJson;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 对公银行转账水单（{@link PaymentVoucher}）受控原生 MyBatis 关系型仓储适配器（附件内聚在 {@code evidence_ids_json}）。
 */
public final class MyBatisPaymentVoucherRelationalRepository implements PaymentVoucherRelationalRepository {
    private static final List<String> NO_UNIQUE_CLAIM_HINTS = List.of();

    private final SpringMyBatisTx tx;

    public MyBatisPaymentVoucherRelationalRepository(SqlSessionFactory sessionFactory) {
        this(SpringMyBatisTx.of(sessionFactory));
    }

    public MyBatisPaymentVoucherRelationalRepository(
            SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this(SpringMyBatisTx.of(sessionFactory));
    }

    public MyBatisPaymentVoucherRelationalRepository(SpringMyBatisTx tx) {
        this.tx = Objects.requireNonNull(tx, "tx");
    }

    public MyBatisPaymentVoucherRelationalRepository(
            SpringMyBatisTx tx, FieldCryptoSupport cryptoSupport) {
        this(tx);
    }

    @Override
    public Optional<PaymentVoucher> findById(String voucherId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(voucherId);
        if (normalizedId == null) {
            return Optional.empty();
        }
        return tx.inReadSnapshot(session -> {
            PaymentVoucherRow row = session.getMapper(PaymentVoucherMapper.class).selectById(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<PaymentVoucher> findByIdForUpdate(String voucherId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(voucherId);
        if (normalizedId == null) {
            return Optional.empty();
        }
        return tx.inActiveWriteSession(session -> {
            PaymentVoucherRow row = session.getMapper(PaymentVoucherMapper.class).selectByIdForUpdate(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<PaymentVoucher> findByIdAndMerchantId(String voucherId, String merchantId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(voucherId);
        String normalizedMerchant = PaymentSqlErrors.normalizeNullable(merchantId);
        if (normalizedId == null || normalizedMerchant == null) {
            return Optional.empty();
        }
        return tx.inReadSnapshot(session -> {
            PaymentVoucherRow row = session.getMapper(PaymentVoucherMapper.class)
                    .selectByIdAndMerchantId(normalizedId, normalizedMerchant);
            if (row == null
                    || !normalizedId.equals(row.id())
                    || !normalizedMerchant.equals(row.merchantId())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<PaymentVoucher> findByIdAndOwnerId(String voucherId, String ownerId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(voucherId);
        String normalizedOwner = PaymentSqlErrors.normalizeNullable(ownerId);
        if (normalizedId == null || normalizedOwner == null) {
            return Optional.empty();
        }
        return tx.inReadSnapshot(session -> {
            PaymentVoucherRow row = session.getMapper(PaymentVoucherMapper.class)
                    .selectByIdAndOwnerId(normalizedId, normalizedOwner);
            if (row == null
                    || !normalizedId.equals(row.id())
                    || !normalizedOwner.equals(row.ownerId())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public List<PaymentVoucher> listByPaymentId(String paymentId) {
        String normalizedPaymentId = PaymentSqlErrors.normalizeNullable(paymentId);
        if (normalizedPaymentId == null) {
            return List.of();
        }
        return tx.inReadSnapshot(session -> {
            List<PaymentVoucherRow> rows = session.getMapper(PaymentVoucherMapper.class)
                    .selectByPaymentId(normalizedPaymentId);
            var result = new ArrayList<PaymentVoucher>(rows.size());
            for (PaymentVoucherRow row : rows) {
                if (normalizedPaymentId.equals(row.paymentId())) {
                    result.add(toDomain(row));
                }
            }
            return List.copyOf(result);
        });
    }

    @Override
    public PaymentKeysetPage<PaymentVoucher> listByMerchantKeyset(
            String merchantId, PaymentVoucherState state, PaymentKeysetCursor cursor, int limit) {
        String normalizedMerchant = PaymentSqlErrors.requireNonBlank(merchantId, "merchantId");
        Objects.requireNonNull(state, "state");
        int pageSize = PaymentSqlErrors.requirePageLimit(limit);
        return tx.inReadSnapshot(session -> {
            PaymentVoucherMapper mapper = session.getMapper(PaymentVoucherMapper.class);
            List<PaymentVoucherRow> fetched = cursor == null
                    ? mapper.selectByMerchantFirstPage(normalizedMerchant, state.name(), pageSize + 1)
                    : mapper.selectByMerchantAfterCursor(
                            normalizedMerchant,
                            state.name(),
                            PaymentSqlErrors.toUtcDateTime(cursor.timestamp()),
                            cursor.id(),
                            pageSize + 1);
            return buildKeysetPage(fetched, pageSize, normalizedMerchant, state.name());
        });
    }

    @Override
    public List<PaymentVoucher> findByBankReference(String normalizedBankRef) {
        String trimmedRef = PaymentSqlErrors.normalizeNullable(normalizedBankRef);
        if (trimmedRef == null) {
            return List.of();
        }
        return tx.inReadSnapshot(session -> {
            List<PaymentVoucherRow> rows = session.getMapper(PaymentVoucherMapper.class)
                    .selectByBankReference(trimmedRef);
            var result = new ArrayList<PaymentVoucher>(rows.size());
            for (PaymentVoucherRow row : rows) {
                if (trimmedRef.equals(row.bankReference())) {
                    result.add(toDomain(row));
                }
            }
            return List.copyOf(result);
        });
    }

    @Override
    public void insert(PaymentVoucher voucher) {
        Objects.requireNonNull(voucher, "voucher");
        String id = PaymentSqlErrors.requireNonBlank(voucher.id(), "voucherId");
        PaymentSqlErrors.requireInitialVersion(voucher.version());
        String evidenceIdsJson = MyBatisJson.writeStringList(voucher.evidenceIds());
        try {
            tx.inRepeatableReadTransaction(session -> {
                session.getMapper(PaymentVoucherMapper.class).insertVoucher(
                        id,
                        voucher.version(),
                        PaymentSqlErrors.requireNonBlank(voucher.ownerId(), "ownerId"),
                        PaymentSqlErrors.requireNonBlank(voucher.merchantId(), "merchantId"),
                        PaymentSqlErrors.requireNonBlank(voucher.paymentId(), "paymentId"),
                        evidenceIdsJson,
                        voucher.payerNote(),
                        voucher.state(),
                        PaymentSqlErrors.normalizeNullable(voucher.reviewedBy()),
                        PaymentSqlErrors.normalizeNullable(voucher.bankReference()),
                        PaymentSqlErrors.toUtcDateTime(voucher.submittedAt()),
                        PaymentSqlErrors.normalizeNullable(voucher.preVerifiedBy()),
                        voucher.preVerifiedAmountCents(),
                        PaymentSqlErrors.toUtcDateTimeNullable(voucher.preVerifiedReceivedAt()));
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
        String evidenceIdsJson = MyBatisJson.writeStringList(voucher.evidenceIds());
        try {
            tx.inRepeatableReadTransaction(session -> {
                int updated = session.getMapper(PaymentVoucherMapper.class).updateVoucherOptimistic(
                        id,
                        evidenceIdsJson,
                        voucher.payerNote(),
                        voucher.state(),
                        PaymentSqlErrors.normalizeNullable(voucher.reviewedBy()),
                        PaymentSqlErrors.normalizeNullable(voucher.bankReference()),
                        PaymentSqlErrors.normalizeNullable(voucher.preVerifiedBy()),
                        voucher.preVerifiedAmountCents(),
                        PaymentSqlErrors.toUtcDateTimeNullable(voucher.preVerifiedReceivedAt()),
                        expectedVersion);
                BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                return null;
            });
        } catch (RuntimeException ex) {
            throw PaymentSqlErrors.translate(
                    ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, NO_UNIQUE_CLAIM_HINTS);
        }
    }

    private static PaymentKeysetPage<PaymentVoucher> buildKeysetPage(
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
        var items = new ArrayList<PaymentVoucher>(pageRows.size());
        for (PaymentVoucherRow row : pageRows) {
            items.add(toDomain(row));
        }
        PaymentVoucherRow last = pageRows.get(pageRows.size() - 1);
        PaymentKeysetCursor nextCursor = hasMore
                ? new PaymentKeysetCursor(PaymentSqlErrors.fromUtcDateTime(last.submittedAt()), last.id())
                : null;
        return new PaymentKeysetPage<>(items, nextCursor, hasMore);
    }

    public static PaymentVoucher toDomain(PaymentVoucherRow row) {
        List<String> evidenceIds = MyBatisJson.readStringList(row.evidenceIdsJson());
        return new PaymentVoucher(
                row.id(),
                row.version(),
                row.ownerId(),
                row.merchantId(),
                row.paymentId(),
                evidenceIds,
                row.payerNote(),
                row.state(),
                row.reviewedBy(),
                row.bankReference(),
                PaymentSqlErrors.fromUtcDateTime(row.submittedAt()),
                row.preVerifiedBy(),
                row.preVerifiedAmountCents(),
                PaymentSqlErrors.fromUtcDateTimeNullable(row.preVerifiedReceivedAt()));
    }
}
