package com.yifulu.market.infrastructure.mybatis.payment;

import com.yifulu.market.domain.payment.adapter.repository.PaymentKeysetCursor;
import com.yifulu.market.domain.payment.adapter.repository.PaymentKeysetPage;
import com.yifulu.market.domain.payment.adapter.repository.RefundOrderRelationalRepository;
import com.yifulu.market.domain.payment.adapter.repository.RefundWindowSummary;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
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
 * 退款单（{@link RefundOrder}）受控原生 MyBatis 关系型仓储适配器（零 Spring 依赖）。
 *
 * <p>强制落实资金安全铁律：
 * <ul>
 *   <li>{@code UNKNOWN} 状态下绝不允许换 {@code wx_out_refund_no} 或新绑外部退款单号，
 *       任意状态下均严禁篡改已绑定的 {@code wx_out_refund_no}；</li>
 *   <li>{@code uk_refund_provider_claim} / {@code uk_refund_wx_out_refund_no} 冲突映射为
 *       {@code CommonErrorCode.UNIQUE_CLAIM_CONFLICT}；</li>
 *   <li>7 日已成功退款看板命中覆盖索引 {@code ix_refund_order_merchant_state_confirmed} /
 *       {@code ix_refund_order_state_confirmed} 零回表汇总。</li>
 * </ul>
 */
public final class MyBatisRefundOrderRelationalRepository implements RefundOrderRelationalRepository {
    private static final List<String> UNIQUE_CLAIM_HINTS = List.of(
            "uk_refund_provider_claim",
            "provider_claim_bidx",
            "uk_refund_wx_out_refund_no",
            "wx_out_refund_no");

    private final SqlSessionFactory sessionFactory;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisRefundOrderRelationalRepository(
            SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<RefundOrder> findById(String refundId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(refundId);
        if (normalizedId == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            RefundOrderRow row = session.getMapper(RefundOrderMapper.class).selectById(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<RefundOrder> findByIdForUpdate(String refundId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(refundId);
        if (normalizedId == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeReadSnapshot(sessionFactory, session -> {
            RefundOrderRow row = session.getMapper(RefundOrderMapper.class).selectByIdForUpdate(normalizedId);
            if (row == null || !normalizedId.equals(row.id())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<RefundOrder> findByIdAndMerchantId(String refundId, String merchantId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(refundId);
        String normalizedMerchant = PaymentSqlErrors.normalizeNullable(merchantId);
        if (normalizedId == null || normalizedMerchant == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            RefundOrderRow row = session.getMapper(RefundOrderMapper.class)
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
    public Optional<RefundOrder> findByIdAndOwnerId(String refundId, String ownerId) {
        String normalizedId = PaymentSqlErrors.normalizeNullable(refundId);
        String normalizedOwner = PaymentSqlErrors.normalizeNullable(ownerId);
        if (normalizedId == null || normalizedOwner == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            RefundOrderRow row = session.getMapper(RefundOrderMapper.class)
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
    public List<RefundOrder> listByOrderId(String orderId) {
        String normalizedOrderId = PaymentSqlErrors.normalizeNullable(orderId);
        if (normalizedOrderId == null) {
            return List.of();
        }
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            List<RefundOrderRow> rows = session.getMapper(RefundOrderMapper.class)
                    .selectByOrderId(normalizedOrderId);
            var items = new ArrayList<RefundOrder>(rows.size());
            for (RefundOrderRow row : rows) {
                if (normalizedOrderId.equals(row.orderId())) {
                    items.add(toDomain(row));
                }
            }
            return List.copyOf(items);
        });
    }

    @Override
    public List<RefundOrder> listByPaymentIdAndState(String paymentId, RefundOrderState state) {
        String normalizedPaymentId = PaymentSqlErrors.normalizeNullable(paymentId);
        Objects.requireNonNull(state, "state");
        if (normalizedPaymentId == null) {
            return List.of();
        }
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            List<RefundOrderRow> rows = session.getMapper(RefundOrderMapper.class)
                    .selectByPaymentIdAndState(normalizedPaymentId, state.name());
            var items = new ArrayList<RefundOrder>(rows.size());
            for (RefundOrderRow row : rows) {
                if (normalizedPaymentId.equals(row.paymentId()) && state.name().equals(row.state())) {
                    items.add(toDomain(row));
                }
            }
            return List.copyOf(items);
        });
    }

    @Override
    public Optional<RefundOrder> findByWxOutRefundNo(String wxOutRefundNo) {
        String normalizedOutNo = PaymentSqlErrors.normalizeNullable(wxOutRefundNo);
        if (normalizedOutNo == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            RefundOrderRow row = session.getMapper(RefundOrderMapper.class)
                    .selectByWxOutRefundNo(normalizedOutNo);
            if (row == null || !normalizedOutNo.equals(row.wxOutRefundNo())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public Optional<RefundOrder> findByProviderClaim(String providerClaimBidx) {
        String normalizedBidx = PaymentSqlErrors.normalizeNullable(providerClaimBidx);
        if (normalizedBidx == null) {
            return Optional.empty();
        }
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            RefundOrderRow row = session.getMapper(RefundOrderMapper.class)
                    .selectByProviderClaimBidx(normalizedBidx);
            if (row == null || !normalizedBidx.equals(row.providerClaimBidx())) {
                return Optional.empty();
            }
            return Optional.of(toDomain(row));
        });
    }

    @Override
    public void insert(RefundOrder refund, String wxOutRefundNo, String providerClaimBidx) {
        Objects.requireNonNull(refund, "refund");
        String id = PaymentSqlErrors.requireNonBlank(refund.id(), "refundId");
        PaymentSqlErrors.requireInitialVersion(refund.version());
        String normalizedWxOutNo = PaymentSqlErrors.normalizeNullable(wxOutRefundNo);
        String resolvedProviderNo = PaymentSqlErrors.normalizeNullable(refund.providerRefundNo());
        String resolvedClaimBidx = resolveProviderClaimBidx(refund, resolvedProviderNo, providerClaimBidx);
        try {
            PaymentSqlSessionContext.executeWrite(sessionFactory, session -> {
                session.getMapper(RefundOrderMapper.class).insertRefundOrder(
                        id,
                        refund.version(),
                        PaymentSqlErrors.requireNonBlank(refund.ownerId(), "ownerId"),
                        PaymentSqlErrors.requireNonBlank(refund.merchantId(), "merchantId"),
                        PaymentSqlErrors.requireNonBlank(refund.orderId(), "orderId"),
                        PaymentSqlErrors.requireNonBlank(refund.paymentId(), "paymentId"),
                        PaymentSqlErrors.normalizeNullable(refund.afterSalesId()),
                        refund.amountCents(),
                        refund.state(),
                        resolvedProviderNo,
                        resolvedClaimBidx,
                        normalizedWxOutNo,
                        PaymentSqlErrors.toUtcDateTimeNullable(refund.confirmedAt()),
                        safeText(refund.requestedBy()),
                        PaymentSqlErrors.normalizeNullable(refund.authorizedBy()),
                        PaymentSqlErrors.toUtcDateTimeNullable(refund.authorizedAt()),
                        PaymentSqlErrors.toUtcDateTimeNullable(refund.providerRefundedAt()),
                        safeText(refund.settlementChannel()),
                        safeText(refund.providerStatus()));
                return null;
            });
        } catch (RuntimeException ex) {
            throw PaymentSqlErrors.translate(
                    ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, UNIQUE_CLAIM_HINTS);
        }
    }

    @Override
    public void updateWithOptimisticLock(
            RefundOrder refund, long expectedVersion, String wxOutRefundNo, String providerClaimBidx) {
        Objects.requireNonNull(refund, "refund");
        String id = PaymentSqlErrors.requireNonBlank(refund.id(), "refundId");
        PaymentSqlErrors.requireNextVersion(refund.version(), expectedVersion);
        String normalizedWxOutNo = PaymentSqlErrors.normalizeNullable(wxOutRefundNo);
        String resolvedProviderNo = PaymentSqlErrors.normalizeNullable(refund.providerRefundNo());
        String resolvedClaimBidx = resolveProviderClaimBidx(refund, resolvedProviderNo, providerClaimBidx);
        try {
            PaymentSqlSessionContext.executeWrite(sessionFactory, session -> {
                RefundOrderMapper mapper = session.getMapper(RefundOrderMapper.class);
                int updated = normalizedWxOutNo == null
                        ? executePlainOptimisticUpdate(
                                mapper, refund, id, resolvedProviderNo, resolvedClaimBidx, expectedVersion)
                        : executeWxGuardedOptimisticUpdate(
                                mapper,
                                refund,
                                id,
                                resolvedProviderNo,
                                resolvedClaimBidx,
                                normalizedWxOutNo,
                                expectedVersion);
                BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                return null;
            });
        } catch (RuntimeException ex) {
            throw PaymentSqlErrors.translate(
                    ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, UNIQUE_CLAIM_HINTS);
        }
    }

    @Override
    public PaymentKeysetPage<RefundOrder> listByMerchantKeyset(
            String merchantId, RefundOrderState state, PaymentKeysetCursor cursor, int limit) {
        String normalizedMerchant = PaymentSqlErrors.requireNonBlank(merchantId, "merchantId");
        Objects.requireNonNull(state, "state");
        int pageSize = PaymentSqlErrors.requirePageLimit(limit);
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            RefundOrderMapper mapper = session.getMapper(RefundOrderMapper.class);
            List<RefundOrderRow> fetched = cursor == null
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
    public PaymentKeysetPage<RefundOrder> listByOwnerKeyset(
            String ownerId, RefundOrderState state, PaymentKeysetCursor cursor, int limit) {
        String normalizedOwner = PaymentSqlErrors.requireNonBlank(ownerId, "ownerId");
        Objects.requireNonNull(state, "state");
        int pageSize = PaymentSqlErrors.requirePageLimit(limit);
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            RefundOrderMapper mapper = session.getMapper(RefundOrderMapper.class);
            List<RefundOrderRow> fetched = cursor == null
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
    public RefundWindowSummary summarizeSucceededRefundsByWindow(
            String merchantIdOrNull, Instant fromInclusive, Instant toExclusive) {
        PaymentSqlErrors.requireTimeWindow(fromInclusive, toExclusive);
        String merchantId = merchantIdOrNull == null
                ? null
                : PaymentSqlErrors.requireNonBlank(merchantIdOrNull, "merchantId");
        LocalDateTime fromUtc = PaymentSqlErrors.toUtcDateTime(fromInclusive);
        LocalDateTime toUtc = PaymentSqlErrors.toUtcDateTime(toExclusive);
        return PaymentSqlSessionContext.executeSingleRead(sessionFactory, session -> {
            RefundOrderMapper mapper = session.getMapper(RefundOrderMapper.class);
            RefundWindowSummaryRow row = merchantId != null
                    ? mapper.summarizeMerchantSucceededByWindow(
                            merchantId, RefundOrderState.SUCCEEDED.name(), fromUtc, toUtc)
                    : mapper.summarizePlatformSucceededByWindow(
                            RefundOrderState.SUCCEEDED.name(), fromUtc, toUtc);
            if (row == null) {
                return RefundWindowSummary.zero();
            }
            return new RefundWindowSummary(
                    PaymentSqlErrors.safeLong(row.recordCount()),
                    PaymentSqlErrors.safeLong(row.totalAmountCents()));
        });
    }

    /** 计算退款外部流水防重盲索引（渠道 + 归一化收款主体 + 规范化外部退款流水号）。 */
    public String computeProviderClaimBlindIndex(
            PaymentChannel effectiveChannel, String rawPayeeRef, String rawProviderRefundNo) {
        Objects.requireNonNull(effectiveChannel, "effectiveChannel");
        String normalizedPayee = BlindIndexScope.PAYEE_REF.normalize(
                PaymentSqlErrors.requireNonBlank(rawPayeeRef, "payeeRef"));
        String trimmedRef = PaymentSqlErrors.requireNonBlank(rawProviderRefundNo, "providerRefundNo");
        String claimRef = effectiveChannel.isCaseSensitiveTradeNo()
                ? trimmedRef
                : trimmedRef.toUpperCase(Locale.ROOT);
        String canonical = "REFUND:" + effectiveChannel.name() + ":" + normalizedPayee + ":" + claimRef;
        return cryptoSupport.blindIndex(BlindIndexScope.PROVIDER_CLAIM, canonical);
    }

    private int executePlainOptimisticUpdate(
            RefundOrderMapper mapper,
            RefundOrder refund,
            String id,
            String providerRefundNo,
            String providerClaimBidx,
            long expectedVersion) {
        return mapper.updateRefundOrderOptimistic(
                id,
                refund.state(),
                providerRefundNo,
                providerClaimBidx,
                PaymentSqlErrors.toUtcDateTimeNullable(refund.confirmedAt()),
                PaymentSqlErrors.normalizeNullable(refund.authorizedBy()),
                PaymentSqlErrors.toUtcDateTimeNullable(refund.authorizedAt()),
                PaymentSqlErrors.toUtcDateTimeNullable(refund.providerRefundedAt()),
                safeText(refund.settlementChannel()),
                safeText(refund.providerStatus()),
                expectedVersion);
    }

    private int executeWxGuardedOptimisticUpdate(
            RefundOrderMapper mapper,
            RefundOrder refund,
            String id,
            String providerRefundNo,
            String providerClaimBidx,
            String wxOutRefundNo,
            long expectedVersion) {
        RefundOrderRow existing = mapper.selectByIdForUpdate(id);
        BusinessException.require(
                existing != null && id.equals(existing.id()) && existing.version() == expectedVersion,
                CommonErrorCode.VERSION_CONFLICT);
        enforceWxOutRefundNoImmutability(existing, refund, wxOutRefundNo);
        return mapper.updateRefundOrderOptimisticWithWxOutRefundNo(
                id,
                refund.state(),
                providerRefundNo,
                providerClaimBidx,
                wxOutRefundNo,
                PaymentSqlErrors.toUtcDateTimeNullable(refund.confirmedAt()),
                PaymentSqlErrors.normalizeNullable(refund.authorizedBy()),
                PaymentSqlErrors.toUtcDateTimeNullable(refund.authorizedAt()),
                PaymentSqlErrors.toUtcDateTimeNullable(refund.providerRefundedAt()),
                safeText(refund.settlementChannel()),
                safeText(refund.providerStatus()),
                expectedVersion);
    }

    private static void enforceWxOutRefundNoImmutability(
            RefundOrderRow existing, RefundOrder nextRefund, String requestedWxOutRefundNo) {
        boolean existingUnknown = RefundOrderState.parse(existing.state()).isUnknown();
        String existingOutNo = existing.wxOutRefundNo();
        if (existingOutNo != null) {
            if (!existingOutNo.equals(requestedWxOutRefundNo)) {
                throw new BusinessException(
                        existingUnknown || nextRefund.isUnknown()
                                ? PaymentErrorCode.WECHAT_REFUND_STATE_UNKNOWN
                                : PaymentErrorCode.REFUND_FACT_MISMATCH);
            }
            return;
        }
        if (existingUnknown || nextRefund.isUnknown()) {
            throw new BusinessException(PaymentErrorCode.WECHAT_REFUND_STATE_UNKNOWN);
        }
    }

    private String resolveProviderClaimBidx(
            RefundOrder refund, String resolvedProviderNo, String explicitProviderClaimBidx) {
        String normalizedExplicit = PaymentSqlErrors.normalizeNullable(explicitProviderClaimBidx);
        if (normalizedExplicit != null) {
            return normalizedExplicit;
        }
        if (resolvedProviderNo == null) {
            return null;
        }
        String channelPart = refund.settlementChannel().isEmpty() ? "DEFAULT" : refund.settlementChannel();
        boolean caseSensitive = PaymentChannel.tryParse(channelPart)
                .map(PaymentChannel::isCaseSensitiveTradeNo)
                .orElse(false);
        String refPart = caseSensitive ? resolvedProviderNo : resolvedProviderNo.toUpperCase(Locale.ROOT);
        return cryptoSupport.blindIndex(
                BlindIndexScope.PROVIDER_CLAIM, "REFUND:" + channelPart + ":" + refPart);
    }

    private PaymentKeysetPage<RefundOrder> buildKeysetPage(
            List<RefundOrderRow> fetched,
            int pageSize,
            String expectedMerchantId,
            String expectedOwnerId,
            String expectedState) {
        var matchedRows = new ArrayList<RefundOrderRow>(fetched.size());
        for (RefundOrderRow row : fetched) {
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
        List<RefundOrderRow> pageRows = hasMore ? matchedRows.subList(0, pageSize) : matchedRows;
        var items = new ArrayList<RefundOrder>(pageRows.size());
        for (RefundOrderRow row : pageRows) {
            items.add(toDomain(row));
        }
        RefundOrderRow last = pageRows.get(pageRows.size() - 1);
        PaymentKeysetCursor nextCursor = hasMore
                ? new PaymentKeysetCursor(PaymentSqlErrors.fromUtcDateTime(last.createdAt()), last.id())
                : null;
        return new PaymentKeysetPage<>(items, nextCursor, hasMore);
    }

    private static RefundOrder toDomain(RefundOrderRow row) {
        return new RefundOrder(
                row.id(),
                row.version(),
                row.ownerId(),
                row.merchantId(),
                row.orderId(),
                row.paymentId(),
                row.afterSalesId(),
                row.amountCents(),
                row.state(),
                row.providerRefundNo(),
                PaymentSqlErrors.fromUtcDateTimeNullable(row.confirmedAt()),
                safeText(row.requestedBy()),
                row.authorizedBy(),
                PaymentSqlErrors.fromUtcDateTimeNullable(row.authorizedAt()),
                PaymentSqlErrors.fromUtcDateTimeNullable(row.providerRefundedAt()),
                safeText(row.settlementChannel()),
                safeText(row.providerStatus()));
    }

    private static String safeText(String value) {
        return value == null ? "" : value;
    }
}
