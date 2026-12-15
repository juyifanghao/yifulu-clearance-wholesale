package com.yifulu.market.infrastructure.mybatis.tx;

import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisPaymentOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisPaymentVoucherRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisRefundOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentOrderMapper;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentOrderRow;
import com.yifulu.market.infrastructure.mybatis.payment.RefundOrderMapper;
import com.yifulu.market.infrastructure.mybatis.payment.RefundOrderRow;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisAppointmentRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisCartRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisQuotationRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisTradeOrderRelationalRepository;
import com.yifulu.market.infrastructure.security.Crypto;
import java.time.Clock;
import java.util.Collection;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.apache.ibatis.session.SqlSession;

/**
 * 交易订单、议价、进货车与支付退款子域聚合持久化适配器。
 *
 * <p>V1 透明基线已彻底移除 {@code checkout_quote} 与 {@code unique_claim} 表；
 * 进货车复用 {@link MyBatisCartRelationalRepository} 按显式 {@code sort_order} 保序并增量 Diff 更新，
 * 支付/退款外部唯一键直接由 {@code payment_order}/{@code refund_order} 原生 UNIQUE KEY 保障。
 */
final class TradePaymentAggregateAdapter implements SubdomainAggregateAdapter {
    static final Set<Class<? extends Aggregate>> SUPPORTED_TYPES = Set.of(
            Cart.class,
            Quotation.class,
            TradeOrder.class,
            Appointment.class,
            PaymentOrder.class,
            PaymentVoucher.class,
            RefundOrder.class);

    private final MyBatisCartRelationalRepository carts;
    private final MyBatisQuotationRelationalRepository quotations;
    private final MyBatisTradeOrderRelationalRepository tradeOrders;
    private final MyBatisAppointmentRelationalRepository appointments;
    private final MyBatisPaymentOrderRelationalRepository paymentOrders;
    private final MyBatisPaymentVoucherRelationalRepository paymentVouchers;
    private final MyBatisRefundOrderRelationalRepository refundOrders;
    private final RelationalBatchHydrator batchHydrator;

    TradePaymentAggregateAdapter(
            SpringMyBatisTx tx,
            FieldCryptoSupport cryptoSupport,
            Clock clock,
            RelationalBatchHydrator batchHydrator) {
        Objects.requireNonNull(tx, "tx");
        Objects.requireNonNull(cryptoSupport, "cryptoSupport");
        Objects.requireNonNull(clock, "clock");
        this.batchHydrator = Objects.requireNonNull(batchHydrator, "batchHydrator");
        this.carts = new MyBatisCartRelationalRepository(tx, clock);
        this.quotations = new MyBatisQuotationRelationalRepository(tx, cryptoSupport, clock);
        this.tradeOrders = new MyBatisTradeOrderRelationalRepository(tx, cryptoSupport, clock);
        this.appointments = new MyBatisAppointmentRelationalRepository(tx, cryptoSupport, clock);
        this.paymentOrders = new MyBatisPaymentOrderRelationalRepository(tx, cryptoSupport);
        this.paymentVouchers = new MyBatisPaymentVoucherRelationalRepository(tx, cryptoSupport);
        this.refundOrders = new MyBatisRefundOrderRelationalRepository(tx, cryptoSupport);
    }

    @Override
    public Set<Class<? extends Aggregate>> supportedTypes() {
        return SUPPORTED_TYPES;
    }

    @Override
    @SuppressWarnings("unchecked")
    public <T extends Aggregate> Optional<T> find(SqlSession session, Class<T> type, String id) {
        requireSupported(type);
        if (id == null || id.isBlank()) {
            return Optional.empty();
        }
        Optional<? extends Aggregate> found = switch (RelationalAggregateTable.of(type)) {
            case CART -> carts.findById(id);
            case QUOTATION -> quotations.findById(id);
            case TRADE_ORDER -> tradeOrders.findById(id);
            case APPOINTMENT -> appointments.findById(id);
            case PAYMENT_ORDER -> paymentOrders.findById(id);
            case PAYMENT_VOUCHER -> paymentVouchers.findById(id);
            case REFUND_ORDER -> refundOrders.findById(id);
            default -> throw new IllegalArgumentException("Unsupported trade/payment aggregate: " + type.getName());
        };
        return (Optional<T>) found;
    }

    @Override
    @SuppressWarnings("unchecked")
    public <T extends Aggregate> Optional<T> findForUpdate(SqlSession session, Class<T> type, String id) {
        requireSupported(type);
        if (id == null || id.isBlank()) {
            return Optional.empty();
        }
        Optional<? extends Aggregate> nativeLocked = switch (RelationalAggregateTable.of(type)) {
            case TRADE_ORDER -> tradeOrders.findByIdForUpdate(id);
            case PAYMENT_ORDER -> paymentOrders.findByIdForUpdate(id);
            case PAYMENT_VOUCHER -> paymentVouchers.findByIdForUpdate(id);
            case REFUND_ORDER -> refundOrders.findByIdForUpdate(id);
            default -> null;
        };
        if (nativeLocked != null) {
            return (Optional<T>) nativeLocked;
        }
        return SubdomainAggregateAdapter.super.findForUpdate(session, type, id);
    }

    @Override
    public <T extends Aggregate> Map<String, T> findAllByIds(
            SqlSession session, Class<T> type, Collection<String> ids) {
        requireSupported(type);
        return batchHydrator.findAllByIds(session, type, ids, this::find);
    }

    @Override
    public void save(SqlSession session, Aggregate aggregate, long expectedVersion) {
        requireSupported(aggregate.getClass());
        boolean isInsert = expectedVersion == -1L;
        switch (RelationalAggregateTable.of(aggregate.getClass())) {
            case CART -> {
                Cart cart = (Cart) aggregate;
                if (isInsert) {
                    carts.insert(cart);
                } else {
                    carts.updateWithOptimisticLock(cart, expectedVersion);
                }
            }
            case QUOTATION -> {
                Quotation quotation = (Quotation) aggregate;
                if (isInsert) {
                    quotations.insert(quotation);
                } else {
                    quotations.updateWithOptimisticLock(quotation, expectedVersion);
                }
            }
            case TRADE_ORDER -> {
                TradeOrder order = (TradeOrder) aggregate;
                if (isInsert) {
                    tradeOrders.insert(order);
                } else {
                    tradeOrders.updateWithOptimisticLock(order, expectedVersion);
                }
            }
            case APPOINTMENT -> {
                Appointment appointment = (Appointment) aggregate;
                if (isInsert) {
                    appointments.insert(appointment);
                } else {
                    appointments.updateWithOptimisticLock(appointment, expectedVersion);
                }
            }
            case PAYMENT_ORDER -> {
                PaymentOrder payment = (PaymentOrder) aggregate;
                String wxOutTradeNo = payment.isWechat() ? channelOutNo(payment.id()) : null;
                if (isInsert) {
                    paymentOrders.insert(payment, wxOutTradeNo);
                } else {
                    paymentOrders.updateWithOptimisticLock(payment, expectedVersion, null);
                }
            }
            case PAYMENT_VOUCHER -> {
                PaymentVoucher voucher = (PaymentVoucher) aggregate;
                if (isInsert) {
                    paymentVouchers.insert(voucher);
                } else {
                    paymentVouchers.updateWithOptimisticLock(voucher, expectedVersion);
                }
            }
            case REFUND_ORDER -> {
                RefundOrder refund = (RefundOrder) aggregate;
                if (isInsert) {
                    PaymentOrderRow parentPayment = session.getMapper(PaymentOrderMapper.class)
                            .selectById(refund.paymentId());
                    String wxOutRefundNo = parentPayment != null
                            && PaymentChannel.WECHAT.name().equals(parentPayment.channel())
                                    ? channelOutNo(refund.id())
                                    : null;
                    refundOrders.insert(refund, wxOutRefundNo, null);
                } else {
                    refundOrders.updateWithOptimisticLock(refund, expectedVersion, null, null);
                }
            }
            default -> throw new IllegalArgumentException(
                    "Unsupported trade/payment aggregate: " + aggregate.getClass().getName());
        }
    }

    Optional<String> findPaymentOrderIdByWxOutTradeNo(SqlSession session, String outTradeNo) {
        if (outTradeNo == null || outTradeNo.isBlank()) {
            return Optional.empty();
        }
        PaymentOrderRow row = session.getMapper(PaymentOrderMapper.class).selectByWxOutTradeNo(outTradeNo.strip());
        return row == null ? Optional.empty() : Optional.of(row.id());
    }

    Optional<String> findPaymentOrderIdByProviderClaimKey(SqlSession session, String providerClaimKey) {
        if (providerClaimKey == null || providerClaimKey.isBlank()) {
            return Optional.empty();
        }
        PaymentOrderRow row = session.getMapper(PaymentOrderMapper.class)
                .selectByProviderClaimKey(providerClaimKey.strip());
        return row == null ? Optional.empty() : Optional.of(row.id());
    }

    Optional<String> findRefundOrderIdByWxOutRefundNo(SqlSession session, String outRefundNo) {
        if (outRefundNo == null || outRefundNo.isBlank()) {
            return Optional.empty();
        }
        RefundOrderRow row = session.getMapper(RefundOrderMapper.class).selectByWxOutRefundNo(outRefundNo.strip());
        return row == null ? Optional.empty() : Optional.of(row.id());
    }

    Optional<String> findRefundOrderIdByProviderClaimKey(SqlSession session, String providerClaimKey) {
        if (providerClaimKey == null || providerClaimKey.isBlank()) {
            return Optional.empty();
        }
        RefundOrderRow row = session.getMapper(RefundOrderMapper.class)
                .selectByProviderClaimKey(providerClaimKey.strip());
        return row == null ? Optional.empty() : Optional.of(row.id());
    }

    java.util.List<TradeOrder> findOrdersByReceiverPhone(String normalizedPhone, int limit) {
        return tradeOrders.findByReceiverPhone(normalizedPhone, limit);
    }

    private static String channelOutNo(String localId) {
        return Crypto.sha256(localId).substring(0, 32);
    }

    private static void requireSupported(Class<? extends Aggregate> type) {
        if (!SUPPORTED_TYPES.contains(type)) {
            throw new IllegalArgumentException("Unsupported trade/payment aggregate: " + type.getName());
        }
    }
}
