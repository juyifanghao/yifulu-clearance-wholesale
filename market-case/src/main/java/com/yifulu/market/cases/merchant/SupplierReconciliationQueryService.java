package com.yifulu.market.cases.merchant;

import com.yifulu.market.cases.fulfillment.SupplierDispatchView;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 按供应商汇总代发订单明细与参考结算成本，支撑第一阶段线下对账（CSV/JSON 导出）。 */
@Service
public class SupplierReconciliationQueryService {
    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;

    public SupplierReconciliationQueryService(CaseSupport support) {
        this(support, support);
    }

    @Autowired
    public SupplierReconciliationQueryService(ActorAuthorization authorization, ReadOnlyCaseRuntime runtime) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    private static final int QUERY_PAGE_SIZE = 500;
    private static final String UNKNOWN_STATE = "UNKNOWN";
    private static final Set<String> MERCHANT_REPORT_PERMISSIONS = Set.of(
            PermissionCatalog.MERCHANT_ORDER_READ, PermissionCatalog.MERCHANT_ORDER_SHIP);

    private static final List<String> CSV_HEADERS = List.of(
            "dispatchId", "merchantId", "supplierId", "supplierName", "orderId", "scene",
            "lineId", "title", "supplierSkuCode", "orderedQty", "shippedQty", "receivedQty",
            "refundedQty", "netShippedQty", "netReceivedQty",
            "unitCostCents", "shippedCostCents", "receivedCostCents",
            "dispatchState", "orderState", "paymentState",
            "trackingSummary", "createdAt", "pendingAttributionQty", "pendingUnshippedQty", "shippableQty");

    public record ReconciliationRow(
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

    public record ReconciliationSummary(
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
            int refundedOrderCount) {}

    public record ReconciliationReport(
            String merchantId,
            String supplierId,
            Instant generatedAt,
            ReconciliationSummary summary,
            List<ReconciliationRow> rows) {}

    @Transactional(readOnly = true)
    public ReconciliationReport report(Actor actor, String merchantId, String supplierId, Instant from, Instant to) {
        return buildReport(actor, merchantId, supplierId, from, to);
    }

    /** CSV 拼装置于只读事务外执行，避免导出大报文期间长时间占用数据库连接与事务快照。 */
    public String reportCsv(Actor actor, String merchantId, String supplierId, Instant from, Instant to) {
        return formatTypedRows(buildReport(actor, merchantId, supplierId, from, to).rows());
    }

    private record ReportFilter(String merchantId, String supplierId, Instant from, Instant to) {
        boolean matchesCreatedAt(Instant createdAt) {
            if (from != null && createdAt.isBefore(from)) {
                return false;
            }
            if (to != null && !createdAt.isBefore(to)) {
                return false;
            }
            return true;
        }

        String displayMerchantId() {
            return merchantId == null ? "" : merchantId;
        }

        String displaySupplierId() {
            return supplierId == null ? "" : supplierId;
        }
    }

    private record DispatchContext(
            String supplierName,
            String orderState,
            String paymentState,
            Map<String, Integer> orderReceivedQty,
            Map<String, Integer> paidRefundQty,
            Map<String, Integer> inTransitRefundQty,
            Map<String, Long> orderLineCostCents,
            SupplierDispatchView dispatchView,
            String trackingSummary) {}

    private ReconciliationReport buildReport(
            Actor actor, String merchantId, String supplierId, Instant from, Instant to) {
        return runtime.readOnly(tx -> {
            ReportFilter filter = authorizeAndResolveFilter(tx, actor, merchantId, supplierId, from, to);
            List<FulfillmentDispatch> matchedDispatches = loadMatchedDispatches(tx, filter);
            List<ReconciliationRow> rows;
            if (matchedDispatches.isEmpty()) {
                rows = List.of();
            } else {
                Set<String> supplierIds = matchedDispatches.stream()
                        .map(FulfillmentDispatch::supplierId)
                        .collect(Collectors.toSet());
                Set<String> orderIds = matchedDispatches.stream()
                        .map(FulfillmentDispatch::orderId)
                        .collect(Collectors.toSet());
                Map<String, String> supplierNames = loadSupplierNamesByIds(tx, supplierIds);
                Map<String, TradeOrder> ordersById = tx.findAll(TradeOrder.class, orderIds);
                Map<String, List<Shipment>> dropshipShipmentsByOrder = loadDropshipShipmentsByOrder(
                        tx, filter.merchantId(), orderIds);
                rows = buildRows(matchedDispatches, supplierNames, ordersById, dropshipShipmentsByOrder);
            }
            ReconciliationSummary summary = summarizeRows(rows);
            return new ReconciliationReport(
                    filter.displayMerchantId(),
                    filter.displaySupplierId(),
                    runtime.now(),
                    summary,
                    List.copyOf(rows));
        });
    }

    private ReportFilter authorizeAndResolveFilter(
            ReadRepository tx, Actor actor, String merchantId, String supplierId, Instant from, Instant to) {
        authorization.user(tx, actor);
        String resolvedMerchant = blank(merchantId);
        String resolvedSupplier = blank(supplierId);
        if (resolvedSupplier != null) {
            resolvedSupplier = Checks.text(resolvedSupplier, "SUPPLIER_ID", 80);
        }
        if (resolvedMerchant != null) {
            resolvedMerchant = Checks.text(resolvedMerchant, "MERCHANT", 80);
            boolean merchantOrPlatform = authorization.hasMerchantAny(
                    tx, actor, resolvedMerchant, MERCHANT_REPORT_PERMISSIONS)
                    || authorization.hasPlatformPermission(tx, actor, PermissionCatalog.PLATFORM_RECONCILIATION_READ);
            if (!merchantOrPlatform) {
                Set<String> activeSuppliers = authorization.activeSupplierIds(tx, actor);
                if (resolvedSupplier != null && activeSuppliers.contains(resolvedSupplier)) {
                    var supplier = tx.find(Supplier.class, resolvedSupplier)
                            .orElseThrow(() -> new BusinessException(CommonErrorCode.FORBIDDEN));
                    BusinessException.require(supplier.merchantId().equals(resolvedMerchant),
                            CommonErrorCode.FORBIDDEN);
                } else {
                    authorization.platform(tx, actor, PermissionCatalog.PLATFORM_RECONCILIATION_READ);
                }
            }
        } else if (!authorization.hasPlatformPermission(tx, actor, PermissionCatalog.PLATFORM_RECONCILIATION_READ)) {
            Set<String> activeSuppliers = authorization.activeSupplierIds(tx, actor);
            if (!activeSuppliers.isEmpty()) {
                if (resolvedSupplier == null) {
                    BusinessException.require(activeSuppliers.size() == 1, CommonErrorCode.FORBIDDEN);
                    resolvedSupplier = activeSuppliers.iterator().next();
                } else {
                    BusinessException.require(activeSuppliers.contains(resolvedSupplier), CommonErrorCode.FORBIDDEN);
                }
                Supplier supplier = tx.get(Supplier.class, resolvedSupplier);
                resolvedMerchant = supplier.merchantId();
            } else {
                authorization.platform(tx, actor, PermissionCatalog.PLATFORM_RECONCILIATION_READ);
            }
        }
        if (from != null && to != null) {
            BusinessException.require(!to.isBefore(from), CommonErrorCode.INVALID_TIME_RANGE);
        }
        return new ReportFilter(resolvedMerchant, resolvedSupplier, from, to);
    }

    private static Map<String, String> loadSupplierNamesByIds(ReadRepository tx, Set<String> supplierIds) {
        var supplierNames = new HashMap<String, String>(supplierIds.size());
        tx.findAll(Supplier.class, supplierIds)
                .forEach((id, supplier) -> supplierNames.put(id, supplier.name()));
        return supplierNames;
    }

    private static Map<String, List<Shipment>> loadDropshipShipmentsByOrder(
            ReadRepository tx, String merchantId, Set<String> orderIds) {
        var shipmentsByOrder = new HashMap<String, List<Shipment>>();
        var pushed = tx.findDropshipByOrderIds(Shipment.class, merchantId, orderIds);
        if (pushed.isPresent()) {
            for (Shipment shipment : pushed.get()) {
                if (shipment.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                    shipmentsByOrder.computeIfAbsent(shipment.orderId(), orderId -> new ArrayList<>()).add(shipment);
                }
            }
            return shipmentsByOrder;
        }
        String cursor = null;
        do {
            List<Shipment> page = tx.query(
                    Shipment.class, new Repository.Query(null, merchantId, null, cursor, QUERY_PAGE_SIZE));
            for (Shipment shipment : page) {
                if (shipment.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                        && orderIds.contains(shipment.orderId())) {
                    shipmentsByOrder.computeIfAbsent(shipment.orderId(), orderId -> new ArrayList<>()).add(shipment);
                }
            }
            cursor = page.size() == QUERY_PAGE_SIZE ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return shipmentsByOrder;
    }

    private static List<FulfillmentDispatch> loadMatchedDispatches(ReadRepository tx, ReportFilter filter) {
        var pushed = tx.findDispatchesInWindow(filter.merchantId(), filter.supplierId(), filter.from(), filter.to());
        if (pushed.isPresent()) {
            return pushed.get();
        }
        var matched = new ArrayList<FulfillmentDispatch>();
        String cursor = null;
        do {
            List<FulfillmentDispatch> page = tx.query(
                    FulfillmentDispatch.class,
                    new Repository.Query(filter.supplierId(), filter.merchantId(), null, cursor, QUERY_PAGE_SIZE));
            for (FulfillmentDispatch dispatch : page) {
                if (filter.matchesCreatedAt(dispatch.createdAt())) {
                    matched.add(dispatch);
                }
            }
            cursor = page.size() == QUERY_PAGE_SIZE ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return matched;
    }

    private static List<ReconciliationRow> buildRows(
            List<FulfillmentDispatch> matchedDispatches,
            Map<String, String> supplierNames,
            Map<String, TradeOrder> ordersById,
            Map<String, List<Shipment>> dropshipShipmentsByOrder) {
        var rows = new ArrayList<ReconciliationRow>();
        for (FulfillmentDispatch dispatch : matchedDispatches) {
            DispatchContext context = loadDispatchContext(
                    dispatch, ordersById.get(dispatch.orderId()), supplierNames, dropshipShipmentsByOrder);
            for (FulfillmentDispatch.DispatchLine line : dispatch.lines()) {
                rows.add(buildLineRow(dispatch, line, context));
            }
        }
        return rows;
    }

    private static DispatchContext loadDispatchContext(
            FulfillmentDispatch dispatch,
            TradeOrder order,
            Map<String, String> supplierNames,
            Map<String, List<Shipment>> dropshipShipmentsByOrder) {
        String orderState = order == null ? UNKNOWN_STATE : order.state();
        String paymentState = order == null ? UNKNOWN_STATE : order.paymentState();
        Map<String, Integer> orderReceivedQty = order == null ? Map.of() : order.received();
        Map<String, Integer> paidRefundQty = order == null ? Map.of() : order.refundBudget().paidQty();
        Map<String, Integer> inTransitRefundQty = order == null
                ? Map.of()
                : order.refundBudget().inTransitRefundedQty();
        SupplierDispatchView dispatchView = SupplierDispatchView.of(dispatch, order);
        String supplierName = supplierNames.getOrDefault(dispatch.supplierId(), "");
        String trackingSummary = buildTrackingSummary(
                dropshipShipmentsByOrder.getOrDefault(dispatch.orderId(), List.of()), dispatch.supplierId());
        return new DispatchContext(
                supplierName,
                orderState,
                paymentState,
                orderReceivedQty,
                paidRefundQty,
                inTransitRefundQty,
                indexOrderLineCosts(order),
                dispatchView,
                trackingSummary);
    }

    private static Map<String, Long> indexOrderLineCosts(TradeOrder order) {
        if (order == null) {
            return Map.of();
        }
        var lineCosts = new HashMap<String, Long>(order.lines().size());
        for (OrderLine orderLine : order.lines()) {
            if (orderLine.supplierCostCents() != null) {
                lineCosts.putIfAbsent(orderLine.lineId(), orderLine.supplierCostCents());
            }
        }
        return lineCosts;
    }

    private static String buildTrackingSummary(List<Shipment> orderShipments, String supplierId) {
        return orderShipments.stream()
                .filter(shipment -> shipment.supplierId().equals(supplierId))
                .map(shipment -> shipment.carrier() + ":" + shipment.trackingNo() + "(" + shipment.trackingSource()
                        + ")")
                .collect(Collectors.joining("; "));
    }

    private static ReconciliationRow buildLineRow(
            FulfillmentDispatch dispatch, FulfillmentDispatch.DispatchLine line, DispatchContext context) {
        String lineId = line.lineId();
        int orderedQty = line.quantity();
        int shippedQty = dispatch.shipped().getOrDefault(lineId, 0);
        int receivedQty = Math.min(orderedQty, context.orderReceivedQty().getOrDefault(lineId, 0));
        int refundedQty = context.paidRefundQty().getOrDefault(lineId, 0);
        int unshippedRefundedQty = context.dispatchView().dispatch().refunded().getOrDefault(lineId, 0);
        int inTransitRefundedQty = context.inTransitRefundQty().getOrDefault(lineId, 0);
        int pendingAttributionQty = context.dispatchView().pendingAttributionQty().getOrDefault(lineId, 0);
        int pendingUnshippedQty = context.dispatchView().pendingUnshippedQty().getOrDefault(lineId, 0);
        int shippableQty = context.dispatchView().shippableQty().getOrDefault(lineId, 0);
        int postReceiptRefundedQty = Math.min(
                receivedQty,
                Math.max(0, refundedQty - unshippedRefundedQty - inTransitRefundedQty - pendingAttributionQty));
        int shippedDeductionQty = Math.min(shippedQty, inTransitRefundedQty + postReceiptRefundedQty);
        int netShippedQty = Math.max(0, shippedQty - shippedDeductionQty);
        int netReceivedQty = Math.max(0, receivedQty - postReceiptRefundedQty);

        Long unitCostCents = resolveUnitCostCents(context.orderLineCostCents(), line);
        Long shippedCostCents = unitCostCents == null ? null : Math.multiplyExact(unitCostCents, netShippedQty);
        Long receivedCostCents = unitCostCents == null ? null : Math.multiplyExact(unitCostCents, netReceivedQty);

        return new ReconciliationRow(
                dispatch.id(),
                dispatch.merchantId(),
                dispatch.supplierId(),
                context.supplierName(),
                dispatch.orderId(),
                dispatch.scene(),
                lineId,
                line.title(),
                line.supplierSkuCode(),
                orderedQty,
                shippedQty,
                receivedQty,
                refundedQty,
                pendingAttributionQty,
                pendingUnshippedQty,
                shippableQty,
                netShippedQty,
                netReceivedQty,
                unitCostCents,
                shippedCostCents,
                receivedCostCents,
                dispatch.state(),
                context.orderState(),
                context.paymentState(),
                context.trackingSummary(),
                dispatch.createdAt());
    }

    private static Long resolveUnitCostCents(
            Map<String, Long> orderLineCostCents, FulfillmentDispatch.DispatchLine line) {
        Long orderSnapshotCostCents = orderLineCostCents.get(line.lineId());
        return orderSnapshotCostCents != null ? orderSnapshotCostCents : line.supplierCostCents();
    }

    private static ReconciliationSummary summarizeRows(List<ReconciliationRow> rows) {
        long totalOrderedQty = 0;
        long totalShippedQty = 0;
        long totalReceivedQty = 0;
        long totalRefundedQty = 0;
        long totalPendingAttributionQty = 0;
        long totalPendingUnshippedQty = 0;
        long totalShippableQty = 0;
        long totalNetShippedQty = 0;
        long totalNetReceivedQty = 0;
        long totalShippedCostCents = 0;
        long totalReceivedCostCents = 0;
        boolean costsComplete = true;
        var refundedOrders = new HashSet<String>();

        for (ReconciliationRow row : rows) {
            if (row.refundedQty() > 0) {
                refundedOrders.add(row.orderId());
            }
            if (row.unitCostCents() == null) {
                costsComplete = false;
            } else {
                totalShippedCostCents = Math.addExact(totalShippedCostCents, row.shippedCostCents());
                totalReceivedCostCents = Math.addExact(totalReceivedCostCents, row.receivedCostCents());
            }
            totalOrderedQty += row.orderedQty();
            totalShippedQty += row.shippedQty();
            totalReceivedQty += row.receivedQty();
            totalRefundedQty += row.refundedQty();
            totalPendingAttributionQty += row.pendingAttributionQty();
            totalPendingUnshippedQty += row.pendingUnshippedQty();
            totalShippableQty += row.shippableQty();
            totalNetShippedQty += row.netShippedQty();
            totalNetReceivedQty += row.netReceivedQty();
        }

        return new ReconciliationSummary(
                rows.size(),
                totalOrderedQty,
                totalShippedQty,
                totalReceivedQty,
                totalRefundedQty,
                totalPendingAttributionQty,
                totalPendingUnshippedQty,
                totalShippableQty,
                totalNetShippedQty,
                totalNetReceivedQty,
                costsComplete ? totalShippedCostCents : null,
                costsComplete ? totalReceivedCostCents : null,
                refundedOrders.size());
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

    public String toCsv(ReconciliationReport report) {
        return formatTypedRows(report == null || report.rows() == null ? List.of() : report.rows());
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
