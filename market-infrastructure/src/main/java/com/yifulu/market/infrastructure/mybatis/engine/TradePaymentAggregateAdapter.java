package com.yifulu.market.infrastructure.mybatis.engine;

import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisPaymentOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisPaymentVoucherRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisRefundOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisUniqueClaimRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.CartItemRow;
import com.yifulu.market.infrastructure.mybatis.trade.CartMapper;
import com.yifulu.market.infrastructure.mybatis.trade.CartRow;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisAppointmentRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisCheckoutQuoteRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisQuotationRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisTradeOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.TradeTransactionManager;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.apache.ibatis.session.SqlSession;

/**
 * 交易订单、议价、进货车与支付退款子域聚合持久化适配器。
 *
 * <p>仅依赖交易与支付子域 MyBatis 仓储，负责 {@code Cart}、{@code Quotation}、{@code CheckoutQuote}、
 * {@code TradeOrder}、{@code Appointment}、{@code PaymentOrder}、{@code PaymentVoucher}、{@code RefundOrder}
 * 及唯一占位仓储 {@link #uniqueClaims()}。
 */
final class TradePaymentAggregateAdapter implements SubdomainAggregateAdapter {
    static final Set<Class<? extends Aggregate>> SUPPORTED_TYPES = Set.of(
            Cart.class,
            Quotation.class,
            CheckoutQuote.class,
            TradeOrder.class,
            Appointment.class,
            PaymentOrder.class,
            PaymentVoucher.class,
            RefundOrder.class);

    private final Clock clock;
    private final MyBatisQuotationRelationalRepository quotations;
    private final MyBatisCheckoutQuoteRelationalRepository checkoutQuotes;
    private final MyBatisTradeOrderRelationalRepository tradeOrders;
    private final MyBatisAppointmentRelationalRepository appointments;
    private final MyBatisPaymentOrderRelationalRepository paymentOrders;
    private final MyBatisPaymentVoucherRelationalRepository paymentVouchers;
    private final MyBatisRefundOrderRelationalRepository refundOrders;
    private final MyBatisUniqueClaimRelationalRepository uniqueClaims;
    private final RelationalBatchHydrator batchHydrator;

    TradePaymentAggregateAdapter(
            TransactionBoundSqlSessionFactory boundFactory,
            TradeTransactionManager tradeTxManager,
            FieldCryptoSupport cryptoSupport,
            Clock clock,
            RelationalBatchHydrator batchHydrator) {
        Objects.requireNonNull(boundFactory, "boundFactory");
        Objects.requireNonNull(tradeTxManager, "tradeTxManager");
        Objects.requireNonNull(cryptoSupport, "cryptoSupport");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.batchHydrator = Objects.requireNonNull(batchHydrator, "batchHydrator");
        this.quotations = new MyBatisQuotationRelationalRepository(tradeTxManager, cryptoSupport, clock);
        this.checkoutQuotes = new MyBatisCheckoutQuoteRelationalRepository(tradeTxManager, cryptoSupport, clock);
        this.tradeOrders = new MyBatisTradeOrderRelationalRepository(tradeTxManager, cryptoSupport, clock);
        this.appointments = new MyBatisAppointmentRelationalRepository(tradeTxManager, cryptoSupport, clock);
        this.paymentOrders = new MyBatisPaymentOrderRelationalRepository(boundFactory, cryptoSupport);
        this.paymentVouchers = new MyBatisPaymentVoucherRelationalRepository(boundFactory, cryptoSupport);
        this.refundOrders = new MyBatisRefundOrderRelationalRepository(boundFactory, cryptoSupport);
        this.uniqueClaims = new MyBatisUniqueClaimRelationalRepository(boundFactory);
    }

    @Override
    public Set<Class<? extends Aggregate>> supportedTypes() {
        return SUPPORTED_TYPES;
    }

    MyBatisUniqueClaimRelationalRepository uniqueClaims() {
        return uniqueClaims;
    }

    @Override
    @SuppressWarnings("unchecked")
    public <T extends Aggregate> Optional<T> find(SqlSession session, Class<T> type, String id) {
        requireSupported(type);
        if (id == null || id.isBlank()) {
            return Optional.empty();
        }
        Optional<? extends Aggregate> found = switch (RelationalAggregateTable.of(type)) {
            case CART -> findCartById(session, id);
            case QUOTATION -> quotations.findById(id);
            case CHECKOUT_QUOTE -> checkoutQuotes.findById(id);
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
            case CHECKOUT_QUOTE -> checkoutQuotes.findByIdForUpdate(id);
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
            case CART -> saveCart(session, (Cart) aggregate, expectedVersion);
            case QUOTATION -> {
                Quotation quotation = (Quotation) aggregate;
                if (isInsert) {
                    quotations.insert(quotation);
                } else {
                    quotations.updateWithOptimisticLock(quotation, expectedVersion);
                }
            }
            case CHECKOUT_QUOTE -> {
                BusinessException.require(isInsert, CommonErrorCode.VERSION_CONFLICT);
                checkoutQuotes.insert((CheckoutQuote) aggregate);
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
                if (isInsert) {
                    paymentOrders.insert(payment, null);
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
                    refundOrders.insert(refund, null, null);
                } else {
                    refundOrders.updateWithOptimisticLock(refund, expectedVersion, null, null);
                }
            }
            default -> throw new IllegalArgumentException(
                    "Unsupported trade/payment aggregate: " + aggregate.getClass().getName());
        }
    }

    /**
     * 按主键读取进货车并还原明细原始加购顺序（通过毫秒单调递增的 {@code cart_item.updated_at} 排序，
     * 避免随机 UUID 字典序打乱客户端展示及 W3 黄金场景语义）。
     */
    private static Optional<Cart> findCartById(SqlSession session, String id) {
        CartMapper mapper = session.getMapper(CartMapper.class);
        CartRow header = mapper.selectCartById(id);
        if (header == null) {
            return Optional.empty();
        }
        List<CartItemRow> itemRows = new ArrayList<>(mapper.selectItemsByCartId(header.id()));
        itemRows.sort(Comparator.comparing(CartItemRow::updatedAt).thenComparing(CartItemRow::listingId));
        var items = new ArrayList<Cart.Item>(itemRows.size());
        for (CartItemRow row : itemRows) {
            items.add(new Cart.Item(
                    row.listingId(), row.merchantId(), row.quantity(), row.seenVersion(), row.selected()));
        }
        return Optional.of(new Cart(header.id(), header.version(), header.ownerId(), items));
    }

    /** 保存进货车并为每条商品行分配毫秒级单调递增时间戳以保序。 */
    private void saveCart(SqlSession session, Cart cart, long expectedVersion) {
        CartMapper mapper = session.getMapper(CartMapper.class);
        LocalDateTime now = toUtcDateTime(clock.instant());
        if (expectedVersion == -1L) {
            mapper.insertCart(new CartRow(cart.id(), cart.version(), cart.ownerId(), now));
        } else {
            int affected = mapper.updateCartOptimistic(cart.id(), now, expectedVersion);
            if (affected == 0) {
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
            mapper.deleteItemsByCartId(cart.id());
        }
        if (cart.items().isEmpty()) {
            return;
        }
        var rows = new ArrayList<CartItemRow>(cart.items().size());
        for (int index = 0; index < cart.items().size(); index++) {
            Cart.Item item = cart.items().get(index);
            rows.add(new CartItemRow(
                    cart.id(),
                    item.listingId(),
                    item.merchantId(),
                    item.quantity(),
                    item.seenVersion(),
                    Boolean.TRUE.equals(item.selected()),
                    now.plus(index, ChronoUnit.MILLIS)));
        }
        mapper.insertItems(rows);
    }

    private static LocalDateTime toUtcDateTime(Instant instant) {
        return LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    private static void requireSupported(Class<? extends Aggregate> type) {
        if (!SUPPORTED_TYPES.contains(type)) {
            throw new IllegalArgumentException("Unsupported trade/payment aggregate: " + type.getName());
        }
    }
}
