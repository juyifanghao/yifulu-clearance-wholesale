package com.yifulu.market.cases.shared;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import java.util.List;
import java.util.Map;
import java.util.Set;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.types.OmitIfNull;
import java.time.Instant;
/** 用例命令。actorId/tenantId 不由请求体携带。金额全部为分，数量为整数销售单位。 */
public final class Commands {
    private Commands() {
    }
    public record MerchantReview(String merchantId, boolean approve, String reason, String payeeRef,
            SellerType sellerType) {
        public MerchantReview(String merchantId, boolean approve, String reason, String payeeRef,
                String rawSellerType) {
            this(merchantId, approve, reason, payeeRef, SellerType.fromNullable(rawSellerType));
        }
        public MerchantReview(String merchantId, boolean approve, String reason, String payeeRef) {
            this(merchantId, approve, reason, payeeRef, (SellerType) null);
        }
    }
    public record MerchantSellerTypeChange(String merchantId, SellerType sellerType, String reason) {
        public MerchantSellerTypeChange(String merchantId, String rawSellerType, String reason) {
            this(merchantId, SellerType.parse(rawSellerType), reason);
        }
    }
    public record CategorySave(String code, String name, String parentCode, Set<MarketScene> scenes, int sortOrder,
            boolean enabled) {}
    public record ClearanceCreate(String merchantId, String title, String category, String saleMode,
            List<ClearanceLot.AssetLine> assets,
            long priceCents, boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
            long deliveryFeeCents, Instant expiresAt,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents,
            @OmitIfNull String baseUnit, @OmitIfNull Integer unitsPerPackage,
            @OmitIfNull Boolean publishImmediately, @OmitIfNull List<String> allowedPickupPointIds) {
        public ClearanceCreate(String merchantId, String title, String category, String saleMode,
                List<ClearanceLot.AssetLine> assets,
                long priceCents, boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
                long deliveryFeeCents, Instant expiresAt,
                FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents,
                String baseUnit, Integer unitsPerPackage, Boolean publishImmediately) {
            this(merchantId, title, category, saleMode, assets, priceCents, negotiable, disclosure, deliveryMethods,
                    deliveryFeeCents, expiresAt, fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents,
                    baseUnit, unitsPerPackage, publishImmediately, null);
        }
        public ClearanceCreate(String merchantId, String title, String category, String saleMode,
                List<ClearanceLot.AssetLine> assets,
                long priceCents, boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
                long deliveryFeeCents, Instant expiresAt,
                FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents,
                String baseUnit, Integer unitsPerPackage) {
            this(merchantId, title, category, saleMode, assets, priceCents, negotiable, disclosure, deliveryMethods,
                    deliveryFeeCents, expiresAt, fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents,
                    baseUnit, unitsPerPackage, null, null);
        }
        public ClearanceCreate(String merchantId, String title, String category, String saleMode,
                List<ClearanceLot.AssetLine> assets,
                long priceCents, boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
                long deliveryFeeCents, Instant expiresAt,
                FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {
            this(merchantId, title, category, saleMode, assets, priceCents, negotiable, disclosure, deliveryMethods,
                    deliveryFeeCents, expiresAt, fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents,
                    null, null, null, null);
        }
        public ClearanceCreate(String merchantId, String title, String category, String saleMode,
                List<ClearanceLot.AssetLine> assets,
                long priceCents, boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
                long deliveryFeeCents, Instant expiresAt,
                String rawFulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {
            this(merchantId, title, category, saleMode, assets, priceCents, negotiable, disclosure, deliveryMethods,
                    deliveryFeeCents, expiresAt, FulfillmentMode.fromNullable(rawFulfillmentMode), supplierId,
                    supplierSkuCode, supplierCostCents, null, null, null, null);
        }
        public ClearanceCreate(String merchantId, String title, String category, String saleMode,
                List<ClearanceLot.AssetLine> assets,
                long priceCents, boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
                long deliveryFeeCents, Instant expiresAt) {
            this(merchantId, title, category, saleMode, assets, priceCents, negotiable, disclosure, deliveryMethods,
                    deliveryFeeCents, expiresAt, (FulfillmentMode) null, null, null, null, null, null, null, null);
        }
    }
    public record WholesaleCreate(String merchantId, String spuId, String skuCode, String title, String category,
            String unit,
            int minOrderQty, int purchaseStep, List<WholesaleOffer.Tier> tiers, String mixedGroupId,
            Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, String description, List<String> images,
            int stock,
            Map<String, String> specs,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents,
            @OmitIfNull String baseUnit, @OmitIfNull Integer unitsPerPackage,
            @OmitIfNull Long sampleUnitPriceCents, @OmitIfNull Integer maxSampleQty,
            @OmitIfNull Boolean publishImmediately) {
        public WholesaleCreate(String merchantId, String spuId, String skuCode, String title, String category,
                String unit,
                int minOrderQty, int purchaseStep, List<WholesaleOffer.Tier> tiers, String mixedGroupId,
                Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, String description, List<String> images,
                int stock,
                Map<String, String> specs,
                FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents,
                String baseUnit, Integer unitsPerPackage, Long sampleUnitPriceCents, Integer maxSampleQty) {
            this(merchantId, spuId, skuCode, title, category, unit, minOrderQty, purchaseStep, tiers, mixedGroupId,
                    deliveryMethods, deliveryFeeCents, description, images, stock, specs, fulfillmentMode, supplierId,
                    supplierSkuCode, supplierCostCents, baseUnit, unitsPerPackage, sampleUnitPriceCents, maxSampleQty,
                    null);
        }
        public WholesaleCreate(String merchantId, String spuId, String skuCode, String title, String category,
                String unit,
                int minOrderQty, int purchaseStep, List<WholesaleOffer.Tier> tiers, String mixedGroupId,
                Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, String description, List<String> images,
                int stock,
                Map<String, String> specs,
                FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {
            this(merchantId, spuId, skuCode, title, category, unit, minOrderQty, purchaseStep, tiers, mixedGroupId,
                    deliveryMethods, deliveryFeeCents, description, images, stock, specs, fulfillmentMode, supplierId,
                    supplierSkuCode, supplierCostCents, null, null, null, null, null);
        }
        public WholesaleCreate(String merchantId, String spuId, String skuCode, String title, String category,
                String unit,
                int minOrderQty, int purchaseStep, List<WholesaleOffer.Tier> tiers, String mixedGroupId,
                Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, String description, List<String> images,
                int stock,
                Map<String, String> specs, String rawFulfillmentMode, String supplierId, String supplierSkuCode,
                Long supplierCostCents) {
            this(merchantId, spuId, skuCode, title, category, unit, minOrderQty, purchaseStep, tiers, mixedGroupId,
                    deliveryMethods, deliveryFeeCents, description, images, stock, specs,
                    FulfillmentMode.fromNullable(rawFulfillmentMode), supplierId, supplierSkuCode, supplierCostCents,
                    null, null, null, null, null);
        }
        public WholesaleCreate(String merchantId, String spuId, String skuCode, String title, String category,
                String unit,
                int minOrderQty, int purchaseStep, List<WholesaleOffer.Tier> tiers, String mixedGroupId,
                Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, String description, List<String> images,
                int stock,
                Map<String, String> specs) {
            this(merchantId, spuId, skuCode, title, category, unit, minOrderQty, purchaseStep, tiers, mixedGroupId,
                    deliveryMethods, deliveryFeeCents, description, images, stock, specs, (FulfillmentMode) null, null,
                    null, null, null, null, null, null, null);
        }
        public WholesaleCreate(String merchantId, String spuId, String skuCode, String title, String category,
                String unit,
                int minOrderQty, int purchaseStep, List<WholesaleOffer.Tier> tiers, String mixedGroupId,
                Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, String description, List<String> images,
                int stock) {
            this(merchantId, spuId, skuCode, title, category, unit, minOrderQty, purchaseStep, tiers, mixedGroupId,
                    deliveryMethods, deliveryFeeCents, description, images, stock, Map.of(), (FulfillmentMode) null,
                    null, null, null, null, null, null, null, null);
        }
    }
    public record Reprice(String offerId, long expectedVersion, int minOrderQty, int purchaseStep,
            List<WholesaleOffer.Tier> tiers) {}
    public record Selection(String listingId, int quantity, String quotationId) {}
    public record Preview(List<Selection> selections, Delivery delivery, String pickupPointId, Boolean fromCart) {
        public Preview(List<Selection> selections, Delivery delivery, String pickupPointId) {
            this(selections, delivery, pickupPointId, false);
        }
        public Preview(List<Selection> selections, Delivery delivery) {
            this(selections, delivery, null, false);
        }
    }
    public record PlaceOrder(List<Selection> selections, Delivery delivery, String pickupPointId, Boolean fromCart,
            long expectedTotalCents, String expectedPreviewId, String purchasePurpose,
            Boolean disclosureAcknowledged, @OmitIfNull Boolean confirmDuplicate) {
        public PlaceOrder(List<Selection> selections, Delivery delivery, String pickupPointId, Boolean fromCart,
                long expectedTotalCents, String expectedPreviewId, String purchasePurpose,
                Boolean disclosureAcknowledged) {
            this(selections, delivery, pickupPointId, fromCart, expectedTotalCents, expectedPreviewId,
                    purchasePurpose, disclosureAcknowledged, null);
        }
        public PlaceOrder(List<Selection> selections, Delivery delivery, String pickupPointId, Boolean fromCart,
                long expectedTotalCents, String expectedPreviewId) {
            this(selections, delivery, pickupPointId, fromCart, expectedTotalCents, expectedPreviewId, null, null,
                    null);
        }
        public PlaceOrder(List<Selection> selections, Delivery delivery, String pickupPointId, Boolean fromCart,
                long expectedTotalCents) {
            this(selections, delivery, pickupPointId, fromCart, expectedTotalCents, null, null, null, null);
        }
        public PlaceOrder(List<Selection> selections, Delivery delivery, String pickupPointId,
                long expectedTotalCents) {
            this(selections, delivery, pickupPointId, false, expectedTotalCents, null, null, null, null);
        }
        public PlaceOrder(List<Selection> selections, Delivery delivery, long expectedTotalCents) {
            this(selections, delivery, null, false, expectedTotalCents, null, null, null, null);
        }
        public static PlaceOrder fromPreview(Preview preview,
                com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote quote) {
            return new PlaceOrder(preview.selections(), preview.delivery(), preview.pickupPointId(), preview.fromCart(),
                    quote.totalCents(), quote.id(), null, null, null);
        }
        public static PlaceOrder fromQuote(com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote quote) {
            List<Selection> quoteSelections = quote.lines().stream()
                    .map(line -> new Selection(line.listingId(), line.quantity(), line.quotationId()))
                    .toList();
            String pointId = quote.delivery().pickupPointId().isBlank() ? null : quote.delivery().pickupPointId();
            return new PlaceOrder(quoteSelections, quote.delivery(), pointId, quote.fromCart(), quote.totalCents(),
                    quote.id(), null, null, null);
        }
        public PlaceOrder withConfirmDuplicate(boolean confirm) {
            return new PlaceOrder(selections, delivery, pickupPointId, fromCart, expectedTotalCents,
                    expectedPreviewId, purchasePurpose, disclosureAcknowledged, confirm);
        }
    }
    /** 批次组成和销售模式不可在修订命令中变更。 */
    public record ClearanceRevise(String lotId, long expectedVersion, String title, long priceCents, boolean negotiable,
            com.yifulu.market.domain.catalog.model.valobj.Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
            long deliveryFeeCents, Instant expiresAt,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents,
            @OmitIfNull String baseUnit, @OmitIfNull Integer unitsPerPackage,
            @OmitIfNull List<String> allowedPickupPointIds) {
        public ClearanceRevise(String lotId, long expectedVersion, String title, long priceCents, boolean negotiable,
                com.yifulu.market.domain.catalog.model.valobj.Disclosure disclosure,
                Set<DeliveryMethod> deliveryMethods,
                long deliveryFeeCents, Instant expiresAt,
                FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents,
                String baseUnit, Integer unitsPerPackage) {
            this(lotId, expectedVersion, title, priceCents, negotiable, disclosure, deliveryMethods, deliveryFeeCents,
                    expiresAt, fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents, baseUnit,
                    unitsPerPackage, null);
        }
        public ClearanceRevise(String lotId, long expectedVersion, String title, long priceCents, boolean negotiable,
                com.yifulu.market.domain.catalog.model.valobj.Disclosure disclosure,
                Set<DeliveryMethod> deliveryMethods,
                long deliveryFeeCents, Instant expiresAt,
                FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {
            this(lotId, expectedVersion, title, priceCents, negotiable, disclosure, deliveryMethods, deliveryFeeCents,
                    expiresAt, fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents, null, null, null);
        }
        public ClearanceRevise(String lotId, long expectedVersion, String title, long priceCents, boolean negotiable,
                com.yifulu.market.domain.catalog.model.valobj.Disclosure disclosure,
                Set<DeliveryMethod> deliveryMethods,
                long deliveryFeeCents, Instant expiresAt,
                String rawFulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {
            this(lotId, expectedVersion, title, priceCents, negotiable, disclosure, deliveryMethods, deliveryFeeCents,
                    expiresAt, FulfillmentMode.fromNullable(rawFulfillmentMode), supplierId, supplierSkuCode,
                    supplierCostCents, null, null, null);
        }
        public ClearanceRevise(String lotId, long expectedVersion, String title, long priceCents, boolean negotiable,
                com.yifulu.market.domain.catalog.model.valobj.Disclosure disclosure,
                Set<DeliveryMethod> deliveryMethods,
                long deliveryFeeCents, Instant expiresAt) {
            this(lotId, expectedVersion, title, priceCents, negotiable, disclosure, deliveryMethods, deliveryFeeCents,
                    expiresAt, (FulfillmentMode) null, null, null, null, null, null, null);
        }
    }
    public record WholesaleRevise(String offerId, long expectedVersion, String title, String description,
            List<String> images,
            Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, Map<String, String> specs,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents,
            @OmitIfNull String baseUnit, @OmitIfNull Integer unitsPerPackage,
            @OmitIfNull Long sampleUnitPriceCents, @OmitIfNull Integer maxSampleQty) {
        public WholesaleRevise(String offerId, long expectedVersion, String title, String description,
                List<String> images,
                Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, Map<String, String> specs,
                FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {
            this(offerId, expectedVersion, title, description, images, deliveryMethods, deliveryFeeCents, specs,
                    fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents, null, null, null, null);
        }
        public WholesaleRevise(String offerId, long expectedVersion, String title, String description,
                List<String> images,
                Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, Map<String, String> specs,
                String rawFulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {
            this(offerId, expectedVersion, title, description, images, deliveryMethods, deliveryFeeCents, specs,
                    FulfillmentMode.fromNullable(rawFulfillmentMode), supplierId, supplierSkuCode, supplierCostCents,
                    null, null, null, null);
        }
        public WholesaleRevise(String offerId, long expectedVersion, String title, String description,
                List<String> images,
                Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, Map<String, String> specs) {
            this(offerId, expectedVersion, title, description, images, deliveryMethods, deliveryFeeCents, specs,
                    (FulfillmentMode) null, null, null, null, null, null, null, null);
        }
        public WholesaleRevise(String offerId, long expectedVersion, String title, String description,
                List<String> images,
                Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents) {
            this(offerId, expectedVersion, title, description, images, deliveryMethods, deliveryFeeCents, null,
                    (FulfillmentMode) null, null, null, null, null, null, null, null);
        }
    }
}
