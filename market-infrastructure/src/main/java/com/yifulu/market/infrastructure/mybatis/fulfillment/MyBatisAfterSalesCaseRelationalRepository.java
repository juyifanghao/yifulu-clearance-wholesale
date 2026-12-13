package com.yifulu.market.infrastructure.mybatis.fulfillment;

import com.fasterxml.jackson.core.type.TypeReference;
import com.yifulu.market.domain.aftersales.adapter.repository.AfterSalesCaseRelationalRepository;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.DamagedAssetClaim;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.mybatis.MyBatisJson;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeMap;
import java.util.TreeSet;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 售后工单（{@link AfterSalesCase}）受控 MyBatis 关系型仓储适配器（凭证与时间线已内聚为 JSON 列）。
 */
public final class MyBatisAfterSalesCaseRelationalRepository implements AfterSalesCaseRelationalRepository {
    private static final TypeReference<List<AfterSalesCase.TimelineEntry>> TIMELINE_LIST_TYPE = new TypeReference<>() {
    };
    private static final TypeReference<Map<String, Long>> LONG_MAP_TYPE = new TypeReference<>() {
    };
    private static final TypeReference<List<DamagedAssetClaim>> ASSET_CLAIM_LIST_TYPE = new TypeReference<>() {
    };

    private final SpringMyBatisTx tx;

    public MyBatisAfterSalesCaseRelationalRepository(SqlSessionFactory sessionFactory) {
        this(SpringMyBatisTx.of(sessionFactory));
    }

    public MyBatisAfterSalesCaseRelationalRepository(SpringMyBatisTx tx) {
        this.tx = Objects.requireNonNull(tx, "tx");
    }

    @Override
    public Optional<AfterSalesCase> findById(String caseId) {
        if (caseId == null || caseId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = caseId.strip();
        return tx.inReadSnapshot(session -> {
            AfterSalesCaseMapper mapper = session.getMapper(AfterSalesCaseMapper.class);
            AfterSalesCaseRow row = mapper.selectById(normalizedId);
            return row == null ? Optional.empty() : Optional.of(hydrateSingle(mapper, row, false));
        });
    }

    @Override
    public Optional<AfterSalesCase> findByIdForUpdate(String caseId) {
        if (caseId == null || caseId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = caseId.strip();
        return tx.inReadSnapshot(session -> {
            AfterSalesCaseMapper mapper = session.getMapper(AfterSalesCaseMapper.class);
            AfterSalesCaseRow row = mapper.selectByIdForUpdate(normalizedId);
            return row == null ? Optional.empty() : Optional.of(hydrateSingle(mapper, row, true));
        });
    }

    @Override
    public Optional<AfterSalesCase> findByIdAndMerchantId(String caseId, String merchantId) {
        if (caseId == null || caseId.isBlank() || merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = caseId.strip();
        String normalizedMerchant = merchantId.strip();
        return tx.inReadSnapshot(session -> {
            AfterSalesCaseMapper mapper = session.getMapper(AfterSalesCaseMapper.class);
            AfterSalesCaseRow row = mapper.selectByIdAndMerchantId(normalizedId, normalizedMerchant);
            return row == null ? Optional.empty() : Optional.of(hydrateSingle(mapper, row, false));
        });
    }

    @Override
    public Optional<AfterSalesCase> findByIdAndOwnerId(String caseId, String ownerId) {
        if (caseId == null || caseId.isBlank() || ownerId == null || ownerId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = caseId.strip();
        String normalizedOwner = ownerId.strip();
        return tx.inReadSnapshot(session -> {
            AfterSalesCaseMapper mapper = session.getMapper(AfterSalesCaseMapper.class);
            AfterSalesCaseRow row = mapper.selectByIdAndOwnerId(normalizedId, normalizedOwner);
            return row == null ? Optional.empty() : Optional.of(hydrateSingle(mapper, row, false));
        });
    }

    @Override
    public List<AfterSalesCase> listByOrderId(String orderId) {
        if (orderId == null || orderId.isBlank()) {
            return List.of();
        }
        String normalizedOrder = orderId.strip();
        return tx.inReadSnapshot(session -> {
            AfterSalesCaseMapper mapper = session.getMapper(AfterSalesCaseMapper.class);
            return hydrateBatch(mapper, mapper.selectByOrderId(normalizedOrder));
        });
    }

    @Override
    public KeysetPage listByMerchantKeyset(
            String merchantId, AfterSalesState state, Instant cursorCreatedAt, String cursorId, int limit) {
        String normalizedMerchant = FulfillmentSqlErrors.requireNonBlank(merchantId, "merchantId");
        int pageSize = FulfillmentSqlErrors.requirePageLimit(limit);
        FulfillmentSqlErrors.validateKeysetCursor(cursorCreatedAt, cursorId);
        return tx.inReadSnapshot(session -> {
            AfterSalesCaseMapper mapper = session.getMapper(AfterSalesCaseMapper.class);
            List<AfterSalesCaseRow> rows = queryMerchantPage(
                    mapper, normalizedMerchant, state, cursorCreatedAt, cursorId, pageSize + 1);
            return toKeysetPage(mapper, rows, pageSize);
        });
    }

    @Override
    public KeysetPage listByOwnerKeyset(
            String ownerId, AfterSalesState state, Instant cursorCreatedAt, String cursorId, int limit) {
        String normalizedOwner = FulfillmentSqlErrors.requireNonBlank(ownerId, "ownerId");
        int pageSize = FulfillmentSqlErrors.requirePageLimit(limit);
        FulfillmentSqlErrors.validateKeysetCursor(cursorCreatedAt, cursorId);
        return tx.inReadSnapshot(session -> {
            AfterSalesCaseMapper mapper = session.getMapper(AfterSalesCaseMapper.class);
            List<AfterSalesCaseRow> rows = queryOwnerPage(
                    mapper, normalizedOwner, state, cursorCreatedAt, cursorId, pageSize + 1);
            return toKeysetPage(mapper, rows, pageSize);
        });
    }

    @Override
    public List<AfterSalesCase> listDueForTimeout(AfterSalesState state, Instant now, int limit) {
        Objects.requireNonNull(state, "state");
        Objects.requireNonNull(now, "now");
        int maxRows = FulfillmentSqlErrors.requirePageLimit(limit);
        return tx.inReadSnapshot(session -> {
            AfterSalesCaseMapper mapper = session.getMapper(AfterSalesCaseMapper.class);
            List<AfterSalesCaseRow> rows = mapper.selectDueForTimeout(
                    state.name(), FulfillmentSqlErrors.toUtcDateTime(now), maxRows);
            return hydrateBatch(mapper, rows);
        });
    }

    @Override
    public void insert(AfterSalesCase afterSalesCase) {
        Objects.requireNonNull(afterSalesCase, "afterSalesCase");
        validateRefundTargetKeys(afterSalesCase);
        FulfillmentSqlErrors.requireInitialVersion(afterSalesCase.version());
        LocalDateTime createdAtUtc = FulfillmentSqlErrors.toUtcDateTime(afterSalesCase.createdAt());
        String evidenceIdsJson = MyBatisJson.writeStringList(afterSalesCase.evidenceIds());
        String timelineJson = MyBatisJson.writeValue(afterSalesCase.timeline());
        String counterAmountsJson = afterSalesCase.counterLineAmountsCents().isEmpty()
                ? null
                : MyBatisJson.writeValue(new TreeMap<>(afterSalesCase.counterLineAmountsCents()));
        String assetClaimsJson = afterSalesCase.assetClaims().isEmpty()
                ? null
                : MyBatisJson.writeValue(afterSalesCase.assetClaims());
        FulfillmentSqlErrors.writeInTransaction(
                tx,
                session -> {
                    AfterSalesCaseMapper mapper = session.getMapper(AfterSalesCaseMapper.class);
                    mapper.insertCase(
                            afterSalesCase.id(),
                            afterSalesCase.version(),
                            afterSalesCase.ownerId(),
                            afterSalesCase.merchantId(),
                            afterSalesCase.orderId(),
                            afterSalesCase.type(),
                            afterSalesCase.allocation().freightCents(),
                            afterSalesCase.allocation().total(),
                            afterSalesCase.reason(),
                            evidenceIdsJson,
                            timelineJson,
                            afterSalesCase.state(),
                            FulfillmentSqlErrors.emptyIfNull(afterSalesCase.decisionReason()),
                            afterSalesCase.returnCarrier(),
                            afterSalesCase.returnTracking(),
                            createdAtUtc,
                            FulfillmentSqlErrors.toNullableUtcDateTime(afterSalesCase.reviewDeadline()),
                            createdAtUtc,
                            afterSalesCase.resolutionMode(),
                            counterAmountsJson,
                            assetClaimsJson);
                    insertLines(mapper, afterSalesCase);
                    return null;
                },
                ex -> FulfillmentSqlErrors.translate(ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, Map.of()));
    }

    @Override
    public void updateWithOptimisticLock(AfterSalesCase afterSalesCase, long expectedVersion) {
        Objects.requireNonNull(afterSalesCase, "afterSalesCase");
        validateRefundTargetKeys(afterSalesCase);
        FulfillmentSqlErrors.requireNextVersion(afterSalesCase.version(), expectedVersion);
        String evidenceIdsJson = MyBatisJson.writeStringList(afterSalesCase.evidenceIds());
        String timelineJson = MyBatisJson.writeValue(afterSalesCase.timeline());
        String counterAmountsJson = afterSalesCase.counterLineAmountsCents().isEmpty()
                ? null
                : MyBatisJson.writeValue(new TreeMap<>(afterSalesCase.counterLineAmountsCents()));
        String assetClaimsJson = afterSalesCase.assetClaims().isEmpty()
                ? null
                : MyBatisJson.writeValue(afterSalesCase.assetClaims());
        FulfillmentSqlErrors.writeInTransaction(
                tx,
                session -> {
                    AfterSalesCaseMapper mapper = session.getMapper(AfterSalesCaseMapper.class);
                    int updated = mapper.updateCaseOptimistic(
                            afterSalesCase.id(),
                            afterSalesCase.merchantId(),
                            afterSalesCase.allocation().total(),
                            evidenceIdsJson,
                            timelineJson,
                            afterSalesCase.state(),
                            FulfillmentSqlErrors.emptyIfNull(afterSalesCase.decisionReason()),
                            afterSalesCase.returnCarrier(),
                            afterSalesCase.returnTracking(),
                            FulfillmentSqlErrors.toNullableUtcDateTime(afterSalesCase.reviewDeadline()),
                            counterAmountsJson,
                            assetClaimsJson,
                            expectedVersion);
                    BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                    syncLinesDiff(mapper, afterSalesCase);
                    return null;
                },
                ex -> FulfillmentSqlErrors.translate(ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, Map.of()));
    }

    private static void validateRefundTargetKeys(AfterSalesCase afterSalesCase) {
        AfterSalesCase.RefundTarget target = afterSalesCase.refundTarget();
        if (target == null) {
            return;
        }
        var allowedLines = afterSalesCase.allocation().quantities().keySet();
        boolean valid = allowedLines.containsAll(target.unshipped().keySet())
                && allowedLines.containsAll(target.postReceipt().keySet())
                && allowedLines.containsAll(target.inTransit().keySet())
                && allowedLines.containsAll(target.shipmentByLine().keySet());
        if (!valid) {
            throw new IllegalArgumentException("refundTarget 包含未出现在 allocation.quantities 中的订单行");
        }
    }

    private static List<AfterSalesCaseRow> queryMerchantPage(
            AfterSalesCaseMapper mapper,
            String merchantId,
            AfterSalesState state,
            Instant cursorCreatedAt,
            String cursorId,
            int fetchLimit) {
        if (state != null) {
            return cursorCreatedAt == null
                    ? mapper.selectByMerchantAndStateFirstPage(merchantId, state.name(), fetchLimit)
                    : mapper.selectByMerchantAndStateAfterCursor(
                            merchantId,
                            state.name(),
                            FulfillmentSqlErrors.toUtcDateTime(cursorCreatedAt),
                            cursorId.strip(),
                            fetchLimit);
        }
        return cursorCreatedAt == null
                ? mapper.selectByMerchantAllStatesFirstPage(merchantId, fetchLimit)
                : mapper.selectByMerchantAllStatesAfterCursor(
                        merchantId,
                        FulfillmentSqlErrors.toUtcDateTime(cursorCreatedAt),
                        cursorId.strip(),
                        fetchLimit);
    }

    private static List<AfterSalesCaseRow> queryOwnerPage(
            AfterSalesCaseMapper mapper,
            String ownerId,
            AfterSalesState state,
            Instant cursorCreatedAt,
            String cursorId,
            int fetchLimit) {
        if (state != null) {
            return cursorCreatedAt == null
                    ? mapper.selectByOwnerAndStateFirstPage(ownerId, state.name(), fetchLimit)
                    : mapper.selectByOwnerAndStateAfterCursor(
                            ownerId,
                            state.name(),
                            FulfillmentSqlErrors.toUtcDateTime(cursorCreatedAt),
                            cursorId.strip(),
                            fetchLimit);
        }
        return cursorCreatedAt == null
                ? mapper.selectByOwnerAllStatesFirstPage(ownerId, fetchLimit)
                : mapper.selectByOwnerAllStatesAfterCursor(
                        ownerId,
                        FulfillmentSqlErrors.toUtcDateTime(cursorCreatedAt),
                        cursorId.strip(),
                        fetchLimit);
    }

    private KeysetPage toKeysetPage(AfterSalesCaseMapper mapper, List<AfterSalesCaseRow> fetched, int pageSize) {
        if (fetched.isEmpty()) {
            return KeysetPage.empty();
        }
        boolean hasMore = fetched.size() > pageSize;
        List<AfterSalesCaseRow> pageRows = hasMore ? fetched.subList(0, pageSize) : fetched;
        List<AfterSalesCase> items = hydrateBatch(mapper, pageRows);
        if (!hasMore) {
            return new KeysetPage(items, null, null, false);
        }
        AfterSalesCaseRow last = pageRows.get(pageRows.size() - 1);
        return new KeysetPage(items, FulfillmentSqlErrors.fromUtcDateTime(last.createdAt()), last.id(), true);
    }

    private static AfterSalesCase hydrateSingle(
            AfterSalesCaseMapper mapper, AfterSalesCaseRow row, boolean forUpdate) {
        List<AfterSalesLineRow> lines = forUpdate
                ? mapper.selectLinesByCaseIdForUpdate(row.id())
                : mapper.selectLinesByCaseId(row.id());
        return toDomain(row, lines);
    }

    private static List<AfterSalesCase> hydrateBatch(AfterSalesCaseMapper mapper, List<AfterSalesCaseRow> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        List<String> caseIds = rows.stream().map(AfterSalesCaseRow::id).toList();
        Map<String, List<AfterSalesLineRow>> linesByCase = groupLines(mapper.selectLinesByCaseIds(caseIds));
        var result = new ArrayList<AfterSalesCase>(rows.size());
        for (AfterSalesCaseRow row : rows) {
            result.add(toDomain(row, linesByCase.getOrDefault(row.id(), List.of())));
        }
        return List.copyOf(result);
    }

    private static Map<String, List<AfterSalesLineRow>> groupLines(List<AfterSalesLineRow> rows) {
        Map<String, List<AfterSalesLineRow>> grouped = new LinkedHashMap<>();
        for (AfterSalesLineRow row : rows) {
            grouped.computeIfAbsent(row.caseId(), ignored -> new ArrayList<>()).add(row);
        }
        return grouped;
    }

    private static void insertLines(AfterSalesCaseMapper mapper, AfterSalesCase afterSalesCase) {
        for (AfterSalesLineRow row : toLineRows(afterSalesCase)) {
            mapper.insertLine(
                    row.caseId(),
                    row.lineId(),
                    row.quantity(),
                    row.amountCents(),
                    row.unshippedQty(),
                    row.postReceiptQty(),
                    row.inTransitQty(),
                    row.targetShipmentId(),
                    row.settledUnshippedQty());
        }
    }

    private static void syncLinesDiff(AfterSalesCaseMapper mapper, AfterSalesCase afterSalesCase) {
        List<AfterSalesLineRow> existingRows = mapper.selectLinesByCaseId(afterSalesCase.id());
        Map<String, AfterSalesLineRow> existingByLine = new LinkedHashMap<>(existingRows.size());
        for (AfterSalesLineRow row : existingRows) {
            existingByLine.put(row.lineId(), row);
        }
        List<AfterSalesLineRow> desiredRows = toLineRows(afterSalesCase);
        Map<String, AfterSalesLineRow> desiredByLine = new LinkedHashMap<>(desiredRows.size());
        for (AfterSalesLineRow row : desiredRows) {
            desiredByLine.put(row.lineId(), row);
        }
        for (AfterSalesLineRow existing : existingRows) {
            if (!desiredByLine.containsKey(existing.lineId())) {
                mapper.deleteLine(afterSalesCase.id(), existing.lineId());
            }
        }
        for (AfterSalesLineRow desired : desiredRows) {
            AfterSalesLineRow existing = existingByLine.get(desired.lineId());
            if (existing == null) {
                mapper.insertLine(
                        desired.caseId(),
                        desired.lineId(),
                        desired.quantity(),
                        desired.amountCents(),
                        desired.unshippedQty(),
                        desired.postReceiptQty(),
                        desired.inTransitQty(),
                        desired.targetShipmentId(),
                        desired.settledUnshippedQty());
            } else if (!existing.equals(desired)) {
                mapper.updateLine(
                        desired.caseId(),
                        desired.lineId(),
                        desired.quantity(),
                        desired.amountCents(),
                        desired.unshippedQty(),
                        desired.postReceiptQty(),
                        desired.inTransitQty(),
                        desired.targetShipmentId(),
                        desired.settledUnshippedQty());
            }
        }
    }

    private static List<AfterSalesLineRow> toLineRows(AfterSalesCase afterSalesCase) {
        RefundBudget.Allocation allocation = afterSalesCase.allocation();
        AfterSalesCase.RefundTarget target = afterSalesCase.refundTarget();
        var rows = new ArrayList<AfterSalesLineRow>(allocation.quantities().size());
        for (String lineId : new TreeSet<>(allocation.quantities().keySet())) {
            int unshippedQty = target == null ? 0 : target.unshipped().getOrDefault(lineId, 0);
            int postReceiptQty = target == null ? 0 : target.postReceipt().getOrDefault(lineId, 0);
            int inTransitQty = target == null ? 0 : target.inTransit().getOrDefault(lineId, 0);
            String targetShipmentId = target == null ? "" : target.shipmentByLine().getOrDefault(lineId, "");
            int settledUnshippedQty = afterSalesCase.settledUnshippedByLine().getOrDefault(lineId, 0);
            rows.add(new AfterSalesLineRow(
                    afterSalesCase.id(),
                    lineId,
                    allocation.quantities().get(lineId),
                    allocation.cents().getOrDefault(lineId, 0L),
                    unshippedQty,
                    postReceiptQty,
                    inTransitQty,
                    targetShipmentId,
                    settledUnshippedQty));
        }
        return rows;
    }

    public static AfterSalesCase toDomain(AfterSalesCaseRow row, List<AfterSalesLineRow> lineRows) {
        var quantities = new TreeMap<String, Integer>();
        var cents = new TreeMap<String, Long>();
        var unshipped = new TreeMap<String, Integer>();
        var postReceipt = new TreeMap<String, Integer>();
        var inTransit = new TreeMap<String, Integer>();
        var shipmentByLine = new TreeMap<String, String>();
        var settledUnshipped = new TreeMap<String, Integer>();
        for (AfterSalesLineRow line : lineRows) {
            quantities.put(line.lineId(), line.quantity());
            cents.put(line.lineId(), line.amountCents());
            collectLinePools(line, unshipped, postReceipt, inTransit, shipmentByLine, settledUnshipped);
        }
        AfterSalesCase.RefundTarget refundTarget = (unshipped.isEmpty() && postReceipt.isEmpty() && inTransit.isEmpty())
                ? null
                : new AfterSalesCase.RefundTarget(unshipped, postReceipt, inTransit, shipmentByLine);
        var allocation = new RefundBudget.Allocation(quantities, cents, row.freightCents());
        List<String> evidenceIds = MyBatisJson.readStringList(row.evidenceIdsJson());
        List<AfterSalesCase.TimelineEntry> timeline = (row.timelineJson() == null || row.timelineJson().isBlank())
                ? List.of()
                : MyBatisJson.readValue(row.timelineJson(), TIMELINE_LIST_TYPE);
        Map<String, Long> counterAmounts = (row.counterAmountsJson() == null || row.counterAmountsJson().isBlank())
                ? Map.of()
                : MyBatisJson.readValue(row.counterAmountsJson(), LONG_MAP_TYPE);
        List<DamagedAssetClaim> assetClaims = (row.assetClaimsJson() == null || row.assetClaimsJson().isBlank())
                ? List.of()
                : MyBatisJson.readValue(row.assetClaimsJson(), ASSET_CLAIM_LIST_TYPE);
        return new AfterSalesCase(
                row.id(),
                row.version(),
                row.ownerId(),
                row.merchantId(),
                row.orderId(),
                row.type(),
                allocation,
                row.reason(),
                evidenceIds,
                row.state(),
                row.decisionReason(),
                row.returnCarrier(),
                row.returnTracking(),
                FulfillmentSqlErrors.fromUtcDateTime(row.createdAt()),
                FulfillmentSqlErrors.fromNullableUtcDateTime(row.reviewDeadline()),
                timeline,
                refundTarget,
                settledUnshipped,
                row.resolutionMode(),
                counterAmounts,
                assetClaims);
    }

    private static void collectLinePools(
            AfterSalesLineRow line,
            Map<String, Integer> unshipped,
            Map<String, Integer> postReceipt,
            Map<String, Integer> inTransit,
            Map<String, String> shipmentByLine,
            Map<String, Integer> settledUnshipped) {
        if (line.unshippedQty() > 0) {
            unshipped.put(line.lineId(), line.unshippedQty());
        }
        if (line.postReceiptQty() > 0) {
            postReceipt.put(line.lineId(), line.postReceiptQty());
        }
        if (line.inTransitQty() > 0) {
            inTransit.put(line.lineId(), line.inTransitQty());
            shipmentByLine.put(line.lineId(), line.targetShipmentId());
        }
        if (line.settledUnshippedQty() > 0) {
            settledUnshipped.put(line.lineId(), line.settledUnshippedQty());
        }
    }
}
