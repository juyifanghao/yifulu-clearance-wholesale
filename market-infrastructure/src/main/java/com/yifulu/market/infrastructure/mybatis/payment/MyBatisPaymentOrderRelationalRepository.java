package com.yifulu.market.infrastructure.mybatis.payment;

import com.yifulu.market.domain.payment.adapter.repository.PaymentKeysetCursor;
import com.yifulu.market.domain.payment.adapter.repository.PaymentKeysetPage;
import com.yifulu.market.domain.payment.adapter.repository.PaymentOrderRelationalRepository;
import com.yifulu.market.domain.payment.adapter.repository.PaymentWindowSummary;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 支付单（{@link PaymentOrder}）受控原生 MyBatis 关系型仓储适配器（零 Spring 依赖）。
 *
 * <p>敏感列 {@code payee_ref_enc}、{@code payer_open_id_enc} 严格绑定
 * {@code ("payment_order", paymentId, columnName)} AAD 加解密；同步维护盲索引
 * {@code payee_ref_bidx}、{@code provider_claim_bidx} 与 {@code payer_open_id_bidx}。
 */
public final class MyBatisPaymentOrderRelationalRepository implements PaymentOrderRelationalRepository {
    static final String TABLE_NAME = "payment_order";
    private static final String COL_PAYEE_REF = "payee_ref_enc";
    private static final String COL_PAYER_OPEN_ID = "payer_open_id_enc";
    private static final List<String> UNIQUE_CLAIM_HINTS = List.of(
            "uk_payment_provider_claim",
            "provider_claim_bidx",
            "uk_payment_wx_out_trade_no",
            "wx_out_trade_no");

    private final SqlSessionFactory sessionFactory;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisPaymentOrderRelationalRepository(
            SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<PaymentOrder> findById(String paymentId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(paymentId);
        if (normalizedId == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            PaymentOrderRow row = session.getMapper(PaymentOrderMapper.class).selectById(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<PaymentOrder> findByIdForUpdate(String paymentId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(paymentId);
        if (normalizedId == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeReadSnapshot(sessionFactory, session -> {
            PaymentOrderRow row = session.getMapper(PaymentOrderMapper.class).selectByIdForUpdate(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<PaymentOrder> findByIdAndMerchantId(String paymentId, String merchantId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(paymentId);
        String normalizedMerchant = PaymentSqlErrors.normalizeNullable(merchantId);
        if (normalizedId == null || normalizedMerchant == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            PaymentOrderRow row = session.getMapper(PaymentOrderMapper.class)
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
    public Optional<PaymentOrder> findByIdAndOwnerId(String paymentId, String ownerId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(paymentId);
        String normalizedOwner = PaymentSqlErrors.normalizeNullable(ownerId);
        if (normalizedId == null || normalizedOwner == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            PaymentOrderRow row = session.getMapper(PaymentOrderMapper.class)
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
    public Optional<PaymentOrder> findByOrderId(String orderId) {
        String normalizedOrderId = PaymentSqlErrors.normalizeNullable(orderId);
        if (normalizedOrderId == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            PaymentOrderRow row = session.getMapper(PaymentOrderMapper.class).selectByOrderId(normalizedOrderId);
            if (row == null || !normalizedOrderId.equals(row.orderId())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<PaymentOrder> findByProviderClaim(
            PaymentChannel channel, String normalizedPayeeRef, String providerTradeNo) {
        Objects.requireNonNull(channel, "channel");
        String trimmedPayee = PaymentSqlErrors.normalizeNullable(normalizedPayeeRef);
        String trimmedTradeNo = PaymentSqlErrors.normalizeNullable(providerTradeNo);
        if (trimmedPayee == null || trimmedTradeNo == null) {
            return Optional.empty();
        }
        String claimBidx = computeProviderClaimBlindIndex(channel, trimmedPayee, trimmedTradeNo);
        String expectedPayee = BlindIndexScope.PAYEE_REF.normalize(trimmedPayee);
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            PaymentOrderRow row = session.getMapper(PaymentOrderMapper.class).selectByProviderClaimBidx(claimBidx);
            if (row == null || !matchesProviderClaim(row, channel, expectedPayee, trimmedTradeNo)) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<PaymentOrder> findByWxOutTradeNo(String wxOutTradeNo) {
        String normalizedOutNo = PaymentSqlErrors.normalizeNullable(wxOutTradeNo);
        if (normalizedOutNo == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            PaymentOrderRow row = session.getMapper(PaymentOrderMapper.class).selectByWxOutTradeNo(normalizedOutNo);
            if (row == null || !normalizedOutNo.equals(row.wxOutTradeNo())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public void insert(PaymentOrder payment, String wxOutTradeNo) {
        Objects.requireNonNull(payment, "payment");
        String id = PaymentSqlErrors.requireNonBlank(payment.id(), "paymentId");
        PaymentSqlErrors.requireInitialVersion(payment.version());
        String normalizedWxOutTradeNo = PaymentSqlErrors.normalizeNullable(wxOutTradeNo);
        EncryptedPaymentFields enc = encryptFields(payment, id);
        try {
            PaymentSqlSessionContext.executeWrite(sessionFactory, session -> {
                session.getMapper(PaymentOrderMapper.class).insertPaymentOrder(
                        id,
                        payment.version(),
                        PaymentSqlErrors.requireNonBlank(payment.ownerId(), "ownerId"),
                        PaymentSqlErrors.requireNonBlank(payment.merchantId(), "merchantId"),
                        PaymentSqlErrors.requireNonBlank(payment.orderId(), "orderId"),
                        payment.channel(),
                        enc.payeeRefEnc(),
                        enc.payeeRefBidx(),
                        payment.amountCents(),
                        payment.refundedCents(),
                        payment.state(),
                        enc.providerTradeNo(),
                        enc.providerClaimBidx(),
                        normalizedWxOutTradeNo,
                        PaymentSqlErrors.toUtcDateTimeNullable(payment.paidAt()),
                        PaymentSqlErrors.toUtcDateTimeNullable(payment.voucherDeadlineAt()),
                        PaymentSqlErrors.toUtcDateTimeNullable(payment.verificationDeadlineAt()),
                        PaymentSqlErrors.toUtcDateTimeNullable(payment.prepayRequestedAt()),
                        enc.payerOpenIdEnc(),
                        enc.payerOpenIdBidx());
                return null;
            });
        } catch (RuntimeException ex) {
            throw PaymentSqlErrors.translate(
                    ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, UNIQUE_CLAIM_HINTS);
        }
    }

    @Override
    public void updateWithOptimisticLock(PaymentOrder payment, long expectedVersion, String wxOutTradeNo) {
        Objects.requireNonNull(payment, "payment");
        String id = PaymentSqlErrors.requireNonBlank(payment.id(), "paymentId");
        PaymentSqlErrors.requireNextVersion(payment.version(), expectedVersion);
        String normalizedWxOutTradeNo = PaymentSqlErrors.normalizeNullable(wxOutTradeNo);
        EncryptedPaymentFields enc = encryptFields(payment, id);
        try {
            PaymentSqlSessionContext.executeWrite(sessionFactory, session -> {
                PaymentOrderMapper mapper = session.getMapper(PaymentOrderMapper.class);
                int updated = normalizedWxOutTradeNo == null
                        ? executePlainOptimisticUpdate(mapper, payment, id, enc, expectedVersion)
                        : executeWxBoundOptimisticUpdate(
                                mapper, payment, id, enc, normalizedWxOutTradeNo, expectedVersion);
                BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                return null;
            });
        } catch (RuntimeException ex) {
            throw PaymentSqlErrors.translate(
                    ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, UNIQUE_CLAIM_HINTS);
        }
    }

    @Override
    public PaymentKeysetPage<PaymentOrder> listByMerchantKeyset(
            String merchantId, PaymentOrderState state, PaymentKeysetCursor cursor, int limit) {
        String normalizedMerchant = PaymentSqlErrors.requireNonBlank(merchantId, "merchantId");
        Objects.requireNonNull(state, "state");
        int pageSize = PaymentSqlErrors.requirePageLimit(limit);
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            PaymentOrderMapper mapper = session.getMapper(PaymentOrderMapper.class);
            List<PaymentOrderRow> fetched = cursor == null
                    ? mapper.selectByMerchantFirstPage(normalizedMerchant, state.name(), pageSize + 1)
                    : mapper.selectByMerchantAfterCursor(
                            normalizedMerchant,
                            state.name(),
                            PaymentSqlErrors.toUtcDateTime(cursor.timestamp()),
                            cursor.id(),
                            pageSize + 1);
            return buildKeysetPage(fetched, pageSize, normalizedMerchant, null, state.name());
        });
    }

    @Override
    public PaymentKeysetPage<PaymentOrder> listByOwnerKeyset(
            String ownerId, PaymentOrderState state, PaymentKeysetCursor cursor, int limit) {
        String normalizedOwner = PaymentSqlErrors.requireNonBlank(ownerId, "ownerId");
        Objects.requireNonNull(state, "state");
        int pageSize = PaymentSqlErrors.requirePageLimit(limit);
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            PaymentOrderMapper mapper = session.getMapper(PaymentOrderMapper.class);
            List<PaymentOrderRow> fetched = cursor == null
                    ? mapper.selectByOwnerFirstPage(normalizedOwner, state.name(), pageSize + 1)
                    : mapper.selectByOwnerAfterCursor(
                            normalizedOwner,
                            state.name(),
                            PaymentSqlErrors.toUtcDateTime(cursor.timestamp()),
                            cursor.id(),
                            pageSize + 1);
            return buildKeysetPage(fetched, pageSize, null, normalizedOwner, state.name());
        });
    }

    @Override
    public PaymentWindowSummary summarizeSucceededPaymentsByWindow(
            String merchantIdOrNull, Instant fromInclusive, Instant toExclusive) {
        PaymentSqlErrors.requireTimeWindow(fromInclusive, toExclusive);
        String merchantId = merchantIdOrNull == null
                ? null
                : PaymentSqlErrors.requireNonBlank(merchantIdOrNull, "merchantId");
        LocalDateTime fromUtc = PaymentSqlErrors.toUtcDateTime(fromInclusive);
        LocalDateTime toUtc = PaymentSqlErrors.toUtcDateTime(toExclusive);
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            PaymentOrderMapper mapper = session.getMapper(PaymentOrderMapper.class);
            PaymentWindowSummaryRow row = merchantId != null
                    ? mapper.summarizeMerchantSucceededByWindow(
                            merchantId, PaymentOrderState.SUCCEEDED.name(), fromUtc, toUtc)
                    : mapper.summarizePlatformSucceededByWindow(
                            PaymentOrderState.SUCCEEDED.name(), fromUtc, toUtc);
            if (row == null) {
                return PaymentWindowSummary.zero();
            }
            return new PaymentWindowSummary(
                    PaymentSqlErrors.safeLong(row.recordCount()),
                    PaymentSqlErrors.safeLong(row.totalAmountCents()),
                    PaymentSqlErrors.safeLong(row.totalRefundedCents()));
        });
    }

    /** 计算支付单外部流水防重盲索引（渠道 + 归一化收款主体 + 规范化外部流水号）。 */
    public String computeProviderClaimBlindIndex(
            PaymentChannel channel, String rawPayeeRef, String rawProviderTradeNo) {
        Objects.requireNonNull(channel, "channel");
        String normalizedPayee = BlindIndexScope.PAYEE_REF.normalize(
                PaymentSqlErrors.requireNonBlank(rawPayeeRef, "payeeRef"));
        String trimmedTradeNo = PaymentSqlErrors.requireNonBlank(rawProviderTradeNo, "providerTradeNo");
        String claimTradeNo = channel.isCaseSensitiveTradeNo()
                ? trimmedTradeNo
                : trimmedTradeNo.toUpperCase(Locale.ROOT);
        String canonical = channel.name() + ":" + normalizedPayee + ":" + claimTradeNo;
        return cryptoSupport.blindIndex(BlindIndexScope.PROVIDER_CLAIM, canonical);
    }

    private int executePlainOptimisticUpdate(
            PaymentOrderMapper mapper,
            PaymentOrder payment,
            String id,
            EncryptedPaymentFields enc,
            long expectedVersion) {
        return mapper.updatePaymentOrderOptimistic(
                id,
                payment.channel(),
                enc.payeeRefEnc(),
                enc.payeeRefBidx(),
                payment.refundedCents(),
                payment.state(),
                enc.providerTradeNo(),
                enc.providerClaimBidx(),
                PaymentSqlErrors.toUtcDateTimeNullable(payment.paidAt()),
                PaymentSqlErrors.toUtcDateTimeNullable(payment.voucherDeadlineAt()),
                PaymentSqlErrors.toUtcDateTimeNullable(payment.verificationDeadlineAt()),
                PaymentSqlErrors.toUtcDateTimeNullable(payment.prepayRequestedAt()),
                enc.payerOpenIdEnc(),
                enc.payerOpenIdBidx(),
                expectedVersion);
    }

    private int executeWxBoundOptimisticUpdate(
            PaymentOrderMapper mapper,
            PaymentOrder payment,
            String id,
            EncryptedPaymentFields enc,
            String wxOutTradeNo,
            long expectedVersion) {
        PaymentOrderRow existing = mapper.selectByIdForUpdate(id);
        BusinessException.require(
                existing != null && id.equals(existing.id()) && existing.version() == expectedVersion,
                CommonErrorCode.VERSION_CONFLICT);
        BusinessException.require(
                existing.wxOutTradeNo() == null || existing.wxOutTradeNo().equals(wxOutTradeNo),
                PaymentErrorCode.PAYMENT_FACT_MISMATCH);
        return mapper.updatePaymentOrderOptimisticWithWxOutTradeNo(
                id,
                payment.channel(),
                enc.payeeRefEnc(),
                enc.payeeRefBidx(),
                payment.refundedCents(),
                payment.state(),
                enc.providerTradeNo(),
                enc.providerClaimBidx(),
                wxOutTradeNo,
                PaymentSqlErrors.toUtcDateTimeNullable(payment.paidAt()),
                PaymentSqlErrors.toUtcDateTimeNullable(payment.voucherDeadlineAt()),
                PaymentSqlErrors.toUtcDateTimeNullable(payment.verificationDeadlineAt()),
                PaymentSqlErrors.toUtcDateTimeNullable(payment.prepayRequestedAt()),
                enc.payerOpenIdEnc(),
                enc.payerOpenIdBidx(),
                expectedVersion);
    }

    private EncryptedPaymentFields encryptFields(PaymentOrder payment, String id) {
        String rawPayeeRef = PaymentSqlErrors.requireNonBlank(payment.payeeRef(), "payeeRef");
        FieldCryptoSupport.EncryptedField payeeEnc = cryptoSupport.encryptWithBlindIndex(
                TABLE_NAME, id, COL_PAYEE_REF, BlindIndexScope.PAYEE_REF, rawPayeeRef);
        String tradeNo = PaymentSqlErrors.normalizeNullable(payment.providerTradeNo());
        String claimBidx = tradeNo == null
                ? null
                : computeProviderClaimBlindIndex(payment.channelEnum(), rawPayeeRef, tradeNo);
        String openId = PaymentSqlErrors.normalizeNullable(payment.payerOpenId());
        String openIdEnc = null;
        String openIdBidx = null;
        if (openId != null) {
            FieldCryptoSupport.EncryptedField encryptedOpenId = cryptoSupport.encryptWithBlindIndex(
                    TABLE_NAME, id, COL_PAYER_OPEN_ID, BlindIndexScope.OPEN_ID, openId);
            openIdEnc = encryptedOpenId.ciphertext();
            openIdBidx = encryptedOpenId.blindIndex();
        }
        return new EncryptedPaymentFields(
                payeeEnc.ciphertext(), payeeEnc.blindIndex(), tradeNo, claimBidx, openIdEnc, openIdBidx);
    }

    private boolean matchesProviderClaim(
            PaymentOrderRow row, PaymentChannel expectedChannel, String expectedPayee, String trimmedTradeNo) {
        if (!expectedChannel.name().equals(row.channel()) || row.providerTradeNo() == null) {
            return false;
        }
        boolean tradeMatched = expectedChannel.isCaseSensitiveTradeNo()
                ? trimmedTradeNo.equals(row.providerTradeNo())
                : trimmedTradeNo.equalsIgnoreCase(row.providerTradeNo());
        if (!tradeMatched) {
            return false;
        }
        String decryptedPayee = cryptoSupport.decryptField(TABLE_NAME, row.id(), COL_PAYEE_REF, row.payeeRefEnc());
        return expectedPayee.equals(BlindIndexScope.PAYEE_REF.normalize(decryptedPayee));
    }

    private PaymentKeysetPage<PaymentOrder> buildKeysetPage(
            List<PaymentOrderRow> fetched,
            int pageSize,
            String expectedMerchantId,
            String expectedOwnerId,
            String expectedState) {
        var matchedRows = new ArrayList<PaymentOrderRow>(fetched.size());
        for (PaymentOrderRow row : fetched) {
            if (!expectedState.equals(row.state())) {
                continue;
            }
            if (expectedMerchantId != null && !expectedMerchantId.equals(row.merchantId())) {
                continue;
            }
            if (expectedOwnerId != null && !expectedOwnerId.equals(row.ownerId())) {
                continue;
            }
            matchedRows.add(row);
        }
        if (matchedRows.isEmpty()) {
            return PaymentKeysetPage.empty();
        }
        boolean hasMore = matchedRows.size() > pageSize;
        List<PaymentOrderRow> pageRows = hasMore ? matchedRows.subList(0, pageSize) : matchedRows;
        var items = new ArrayList<PaymentOrder>(pageRows.size());
        for (PaymentOrderRow row : pageRows) {
            items.add(toDomain(row));
        }
        PaymentOrderRow last = pageRows.get(pageRows.size() - 1);
        PaymentKeysetCursor nextCursor = hasMore
                ? new PaymentKeysetCursor(PaymentSqlErrors.fromUtcDateTime(last.createdAt()), last.id())
                : null;
        return new PaymentKeysetPage<>(items, nextCursor, hasMore);
    }

    private PaymentOrder toDomain(PaymentOrderRow row) {
        String id = row.id();
        String payeeRef = cryptoSupport.decryptField(TABLE_NAME, id, COL_PAYEE_REF, row.payeeRefEnc());
        String payerOpenId = row.payerOpenIdEnc() == null
                ? ""
                : cryptoSupport.decryptField(TABLE_NAME, id, COL_PAYER_OPEN_ID, row.payerOpenIdEnc());
        return new PaymentOrder(
                id,
                row.version(),
                row.ownerId(),
                row.merchantId(),
                row.orderId(),
                row.channel(),
                payeeRef,
                row.amountCents(),
                row.state(),
                row.providerTradeNo(),
                PaymentSqlErrors.fromUtcDateTimeNullable(row.paidAt()),
                row.refundedCents(),
                PaymentSqlErrors.fromUtcDateTimeNullable(row.voucherDeadlineAt()),
                PaymentSqlErrors.fromUtcDateTimeNullable(row.verificationDeadlineAt()),
                PaymentSqlErrors.fromUtcDateTimeNullable(row.prepayRequestedAt()),
                payerOpenId);
    }

    private record EncryptedPaymentFields(
            String payeeRefEnc,
            String payeeRefBidx,
            String providerTradeNo,
            String providerClaimBidx,
            String payerOpenIdEnc,
            String payerOpenIdBidx) {}
}
