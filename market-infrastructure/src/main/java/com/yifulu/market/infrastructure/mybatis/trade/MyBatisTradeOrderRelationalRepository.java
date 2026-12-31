package com.yifulu.market.infrastructure.mybatis.trade;

import com.yifulu.market.domain.merchant.model.valobj.MerchantTaxPolicy;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.adapter.repository.KeysetCursor;
import com.yifulu.market.domain.trade.adapter.repository.KeysetPage;
import com.yifulu.market.domain.trade.adapter.repository.PaidOrderWindowSummary;
import com.yifulu.market.domain.trade.adapter.repository.TradeOrderRelationalRepository;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeMap;
import org.apache.ibatis.session.SqlSessionFactory;

/** 交易订单受控原生 MyBatis 仓储适配器（对应 trade_order 与 trade_order_line；应用层仅加密 phone_enc + phone_bidx）。 */
public final class MyBatisTradeOrderRelationalRepository implements TradeOrderRelationalRepository {
    private static final String TABLE_NAME = "trade_order";
    private static final int BATCH_SIZE = 200;

    private final SpringMyBatisTx tx;
    private final FieldCryptoSupport cryptoSupport;
    private final Clock clock;

    public MyBatisTradeOrderRelationalRepository(
            SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this(SpringMyBatisTx.of(sessionFactory), cryptoSupport, Clock.systemUTC());
    }

    public MyBatisTradeOrderRelationalRepository(
            SpringMyBatisTx tx, FieldCryptoSupport cryptoSupport) {
        this(tx, cryptoSupport, Clock.systemUTC());
    }

    public MyBatisTradeOrderRelationalRepository(
            SpringMyBatisTx tx, FieldCryptoSupport cryptoSupport, Clock clock) {
        this.tx = Objects.requireNonNull(tx, "tx");
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    @Override
    public Optional<TradeOrder> findById(String orderId) {
        if (TradeMyBatisSupport.isBlank(orderId)) {
            return Optional.empty();
        }
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            TradeOrderMapper mapper = session.getMapper(TradeOrderMapper.class);
            return assembleSingle(mapper, mapper.selectById(orderId));
        });
    }

    @Override
    public Optional<TradeOrder> findByIdForUpdate(String orderId) {
        return TradeMyBatisSupport.inActiveWriteSession(tx, session -> {
            if (TradeMyBatisSupport.isBlank(orderId)) {
                return Optional.empty();
            }
            TradeOrderMapper mapper = session.getMapper(TradeOrderMapper.class);
            return assembleSingle(mapper, mapper.selectByIdForUpdate(orderId));
        });
    }

    @Override
    public Optional<TradeOrder> findByIdAndMerchantId(String orderId, String merchantId) {
        if (TradeMyBatisSupport.isBlank(orderId) || TradeMyBatisSupport.isBlank(merchantId)) {
            return Optional.empty();
        }
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            TradeOrderMapper mapper = session.getMapper(TradeOrderMapper.class);
            return assembleSingle(mapper, mapper.selectByIdAndMerchantId(orderId, merchantId));
        });
    }

    @Override
    public Optional<TradeOrder> findByIdAndOwnerId(String orderId, String ownerId) {
        if (TradeMyBatisSupport.isBlank(orderId) || TradeMyBatisSupport.isBlank(ownerId)) {
            return Optional.empty();
        }
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            TradeOrderMapper mapper = session.getMapper(TradeOrderMapper.class);
            return assembleSingle(mapper, mapper.selectByIdAndOwnerId(orderId, ownerId));
        });
    }

    @Override
    public List<TradeOrder> findByReceiverPhone(String normalizedPhone, int limit) {
        int checkedLimit = TradeMyBatisSupport.validateLimit(limit);
        String phoneBidx = cryptoSupport.blindIndexNullable(BlindIndexScope.PHONE, normalizedPhone);
        if (phoneBidx == null) {
            return List.of();
        }
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            TradeOrderMapper mapper = session.getMapper(TradeOrderMapper.class);
            List<TradeOrderRow> headers = mapper.selectByPhoneBidx(phoneBidx, checkedLimit);
            return assembleBatch(mapper, headers);
        });
    }

    @Override
    public void insert(TradeOrder order) {
        insert(order, null);
    }

    @Override
    public void insert(TradeOrder order, Instant paidAt) {
        Objects.requireNonNull(order, "order");
        LocalDateTime now = TradeMyBatisSupport.nowUtc(clock);
        TradeOrderRow header = toHeaderRow(order, paidAt, now);
        List<TradeOrderLineRow> lineRows = toLineRows(order);
        TradeMyBatisSupport.inWriteSession(tx, session -> {
            TradeOrderMapper mapper = session.getMapper(TradeOrderMapper.class);
            mapper.insertOrder(header);
            for (int start = 0; start < lineRows.size(); start += BATCH_SIZE) {
                mapper.insertOrderLines(lineRows.subList(start, Math.min(start + BATCH_SIZE, lineRows.size())));
            }
            return null;
        });
    }

    @Override
    public void updateWithOptimisticLock(TradeOrder order, long expectedVersion) {
        updateWithOptimisticLock(order, expectedVersion, null);
    }

    @Override
    public void updateWithOptimisticLock(TradeOrder order, long expectedVersion, Instant paidAt) {
        Objects.requireNonNull(order, "order");
        TradeMyBatisSupport.requireValidExpectedVersion(expectedVersion);
        LocalDateTime now = TradeMyBatisSupport.nowUtc(clock);
        LocalDateTime paidAtUtc = TradeMyBatisSupport.toUtcDateTime(paidAt);
        List<TradeOrderLineRow> lineRows = toLineRows(order);
        TradeMyBatisSupport.inWriteSession(tx, session -> {
            TradeOrderMapper mapper = session.getMapper(TradeOrderMapper.class);
            Delivery delivery = order.delivery();
            FieldCryptoSupport.EncryptedField encryptedPhone = cryptoSupport.encryptWithBlindIndex(
                    TABLE_NAME, order.id(), "phone_enc", BlindIndexScope.PHONE, delivery.phone());
            int affected = mapper.updateOrderOptimistic(
                    order.id(),
                    delivery.receiver(),
                    encryptedPhone.ciphertext(),
                    encryptedPhone.blindIndex(),
                    delivery.address(),
                    order.freightCents(),
                    order.totalCents(),
                    TradeMyBatisSupport.nonNull(order.freightNote()),
                    order.refundBudget().freightHeld(),
                    order.refundBudget().freightPaid(),
                    order.state(),
                    order.paymentState(),
                    paidAtUtc,
                    TradeMyBatisSupport.toUtcDateTime(order.expiresAt()),
                    now,
                    expectedVersion);
            if (affected == 0) {
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
            Map<String, TradeOrderLineLedgerRow> existingLines = indexLineLedgersByLineId(
                    mapper.selectLineLedgersByOrderId(order.id()));
            if (existingLines.size() != lineRows.size()) {
                throw new BusinessException(TradeErrorCode.INVALID_ORDER_LINES);
            }
            var changedLines = new ArrayList<TradeOrderLineRow>();
            for (TradeOrderLineRow lineRow : lineRows) {
                TradeOrderLineLedgerRow current = existingLines.get(lineRow.lineId());
                if (current == null) {
                    throw new BusinessException(TradeErrorCode.INVALID_ORDER_LINES);
                }
                if (!ledgerEquals(current, lineRow)) {
                    changedLines.add(lineRow);
                }
            }
            for (int start = 0; start < changedLines.size(); start += BATCH_SIZE) {
                mapper.updateOrderLineLedgersBatch(
                        order.id(), changedLines.subList(start, Math.min(start + BATCH_SIZE, changedLines.size())));
            }
            return null;
        });
    }

    @Override
    public KeysetPage<TradeOrder> listByMerchantKeyset(
            String merchantId, TradeOrderState state, Instant beforeCreatedAt, String beforeId, int limit) {
        int checkedLimit = TradeMyBatisSupport.validateLimit(limit);
        boolean withCursor = TradeMyBatisSupport.hasCursor(beforeCreatedAt, beforeId);
        if (TradeMyBatisSupport.isBlank(merchantId)) {
            return KeysetPage.empty();
        }
        LocalDateTime cursorTime = TradeMyBatisSupport.toUtcDateTime(beforeCreatedAt);
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            TradeOrderMapper mapper = session.getMapper(TradeOrderMapper.class);
            List<TradeOrderRow> headers = fetchMerchantRows(
                    mapper, merchantId, state, withCursor, cursorTime, beforeId, checkedLimit + 1);
            return assembleKeysetPage(mapper, headers, checkedLimit);
        });
    }

    @Override
    public KeysetPage<TradeOrder> listByOwnerKeyset(
            String ownerId, TradeOrderState state, Instant beforeCreatedAt, String beforeId, int limit) {
        int checkedLimit = TradeMyBatisSupport.validateLimit(limit);
        boolean withCursor = TradeMyBatisSupport.hasCursor(beforeCreatedAt, beforeId);
        if (TradeMyBatisSupport.isBlank(ownerId)) {
            return KeysetPage.empty();
        }
        LocalDateTime cursorTime = TradeMyBatisSupport.toUtcDateTime(beforeCreatedAt);
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            TradeOrderMapper mapper = session.getMapper(TradeOrderMapper.class);
            List<TradeOrderRow> headers = fetchOwnerRows(
                    mapper, ownerId, state, withCursor, cursorTime, beforeId, checkedLimit + 1);
            return assembleKeysetPage(mapper, headers, checkedLimit);
        });
    }

    @Override
    public KeysetPage<TradeOrder> listByStateKeyset(
            TradeOrderState state, Instant beforeCreatedAt, String beforeId, int limit) {
        if (state == null) {
            throw new BusinessException(TradeErrorCode.INVALID_ORDER_STATE);
        }
        int checkedLimit = TradeMyBatisSupport.validateLimit(limit);
        boolean withCursor = TradeMyBatisSupport.hasCursor(beforeCreatedAt, beforeId);
        LocalDateTime cursorTime = TradeMyBatisSupport.toUtcDateTime(beforeCreatedAt);
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            TradeOrderMapper mapper = session.getMapper(TradeOrderMapper.class);
            int fetchSize = checkedLimit + 1;
            List<TradeOrderRow> headers = withCursor
                    ? mapper.selectByStateAfterCursor(state.name(), cursorTime, beforeId, fetchSize)
                    : mapper.selectByStateFirstPage(state.name(), fetchSize);
            return assembleKeysetPage(mapper, headers, checkedLimit);
        });
    }

    @Override
    public List<TradeOrder> listExpiredPendingOrders(Instant now, int limit) {
        if (now == null) {
            throw new BusinessException(CommonErrorCode.INVALID_INSTANT);
        }
        int checkedLimit = TradeMyBatisSupport.validateLimit(limit);
        LocalDateTime nowUtc = TradeMyBatisSupport.toUtcDateTime(now);
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            TradeOrderMapper mapper = session.getMapper(TradeOrderMapper.class);
            List<TradeOrderRow> headers = mapper.selectExpiredPendingOrders(
                    TradeOrderState.PENDING_PAYMENT.name(), nowUtc, checkedLimit);
            return assembleBatch(mapper, headers);
        });
    }

    @Override
    public PaidOrderWindowSummary summarizePaidOrdersByWindow(
            String merchantIdOrNull, Instant fromInclusive, Instant toExclusive) {
        if (fromInclusive == null || toExclusive == null || !fromInclusive.isBefore(toExclusive)) {
            throw new BusinessException(CommonErrorCode.INVALID_TIME_RANGE);
        }
        LocalDateTime fromUtc = TradeMyBatisSupport.toUtcDateTime(fromInclusive);
        LocalDateTime toUtc = TradeMyBatisSupport.toUtcDateTime(toExclusive);
        return TradeMyBatisSupport.inReadSnapshot(tx, session -> {
            TradeOrderMapper mapper = session.getMapper(TradeOrderMapper.class);
            PaidOrderSummaryRow row = TradeMyBatisSupport.isBlank(merchantIdOrNull)
                    ? mapper.selectPlatformPaidOrdersSummary(fromUtc, toUtc)
                    : mapper.selectMerchantPaidOrdersSummary(merchantIdOrNull, fromUtc, toUtc);
            return row == null
                    ? PaidOrderWindowSummary.zero()
                    : new PaidOrderWindowSummary(row.paidOrderCount(), row.paidGmvCents());
        });
    }

    private static List<TradeOrderRow> fetchMerchantRows(
            TradeOrderMapper mapper,
            String merchantId,
            TradeOrderState state,
            boolean withCursor,
            LocalDateTime cursorTime,
            String beforeId,
            int fetchSize) {
        if (state != null) {
            return withCursor
                    ? mapper.selectByMerchantAndStateAfterCursor(
                            merchantId, state.name(), cursorTime, beforeId, fetchSize)
                    : mapper.selectByMerchantAndStateFirstPage(merchantId, state.name(), fetchSize);
        }
        return withCursor
                ? mapper.selectByMerchantAfterCursor(merchantId, cursorTime, beforeId, fetchSize)
                : mapper.selectByMerchantFirstPage(merchantId, fetchSize);
    }

    private static List<TradeOrderRow> fetchOwnerRows(
            TradeOrderMapper mapper,
            String ownerId,
            TradeOrderState state,
            boolean withCursor,
            LocalDateTime cursorTime,
            String beforeId,
            int fetchSize) {
        if (state != null) {
            return withCursor
                    ? mapper.selectByOwnerAndStateAfterCursor(
                            ownerId, state.name(), cursorTime, beforeId, fetchSize)
                    : mapper.selectByOwnerAndStateFirstPage(ownerId, state.name(), fetchSize);
        }
        return withCursor
                ? mapper.selectByOwnerAfterCursor(ownerId, cursorTime, beforeId, fetchSize)
                : mapper.selectByOwnerFirstPage(ownerId, fetchSize);
    }

    private Optional<TradeOrder> assembleSingle(TradeOrderMapper mapper, TradeOrderRow header) {
        if (header == null) {
            return Optional.empty();
        }
        List<TradeOrderLineRow> lineRows = mapper.selectLinesByOrderId(header.id());
        return Optional.of(toDomain(cryptoSupport, header, lineRows));
    }

    private KeysetPage<TradeOrder> assembleKeysetPage(
            TradeOrderMapper mapper, List<TradeOrderRow> rawHeaders, int pageSize) {
        if (rawHeaders.isEmpty()) {
            return KeysetPage.empty();
        }
        boolean hasMore = rawHeaders.size() > pageSize;
        List<TradeOrderRow> pageHeaders = hasMore ? rawHeaders.subList(0, pageSize) : rawHeaders;
        List<TradeOrder> orders = assembleBatch(mapper, pageHeaders);
        TradeOrder last = orders.get(orders.size() - 1);
        KeysetCursor nextCursor = hasMore ? new KeysetCursor(last.createdAt(), last.id()) : null;
        return new KeysetPage<>(orders, hasMore, nextCursor);
    }

    private List<TradeOrder> assembleBatch(TradeOrderMapper mapper, List<TradeOrderRow> headers) {
        if (headers.isEmpty()) {
            return List.of();
        }
        var orderIds = new ArrayList<String>(headers.size());
        for (TradeOrderRow header : headers) {
            orderIds.add(header.id());
        }
        List<TradeOrderLineRow> allLines = mapper.selectLinesByOrderIds(orderIds);
        var linesByOrder = new LinkedHashMap<String, List<TradeOrderLineRow>>(headers.size());
        for (TradeOrderLineRow line : allLines) {
            linesByOrder.computeIfAbsent(line.orderId(), ignored -> new ArrayList<>()).add(line);
        }
        var orders = new ArrayList<TradeOrder>(headers.size());
        for (TradeOrderRow header : headers) {
            orders.add(toDomain(cryptoSupport, header, linesByOrder.getOrDefault(header.id(), List.of())));
        }
        return List.copyOf(orders);
    }

    private TradeOrderRow toHeaderRow(TradeOrder order, Instant paidAt, LocalDateTime now) {
        Delivery delivery = order.delivery();
        FieldCryptoSupport.EncryptedField encryptedPhone = cryptoSupport.encryptWithBlindIndex(
                TABLE_NAME, order.id(), "phone_enc", BlindIndexScope.PHONE, delivery.phone());
        MerchantTaxPolicy taxPolicy = order.taxPolicySnapshot();
        return new TradeOrderRow(
                order.id(),
                order.version(),
                order.ownerId(),
                order.merchantId(),
                order.scene(),
                TradeMyBatisSupport.nonNull(order.sellerType()),
                order.goodsCents(),
                order.freightCents(),
                order.totalCents(),
                order.refundBudget().freightHeld(),
                order.refundBudget().freightPaid(),
                delivery.method().name(),
                delivery.receiver(),
                encryptedPhone.ciphertext(),
                encryptedPhone.blindIndex(),
                delivery.address(),
                delivery.pickupPointId(),
                delivery.pickupPointName(),
                TradeMyBatisSupport.emptyToNull(delivery.pickupPointPhone()),
                delivery.pickupPointHours(),
                TradeMyBatisSupport.nonNull(order.payeeRef()),
                order.state(),
                order.paymentState(),
                TradeMyBatisSupport.toUtcDateTime(paidAt),
                TradeMyBatisSupport.toUtcDateTime(order.createdAt()),
                TradeMyBatisSupport.toUtcDateTime(order.expiresAt()),
                now,
                TradeMyBatisSupport.nonNull(order.freightMode()),
                TradeMyBatisSupport.nonNull(order.freightSettlement()),
                TradeMyBatisSupport.nonNull(order.freightNote()),
                TradeMyBatisSupport.nonNull(order.purchasePurpose()),
                TradeMyBatisSupport.nonNull(order.disclosureAckDigest()),
                TradeMyBatisSupport.toUtcDateTime(order.disclosureAckAt()),
                taxPolicy == null ? null : taxPolicy.toCsv(),
                taxPolicy == null ? null : taxPolicy.priceTaxInclusive(),
                taxPolicy == null ? null : taxPolicy.freightInvoicable(),
                taxPolicy == null ? null : taxPolicy.issueLeadDays(),
                order.previewId());
    }

    private static List<TradeOrderLineRow> toLineRows(TradeOrder order) {
        RefundBudget budget = order.refundBudget();
        var rows = new ArrayList<TradeOrderLineRow>(order.lines().size());
        for (OrderLine line : order.lines()) {
            String lineId = line.lineId();
            rows.add(new TradeOrderLineRow(
                    order.id(),
                    lineId,
                    line.listingId(),
                    line.stockId(),
                    line.contentVersion(),
                    line.title(),
                    line.quantity(),
                    line.goodsCents(),
                    TradeMyBatisSupport.nonNull(line.priceBasis()),
                    line.disclosureSnapshot(),
                    TradeMyBatisSupport.nonNull(line.quotationId()),
                    line.fulfillmentMode().name(),
                    line.supplierId(),
                    line.supplierSkuCode(),
                    line.supplierCostCents(),
                    order.shipped().getOrDefault(lineId, 0),
                    order.received().getOrDefault(lineId, 0),
                    budget.heldQty().getOrDefault(lineId, 0),
                    budget.paidQty().getOrDefault(lineId, 0),
                    budget.heldCents().getOrDefault(lineId, 0L),
                    budget.paidCents().getOrDefault(lineId, 0L),
                    budget.unshippedRefundedQty().getOrDefault(lineId, 0),
                    budget.inTransitRefundedQty().getOrDefault(lineId, 0)));
        }
        return rows;
    }

    public static TradeOrder toDomain(
            FieldCryptoSupport cryptoSupport, TradeOrderRow header, List<TradeOrderLineRow> lineRows) {
        String phone = cryptoSupport.decryptField(TABLE_NAME, header.id(), "phone_enc", header.phoneEnc());
        Delivery delivery = new Delivery(
                header.deliveryMethod(),
                header.receiver(),
                phone,
                header.address(),
                header.pickupPointId(),
                header.pickupPointName(),
                header.pickupPointPhone(),
                header.pickupPointHours());
        var lines = new ArrayList<OrderLine>(lineRows.size());
        var shipped = new TreeMap<String, Integer>();
        var received = new TreeMap<String, Integer>();
        for (TradeOrderLineRow row : lineRows) {
            lines.add(toOrderLine(row));
            putIfPositive(shipped, row.lineId(), row.shippedQty());
            putIfPositive(received, row.lineId(), row.receivedQty());
        }
        RefundBudget refundBudget = assembleRefundBudget(header, lineRows);
        MerchantTaxPolicy taxPolicySnapshot = rehydrateTaxPolicySnapshot(header);
        return new TradeOrder(
                header.id(),
                header.version(),
                header.ownerId(),
                header.merchantId(),
                header.scene(),
                lines,
                header.goodsCents(),
                header.freightCents(),
                header.totalCents(),
                delivery,
                header.payeeRef(),
                header.state(),
                header.paymentState(),
                shipped,
                received,
                refundBudget,
                TradeMyBatisSupport.toInstant(header.createdAt()),
                TradeMyBatisSupport.toInstant(header.expiresAt()),
                header.sellerType(),
                header.freightMode(),
                header.freightSettlement(),
                header.freightNote(),
                header.purchasePurpose(),
                header.disclosureAckDigest(),
                TradeMyBatisSupport.toInstant(header.disclosureAckAt()),
                taxPolicySnapshot,
                header.previewId());
    }

    private static MerchantTaxPolicy rehydrateTaxPolicySnapshot(TradeOrderRow header) {
        if (header.taxSupportedInvoiceTypes() == null
                || header.taxPriceInclusive() == null
                || header.taxFreightInvoicable() == null
                || header.taxIssueLeadDays() == null) {
            return null;
        }
        SellerType resolvedSellerType = header.sellerType() == null || header.sellerType().isBlank()
                ? SellerType.MERCHANT
                : SellerType.parse(header.sellerType());
        return MerchantTaxPolicy.fromColumns(
                resolvedSellerType,
                header.taxSupportedInvoiceTypes(),
                header.taxPriceInclusive(),
                header.taxFreightInvoicable(),
                header.taxIssueLeadDays());
    }

    private static RefundBudget assembleRefundBudget(TradeOrderRow header, List<TradeOrderLineRow> lineRows) {
        var heldQty = new TreeMap<String, Integer>();
        var paidQty = new TreeMap<String, Integer>();
        var heldCents = new TreeMap<String, Long>();
        var paidCents = new TreeMap<String, Long>();
        var unshippedRefunded = new TreeMap<String, Integer>();
        var inTransitRefunded = new TreeMap<String, Integer>();
        for (TradeOrderLineRow row : lineRows) {
            putIfPositive(heldQty, row.lineId(), row.heldQty());
            putIfPositive(paidQty, row.lineId(), row.paidRefundQty());
            putIfPositive(heldCents, row.lineId(), row.heldCents());
            putIfPositive(paidCents, row.lineId(), row.paidRefundCents());
            putIfPositive(unshippedRefunded, row.lineId(), row.unshippedRefundedQty());
            putIfPositive(inTransitRefunded, row.lineId(), row.inTransitRefundedQty());
        }
        return new RefundBudget(
                heldQty,
                paidQty,
                heldCents,
                paidCents,
                header.freightHeldCents(),
                header.freightPaidCents(),
                unshippedRefunded,
                inTransitRefunded);
    }

    private static OrderLine toOrderLine(TradeOrderLineRow row) {
        return new OrderLine(
                row.lineId(),
                row.listingId(),
                row.stockId(),
                row.contentVersion(),
                row.title(),
                row.quantity(),
                row.goodsCents(),
                row.priceBasis(),
                row.disclosureSnapshot(),
                row.quotationId(),
                FulfillmentMode.parse(row.fulfillmentMode()),
                row.supplierId(),
                row.supplierSkuCode(),
                row.supplierCostCents());
    }

    private static void putIfPositive(Map<String, Integer> target, String key, int value) {
        if (value > 0) {
            target.put(key, value);
        }
    }

    private static void putIfPositive(Map<String, Long> target, String key, long value) {
        if (value > 0L) {
            target.put(key, value);
        }
    }

    private static Map<String, TradeOrderLineLedgerRow> indexLineLedgersByLineId(
            List<TradeOrderLineLedgerRow> rows) {
        var indexed = new LinkedHashMap<String, TradeOrderLineLedgerRow>(rows.size());
        for (TradeOrderLineLedgerRow row : rows) {
            indexed.put(row.lineId(), row);
        }
        return indexed;
    }

    private static boolean ledgerEquals(TradeOrderLineLedgerRow existingRow, TradeOrderLineRow targetRow) {
        return existingRow.shippedQty() == targetRow.shippedQty()
                && existingRow.receivedQty() == targetRow.receivedQty()
                && existingRow.heldQty() == targetRow.heldQty()
                && existingRow.paidRefundQty() == targetRow.paidRefundQty()
                && existingRow.heldCents() == targetRow.heldCents()
                && existingRow.paidRefundCents() == targetRow.paidRefundCents()
                && existingRow.unshippedRefundedQty() == targetRow.unshippedRefundedQty()
                && existingRow.inTransitRefundedQty() == targetRow.inTransitRefundedQty();
    }
}
