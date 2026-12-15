package com.yifulu.market.api.dto.merchant;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.List;
import java.util.Set;

/** 公开商家店铺信息响应（对应 {@code GET /api/shops/{merchantId}}）。 */
public record ShopResponseDTO(
        String merchantId,
        String sellerType,
        String legalName,
        String shopName,
        String logoRef,
        String intro,
        String servicePhone,
        String pickupAddress,
        Set<String> categories,
        List<PickupPointDTO> pickupPoints,
        MerchantTaxPolicyDTO taxPolicy,
        String readinessState,
        List<String> readinessMissingItems) implements HttpData {
    public ShopResponseDTO(
            String merchantId,
            String sellerType,
            String legalName,
            String shopName,
            String logoRef,
            String intro,
            String servicePhone,
            String pickupAddress,
            Set<String> categories,
            List<PickupPointDTO> pickupPoints) {
        this(
                merchantId,
                sellerType,
                legalName,
                shopName,
                logoRef,
                intro,
                servicePhone,
                pickupAddress,
                categories,
                pickupPoints,
                new MerchantTaxPolicyDTO(
                        "SELF_OPERATED".equals(sellerType) ? Set.of("NORMAL", "SPECIAL") : Set.of(),
                        true,
                        true,
                        7),
                "READY_FOR_TRADE",
                List.of());
    }

    public record PickupPointDTO(
            String id,
            String merchantId,
            String name,
            String address,
            String contactPhone,
            String businessHours,
            boolean supportsHeavyClearance) implements HttpData {
        public PickupPointDTO(
                String id,
                String merchantId,
                String name,
                String address,
                String contactPhone,
                String businessHours) {
            this(id, merchantId, name, address, contactPhone, businessHours, true);
        }
    }
}
