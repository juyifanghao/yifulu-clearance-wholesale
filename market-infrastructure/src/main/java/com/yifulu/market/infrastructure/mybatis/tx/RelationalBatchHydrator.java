package com.yifulu.market.infrastructure.mybatis.tx;

import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisCategoryRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisClearanceLotRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisInventoryItemRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisMixedBatchPolicyRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisWholesaleOfferRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotAssetRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesCaseMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesCaseRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.InvoiceDocumentRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.InvoiceRequestMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.InvoiceRequestRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisAfterSalesCaseRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisFulfillmentDispatchRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisInvoiceRequestRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisShipmentRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisWechatShippingSyncRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentRow;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisUserAccountRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisMerchantRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisPickupPointRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisStorefrontRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisSupplierRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.SupplierMapper;
import com.yifulu.market.infrastructure.mybatis.merchant.SupplierMemberRow;
import com.yifulu.market.infrastructure.mybatis.merchant.SupplierRow;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisReconciliationRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisPaymentOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisPaymentVoucherRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisRefundOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisAppointmentRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisQuotationRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisTradeOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderLineRow;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderMapper;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderRow;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import org.apache.ibatis.session.SqlSession;

/**
 * 关系型分片批量水合器（单批上限 500 ID，严格保持调用方输入顺序，空集合 0 SQL；直接复用各子域仓储 {@code toDomain}）。
 */
final class RelationalBatchHydrator {
    static final int MAX_IN_CHUNK_SIZE = 500;

    /**
     * 批量水合且单行 {@code findById} 遵循 MySQL {@code utf8mb4_unicode_ci} 大小写不敏感主键查回语义的聚合集合。
     *
     * <p>注意：{@link RelationalAggregateTable#PAYMENT_ORDER}、{@link RelationalAggregateTable#REFUND_ORDER}、
     * {@link RelationalAggregateTable#PAYMENT_VOUCHER} 与 {@link RelationalAggregateTable#RECONCILIATION}
     * 在单行 {@code findById} 中显式校验 {@code normalizedId.equals(row.id())}（严格区分大小写），
     * 而 {@code default} 回退分支已直接调用单行 {@code router.find} 并按请求主键回填，因此均不启用大小写不敏感兜底。
     */
    private static final Set<RelationalAggregateTable> CASE_INSENSITIVE_BATCH_TABLES = EnumSet.of(
            RelationalAggregateTable.TRADE_ORDER,
            RelationalAggregateTable.AFTER_SALES_CASE,
            RelationalAggregateTable.SHIPMENT,
            RelationalAggregateTable.FULFILLMENT_DISPATCH,
            RelationalAggregateTable.PICKUP_POINT,
            RelationalAggregateTable.CLEARANCE_LOT,
            RelationalAggregateTable.WHOLESALE_OFFER,
            RelationalAggregateTable.INVENTORY_ITEM,
            RelationalAggregateTable.CATEGORY,
            RelationalAggregateTable.MIXED_BATCH_POLICY,
            RelationalAggregateTable.MERCHANT,
            RelationalAggregateTable.STOREFRONT,
            RelationalAggregateTable.SUPPLIER,
            RelationalAggregateTable.USER_ACCOUNT,
            RelationalAggregateTable.QUOTATION,
            RelationalAggregateTable.APPOINTMENT,
            RelationalAggregateTable.INVOICE_REQUEST,
            RelationalAggregateTable.WECHAT_SHIPPING_SYNC);

    /** 批量水合未提供专用批查询的表回退到单行聚合查询的内部回调契约。 */
    interface AggregateLookup {
        <T extends Aggregate> Optional<T> find(SqlSession session, Class<T> type, String id);
    }

    private final FieldCryptoSupport crypto;
    private final AggregateLookup defaultFallback;

    RelationalBatchHydrator(FieldCryptoSupport crypto) {
        this(crypto, null);
    }

    RelationalBatchHydrator(FieldCryptoSupport crypto, AggregateLookup defaultFallback) {
        this.crypto = Objects.requireNonNull(crypto, "crypto");
        this.defaultFallback = defaultFallback;
    }

    /** 按输入 ID 集合分片批量加载聚合，返回严格保序且只读的 ID -> 聚合映射（空集合 0 SQL）。 */
    <T extends Aggregate> Map<String, T> findAllByIds(SqlSession session, Class<T> type, Collection<String> rawIds) {
        return findAllByIds(session, type, rawIds, defaultFallback);
    }

    /** 按输入 ID 集合分片批量加载聚合，缺省聚合表回退至调用方提供的子域单行查找回调（空集合 0 SQL）。 */
    <T extends Aggregate> Map<String, T> findAllByIds(
            SqlSession session, Class<T> type, Collection<String> rawIds, AggregateLookup fallback) {
        List<String> uniqueIds = normalizeDistinctIds(rawIds);
        if (uniqueIds.isEmpty()) {
            return Map.of();
        }
        RelationalAggregateTable table = RelationalAggregateTable.of(type);
        var loadedById = new LinkedHashMap<String, Aggregate>(uniqueIds.size());
        for (int start = 0; start < uniqueIds.size(); start += MAX_IN_CHUNK_SIZE) {
            List<String> chunk = uniqueIds.subList(start, Math.min(start + MAX_IN_CHUNK_SIZE, uniqueIds.size()));
            loadChunk(session, table, type, chunk, loadedById, fallback);
        }
        return mapToRequestedIds(table, uniqueIds, loadedById);
    }

    @SuppressWarnings("unchecked")
    private static <T extends Aggregate> Map<String, T> mapToRequestedIds(
            RelationalAggregateTable table,
            List<String> uniqueIds,
            Map<String, Aggregate> loadedById) {
        if (loadedById.isEmpty()) {
            return Map.of();
        }
        boolean allowCaseInsensitiveFallback = CASE_INSENSITIVE_BATCH_TABLES.contains(table);
        Map<String, Aggregate> loadedByLowerId = null;
        var ordered = new LinkedHashMap<String, T>(uniqueIds.size());
        for (String requestedId : uniqueIds) {
            Aggregate item = loadedById.get(requestedId);
            if (item == null && allowCaseInsensitiveFallback) {
                if (loadedByLowerId == null) {
                    loadedByLowerId = indexByLowerCase(loadedById);
                }
                item = loadedByLowerId.get(requestedId.toLowerCase(Locale.ROOT));
            }
            if (item != null) {
                ordered.put(requestedId, (T) item);
            }
        }
        return ordered.isEmpty() ? Map.of() : Collections.unmodifiableMap(ordered);
    }

    private static Map<String, Aggregate> indexByLowerCase(Map<String, Aggregate> loadedById) {
        var byLower = new HashMap<String, Aggregate>(loadedById.size());
        for (Map.Entry<String, Aggregate> entry : loadedById.entrySet()) {
            byLower.putIfAbsent(entry.getKey().toLowerCase(Locale.ROOT), entry.getValue());
        }
        return byLower;
    }

    /** 按订单 ID 集合分片批量查询代发包裹及其明细行（按 shipment.id 升序，空集合 0 SQL）。 */
    List<Shipment> findDropshipShipmentsByOrderIds(
            SqlSession session, String merchantId, Collection<String> rawOrderIds) {
        List<String> orderIds = normalizeDistinctIds(rawOrderIds);
        if (orderIds.isEmpty()) {
            return List.of();
        }
        RelationalBatchMapper batchMapper = session.getMapper(RelationalBatchMapper.class);
        ShipmentMapper shipmentMapper = session.getMapper(ShipmentMapper.class);
        var allRows = new ArrayList<ShipmentRow>();
        for (int start = 0; start < orderIds.size(); start += MAX_IN_CHUNK_SIZE) {
            List<String> chunk = orderIds.subList(start, Math.min(start + MAX_IN_CHUNK_SIZE, orderIds.size()));
            allRows.addAll(batchMapper.selectDropshipShipmentsByOrderIds(merchantId, chunk));
        }
        if (allRows.isEmpty()) {
            return List.of();
        }
        allRows.sort((a, b) -> a.id().compareTo(b.id()));
        var linesByShipment = new HashMap<String, List<ShipmentLineRow>>();
        for (int start = 0; start < allRows.size(); start += MAX_IN_CHUNK_SIZE) {
            List<String> idChunk = allRows.subList(start, Math.min(start + MAX_IN_CHUNK_SIZE, allRows.size()))
                    .stream().map(ShipmentRow::id).toList();
            for (ShipmentLineRow line : shipmentMapper.selectLinesByShipmentIds(idChunk)) {
                linesByShipment.computeIfAbsent(line.shipmentId(), ignored -> new ArrayList<>()).add(line);
            }
        }
        var result = new ArrayList<Shipment>(allRows.size());
        for (ShipmentRow row : allRows) {
            result.add(MyBatisShipmentRelationalRepository.toDomain(
                    crypto, row, linesByShipment.getOrDefault(row.id(), List.of())));
        }
        return List.copyOf(result);
    }

    private <T extends Aggregate> void loadChunk(
            SqlSession session,
            RelationalAggregateTable table,
            Class<T> type,
            List<String> ids,
            Map<String, Aggregate> sink,
            AggregateLookup fallback) {
        RelationalBatchMapper batch = session.getMapper(RelationalBatchMapper.class);
        switch (table) {
            case TRADE_ORDER -> loadTradeOrders(session, batch, ids, sink);
            case PAYMENT_ORDER -> putAll(batch.selectPaymentOrdersByIds(ids),
                    MyBatisPaymentOrderRelationalRepository::toDomain, sink);
            case REFUND_ORDER -> putAll(batch.selectRefundOrdersByIds(ids),
                    MyBatisRefundOrderRelationalRepository::toDomain, sink);
            case PAYMENT_VOUCHER -> putAll(batch.selectPaymentVouchersByIds(ids),
                    MyBatisPaymentVoucherRelationalRepository::toDomain, sink);
            case AFTER_SALES_CASE -> loadAfterSalesCases(session, batch, ids, sink);
            case SHIPMENT -> loadShipments(session, batch, ids, sink);
            case FULFILLMENT_DISPATCH -> loadDispatches(session, batch, ids, sink);
            case PICKUP_POINT -> putAll(batch.selectPickupPointsByIds(ids),
                    MyBatisPickupPointRelationalRepository::toDomain, sink);
            case CLEARANCE_LOT -> loadClearanceLots(batch, ids, sink);
            case WHOLESALE_OFFER -> putAll(batch.selectWholesaleOffersByIds(ids),
                    MyBatisWholesaleOfferRelationalRepository::toDomain, sink);
            case INVENTORY_ITEM -> putAll(batch.selectInventoryItemsByIds(ids),
                    MyBatisInventoryItemRelationalRepository::toDomain, sink);
            case CATEGORY -> putAll(batch.selectCategoriesByCodes(ids),
                    MyBatisCategoryRelationalRepository::toDomain, sink);
            case MIXED_BATCH_POLICY -> putAll(batch.selectMixedBatchPoliciesByIds(ids),
                    MyBatisMixedBatchPolicyRelationalRepository::toDomain, sink);
            case MERCHANT -> putAll(batch.selectMerchantsByIds(ids),
                    MyBatisMerchantRelationalRepository::toDomain, sink);
            case STOREFRONT -> putAll(batch.selectStorefrontsByMerchantIds(ids),
                    MyBatisStorefrontRelationalRepository::toDomain, sink);
            case SUPPLIER -> loadSuppliers(session, batch, ids, sink);
            case USER_ACCOUNT -> putAll(batch.selectUserAccountsByIds(ids),
                    row -> MyBatisUserAccountRelationalRepository.toDomain(row, crypto), sink);
            case QUOTATION -> putAll(batch.selectQuotationsByIds(ids),
                    MyBatisQuotationRelationalRepository::toDomain, sink);
            case APPOINTMENT -> putAll(batch.selectAppointmentsByIds(ids),
                    MyBatisAppointmentRelationalRepository::toDomain, sink);
            case INVOICE_REQUEST -> loadInvoiceRequests(session, batch, ids, sink);
            case RECONCILIATION -> putAll(batch.selectReconciliationsByIds(ids),
                    MyBatisReconciliationRelationalRepository::toDomain, sink);
            case WECHAT_SHIPPING_SYNC -> putAll(batch.selectWechatShippingSyncsByIds(ids),
                    MyBatisWechatShippingSyncRelationalRepository::toDomain, sink);
            default -> loadIndividuallyFallback(session, type, ids, sink, fallback);
        }
    }

    List<Shipment> findShipmentsByOrderIds(SqlSession session, String ownerId, Collection<String> orderIds) {
        List<String> ids = normalizeDistinctIds(orderIds);
        if (ownerId == null || ownerId.isBlank() || ids.isEmpty()) {
            return List.of();
        }
        RelationalBatchMapper batch = session.getMapper(RelationalBatchMapper.class);
        ShipmentMapper lineMapper = session.getMapper(ShipmentMapper.class);
        var out = new ArrayList<Shipment>();
        for (int start = 0; start < ids.size(); start += MAX_IN_CHUNK_SIZE) {
            List<String> chunk = ids.subList(start, Math.min(start + MAX_IN_CHUNK_SIZE, ids.size()));
            List<ShipmentRow> rows = batch.selectShipmentsByOrderIds(ownerId.strip(), chunk);
            if (rows.isEmpty()) {
                continue;
            }
            List<String> foundIds = rows.stream().map(ShipmentRow::id).toList();
            Map<String, List<ShipmentLineRow>> lines = groupBy(
                    lineMapper.selectLinesByShipmentIds(foundIds), ShipmentLineRow::shipmentId);
            for (ShipmentRow row : rows) {
                out.add(MyBatisShipmentRelationalRepository.toDomain(
                        crypto, row, lines.getOrDefault(row.id(), List.of())));
            }
        }
        return List.copyOf(out);
    }

    List<PaymentOrder> findPaymentOrdersByOrderIds(SqlSession session, String ownerId, Collection<String> orderIds) {
        List<String> ids = normalizeDistinctIds(orderIds);
        if (ownerId == null || ownerId.isBlank() || ids.isEmpty()) {
            return List.of();
        }
        RelationalBatchMapper batch = session.getMapper(RelationalBatchMapper.class);
        var out = new ArrayList<PaymentOrder>();
        for (int start = 0; start < ids.size(); start += MAX_IN_CHUNK_SIZE) {
            List<String> chunk = ids.subList(start, Math.min(start + MAX_IN_CHUNK_SIZE, ids.size()));
            for (var row : batch.selectPaymentOrdersByOrderIds(ownerId.strip(), chunk)) {
                out.add(MyBatisPaymentOrderRelationalRepository.toDomain(row));
            }
        }
        return List.copyOf(out);
    }

    List<PaymentVoucher> findPaymentVouchersByPaymentIds(
            SqlSession session, String ownerId, Collection<String> paymentIds) {
        List<String> ids = normalizeDistinctIds(paymentIds);
        if (ownerId == null || ownerId.isBlank() || ids.isEmpty()) {
            return List.of();
        }
        RelationalBatchMapper batch = session.getMapper(RelationalBatchMapper.class);
        var out = new ArrayList<PaymentVoucher>();
        for (int start = 0; start < ids.size(); start += MAX_IN_CHUNK_SIZE) {
            List<String> chunk = ids.subList(start, Math.min(start + MAX_IN_CHUNK_SIZE, ids.size()));
            for (var row : batch.selectPaymentVouchersByPaymentIds(ownerId.strip(), chunk)) {
                out.add(MyBatisPaymentVoucherRelationalRepository.toDomain(row));
            }
        }
        return List.copyOf(out);
    }

    List<InvoiceRequest> findInvoiceRequestsByOrderIds(
            SqlSession session, String ownerId, Collection<String> orderIds) {
        List<String> ids = normalizeDistinctIds(orderIds);
        if (ownerId == null || ownerId.isBlank() || ids.isEmpty()) {
            return List.of();
        }
        RelationalBatchMapper batch = session.getMapper(RelationalBatchMapper.class);
        InvoiceRequestMapper docMapper = session.getMapper(InvoiceRequestMapper.class);
        var out = new ArrayList<InvoiceRequest>();
        for (int start = 0; start < ids.size(); start += MAX_IN_CHUNK_SIZE) {
            List<String> chunk = ids.subList(start, Math.min(start + MAX_IN_CHUNK_SIZE, ids.size()));
            List<InvoiceRequestRow> rows = batch.selectInvoiceRequestsByOrderIds(ownerId.strip(), chunk);
            if (rows.isEmpty()) {
                continue;
            }
            List<String> foundIds = rows.stream().map(InvoiceRequestRow::id).toList();
            Map<String, List<InvoiceDocumentRow>> docs = groupBy(
                    docMapper.selectDocumentsByRequestIds(foundIds), InvoiceDocumentRow::invoiceRequestId);
            for (InvoiceRequestRow row : rows) {
                out.add(MyBatisInvoiceRequestRelationalRepository.toDomain(
                        crypto, row, docs.getOrDefault(row.id(), List.of())));
            }
        }
        return List.copyOf(out);
    }

    private void loadTradeOrders(
            SqlSession session, RelationalBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<TradeOrderRow> rows = batch.selectTradeOrdersByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(TradeOrderRow::id).toList();
        Map<String, List<TradeOrderLineRow>> linesByOrder = groupBy(
                session.getMapper(TradeOrderMapper.class).selectLinesByOrderIds(foundIds),
                TradeOrderLineRow::orderId);
        for (TradeOrderRow row : rows) {
            sink.put(row.id(), MyBatisTradeOrderRelationalRepository.toDomain(
                    crypto, row, linesByOrder.getOrDefault(row.id(), List.of())));
        }
    }

    private void loadAfterSalesCases(
            SqlSession session, RelationalBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<AfterSalesCaseRow> rows = batch.selectAfterSalesCasesByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(AfterSalesCaseRow::id).toList();
        AfterSalesCaseMapper mapper = session.getMapper(AfterSalesCaseMapper.class);
        Map<String, List<AfterSalesLineRow>> lines = groupBy(
                mapper.selectLinesByCaseIds(foundIds), AfterSalesLineRow::caseId);
        for (AfterSalesCaseRow row : rows) {
            sink.put(row.id(), MyBatisAfterSalesCaseRelationalRepository.toDomain(
                    row, lines.getOrDefault(row.id(), List.of())));
        }
    }

    private void loadShipments(
            SqlSession session, RelationalBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<ShipmentRow> rows = batch.selectShipmentsByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(ShipmentRow::id).toList();
        Map<String, List<ShipmentLineRow>> lines = groupBy(
                session.getMapper(ShipmentMapper.class).selectLinesByShipmentIds(foundIds),
                ShipmentLineRow::shipmentId);
        for (ShipmentRow row : rows) {
            sink.put(row.id(), MyBatisShipmentRelationalRepository.toDomain(
                    crypto, row, lines.getOrDefault(row.id(), List.of())));
        }
    }

    private void loadDispatches(
            SqlSession session, RelationalBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<FulfillmentDispatchRow> rows = batch.selectFulfillmentDispatchesByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(FulfillmentDispatchRow::id).toList();
        Map<String, List<FulfillmentDispatchLineRow>> lines = groupBy(
                session.getMapper(FulfillmentDispatchMapper.class).selectLinesByDispatchIds(foundIds),
                FulfillmentDispatchLineRow::dispatchId);
        for (FulfillmentDispatchRow row : rows) {
            sink.put(row.id(), MyBatisFulfillmentDispatchRelationalRepository.toDomain(
                    crypto, row, lines.getOrDefault(row.id(), List.of())));
        }
    }

    private void loadClearanceLots(
            RelationalBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<ClearanceLotRow> rows = batch.selectClearanceLotsByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(ClearanceLotRow::id).toList();
        Map<String, List<ClearanceLotAssetRow>> assets = groupBy(
                batch.selectClearanceLotAssetsByLotIds(foundIds), ClearanceLotAssetRow::lotId);
        for (ClearanceLotRow row : rows) {
            sink.put(row.id(), MyBatisClearanceLotRelationalRepository.toDomain(
                    row, assets.getOrDefault(row.id(), List.of())));
        }
    }

    private void loadSuppliers(
            SqlSession session, RelationalBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<SupplierRow> rows = batch.selectSuppliersByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(SupplierRow::id).toList();
        Map<String, Set<String>> membersBySupplier = new HashMap<>();
        for (SupplierMemberRow member : session.getMapper(SupplierMapper.class)
                .selectMembersBySupplierIds(foundIds)) {
            membersBySupplier.computeIfAbsent(member.supplierId(), ignored -> new LinkedHashSet<>())
                    .add(member.userId());
        }
        for (SupplierRow row : rows) {
            Set<String> members = membersBySupplier.getOrDefault(row.id(), Set.of());
            sink.put(row.id(), MyBatisSupplierRelationalRepository.toDomain(
                    row, members.isEmpty() ? Set.of() : Collections.unmodifiableSet(members)));
        }
    }

    private void loadInvoiceRequests(
            SqlSession session, RelationalBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<InvoiceRequestRow> rows = batch.selectInvoiceRequestsByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(InvoiceRequestRow::id).toList();
        Map<String, List<InvoiceDocumentRow>> docs = groupBy(
                session.getMapper(InvoiceRequestMapper.class).selectDocumentsByRequestIds(foundIds),
                InvoiceDocumentRow::invoiceRequestId);
        for (InvoiceRequestRow row : rows) {
            sink.put(row.id(), MyBatisInvoiceRequestRelationalRepository.toDomain(
                    crypto, row, docs.getOrDefault(row.id(), List.of())));
        }
    }

    private <T extends Aggregate> void loadIndividuallyFallback(
            SqlSession session,
            Class<T> type,
            List<String> ids,
            Map<String, Aggregate> sink,
            AggregateLookup fallback) {
        AggregateLookup resolved = Objects.requireNonNull(fallback, "fallback");
        for (String id : ids) {
            resolved.find(session, type, id).ifPresent(item -> sink.put(id, item));
        }
    }

    private static <R> void putAll(
            List<R> rows, Function<R, Aggregate> converter, Map<String, Aggregate> sink) {
        for (R row : rows) {
            Aggregate aggregate = converter.apply(row);
            sink.put(aggregate.id(), aggregate);
        }
    }

    private static <R> Map<String, List<R>> groupBy(List<R> rows, Function<R, String> keyFn) {
        var grouped = new HashMap<String, List<R>>();
        for (R row : rows) {
            grouped.computeIfAbsent(keyFn.apply(row), ignored -> new ArrayList<>()).add(row);
        }
        return grouped;
    }

    private static List<String> normalizeDistinctIds(Collection<String> rawIds) {
        if (rawIds == null || rawIds.isEmpty()) {
            return List.of();
        }
        var unique = new LinkedHashSet<String>(rawIds.size());
        for (String id : rawIds) {
            if (id != null && !id.isBlank()) {
                unique.add(id);
            }
        }
        return unique.isEmpty() ? List.of() : List.copyOf(unique);
    }
}
