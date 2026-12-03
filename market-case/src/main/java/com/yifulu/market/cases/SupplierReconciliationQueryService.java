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
import java.util.*;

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

    public Map<String, Object> report(Actor actor, String merchantId, String supplierId, Instant from, Instant to) {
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

            var rows = new ArrayList<Map<String, Object>>();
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

                        var row = new LinkedHashMap<String, Object>();
                        row.put("dispatchId", supplierDispatch.id());
                        row.put("merchantId", supplierDispatch.merchantId());
                        row.put("supplierId", supplierDispatch.supplierId());
                        row.put("supplierName", supplierNames.getOrDefault(supplierDispatch.supplierId(), ""));
                        row.put("orderId", supplierDispatch.orderId());
                        row.put("scene", supplierDispatch.scene());
                        row.put("lineId", line.lineId());
                        row.put("title", line.title());
                        row.put("supplierSkuCode", line.supplierSkuCode());
                        row.put("orderedQty", ordered);
                        row.put("shippedQty", shipped);
                        row.put("receivedQty", received);
                        row.put("refundedQty", refundedQty);
                        row.put("pendingAttributionQty", pending);
                        row.put("pendingUnshippedQty", frozen);
                        row.put("shippableQty", safe);
                        row.put("netShippedQty", netShipped);
                        row.put("netReceivedQty", netReceived);
                        row.put("unitCostCents", resolvedCostCents);
                        row.put("shippedCostCents", shippedCost);
                        row.put("receivedCostCents", receivedCost);
                        row.put("dispatchState", supplierDispatch.state());
                        row.put("orderState", orderState);
                        row.put("paymentState", paymentState);
                        row.put("trackingSummary", trackingSummary);
                        row.put("createdAt", supplierDispatch.createdAt());
                        rows.add(row);
                    }
                }
                dCursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
            } while (dCursor != null);

            var summary = new LinkedHashMap<String, Object>();
            summary.put("rowCount", rows.size());
            summary.put("orderedQty", totalOrderedQty);
            summary.put("shippedQty", totalShippedQty);
            summary.put("receivedQty", totalReceivedQty);
            summary.put("refundedQty", totalRefundedQty);
            summary.put("pendingAttributionQty", totalPending);
            summary.put("pendingUnshippedQty", totalFrozenUnshipped);
            summary.put("shippableQty", totalShippable);
            summary.put("netShippedQty", totalNetShippedQty);
            summary.put("netReceivedQty", totalNetReceivedQty);
            summary.put("estimatedShippedCostCents", costsComplete ? totalShippedCostCents : null);
            summary.put("estimatedReceivedCostCents", costsComplete ? totalReceivedCostCents : null);
            summary.put("refundedOrderCount", refundedOrders.size());

            var out = new LinkedHashMap<String, Object>();
            out.put("merchantId", resolvedMerchant == null ? "" : resolvedMerchant);
            out.put("supplierId", resolvedSupplier == null ? "" : resolvedSupplier);
            out.put("generatedAt", runtime.now());
            out.put("summary", summary);
            out.put("rows", rows);
            return out;
        });
    }

    @SuppressWarnings("unchecked")
    public String toCsv(Map<String, Object> report) {
        var sb = new StringBuilder("\uFEFF");
        var headers = List.of("dispatchId", "merchantId", "supplierId", "supplierName", "orderId", "scene",
                "lineId", "title", "supplierSkuCode", "orderedQty", "shippedQty", "receivedQty",
                "refundedQty", "netShippedQty", "netReceivedQty",
                "unitCostCents", "shippedCostCents", "receivedCostCents",
                "dispatchState", "orderState", "paymentState",
                "trackingSummary", "createdAt", "pendingAttributionQty", "pendingUnshippedQty", "shippableQty");
        sb.append(String.join(",", headers)).append("\r\n");
        var rows = (List<Map<String, Object>>) report.getOrDefault("rows", List.of());
        for (var row : rows) {
            for (int i = 0; i < headers.size(); i++) {
                if (i > 0)
                    sb.append(',');
                sb.append(csvCell(row.get(headers.get(i))));
            }
            sb.append("\r\n");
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
