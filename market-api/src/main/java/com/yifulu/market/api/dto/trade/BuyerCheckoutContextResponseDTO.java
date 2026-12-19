package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.common.HttpData;
import com.yifulu.market.api.dto.merchant.MerchantTaxPolicyDTO;
import java.util.List;

/** 结算前置只读聚合上下文响应 DTO（单次只读事务返回商品摘要、瑕疵披露、配送/重货自提网点与云端地址簿）。 */
public record BuyerCheckoutContextResponseDTO(
        List<LineSummaryDTO> lines,
        String merchantId,
        String shopName,
        String legalName,
        String servicePhone,
        String pickupAddress,
        String sellerType,
        MerchantTaxPolicyDTO taxPolicy,
        String scene,
        boolean requiresDisclosureAck,
        boolean allowShip,
        boolean allowPickup,
        boolean deliveryConflict,
        String defaultMethod,
        List<PickupPointOptionDTO> availablePickupPoints,
        String blockedReason,
        String pickupUnavailableReason,
        List<BuyerAddressResponseDTO> savedAddresses) implements HttpData {

    public record LineSummaryDTO(
            String listingId,
            String scene,
            String title,
            String firstImage,
            int quantity,
            String unit,
            long unitPriceCents,
            long lineGoodsCents,
            String availability,
            boolean available,
            String disclosureSummary) implements HttpData {}

    public record PickupPointOptionDTO(
            String id,
            String merchantId,
            String name,
            String address,
            String contactPhone,
            String businessHours,
            boolean supportsHeavyClearance) implements HttpData {}
}
