package com.yifulu.market.infrastructure.mybatis.trade;

import com.yifulu.market.domain.quotation.model.valobj.QuotationErrorCode;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.adapter.repository.CheckoutQuoteEntry;
import com.yifulu.market.domain.trade.adapter.repository.CheckoutQuoteRelationalRepository;
import com.yifulu.market.domain.trade.adapter.repository.KeysetCursor;
import com.yifulu.market.domain.trade.adapter.repository.KeysetPage;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.LinePricing;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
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

/** 结算预览快照受控原生 MyBatis 仓储适配器（对应 checkout_quote 及两张子表）。 */
public final class MyBatisCheckoutQuoteRelationalRepository implements CheckoutQuoteRelationalRepository {
    private static final String TABLE_NAME = "checkout_quote";

    private final TradeTransactionManager txManager;
    private final FieldCryptoSupport cryptoSupport;
    private final Clock clock;

    public MyBatisCheckoutQuoteRelationalRepository(
            SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this(new TradeTransactionManager(sessionFactory), cryptoSupport, Clock.systemUTC());
    }

    public MyBatisCheckoutQuoteRelationalRepository(
            TradeTransactionManager txManager, FieldCryptoSupport cryptoSupport) {
        this(txManager, cryptoSupport, Clock.systemUTC());
    }

    public MyBatisCheckoutQuoteRelationalRepository(
            TradeTransactionManager txManager, FieldCryptoSupport cryptoSupport, Clock clock) {
        this.txManager = Objects.requireNonNull(txManager, "txManager");
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
        this.clock = Objects.requireNonNull(clock, "clock");
        MyBatisConfigurationGuard.verify(txManager.sessionFactory());
    }

    @Override
    public Optional<CheckoutQuote> findById(String quoteId) {
        if (TradeMyBatisSupport.isBlank(quoteId)) {
            return Optional.empty();
        }
        return txManager.inReadSnapshot(session -> {
            CheckoutQuoteMapper mapper = session.getMapper(CheckoutQuoteMapper.class);
            return assembleSingle(mapper, mapper.selectById(quoteId));
        });
    }

    @Override
    public Optional<CheckoutQuote> findByIdAndOwnerId(String quoteId, String ownerId) {
        if (TradeMyBatisSupport.isBlank(quoteId) || TradeMyBatisSupport.isBlank(ownerId)) {
            return Optional.empty();
        }
        return txManager.inReadSnapshot(session -> {
            CheckoutQuoteMapper mapper = session.getMapper(CheckoutQuoteMapper.class);
            return assembleSingle(mapper, mapper.selectByIdAndOwnerId(quoteId, ownerId));
        });
    }

    @Override
    public Optional<CheckoutQuote> findByIdForUpdate(String quoteId) {
        return txManager.inActiveWriteSession(session -> {
            if (TradeMyBatisSupport.isBlank(quoteId)) {
                return Optional.empty();
            }
            CheckoutQuoteMapper mapper = session.getMapper(CheckoutQuoteMapper.class);
            return assembleSingle(mapper, mapper.selectByIdForUpdate(quoteId));
        });
    }

    @Override
    public Optional<String> findConsumedOrderId(String quoteId) {
        if (TradeMyBatisSupport.isBlank(quoteId)) {
            return Optional.empty();
        }
        return txManager.inReadSnapshot(session -> {
            String consumedOrderId = session.getMapper(CheckoutQuoteMapper.class)
                    .selectConsumedOrderIdById(quoteId);
            return Optional.ofNullable(TradeMyBatisSupport.emptyToNull(consumedOrderId));
        });
    }

    @Override
    public void insert(CheckoutQuote quote) {
        insert(quote, clock.instant());
    }

    @Override
    public void insert(CheckoutQuote quote, Instant createdAt) {
        Objects.requireNonNull(quote, "quote");
        if (createdAt == null) {
            throw new BusinessException(CommonErrorCode.INVALID_INSTANT);
        }
        CheckoutQuoteRow header = toHeaderRow(quote, TradeMyBatisSupport.toUtcDateTime(createdAt));
        List<CheckoutQuoteLineRow> lineRows = toLineRows(quote);
        List<CheckoutQuoteBoundVersionRow> boundRows = toBoundVersionRows(quote);
        txManager.inWriteSession(session -> {
            CheckoutQuoteMapper mapper = session.getMapper(CheckoutQuoteMapper.class);
            mapper.insertQuote(header);
            if (!lineRows.isEmpty()) {
                mapper.insertLines(lineRows);
            }
            if (!boundRows.isEmpty()) {
                mapper.insertBoundVersions(boundRows);
            }
            return null;
        });
    }

    @Override
    public void markConsumedWithOptimisticLock(
            CheckoutQuote quote, String consumedOrderId, long expectedVersion) {
        Objects.requireNonNull(quote, "quote");
        markConsumedWithOptimisticLock(quote.id(), consumedOrderId, expectedVersion);
    }

    @Override
    public void markConsumedWithOptimisticLock(
            String quoteId, String consumedOrderId, long expectedVersion) {
        if (TradeMyBatisSupport.isBlank(quoteId) || TradeMyBatisSupport.isBlank(consumedOrderId)) {
            throw new BusinessException(QuotationErrorCode.INVALID_QUOTE_BINDING);
        }
        TradeMyBatisSupport.requireValidExpectedVersion(expectedVersion);
        txManager.inWriteSession(session -> {
            int affected = session.getMapper(CheckoutQuoteMapper.class)
                    .markConsumedOptimistic(quoteId, consumedOrderId, expectedVersion);
            if (affected == 0) {
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
            return null;
        });
    }

    @Override
    public KeysetPage<CheckoutQuoteEntry> listByOwnerKeyset(
            String ownerId, Instant beforeCreatedAt, String beforeId, int limit) {
        int checkedLimit = TradeMyBatisSupport.validateLimit(limit);
        boolean withCursor = TradeMyBatisSupport.hasCursor(beforeCreatedAt, beforeId);
        if (TradeMyBatisSupport.isBlank(ownerId)) {
            return KeysetPage.empty();
        }
        LocalDateTime cursorTime = TradeMyBatisSupport.toUtcDateTime(beforeCreatedAt);
        return txManager.inReadSnapshot(session -> {
            CheckoutQuoteMapper mapper = session.getMapper(CheckoutQuoteMapper.class);
            int fetchSize = checkedLimit + 1;
            List<CheckoutQuoteRow> rawRows = withCursor
                    ? mapper.selectByOwnerAfterCursor(ownerId, cursorTime, beforeId, fetchSize)
                    : mapper.selectByOwnerFirstPage(ownerId, fetchSize);
            return assemblePage(mapper, rawRows, checkedLimit);
        });
    }

    @Override
    public int deleteExpiredUnconsumedBefore(Instant cutoff, int limit) {
        if (cutoff == null) {
            throw new BusinessException(CommonErrorCode.INVALID_INSTANT);
        }
        int checkedLimit = TradeMyBatisSupport.validateLimit(limit);
        LocalDateTime cutoffUtc = TradeMyBatisSupport.toUtcDateTime(cutoff);
        return txManager.inWriteSession(session -> session.getMapper(CheckoutQuoteMapper.class)
                .deleteExpiredUnconsumedBefore(cutoffUtc, checkedLimit));
    }

    private Optional<CheckoutQuote> assembleSingle(CheckoutQuoteMapper mapper, CheckoutQuoteRow header) {
        if (header == null) {
            return Optional.empty();
        }
        List<CheckoutQuoteLineRow> lineRows = mapper.selectLinesByQuoteId(header.id());
        List<CheckoutQuoteBoundVersionRow> boundRows = mapper.selectBoundVersionsByQuoteId(header.id());
        return Optional.of(toDomain(header, lineRows, boundRows));
    }

    private KeysetPage<CheckoutQuoteEntry> assemblePage(
            CheckoutQuoteMapper mapper, List<CheckoutQuoteRow> rawRows, int pageSize) {
        if (rawRows.isEmpty()) {
            return KeysetPage.empty();
        }
        boolean hasMore = rawRows.size() > pageSize;
        List<CheckoutQuoteRow> pageRows = hasMore ? rawRows.subList(0, pageSize) : rawRows;
        var quoteIds = new ArrayList<String>(pageRows.size());
        for (CheckoutQuoteRow row : pageRows) {
            quoteIds.add(row.id());
        }
        Map<String, List<CheckoutQuoteLineRow>> linesByQuote = groupLines(mapper.selectLinesByQuoteIds(quoteIds));
        Map<String, List<CheckoutQuoteBoundVersionRow>> boundsByQuote = groupBoundVersions(
                mapper.selectBoundVersionsByQuoteIds(quoteIds));
        var entries = new ArrayList<CheckoutQuoteEntry>(pageRows.size());
        for (CheckoutQuoteRow row : pageRows) {
            CheckoutQuote quote = toDomain(
                    row,
                    linesByQuote.getOrDefault(row.id(), List.of()),
                    boundsByQuote.getOrDefault(row.id(), List.of()));
            entries.add(new CheckoutQuoteEntry(
                    quote,
                    row.consumedOrderId(),
                    TradeMyBatisSupport.toInstant(row.createdAt())));
        }
        CheckoutQuoteEntry last = entries.get(entries.size() - 1);
        KeysetCursor nextCursor = hasMore ? new KeysetCursor(last.createdAt(), last.quote().id()) : null;
        return new KeysetPage<>(entries, hasMore, nextCursor);
    }

    private CheckoutQuoteRow toHeaderRow(CheckoutQuote quote, LocalDateTime createdAt) {
        Delivery delivery = quote.delivery();
        TradeMyBatisSupport.EncryptedDeliveryPayload encrypted = TradeMyBatisSupport.encryptDeliveryAndPayee(
                cryptoSupport, TABLE_NAME, quote.id(), delivery, quote.payeeRef());
        return new CheckoutQuoteRow(
                quote.id(),
                quote.version(),
                quote.ownerId(),
                quote.merchantId(),
                quote.scene(),
                TradeMyBatisSupport.nonNull(quote.sellerType()),
                quote.goodsCents(),
                quote.freightCents(),
                quote.totalCents(),
                delivery.method().name(),
                encrypted.receiverEnc(),
                encrypted.phoneEnc(),
                encrypted.addressEnc(),
                delivery.pickupPointId(),
                delivery.pickupPointName(),
                encrypted.pickupPointPhoneEnc(),
                delivery.pickupPointHours(),
                encrypted.payeeRefEnc(),
                TradeMyBatisSupport.toUtcDateTime(quote.expiresAt()),
                quote.fromCart(),
                null,
                createdAt);
    }

    private static List<CheckoutQuoteLineRow> toLineRows(CheckoutQuote quote) {
        var pricingByLineId = new LinkedHashMap<String, LinePricing>(quote.pricingBreakdown().size());
        for (LinePricing pricing : quote.pricingBreakdown()) {
            pricingByLineId.put(pricing.lineId(), pricing);
        }
        var rows = new ArrayList<CheckoutQuoteLineRow>(quote.lines().size());
        for (OrderLine line : quote.lines()) {
            LinePricing pricing = pricingByLineId.get(line.lineId());
            rows.add(buildLineRow(quote.id(), line, pricing));
        }
        return rows;
    }

    private static CheckoutQuoteLineRow buildLineRow(String quoteId, OrderLine line, LinePricing pricing) {
        long unitPriceCents = pricing != null ? pricing.unitPriceCents() : line.goodsCents() / line.quantity();
        String ruleCode = pricing != null ? pricing.ruleCode() : "";
        int minOrderQty = pricing != null ? pricing.minOrderQty() : 1;
        int purchaseStep = pricing != null ? pricing.purchaseStep() : 1;
        int matchedTier = pricing != null ? pricing.matchedTierThreshold() : 1;
        String mixedGroupId = pricing != null ? pricing.mixedGroupId() : "";
        boolean waiveMin = pricing != null && pricing.waiveSkuMinimum();
        String explanation = pricing != null ? pricing.explanation() : "";
        return new CheckoutQuoteLineRow(
                quoteId,
                line.lineId(),
                line.listingId(),
                line.stockId(),
                line.contentVersion(),
                line.title(),
                line.quantity(),
                unitPriceCents,
                line.goodsCents(),
                TradeMyBatisSupport.nonNull(line.priceBasis()),
                ruleCode,
                minOrderQty,
                purchaseStep,
                matchedTier,
                mixedGroupId,
                waiveMin,
                explanation,
                line.disclosureSnapshot(),
                TradeMyBatisSupport.nonNull(line.quotationId()),
                line.fulfillmentMode().name(),
                line.supplierId(),
                line.supplierSkuCode(),
                line.supplierCostCents());
    }

    private static List<CheckoutQuoteBoundVersionRow> toBoundVersionRows(CheckoutQuote quote) {
        var rows = new ArrayList<CheckoutQuoteBoundVersionRow>(quote.boundVersions().size());
        for (var entry : quote.boundVersions().entrySet()) {
            rows.add(new CheckoutQuoteBoundVersionRow(quote.id(), entry.getKey(), entry.getValue()));
        }
        return rows;
    }

    private CheckoutQuote toDomain(
            CheckoutQuoteRow header,
            List<CheckoutQuoteLineRow> lineRows,
            List<CheckoutQuoteBoundVersionRow> boundRows) {
        Delivery delivery = TradeMyBatisSupport.decryptDelivery(
                cryptoSupport,
                TABLE_NAME,
                header.id(),
                header.deliveryMethod(),
                header.receiverEnc(),
                header.phoneEnc(),
                header.addressEnc(),
                header.pickupPointId(),
                header.pickupPointName(),
                header.pickupPointPhoneEnc(),
                header.pickupPointHours());
        String payeeRef = cryptoSupport.decryptField(TABLE_NAME, header.id(), "payee_ref_enc", header.payeeRefEnc());
        var lines = new ArrayList<OrderLine>(lineRows.size());
        var pricingBreakdown = new ArrayList<LinePricing>(lineRows.size());
        for (CheckoutQuoteLineRow row : lineRows) {
            lines.add(toOrderLine(row));
            if (!row.ruleCode().isEmpty() && !row.pricingExplanation().isEmpty()) {
                pricingBreakdown.add(toLinePricing(header.scene(), row));
            }
        }
        var boundVersions = new TreeMap<String, Long>();
        for (CheckoutQuoteBoundVersionRow row : boundRows) {
            boundVersions.put(row.boundKey(), row.boundVersion());
        }
        return new CheckoutQuote(
                header.id(),
                header.version(),
                header.ownerId(),
                header.merchantId(),
                header.scene(),
                lines,
                pricingBreakdown,
                delivery,
                header.goodsCents(),
                header.freightCents(),
                header.totalCents(),
                boundVersions,
                payeeRef,
                TradeMyBatisSupport.toInstant(header.expiresAt()),
                header.fromCart(),
                header.sellerType());
    }

    private static OrderLine toOrderLine(CheckoutQuoteLineRow row) {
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

    private static LinePricing toLinePricing(String scene, CheckoutQuoteLineRow row) {
        return new LinePricing(
                row.lineId(),
                row.listingId(),
                scene,
                row.ruleCode(),
                row.quantity(),
                row.minOrderQty(),
                row.purchaseStep(),
                row.matchedTierThreshold(),
                row.unitPriceCents(),
                row.goodsCents(),
                row.mixedGroupId(),
                row.waiveSkuMinimum(),
                row.pricingExplanation());
    }

    private static Map<String, List<CheckoutQuoteLineRow>> groupLines(List<CheckoutQuoteLineRow> rows) {
        var grouped = new LinkedHashMap<String, List<CheckoutQuoteLineRow>>();
        for (CheckoutQuoteLineRow row : rows) {
            grouped.computeIfAbsent(row.quoteId(), ignored -> new ArrayList<>()).add(row);
        }
        return grouped;
    }

    private static Map<String, List<CheckoutQuoteBoundVersionRow>> groupBoundVersions(
            List<CheckoutQuoteBoundVersionRow> rows) {
        var grouped = new LinkedHashMap<String, List<CheckoutQuoteBoundVersionRow>>();
        for (CheckoutQuoteBoundVersionRow row : rows) {
            grouped.computeIfAbsent(row.quoteId(), ignored -> new ArrayList<>()).add(row);
        }
        return grouped;
    }
}
