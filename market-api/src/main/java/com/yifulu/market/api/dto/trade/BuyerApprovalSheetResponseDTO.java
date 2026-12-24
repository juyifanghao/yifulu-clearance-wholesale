package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.List;

/** 买家未锁库《采购预算报批单》试算导出响应（纯整数分值与税率，零浮点，严格守恒）。 */
public record BuyerApprovalSheetResponseDTO(
        String sheetNo,
        String supplierLegalName,
        String buyerOrgName,
        Instant generatedAt,
        String deliveryMethod,
        List<LineDTO> lines,
        long goodsCents,
        long discountCents,
        long freightCents,
        long payableCents,
        long tierSavedCents,
        int taxRatePercent,
        long exTaxCents,
        long taxCents,
        String mixedBatchNote,
        String copySummaryText) implements HttpData {

    public record LineDTO(
            String listingId,
            String title,
            String skuCode,
            String unit,
            int quantity,
            long unitPriceCents,
            long baseUnitPriceCents,
            long lineGoodsCents,
            long lineSavedCents) implements HttpData {}
}
