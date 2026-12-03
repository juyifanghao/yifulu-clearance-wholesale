package com.yifulu.market.cases;

import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/** 按供应商汇总代发订单明细与参考结算成本，支撑第一阶段线下对账（CSV/JSON 导出）。 */
public final class SupplierReconciliationQueryService {
    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;

    public SupplierReconciliationQueryService(CaseSupport support) {
        this(support, support);
    }

    public SupplierReconciliationQueryService(ActorAuthorization authorization, ReadOnlyCaseRuntime runtime) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    private static final List<String> CSV_HEADERS = List.of(
            "dispatchId", "merchantId", "supplierId", "supplierName", "orderId", "scene",
            "lineId", "title", "supplierSkuCode", "orderedQty", "shippedQty", "receivedQty",
            "refundedQty", "netShippedQty", "netReceivedQty",
            "unitCostCents", "shippedCostCents", "receivedCostCents",
            "dispatchState", "orderState", "paymentState",
            "trackingSummary", "createdAt", "pendingAttributionQty", "pendingUnshippedQty", "shippableQty");

    private record ReconciliationRow(
            String dispatchId,
            String merchantId,
            String supplierId,
            String supplierName,
            String orderId,
            String scene,
            String lineId,
            String title,
            String supplierSkuCode,
            int orderedQty,
            int shippedQty,
            int receivedQty,
            int refundedQty,
            int pendingAttributionQty,
            int pendingUnshippedQty,
            int shippableQty,
            int netShippedQty,
            int netReceivedQty,
            Long unitCostCents,
            Long shippedCostCents,
            Long receivedCostCents,
            String dispatchState,
            String orderState,
            String paymentState,
            String trackingSummary,
            Instant createdAt) {
        Map<String, Object> toMap() {
            var row = new LinkedHashMap<String, Object>(32);
            row.put("dispatchId", dispatchId);
            row.put("merchantId", merchantId);
            row.put("supplierId", supplierId);
            row.put("supplierName", supplierName);
            row.put("orderId", orderId);
            row.put("scene", scene);
            row.put("lineId", lineId);
            row.put("title", title);
            row.put("supplierSkuCode", supplierSkuCode);
            row.put("orderedQty", orderedQty);
            row.put("shippedQty", shippedQty);
            row.put("receivedQty", receivedQty);
            row.put("refundedQty", refundedQty);
            row.put("pendingAttributionQty", pendingAttributionQty);
            row.put("pendingUnshippedQty", pendingUnshippedQty);
            row.put("shippableQty", shippableQty);
            row.put("netShippedQty", netShippedQty);
            row.put("netReceivedQty", netReceivedQty);
            row.put("unitCostCents", unitCostCents);
            row.put("shippedCostCents", shippedCostCents);
            row.put("receivedCostCents", receivedCostCents);
            row.put("dispatchState", dispatchState);
            row.put("orderState", orderState);
            row.put("paymentState", paymentState);
            row.put("trackingSummary", trackingSummary);
            row.put("createdAt", createdAt);
            return row;
        }

        List<Object> csvCells() {
            return Arrays.asList(
                    dispatchId, merchantId, supplierId, supplierName, orderId, scene,
                    lineId, title, supplierSkuCode, orderedQty, shippedQty, receivedQty,
                    refundedQty, netShippedQty, netReceivedQty,
                    unitCostCents, shippedCostCents, receivedCostCents,
                    dispatchState, orderState, paymentState,
                    trackingSummary, createdAt, pendingAttributionQty, pendingUnshippedQty, shippableQty);
        }
    }

    private record ReconciliationSummary(
            int rowCount,
            long orderedQty,
            long shippedQty,
            long receivedQty,
            long refundedQty,
            long pendingAttributionQty,
            long pendingUnshippedQty,
            long shippableQty,
            long netShippedQty,
            long netReceivedQty,
            Long estimatedShippedCostCents,
            Long estimatedReceivedCostCents,
            int refundedOrderCount) {
        Map<String, Object> toMap() {
            var summary = new LinkedHashMap<String, Object>(16);
            summary.put("rowCount", rowCount);
            summary.put("orderedQty", orderedQty);
            summary.put("shippedQty", shippedQty);
            summary.put("receivedQty", receivedQty);
            summary.put("refundedQty", refundedQty);
            summary.put("pendingAttributionQty", pendingAttributionQty);
            summary.put("pendingUnshippedQty", pendingUnshippedQty);
            summary.put("shippableQty", shippableQty);
            summary.put("netShippedQty", netShippedQty);
            summary.put("netReceivedQty", netReceivedQty);
            summary.put("estimatedShippedCostCents", estimatedShippedCostCents);
            summary.put("estimatedReceivedCostCents", estimatedReceivedCostCents);
            summary.put("refundedOrderCount", refundedOrderCount);
            return summary;
        }
    }

    private record ReconciliationReport(
            String merchantId,
            String supplierId,
            Instant generatedAt,
            ReconciliationSummary summary,
            List<ReconciliationRow> rows) {
        Map<String, Object> toMap() {
            var mappedRows = new ArrayList<Map<String, Object>>(rows.size());
            for (var row : rows) {
                mappedRows.add(row.toMap());
            }
            var out = new LinkedHashMap<String, Object>(8);
            out.put("merchantId", merchantId);
            out.put("supplierId", supplierId);
            out.put("generatedAt", generatedAt);
            out.put("summary", summary.toMap());
            out.put("rows", mappedRows);
            return out;
        }
    }

    public Map<String, Object> report(Actor actor, String merchantId, String supplierId, Instant from, Instant to) {
        return buildReport(actor, merchantId, supplierId, from, to).toMap();
    }

    public String reportCsv(Actor actor, String merchantId, String supplierId, Instant from, Instant to) {
        return formatTypedRows(buildReport(actor, merchantId, supplierId, from, to).rows());
    }

    private ReconciliationReport buildReport(
            Actor actor, String merchantId, String supplierId, Instant from, Instant to) {
        return runtime.readOnly(tx -> {
            authorization.user(tx, actor);
            String resolvedMerchant = blank(merchantId);
            String resolvedSupplier = blank(supplierId);
            if (resolvedMerchant != null) {
                resolvedMerchant = Checks.text(resolvedMerchant, "MERCHANT", 80);
                if (!authorization.hasMerchantAny(tx, actor, resolvedMerchant,
                        Set.of(PermissionCatalog.MERCHANT_ORDER_READ, PermissionCatalog.MERCHANT_ORDER_SHIP))) {
                    authorization.platform(tx, actor, PermissionCatalog.PLATFORM_RECONCILIATION_READ);
                }
            } else {
                authorization.platform(tx, actor, PermissionCatalog.PLATFORM_RECONCILIATION_READ);
            }
            if (resolvedSupplier != null) {
                resolvedSupplier = Checks.text(resolvedSupplier, "SUPPLIER_ID", 80);
            }

            if (from != null && to != null) {
                BusinessException.require(!to.isBefore(from), CommonErrorCode.INVALID_TIME_RANGE);
            }

            var supplierNames = new HashMap<String, String>();
            String sCursor = null;
            do {
                var page = tx.query(Supplier.class, new Repository.Query(null, resolvedMerchant, null, sCursor, 100));
                for (var sup : page)
                    supplierNames.put(sup.id(), sup.name());
                sCursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
            } while (sCursor != null);

            var shipmentsByOrder = new HashMap<String, List<Shipment>>();
            String shCursor = null;
            do {
                var page = tx.query(Shipment.class, new Repository.Query(null, resolvedMerchant, null, shCursor, 100));
                for (var sh : page) {
                    if (sh.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                        shipmentsByOrder.computeIfAbsent(sh.orderId(), k -> new ArrayList<>()).add(sh);
                    }
                }
                shCursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
            } while (shCursor != null);

            var rows = new ArrayList<ReconciliationRow>();
            long totalOrderedQty = 0, totalShippedQty = 0, totalReceivedQty = 0, totalRefundedQty = 0;
            long totalNetShippedQty = 0, totalNetReceivedQty = 0;
            long totalShippedCostCents = 0, totalReceivedCostCents = 0;
            long totalPending = 0, totalFrozenUnshipped = 0, totalShippable = 0;
            boolean costsComplete = true;
            var refundedOrders = new HashSet<String>();

            String dCursor = null;
            do {
                var page = tx.query(FulfillmentDispatch.class,
                        new Repository.Query(resolvedSupplier, resolvedMerchant, null, dCursor, 100));
                for (var supplierDispatch : page) {
                    if (from != null && supplierDispatch.createdAt().isBefore(from))
                        continue;
                    if (to != null && !supplierDispatch.createdAt().isBefore(to))
                        continue;
                    var orderOpt = tx.find(TradeOrder.class, supplierDispatch.orderId());
                    String orderState = orderOpt.map(TradeOrder::state).orElse("UNKNOWN");
                    String paymentState = orderOpt.map(TradeOrder::paymentState).orElse("UNKNOWN");
                    Map<String, Integer> orderReceived = orderOpt.map(TradeOrder::received).orElse(Map.of());
                    Map<String, Integer> paidRefundQty = orderOpt.map(tradeOrder -> tradeOrder.refundBudget().paidQty())
                            .orElse(Map.of());
                    var view = SupplierDispatchView.of(supplierDispatch, orderOpt.orElse(null));
                    Map<String, Integer> inTransitRefundQty = orderOpt
                            .map(tradeOrder -> tradeOrder.refundBudget().inTransitRefundedQty())
                            .orElse(Map.of());

                    var matchingShipments = shipmentsByOrder.getOrDefault(supplierDispatch.orderId(), List.of())
                            .stream()
                            .filter(sh -> sh.supplierId().equals(supplierDispatch.supplierId()))
                            .toList();
                    String trackingSummary = matchingShipments.stream()
                            .map(sh -> sh.carrier() + ":" + sh.trackingNo() + "(" + sh.trackingSource() + ")")
                            .collect(java.util.stream.Collectors.joining("; "));

                    for (var line : supplierDispatch.lines()) {
                        int ordered = line.quantity();
                        int shipped = supplierDispatch.shipped().getOrDefault(line.lineId(), 0);
                        int received = Math.min(ordered, orderReceived.getOrDefault(line.lineId(), 0));
                        int refundedQty = paidRefundQty.getOrDefault(line.lineId(), 0);
                        if (refundedQty > 0)
                            refundedOrders.add(supplierDispatch.orderId());
                        int unshippedRefunded = view.dispatch().refunded().getOrDefault(line.lineId(), 0);
                        int inTransitRefunded = inTransitRefundQty.getOrDefault(line.lineId(), 0);
                        int pending = view.pendingAttributionQty().getOrDefault(line.lineId(), 0);
                        int frozen = view.pendingUnshippedQty().getOrDefault(line.lineId(), 0);
                        int safe = view.shippableQty().getOrDefault(line.lineId(), 0);
                        int postReceiptRefunded = Math.min(received,
                                Math.max(0, refundedQty - unshippedRefunded - inTransitRefunded - pending));
                        int shippedDeduct = Math.min(shipped, inTransitRefunded + postReceiptRefunded);
                        int netShipped = Math.max(0, shipped - shippedDeduct);
                        int netReceived = Math.max(0, received - postReceiptRefunded);
                        Long snappedLineCost = orderOpt
                                .flatMap(tradeOrder -> tradeOrder.lines().stream()
                                        .filter(ol -> ol.lineId().equals(line.lineId()))
                                        .findFirst())
                                .map(com.yifulu.market.domain.trade.model.entity.OrderLine::supplierCostCents)
                                .orElse(null);
                        Long resolvedCostCents = snappedLineCost != null ? snappedLineCost : line.supplierCostCents();
                        Long shippedCost = null;
                        Long receivedCost = null;
                        if (resolvedCostCents == null) {
                            costsComplete = false;
                        } else {
                            shippedCost = Math.multiplyExact(resolvedCostCents, netShipped);
                            receivedCost = Math.multiplyExact(resolvedCostCents, netReceived);
                            totalShippedCostCents = Math.addExact(totalShippedCostCents, shippedCost);
                            totalReceivedCostCents = Math.addExact(totalReceivedCostCents, receivedCost);
                        }

                        totalPending += pending;
                        totalFrozenUnshipped += frozen;
                        totalShippable += safe;
                        totalOrderedQty += ordered;
                        totalShippedQty += shipped;
                        totalReceivedQty += received;
                        totalRefundedQty += refundedQty;
                        totalNetShippedQty += netShipped;
                        totalNetReceivedQty += netReceived;

                        rows.add(new ReconciliationRow(
                                supplierDispatch.id(),
                                supplierDispatch.merchantId(),
                                supplierDispatch.supplierId(),
                                supplierNames.getOrDefault(supplierDispatch.supplierId(), ""),
                                supplierDispatch.orderId(),
                                supplierDispatch.scene(),
                                line.lineId(),
                                line.title(),
                                line.supplierSkuCode(),
                                ordered,
                                shipped,
                                received,
                                refundedQty,
                                pending,
                                frozen,
                                safe,
                                netShipped,
                                netReceived,
                                resolvedCostCents,
                                shippedCost,
                                receivedCost,
                                supplierDispatch.state(),
                                orderState,
                                paymentState,
                                trackingSummary,
                                supplierDispatch.createdAt()));
                    }
                }
                dCursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
            } while (dCursor != null);

            var summary = new ReconciliationSummary(
                    rows.size(),
                    totalOrderedQty,
                    totalShippedQty,
                    totalReceivedQty,
                    totalRefundedQty,
                    totalPending,
                    totalFrozenUnshipped,
                    totalShippable,
                    totalNetShippedQty,
                    totalNetReceivedQty,
                    costsComplete ? totalShippedCostCents : null,
                    costsComplete ? totalReceivedCostCents : null,
                    refundedOrders.size());
            return new ReconciliationReport(
                    resolvedMerchant == null ? "" : resolvedMerchant,
                    resolvedSupplier == null ? "" : resolvedSupplier,
                    runtime.now(),
                    summary,
                    List.copyOf(rows));
        });
    }

    private static String formatTypedRows(List<ReconciliationRow> rows) {
        var sb = new StringBuilder("\uFEFF");
        sb.append(String.join(",", CSV_HEADERS)).append("\r\n");
        for (var row : rows) {
            List<Object> cells = row.csvCells();
            for (int i = 0; i < cells.size(); i++) {
                if (i > 0)
                    sb.append(',');
                sb.append(csvCell(cells.get(i)));
            }
            sb.append("\r\n");
        }
        return sb.toString();
    }

    public String toCsv(Map<String, Object> report) {
        var sb = new StringBuilder("\uFEFF");
        sb.append(String.join(",", CSV_HEADERS)).append("\r\n");
        if (report != null && report.get("rows") instanceof List<?> rawRows) {
            for (Object item : rawRows) {
                if (!(item instanceof Map<?, ?> rowMap)) {
                    continue;
                }
                for (int i = 0; i < CSV_HEADERS.size(); i++) {
                    if (i > 0)
                        sb.append(',');
                    sb.append(csvCell(rowMap.get(CSV_HEADERS.get(i))));
                }
                sb.append("\r\n");
            }
        }
        return sb.toString();
    }

    public static String csvCell(Object val) {
        if (val == null)
            return "";
        String cellText = val.toString();
        if (!cellText.isEmpty()) {
            String trimmed = cellText.stripLeading();
            boolean dangerousFirst = "=+-@\t\r\n".indexOf(cellText.charAt(0)) >= 0;
            boolean dangerousTrimmed = !trimmed.isEmpty() && "=+-@\t\r\n".indexOf(trimmed.charAt(0)) >= 0;
            if (dangerousFirst || dangerousTrimmed)
                cellText = "'" + cellText;
        }
        if (cellText.contains(",") || cellText.contains("\"") || cellText.contains("\n") || cellText.contains("\r")
                || cellText.contains("\t")) {
            return "\"" + cellText.replace("\"", "\"\"") + "\"";
        }
        return cellText;
    }

    private static String blank(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }
}
