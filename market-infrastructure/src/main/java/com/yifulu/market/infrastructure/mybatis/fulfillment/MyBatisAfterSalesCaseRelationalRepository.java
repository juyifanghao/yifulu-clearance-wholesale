package com.yifulu.market.infrastructure.mybatis.fulfillment;

import com.yifulu.market.domain.aftersales.adapter.repository.AfterSalesCaseRelationalRepository;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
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
 * 售后工单（{@link AfterSalesCase}）受控 MyBatis 关系型仓储适配器。
 *
 * <p>核心防线：
 * <ul>
 *   <li>主表与 {@code after_sales_line}/{@code after_sales_evidence}/{@code after_sales_timeline}
 *       在单次 {@code REPEATABLE READ} 快照内组装；{@link #findByIdForUpdate(String)} 四表同加 {@code FOR UPDATE}；</li>
 *   <li>{@link #listDueForTimeout(AfterSalesState, Instant, int)} 严格 {@code review_deadline < now} 命中
 *       {@code ix_after_sales_state_deadline}；</li>
 *   <li>彻底拒绝写入 {@code legacyRestockSource}、{@code parcelRefundFact}、{@code reviewedParcels} 历史包袱字段。</li>
 * </ul>
 */
public final class MyBatisAfterSalesCaseRelationalRepository implements AfterSalesCaseRelationalRepository {
    private final SqlSessionFactory sessionFactory;

    public MyBatisAfterSalesCaseRelationalRepository(SqlSessionFactory sessionFactory) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
    }

    @Override
    public Optional<AfterSalesCase> findById(String caseId) {
        if (caseId == null || caseId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = caseId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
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
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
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
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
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
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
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
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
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
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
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
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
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
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            AfterSalesCaseMapper mapper = session.getMapper(AfterSalesCaseMapper.class);
            List<AfterSalesCaseRow> rows = mapper.selectDueForTimeout(
                    state.name(), FulfillmentSqlErrors.toUtcDateTime(now), maxRows);
            return hydrateBatch(mapper, rows);
        });
    }

    @Override
    public void insert(AfterSalesCase afterSalesCase) {
        Objects.requireNonNull(afterSalesCase, "afterSalesCase");
        rejectLegacyFields(afterSalesCase);
        FulfillmentSqlErrors.requireInitialVersion(afterSalesCase.version());
        LocalDateTime createdAtUtc = FulfillmentSqlErrors.toUtcDateTime(afterSalesCase.createdAt());
        FulfillmentSessionContext.writeInTransaction(
                sessionFactory,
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
                            afterSalesCase.state(),
                            FulfillmentSqlErrors.emptyIfNull(afterSalesCase.decisionReason()),
                            afterSalesCase.returnCarrier(),
                            afterSalesCase.returnTracking(),
                            createdAtUtc,
                            FulfillmentSqlErrors.toNullableUtcDateTime(afterSalesCase.reviewDeadline()),
                            createdAtUtc);
                    writeChildren(mapper, afterSalesCase, false);
                    return null;
                },
                ex -> FulfillmentSqlErrors.translate(ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, Map.of()));
    }

    @Override
    public void updateWithOptimisticLock(AfterSalesCase afterSalesCase, long expectedVersion) {
        Objects.requireNonNull(afterSalesCase, "afterSalesCase");
        rejectLegacyFields(afterSalesCase);
        FulfillmentSqlErrors.requireNextVersion(afterSalesCase.version(), expectedVersion);
        FulfillmentSessionContext.writeInTransaction(
                sessionFactory,
                session -> {
                    AfterSalesCaseMapper mapper = session.getMapper(AfterSalesCaseMapper.class);
                    int updated = mapper.updateCaseOptimistic(
                            afterSalesCase.id(),
                            afterSalesCase.merchantId(),
                            afterSalesCase.state(),
                            FulfillmentSqlErrors.emptyIfNull(afterSalesCase.decisionReason()),
                            afterSalesCase.returnCarrier(),
                            afterSalesCase.returnTracking(),
                            FulfillmentSqlErrors.toNullableUtcDateTime(afterSalesCase.reviewDeadline()),
                            expectedVersion);
                    BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                    writeChildren(mapper, afterSalesCase, true);
                    return null;
                },
                ex -> FulfillmentSqlErrors.translate(ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, Map.of()));
    }

    private static void rejectLegacyFields(AfterSalesCase afterSalesCase) {
        if (afterSalesCase.legacyRestockSource()) {
            throw new IllegalArgumentException("关系型 V2 仓储拒绝写入历史包袱字段 legacyRestockSource=true");
        }
        if (afterSalesCase.parcelRefundFact() != null) {
            throw new IllegalArgumentException("关系型 V2 仓储拒绝写入历史包袱字段 parcelRefundFact");
        }
        if (!afterSalesCase.reviewedParcels().isEmpty()) {
            throw new IllegalArgumentException("关系型 V2 仓储拒绝写入历史包袱字段 reviewedParcels");
        }
        validateRefundTargetKeys(afterSalesCase);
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
        String id = row.id();
        List<AfterSalesLineRow> lines = forUpdate
                ? mapper.selectLinesByCaseIdForUpdate(id)
                : mapper.selectLinesByCaseId(id);
        List<AfterSalesEvidenceRow> evidences = forUpdate
                ? mapper.selectEvidencesByCaseIdForUpdate(id)
                : mapper.selectEvidencesByCaseId(id);
        List<AfterSalesTimelineRow> timelines = forUpdate
                ? mapper.selectTimelineByCaseIdForUpdate(id)
                : mapper.selectTimelineByCaseId(id);
        return toDomain(row, lines, evidences, timelines);
    }

    private static List<AfterSalesCase> hydrateBatch(AfterSalesCaseMapper mapper, List<AfterSalesCaseRow> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        List<String> caseIds = rows.stream().map(AfterSalesCaseRow::id).toList();
        Map<String, List<AfterSalesLineRow>> linesByCase = groupLines(mapper.selectLinesByCaseIds(caseIds));
        Map<String, List<AfterSalesEvidenceRow>> evByCase = groupEvidences(mapper.selectEvidencesByCaseIds(caseIds));
        Map<String, List<AfterSalesTimelineRow>> tlByCase = groupTimelines(mapper.selectTimelineByCaseIds(caseIds));
        var result = new ArrayList<AfterSalesCase>(rows.size());
        for (AfterSalesCaseRow row : rows) {
            result.add(toDomain(
                    row,
                    linesByCase.getOrDefault(row.id(), List.of()),
                    evByCase.getOrDefault(row.id(), List.of()),
                    tlByCase.getOrDefault(row.id(), List.of())));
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

    private static Map<String, List<AfterSalesEvidenceRow>> groupEvidences(List<AfterSalesEvidenceRow> rows) {
        Map<String, List<AfterSalesEvidenceRow>> grouped = new LinkedHashMap<>();
        for (AfterSalesEvidenceRow row : rows) {
            grouped.computeIfAbsent(row.caseId(), ignored -> new ArrayList<>()).add(row);
        }
        return grouped;
    }

    private static Map<String, List<AfterSalesTimelineRow>> groupTimelines(List<AfterSalesTimelineRow> rows) {
        Map<String, List<AfterSalesTimelineRow>> grouped = new LinkedHashMap<>();
        for (AfterSalesTimelineRow row : rows) {
            grouped.computeIfAbsent(row.caseId(), ignored -> new ArrayList<>()).add(row);
        }
        return grouped;
    }

    private static void writeChildren(
            AfterSalesCaseMapper mapper, AfterSalesCase afterSalesCase, boolean clearExisting) {
        String caseId = afterSalesCase.id();
        if (clearExisting) {
            mapper.deleteLinesByCaseId(caseId);
            mapper.deleteEvidencesByCaseId(caseId);
            mapper.deleteTimelineByCaseId(caseId);
        }
        writeLines(mapper, afterSalesCase);
        writeEvidences(mapper, afterSalesCase);
        writeTimelines(mapper, afterSalesCase);
    }

    private static void writeLines(AfterSalesCaseMapper mapper, AfterSalesCase afterSalesCase) {
        RefundBudget.Allocation allocation = afterSalesCase.allocation();
        AfterSalesCase.RefundTarget target = afterSalesCase.refundTarget();
        for (String lineId : new TreeSet<>(allocation.quantities().keySet())) {
            int unshippedQty = target == null ? 0 : target.unshipped().getOrDefault(lineId, 0);
            int postReceiptQty = target == null ? 0 : target.postReceipt().getOrDefault(lineId, 0);
            int inTransitQty = target == null ? 0 : target.inTransit().getOrDefault(lineId, 0);
            String targetShipmentId = target == null ? "" : target.shipmentByLine().getOrDefault(lineId, "");
            int settledUnshippedQty = afterSalesCase.settledUnshippedByLine().getOrDefault(lineId, 0);
            mapper.insertLine(
                    afterSalesCase.id(),
                    lineId,
                    allocation.quantities().get(lineId),
                    allocation.cents().getOrDefault(lineId, 0L),
                    unshippedQty,
                    postReceiptQty,
                    inTransitQty,
                    targetShipmentId,
                    settledUnshippedQty);
        }
    }

    private static void writeEvidences(AfterSalesCaseMapper mapper, AfterSalesCase afterSalesCase) {
        List<String> evidenceIds = afterSalesCase.evidenceIds();
        for (int seq = 0; seq < evidenceIds.size(); seq++) {
            mapper.insertEvidence(afterSalesCase.id(), seq, evidenceIds.get(seq));
        }
    }

    private static void writeTimelines(AfterSalesCaseMapper mapper, AfterSalesCase afterSalesCase) {
        List<AfterSalesCase.TimelineEntry> entries = afterSalesCase.timeline();
        for (int seq = 0; seq < entries.size(); seq++) {
            AfterSalesCase.TimelineEntry entry = entries.get(seq);
            mapper.insertTimeline(
                    afterSalesCase.id(),
                    seq,
                    FulfillmentSqlErrors.toUtcDateTime(entry.occurredAt()),
                    entry.actorId(),
                    entry.actorRole(),
                    entry.action(),
                    entry.targetState(),
                    entry.note());
        }
    }

    private static AfterSalesCase toDomain(
            AfterSalesCaseRow row,
            List<AfterSalesLineRow> lineRows,
            List<AfterSalesEvidenceRow> evidenceRows,
            List<AfterSalesTimelineRow> timelineRows) {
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
        List<String> evidenceIds = evidenceRows.stream().map(AfterSalesEvidenceRow::evidenceId).toList();
        List<AfterSalesCase.TimelineEntry> timeline = timelineRows.stream()
                .map(MyBatisAfterSalesCaseRelationalRepository::toTimelineEntry)
                .toList();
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
                false,
                null,
                Map.of(),
                settledUnshipped);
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

    private static AfterSalesCase.TimelineEntry toTimelineEntry(AfterSalesTimelineRow row) {
        return new AfterSalesCase.TimelineEntry(
                FulfillmentSqlErrors.fromUtcDateTime(row.occurredAt()),
                row.actorId(),
                row.actorRole(),
                row.action(),
                row.targetState(),
                row.note());
    }
}
