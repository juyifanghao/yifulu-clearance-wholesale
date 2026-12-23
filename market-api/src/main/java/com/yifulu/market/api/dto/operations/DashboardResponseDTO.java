package com.yifulu.market.api.dto.operations;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.Map;

/** 平台与商家经营看板强类型响应（对应 {@code GET /api/dashboard}）。 */
public record DashboardResponseDTO(
        String scope,
        String merchantId,
        String window,
        Instant windowStart,
        Instant generatedAt,
        MetricDefinitionsDTO metricDefinitions,
        Map<String, DailyPaidSummaryDTO> paidByDay,
        Map<String, Long> ordersByState,
        Long ordersCreated,
        Long paidOrders,
        Long paidGmvCents,
        Long refundedCents,
        Long netPaidCents,
        Long confirmedPaymentCents,
        Long pendingPayments,
        Long pendingInvoices,
        Long pendingRedFlushVerifications,
        Long pendingPaymentOrders,
        Long pendingMerchantReviews,
        Long activeMerchants,
        Long suspendedMerchants,
        Long pendingListingReviews,
        Long pendingClearanceReviews,
        Long pendingWholesaleReviews,
        Long publishedClearanceListings,
        Long publishedWholesaleListings,
        Map<String, Long> publishedByCategory,
        Long suspendedListings,
        Long pendingBankVouchers,
        Long closingOrders,
        Long paymentExceptions,
        Long disputedAfterSales,
        Long pendingRefunds,
        Long reconciliationMismatches,
        Long publishedListings,
        Long pendingListings,
        Long lowStockItems,
        Long pendingShipments,
        Long pendingQuotes,
        Long pendingAppointments,
        Long pendingAfterSales,
        Long pendingPay,
        Long pendingReceive,
        Long pendingPickup,
        Long invoiceCount) implements HttpData {
    public record DailyPaidSummaryDTO(long paidOrders, long paidGmvCents) implements HttpData {}

    public record MetricDefinitionsDTO(
            String ordersCreated,
            String paidOrders,
            String paidGmvCents,
            String refundedCents,
            String netPaidCents,
            String confirmedPaymentCents) implements HttpData {}
}
