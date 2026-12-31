package com.yifulu.market.infrastructure.mybatis.payment;

import com.yifulu.market.domain.payment.adapter.repository.PaymentKeysetCursor;
import com.yifulu.market.domain.payment.adapter.repository.PaymentKeysetPage;
import com.yifulu.market.domain.payment.adapter.repository.PaymentOrderRelationalRepository;
import com.yifulu.market.domain.payment.adapter.repository.PaymentWindowSummary;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.infrastructure.security.Crypto;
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
 * 支付单（{@link PaymentOrder}）受控原生 MyBatis 关系型仓储适配器。
 */
public final class MyBatisPaymentOrderRelationalRepository implements PaymentOrderRelationalRepository {
    private static final List<String> UNIQUE_CLAIM_HINTS = List.of(
            "uk_payment_provider_claim",
            "provider_claim_key",
            "uk_payment_wx_out_trade_no",
            "wx_out_trade_no");

    private final SpringMyBatisTx tx;

    public MyBatisPaymentOrderRelationalRepository(SqlSessionFactory sessionFactory) {
        this(SpringMyBatisTx.of(sessionFactory));
    }

    public MyBatisPaymentOrderRelationalRepository(
            SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this(SpringMyBatisTx.of(sessionFactory));
    }

    public MyBatisPaymentOrderRelationalRepository(SpringMyBatisTx tx) {
        this.tx = Objects.requireNonNull(tx, "tx");
    }

    public MyBatisPaymentOrderRelationalRepository(
            SpringMyBatisTx tx, FieldCryptoSupport cryptoSupport) {
        this(tx);
    }

    @Override
    public Optional<PaymentOrder> findById(String paymentId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(paymentId);
        if (normalizedId == null) {
            return Optional.empty();
        }
        return tx.inSingleRead(session -> {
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
        return tx.inActiveWriteSession(session -> {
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
        return tx.inSingleRead(session -> {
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
        return tx.inSingleRead(session -> {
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
        return tx.inSingleRead(session -> {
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
        String claimKey = computeProviderClaimKey(channel, trimmedPayee, trimmedTradeNo);
        return tx.inSingleRead(session -> {
            PaymentOrderRow row = session.getMapper(PaymentOrderMapper.class).selectByProviderClaimKey(claimKey);
            if (row == null || !matchesProviderClaim(row, channel, trimmedPayee, trimmedTradeNo)) {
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
        return tx.inSingleRead(session -> {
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
        String payeeRef = PaymentSqlErrors.requireNonBlank(payment.payeeRef(), "payeeRef");
        String tradeNo = PaymentSqlErrors.normalizeNullable(payment.providerTradeNo());
        String claimKey = tradeNo == null ? null : computeProviderClaimKey(payment.channelEnum(), payeeRef, tradeNo);
        String openId = PaymentSqlErrors.normalizeNullable(payment.payerOpenId());
        try {
            tx.inRepeatableReadTransaction(session -> {
                session.getMapper(PaymentOrderMapper.class).insertPaymentOrder(
                        id,
                        payment.version(),
                        PaymentSqlErrors.requireNonBlank(payment.ownerId(), "ownerId"),
                        PaymentSqlErrors.requireNonBlank(payment.merchantId(), "merchantId"),
                        PaymentSqlErrors.requireNonBlank(payment.orderId(), "orderId"),
                        payment.channel(),
                        payeeRef,
                        payment.amountCents(),
                        payment.refundedCents(),
                        payment.state(),
                        tradeNo,
                        claimKey,
                        normalizedWxOutTradeNo,
                        PaymentSqlErrors.toUtcDateTimeNullable(payment.paidAt()),
                        PaymentSqlErrors.toUtcDateTimeNullable(payment.voucherDeadlineAt()),
                        PaymentSqlErrors.toUtcDateTimeNullable(payment.verificationDeadlineAt()),
                        PaymentSqlErrors.toUtcDateTimeNullable(payment.prepayRequestedAt()),
                        openId,
                        PaymentSqlErrors.normalizeNullable(payment.claimMakerBy()),
                        PaymentSqlErrors.normalizeNullable(payment.claimMakerRef()),
                        PaymentSqlErrors.toUtcDateTimeNullable(payment.claimMakerReceivedAt()));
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
        String payeeRef = PaymentSqlErrors.requireNonBlank(payment.payeeRef(), "payeeRef");
        String tradeNo = PaymentSqlErrors.normalizeNullable(payment.providerTradeNo());
        String claimKey = tradeNo == null ? null : computeProviderClaimKey(payment.channelEnum(), payeeRef, tradeNo);
        String openId = PaymentSqlErrors.normalizeNullable(payment.payerOpenId());
        try {
            tx.inRepeatableReadTransaction(session -> {
                PaymentOrderMapper mapper = session.getMapper(PaymentOrderMapper.class);
                int updated = normalizedWxOutTradeNo == null
                        ? mapper.updatePaymentOrderOptimistic(
                                id,
                                payment.channel(),
                                payeeRef,
                                payment.refundedCents(),
                                payment.state(),
                                tradeNo,
                                claimKey,
                                PaymentSqlErrors.toUtcDateTimeNullable(payment.paidAt()),
                                PaymentSqlErrors.toUtcDateTimeNullable(payment.voucherDeadlineAt()),
                                PaymentSqlErrors.toUtcDateTimeNullable(payment.verificationDeadlineAt()),
                                PaymentSqlErrors.toUtcDateTimeNullable(payment.prepayRequestedAt()),
                                openId,
                                PaymentSqlErrors.normalizeNullable(payment.claimMakerBy()),
                                PaymentSqlErrors.normalizeNullable(payment.claimMakerRef()),
                                PaymentSqlErrors.toUtcDateTimeNullable(payment.claimMakerReceivedAt()),
                                expectedVersion)
                        : executeWxBoundOptimisticUpdate(
                                mapper, payment, id, payeeRef, tradeNo, claimKey, openId,
                                normalizedWxOutTradeNo, expectedVersion);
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
        return tx.inSingleRead(session -> {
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
        return tx.inSingleRead(session -> {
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
        return tx.inSingleRead(session -> {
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

    /** 计算支付单外部流水防重 SHA-256 摘要（与 PaymentCases.applyFact 完全一致）。 */
    public static String computeProviderClaimKey(
            PaymentChannel channel, String rawPayeeRef, String rawProviderTradeNo) {
        Objects.requireNonNull(channel, "channel");
        String trimmedPayee = PaymentSqlErrors.requireNonBlank(rawPayeeRef, "payeeRef");
        String trimmedTradeNo = PaymentSqlErrors.requireNonBlank(rawProviderTradeNo, "providerTradeNo");
        String claimTradeNo = channel.isCaseSensitiveTradeNo()
                ? trimmedTradeNo
                : trimmedTradeNo.toUpperCase(Locale.ROOT);
        return Crypto.sha256(channel.name() + ":" + trimmedPayee + ":" + claimTradeNo);
    }

    private int executeWxBoundOptimisticUpdate(
            PaymentOrderMapper mapper,
            PaymentOrder payment,
            String id,
            String payeeRef,
            String tradeNo,
            String claimKey,
            String openId,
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
                payeeRef,
                payment.refundedCents(),
                payment.state(),
                tradeNo,
                claimKey,
                wxOutTradeNo,
                PaymentSqlErrors.toUtcDateTimeNullable(payment.paidAt()),
                PaymentSqlErrors.toUtcDateTimeNullable(payment.voucherDeadlineAt()),
                PaymentSqlErrors.toUtcDateTimeNullable(payment.verificationDeadlineAt()),
                PaymentSqlErrors.toUtcDateTimeNullable(payment.prepayRequestedAt()),
                openId,
                PaymentSqlErrors.normalizeNullable(payment.claimMakerBy()),
                PaymentSqlErrors.normalizeNullable(payment.claimMakerRef()),
                PaymentSqlErrors.toUtcDateTimeNullable(payment.claimMakerReceivedAt()),
                expectedVersion);
    }

    private static boolean matchesProviderClaim(
            PaymentOrderRow row, PaymentChannel expectedChannel, String trimmedPayee, String trimmedTradeNo) {
        if (!expectedChannel.name().equals(row.channel()) || row.providerTradeNo() == null) {
            return false;
        }
        boolean tradeMatched = expectedChannel.isCaseSensitiveTradeNo()
                ? trimmedTradeNo.equals(row.providerTradeNo())
                : trimmedTradeNo.equalsIgnoreCase(row.providerTradeNo());
        return tradeMatched && trimmedPayee.equals(row.payeeRef());
    }

    private static PaymentKeysetPage<PaymentOrder> buildKeysetPage(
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

    public static PaymentOrder toDomain(PaymentOrderRow row) {
        return new PaymentOrder(
                row.id(),
                row.version(),
                row.ownerId(),
                row.merchantId(),
                row.orderId(),
                row.channel(),
                row.payeeRef(),
                row.amountCents(),
                row.state(),
                row.providerTradeNo(),
                PaymentSqlErrors.fromUtcDateTimeNullable(row.paidAt()),
                row.refundedCents(),
                PaymentSqlErrors.fromUtcDateTimeNullable(row.voucherDeadlineAt()),
                PaymentSqlErrors.fromUtcDateTimeNullable(row.verificationDeadlineAt()),
                PaymentSqlErrors.fromUtcDateTimeNullable(row.prepayRequestedAt()),
                row.payerOpenId() == null ? "" : row.payerOpenId(),
                row.claimMakerBy(),
                row.claimMakerRef(),
                PaymentSqlErrors.fromUtcDateTimeNullable(row.claimMakerReceivedAt()));
    }
}
