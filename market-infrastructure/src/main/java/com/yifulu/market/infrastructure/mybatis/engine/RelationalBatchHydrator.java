package com.yifulu.market.infrastructure.mybatis.engine;

import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.CategoryMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.row.CategoryRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.CategorySceneRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotAssetRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotImageRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.InventoryItemRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ListingRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.MixedBatchPolicyRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferImageRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferSpecRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferTierRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesCaseMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesCaseRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesEvidenceRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesTimelineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.InvoiceDocumentRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.InvoiceRequestMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.InvoiceRequestRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentRow;
import com.yifulu.market.infrastructure.mybatis.identity.UserAccountRow;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantCategoryRow;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantMapper;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantRow;
import com.yifulu.market.infrastructure.mybatis.merchant.PickupPointEntityRow;
import com.yifulu.market.infrastructure.mybatis.merchant.StorefrontRow;
import com.yifulu.market.infrastructure.mybatis.merchant.SupplierMapper;
import com.yifulu.market.infrastructure.mybatis.merchant.SupplierMemberRow;
import com.yifulu.market.infrastructure.mybatis.merchant.SupplierRow;
import com.yifulu.market.infrastructure.mybatis.operations.ReconciliationMapper;
import com.yifulu.market.infrastructure.mybatis.operations.ReconciliationMismatchRow;
import com.yifulu.market.infrastructure.mybatis.operations.ReconciliationRow;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentOrderRow;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentVoucherEvidenceRow;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentVoucherMapper;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentVoucherRow;
import com.yifulu.market.infrastructure.mybatis.payment.RefundOrderRow;
import com.yifulu.market.infrastructure.mybatis.trade.QuotationRow;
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
 * 关系型主引擎分片批量水合器（单批上限 500 ID，严格保持调用方输入顺序，空集合 0 SQL）。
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
            RelationalAggregateTable.LISTING,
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
            RelationalAggregateTable.INVOICE_REQUEST);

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

    /**
     * 将按库内规范主键装载的聚合映射回调用方请求主键：
     * 优先精确匹配大小写；若未命中且该表在单行查回上允许 MySQL {@code utf8mb4_unicode_ci} 大小写等价，
     * 再按 {@link Locale#ROOT} 小写兜底并挂在调用方请求主键下，同时保持所有字段解密 AAD 始终绑定库内规范主键。
     */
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
        RelationalEngineBatchMapper batchMapper = session.getMapper(RelationalEngineBatchMapper.class);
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
            result.add(RelationalBatchConverters.toShipment(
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
        RelationalEngineBatchMapper batch = session.getMapper(RelationalEngineBatchMapper.class);
        switch (table) {
            case TRADE_ORDER -> loadTradeOrders(session, batch, ids, sink);
            case PAYMENT_ORDER -> putAll(batch.selectPaymentOrdersByIds(ids),
                    row -> RelationalBatchConverters.toPaymentOrder(crypto, row), sink);
            case REFUND_ORDER -> putAll(batch.selectRefundOrdersByIds(ids),
                    RelationalBatchConverters::toRefundOrder, sink);
            case PAYMENT_VOUCHER -> loadPaymentVouchers(session, batch, ids, sink);
            case AFTER_SALES_CASE -> loadAfterSalesCases(session, batch, ids, sink);
            case SHIPMENT -> loadShipments(session, batch, ids, sink);
            case FULFILLMENT_DISPATCH -> loadDispatches(session, batch, ids, sink);
            case PICKUP_POINT -> putAll(batch.selectPickupPointsByIds(ids),
                    row -> RelationalBatchConverters.toPickupPoint(crypto, row), sink);
            case LISTING -> putAll(batch.selectListingsByIds(ids),
                    RelationalBatchConverters::toListing, sink);
            case CLEARANCE_LOT -> loadClearanceLots(batch, ids, sink);
            case WHOLESALE_OFFER -> loadWholesaleOffers(batch, ids, sink);
            case INVENTORY_ITEM -> putAll(batch.selectInventoryItemsByIds(ids),
                    RelationalBatchConverters::toInventoryItem, sink);
            case CATEGORY -> loadCategories(session, batch, ids, sink);
            case MIXED_BATCH_POLICY -> putAll(batch.selectMixedBatchPoliciesByIds(ids),
                    RelationalBatchConverters::toMixedBatchPolicy, sink);
            case MERCHANT -> loadMerchants(session, batch, ids, sink);
            case STOREFRONT -> putAll(batch.selectStorefrontsByMerchantIds(ids),
                    row -> RelationalBatchConverters.toStorefront(crypto, row), sink);
            case SUPPLIER -> loadSuppliers(session, batch, ids, sink);
            case USER_ACCOUNT -> putAll(batch.selectUserAccountsByIds(ids),
                    row -> RelationalBatchConverters.toUserAccount(crypto, row), sink);
            case QUOTATION -> putAll(batch.selectQuotationsByIds(ids),
                    row -> RelationalBatchConverters.toQuotation(crypto, row), sink);
            case INVOICE_REQUEST -> loadInvoiceRequests(session, batch, ids, sink);
            case RECONCILIATION -> loadReconciliations(session, batch, ids, sink);
            default -> loadIndividuallyFallback(session, type, ids, sink, fallback);
        }
    }

    private void loadTradeOrders(
            SqlSession session, RelationalEngineBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<TradeOrderRow> rows = batch.selectTradeOrdersByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(TradeOrderRow::id).toList();
        Map<String, List<TradeOrderLineRow>> linesByOrder = groupBy(
                session.getMapper(TradeOrderMapper.class).selectLinesByOrderIds(foundIds),
                TradeOrderLineRow::orderId);
        for (TradeOrderRow row : rows) {
            sink.put(row.id(), RelationalBatchConverters.toTradeOrder(
                    crypto, row, linesByOrder.getOrDefault(row.id(), List.of())));
        }
    }

    private void loadPaymentVouchers(
            SqlSession session, RelationalEngineBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<PaymentVoucherRow> rows = batch.selectPaymentVouchersByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(PaymentVoucherRow::id).toList();
        Map<String, List<String>> evByVoucher = new HashMap<>();
        for (PaymentVoucherEvidenceRow ev : session.getMapper(PaymentVoucherMapper.class)
                .selectEvidencesByVoucherIds(foundIds)) {
            evByVoucher.computeIfAbsent(ev.voucherId(), ignored -> new ArrayList<>()).add(ev.evidenceId());
        }
        for (PaymentVoucherRow row : rows) {
            sink.put(row.id(), RelationalBatchConverters.toPaymentVoucher(
                    crypto, row, evByVoucher.getOrDefault(row.id(), List.of())));
        }
    }

    private void loadAfterSalesCases(
            SqlSession session, RelationalEngineBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<AfterSalesCaseRow> rows = batch.selectAfterSalesCasesByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(AfterSalesCaseRow::id).toList();
        AfterSalesCaseMapper mapper = session.getMapper(AfterSalesCaseMapper.class);
        Map<String, List<AfterSalesLineRow>> lines = groupBy(
                mapper.selectLinesByCaseIds(foundIds), AfterSalesLineRow::caseId);
        Map<String, List<AfterSalesEvidenceRow>> evidences = groupBy(
                mapper.selectEvidencesByCaseIds(foundIds), AfterSalesEvidenceRow::caseId);
        Map<String, List<AfterSalesTimelineRow>> timelines = groupBy(
                mapper.selectTimelineByCaseIds(foundIds), AfterSalesTimelineRow::caseId);
        for (AfterSalesCaseRow row : rows) {
            sink.put(row.id(), RelationalBatchConverters.toAfterSalesCase(
                    row,
                    lines.getOrDefault(row.id(), List.of()),
                    evidences.getOrDefault(row.id(), List.of()),
                    timelines.getOrDefault(row.id(), List.of())));
        }
    }

    private void loadShipments(
            SqlSession session, RelationalEngineBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<ShipmentRow> rows = batch.selectShipmentsByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(ShipmentRow::id).toList();
        Map<String, List<ShipmentLineRow>> lines = groupBy(
                session.getMapper(ShipmentMapper.class).selectLinesByShipmentIds(foundIds),
                ShipmentLineRow::shipmentId);
        for (ShipmentRow row : rows) {
            sink.put(row.id(), RelationalBatchConverters.toShipment(
                    crypto, row, lines.getOrDefault(row.id(), List.of())));
        }
    }

    private void loadDispatches(
            SqlSession session, RelationalEngineBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<FulfillmentDispatchRow> rows = batch.selectFulfillmentDispatchesByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(FulfillmentDispatchRow::id).toList();
        Map<String, List<FulfillmentDispatchLineRow>> lines = groupBy(
                session.getMapper(FulfillmentDispatchMapper.class).selectLinesByDispatchIds(foundIds),
                FulfillmentDispatchLineRow::dispatchId);
        for (FulfillmentDispatchRow row : rows) {
            sink.put(row.id(), RelationalBatchConverters.toDispatch(
                    crypto, row, lines.getOrDefault(row.id(), List.of())));
        }
    }

    private void loadClearanceLots(
            RelationalEngineBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<ClearanceLotRow> rows = batch.selectClearanceLotsByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(ClearanceLotRow::id).toList();
        Map<String, List<ClearanceLotAssetRow>> assets = groupBy(
                batch.selectClearanceLotAssetsByLotIds(foundIds), ClearanceLotAssetRow::lotId);
        Map<String, List<ClearanceLotImageRow>> images = groupBy(
                batch.selectClearanceLotImagesByLotIds(foundIds), ClearanceLotImageRow::lotId);
        Map<String, ListingRow> listings = indexListingsById(batch.selectListingsByIds(foundIds));
        for (ClearanceLotRow row : rows) {
            sink.put(row.id(), RelationalBatchConverters.toClearanceLot(
                    row,
                    assets.getOrDefault(row.id(), List.of()),
                    images.getOrDefault(row.id(), List.of()),
                    listings.get(row.id())));
        }
    }

    private void loadWholesaleOffers(
            RelationalEngineBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<WholesaleOfferRow> rows = batch.selectWholesaleOffersByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(WholesaleOfferRow::id).toList();
        Map<String, List<WholesaleOfferTierRow>> tiers = groupBy(
                batch.selectWholesaleOfferTiersByOfferIds(foundIds), WholesaleOfferTierRow::offerId);
        Map<String, List<WholesaleOfferImageRow>> images = groupBy(
                batch.selectWholesaleOfferImagesByOfferIds(foundIds), WholesaleOfferImageRow::offerId);
        Map<String, List<WholesaleOfferSpecRow>> specs = groupBy(
                batch.selectWholesaleOfferSpecsByOfferIds(foundIds), WholesaleOfferSpecRow::offerId);
        Map<String, ListingRow> listings = indexListingsById(batch.selectListingsByIds(foundIds));
        for (WholesaleOfferRow row : rows) {
            sink.put(row.id(), RelationalBatchConverters.toWholesaleOffer(
                    row,
                    tiers.getOrDefault(row.id(), List.of()),
                    images.getOrDefault(row.id(), List.of()),
                    specs.getOrDefault(row.id(), List.of()),
                    listings.get(row.id())));
        }
    }

    private static Map<String, ListingRow> indexListingsById(List<ListingRow> rows) {
        var map = new HashMap<String, ListingRow>(rows.size());
        for (ListingRow row : rows) {
            map.put(row.id(), row);
        }
        return map;
    }

    private void loadCategories(
            SqlSession session, RelationalEngineBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<CategoryRow> rows = batch.selectCategoriesByCodes(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundCodes = rows.stream().map(CategoryRow::code).toList();
        Map<String, EnumSet<MarketScene>> scenesByCode = new HashMap<>();
        for (CategorySceneRow sceneRow : session.getMapper(CategoryMapper.class)
                .selectScenesByCategoryCodes(foundCodes)) {
            scenesByCode.computeIfAbsent(sceneRow.categoryCode(), ignored -> EnumSet.noneOf(MarketScene.class))
                    .add(MarketScene.parse(sceneRow.scene()));
        }
        for (CategoryRow row : rows) {
            EnumSet<MarketScene> scenes = scenesByCode.get(row.code());
            sink.put(row.code(), RelationalBatchConverters.toCategory(
                    row, scenes == null ? Set.of() : Set.copyOf(scenes)));
        }
    }

    private void loadMerchants(
            SqlSession session, RelationalEngineBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<MerchantRow> rows = batch.selectMerchantsByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(MerchantRow::id).toList();
        Map<String, List<String>> catsByMerchant = new HashMap<>();
        for (MerchantCategoryRow cat : session.getMapper(MerchantMapper.class)
                .selectCategoriesByMerchantIds(foundIds)) {
            catsByMerchant.computeIfAbsent(cat.merchantId(), ignored -> new ArrayList<>()).add(cat.categoryCode());
        }
        for (MerchantRow row : rows) {
            sink.put(row.id(), RelationalBatchConverters.toMerchant(
                    crypto, row, catsByMerchant.getOrDefault(row.id(), List.of())));
        }
    }

    private void loadSuppliers(
            SqlSession session, RelationalEngineBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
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
            sink.put(row.id(), RelationalBatchConverters.toSupplier(
                    crypto, row, members.isEmpty() ? Set.of() : Collections.unmodifiableSet(members)));
        }
    }

    private void loadInvoiceRequests(
            SqlSession session, RelationalEngineBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<InvoiceRequestRow> rows = batch.selectInvoiceRequestsByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(InvoiceRequestRow::id).toList();
        Map<String, List<InvoiceDocumentRow>> docs = groupBy(
                session.getMapper(InvoiceRequestMapper.class).selectDocumentsByRequestIds(foundIds),
                InvoiceDocumentRow::invoiceRequestId);
        for (InvoiceRequestRow row : rows) {
            sink.put(row.id(), RelationalBatchConverters.toInvoiceRequest(
                    crypto, row, docs.getOrDefault(row.id(), List.of())));
        }
    }

    private void loadReconciliations(
            SqlSession session, RelationalEngineBatchMapper batch, List<String> ids, Map<String, Aggregate> sink) {
        List<ReconciliationRow> rows = batch.selectReconciliationsByIds(ids);
        if (rows.isEmpty()) {
            return;
        }
        List<String> foundIds = rows.stream().map(ReconciliationRow::id).toList();
        Map<String, List<ReconciliationMismatchRow>> mismatches = groupBy(
                session.getMapper(ReconciliationMapper.class).selectMismatchesByReconciliationIds(foundIds),
                ReconciliationMismatchRow::reconciliationId);
        for (ReconciliationRow row : rows) {
            sink.put(row.id(), RelationalBatchConverters.toReconciliation(
                    crypto, row, mismatches.getOrDefault(row.id(), List.of())));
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
