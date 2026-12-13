package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.common.HttpData;
import com.yifulu.market.api.dto.merchant.MerchantTaxPolicyDTO;
import java.time.Instant;
import java.util.List;

/**
 * 标准化企业采购单据权威响应（对应 {@code GET /api/orders/{orderId}/document}，可用于渲染/打印《采购订单确认单》）。
 */
public record OrderProcurementDocumentResponseDTO(
        String documentNo,
        String antiCounterfeitSha256,
        String orderId,
        String scene,
        String orderState,
        String paymentState,
        String buyerId,
        String merchantId,
        String sellerLegalName,
        String shopName,
        String sellerType,
        String payeeRefSummary,
        MerchantTaxPolicyDTO taxPromise,
        String taxPromiseSummary,
        List<ProcurementLineDTO> lines,
        long goodsCents,
        long freightCents,
        long totalCents,
        long refundedCents,
        long netPaidCents,
        String deliveryMethod,
        String fulfillmentModesSummary,
        Instant orderCreatedAt,
        Instant generatedAt) implements HttpData {
    public record ProcurementLineDTO(
            String lineId,
            String listingId,
            String title,
            String specAndDisclosureSummary,
            int quantity,
            long unitPriceCents,
            String priceBasis,
            long lineSubtotalCents,
            String fulfillmentMode) implements HttpData {}
}
