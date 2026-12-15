package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.merchant.MerchantTaxPolicyDTO;
import java.time.Instant;
import java.util.List;
import java.util.Map;

public record FinanceOrderResponseDTO(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String scene,
        List<FinanceOrderLineResponseDTO> lines,
        long goodsCents,
        long freightCents,
        long totalCents,
        DeliveryResponseDTO delivery,
        String payeeRef,
        String state,
        String paymentState,
        Map<String, Integer> shipped,
        Map<String, Integer> received,
        RefundBudgetResponseDTO refundBudget,
        Instant createdAt,
        Instant expiresAt,
        String sellerType,
        String freightMode,
        String freightSettlement,
        String freightNote,
        String purchasePurpose,
        String disclosureAckDigest,
        Instant disclosureAckAt,
        MerchantTaxPolicyDTO taxPolicySnapshot) implements ClosedOrderResponseDTO {
    public FinanceOrderResponseDTO(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String scene,
            List<FinanceOrderLineResponseDTO> lines,
            long goodsCents,
            long freightCents,
            long totalCents,
            DeliveryResponseDTO delivery,
            String payeeRef,
            String state,
            String paymentState,
            Map<String, Integer> shipped,
            Map<String, Integer> received,
            RefundBudgetResponseDTO refundBudget,
            Instant createdAt,
            Instant expiresAt,
            String sellerType,
            String freightMode,
            String freightSettlement,
            String freightNote,
            String purchasePurpose,
            String disclosureAckDigest,
            Instant disclosureAckAt) {
        this(id, version, ownerId, merchantId, scene, lines, goodsCents, freightCents, totalCents, delivery, payeeRef,
                state, paymentState, shipped, received, refundBudget, createdAt, expiresAt, sellerType,
                freightMode, freightSettlement, freightNote, purchasePurpose, disclosureAckDigest, disclosureAckAt,
                null);
    }

    public FinanceOrderResponseDTO(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String scene,
            List<FinanceOrderLineResponseDTO> lines,
            long goodsCents,
            long freightCents,
            long totalCents,
            DeliveryResponseDTO delivery,
            String payeeRef,
            String state,
            String paymentState,
            Map<String, Integer> shipped,
            Map<String, Integer> received,
            RefundBudgetResponseDTO refundBudget,
            Instant createdAt,
            Instant expiresAt,
            String sellerType) {
        this(id, version, ownerId, merchantId, scene, lines, goodsCents, freightCents, totalCents, delivery, payeeRef,
                state, paymentState, shipped, received, refundBudget, createdAt, expiresAt, sellerType,
                "FIXED", "PREPAID_ONLINE", "", "ENTERPRISE_PROCUREMENT", "", null, null);
    }
}
