package com.yifulu.market.api.dto;

import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.CodedEnum;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** HTTP inputs for commands with domain-specific values. */
public final class CommandRequests {
    private CommandRequests() {
    }

    public record MerchantReviewRequestDTO(String merchantId, boolean approve, String reason, String payeeRef,
            SellerType sellerType) {}

    public record MerchantSellerTypeChangeRequestDTO(String merchantId, SellerType sellerType, String reason) {}

    public record CategorySaveRequestDTO(String code, String name, String parentCode, Set<MarketScene> scenes,
            int sortOrder, boolean enabled) {}

    public record ClearanceCreateRequestDTO(String merchantId, String title, String category, String saleMode,
            List<AssetLine> assets,
            long priceCents, boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
            long deliveryFeeCents, Instant expiresAt, FulfillmentMode fulfillmentMode, String supplierId,
            String supplierSkuCode, Long supplierCostCents) {}

    public record ClearanceReviseRequestDTO(String lotId, long expectedVersion, String title, long priceCents,
            boolean negotiable,
            Disclosure disclosure, Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, Instant expiresAt,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {}

    public record WholesaleCreateRequestDTO(String merchantId, String spuId, String skuCode, String title,
            String category,
            String unit, int minOrderQty, int purchaseStep, List<Tier> tiers, String mixedGroupId,
            Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, String description, List<String> images,
            int stock, Map<String, String> specs, FulfillmentMode fulfillmentMode, String supplierId,
            String supplierSkuCode, Long supplierCostCents) {}

    public record WholesaleReviseRequestDTO(String offerId, long expectedVersion, String title, String description,
            List<String> images,
            Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, Map<String, String> specs,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {}

    public record RepriceRequestDTO(String offerId, long expectedVersion, int minOrderQty, int purchaseStep,
            List<Tier> tiers) {}

    public record PreviewRequestDTO(List<Selection> selections, Delivery delivery, String pickupPointId,
            Boolean fromCart) {}

    public record PlaceOrderRequestDTO(List<Selection> selections, Delivery delivery, String pickupPointId,
            Boolean fromCart, long expectedTotalCents) {}

    public record AssetLine(String assetRef, String name, int quantity, String unit) {}

    public record Disclosure(String condition, String defects, Integer manufactureYear, String publicLocation,
            List<String> images,
            String handoverTerms, String afterSalesTerms, String policyVersion, String ownershipDeclaration) {}

    public record Tier(int threshold, long unitPriceCents) {}

    public record Selection(String listingId, int quantity, String quotationId) {}

    public record Delivery(DeliveryMethod method, String receiver, String phone, String address, String pickupPointId,
            String pickupPointName, String pickupPointPhone, String pickupPointHours) {}

    public enum SellerType implements CodedEnum {
        SELF_OPERATED, FACTORY, MERCHANT;

        @Override
        public ErrorCode invalidError() {
            return CommonErrorCode.INVALID_SELLER_TYPE;
        }
    }

    public enum DeliveryMethod implements CodedEnum {
        SHIP, PICKUP;

        @Override
        public ErrorCode invalidError() {
            return CommonErrorCode.INVALID_DELIVERY;
        }
    }

    public enum MarketScene implements CodedEnum {
        CLEARANCE, WHOLESALE;

        @Override
        public ErrorCode invalidError() {
            return CommonErrorCode.INVALID_SCENE;
        }
    }

    public enum FulfillmentMode implements CodedEnum {
        COMPANY_WAREHOUSE, SUPPLIER_DROPSHIP;

        @Override
        public ErrorCode invalidError() {
            return CommonErrorCode.INVALID_FULFILLMENT_MODE;
        }
    }
}
