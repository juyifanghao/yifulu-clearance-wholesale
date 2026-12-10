package com.yifulu.market.api.dto.fulfillment;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.List;

/** 供应商代发对账汇总与明细报表响应（对应 {@code GET /api/reports/supplier-reconciliation}）。 */
public record SupplierReconciliationReportResponseDTO(
        String merchantId,
        String supplierId,
        Instant generatedAt,
        ReportSummaryDTO summary,
        List<ReportRowDTO> rows) implements HttpData {
    public record ReportSummaryDTO(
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
            int refundedOrderCount) implements HttpData {}

    public record ReportRowDTO(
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
            Instant createdAt) implements HttpData {}
}
