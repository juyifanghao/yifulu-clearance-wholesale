package com.yifulu.market.cases.catalog;

import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.trade.model.valobj.FreightPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.OmitIfNull;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * 公共目录列表与详情的强类型只读视图族。
 *
 * <p>各具名 {@code public record} 变体按「清仓/批发 × 列表/详情 × 有无混批策略」严格声明组件，
 * 使条件缺省键（如列表中的 {@code pickupPoints}/{@code siblingSkus}、无混批批发品的 {@code mixedPolicy}、
 * 无双层包装商品的 {@code packagingSpecText}/{@code referenceBaseUnitPriceText}、无拿样商品的拿样键、
 * 跨场景专属键及 {@code AssetLine.id}）在 JSON 序列化与 {@code ResponseShape} 投影中保持物理缺席。
 */
public sealed interface CatalogItemView
        permits CatalogItemView.ClearanceView, CatalogItemView.WholesaleView {
    String AVAILABILITY_PAUSED = "PAUSED";

    String id();

    String scene();

    String merchantId();

    String merchantName();

    String sellerType();

    long listingVersion();

    int available();

    String availability();

    String title();

    String category();

    String unit();

    String baseUnit();

    int unitsPerPackage();

    String packagingSpecText();

    String referenceBaseUnitPriceText();

    boolean supportsSingleUnit();

    boolean supportsSampleBuy();

    default Long sampleUnitPriceCents() {
        return null;
    }

    default Integer maxSampleQty() {
        return null;
    }

    boolean supportsMixedBatch();

    boolean supportsInspection();

    long priceCents();

    long minPurchaseTotalCents();

    List<String> deliveryMethods();

    long deliveryFeeCents();

    default FreightPolicy freightPolicy() {
        return null;
    }

    String fulfillmentMode();

    long contentVersion();

    default List<CatalogQueryService.PickupPointView> pickupPoints() {
        return null;
    }

    CatalogItemView withPausedAvailability();

    record PublicAssetView(String name, int quantity, String unit, String assetRef, Long allocatedPriceCents) {
        public PublicAssetView(String name, int quantity, String unit) {
            this(name, quantity, unit, "", null);
        }
    }

    record SiblingSkuView(
            String listingId,
            String offerId,
            String skuCode,
            String title,
            Map<String, String> specs,
            String unit,
            String baseUnit,
            int unitsPerPackage,
            @OmitIfNull String packagingSpecText,
            @OmitIfNull String referenceBaseUnitPriceText,
            boolean supportsSingleUnit,
            boolean supportsSampleBuy,
            @OmitIfNull Long sampleUnitPriceCents,
            @OmitIfNull Integer maxSampleQty,
            boolean supportsMixedBatch,
            boolean supportsInspection,
            int minOrderQty,
            int purchaseStep,
            List<WholesaleOffer.Tier> tiers,
            long priceCents,
            long moqUnitPriceCents,
            long minPurchaseTotalCents,
            long lowestUnitPriceCents,
            boolean mixedMoqWaivable,
            String mixedGroupId,
            String fulfillmentMode,
            long deliveryFeeCents,
            int available,
            String availability) {}

    sealed interface ClearanceView extends CatalogItemView
            permits ClearanceSummaryView, ClearanceDetailView {
        String saleMode();

        boolean negotiable();

        Disclosure disclosure();

        List<PublicAssetView> assets();

        Instant expiresAt();

        ClearanceDetailView withPickupPoints(List<CatalogQueryService.PickupPointView> points);
    }

    sealed interface WholesaleView extends CatalogItemView
            permits WholesaleSummaryView, WholesaleMixedSummaryView, WholesaleDetailView, WholesaleMixedDetailView {
        String spuId();

        String skuCode();

        Map<String, String> specs();

        int minOrderQty();

        int purchaseStep();

        List<WholesaleOffer.Tier> tiers();

        long moqUnitPriceCents();

        long lowestUnitPriceCents();

        boolean mixedMoqWaivable();

        String mixedGroupId();

        default MixedBatchPolicy mixedPolicy() {
            return null;
        }

        String description();

        List<String> images();

        default List<SiblingSkuView> siblingSkus() {
            return null;
        }

        WholesaleView withDetailAttachments(
                List<CatalogQueryService.PickupPointView> points, List<SiblingSkuView> siblings);
    }

    record ClearanceSummaryView(
            String id,
            String scene,
            String merchantId,
            String merchantName,
            String sellerType,
            long listingVersion,
            int available,
            String availability,
            String title,
            String category,
            String saleMode,
            String unit,
            String baseUnit,
            int unitsPerPackage,
            @OmitIfNull String packagingSpecText,
            @OmitIfNull String referenceBaseUnitPriceText,
            boolean supportsSingleUnit,
            boolean supportsSampleBuy,
            boolean supportsMixedBatch,
            boolean supportsInspection,
            long priceCents,
            long minPurchaseTotalCents,
            boolean negotiable,
            Disclosure disclosure,
            List<PublicAssetView> assets,
            List<String> deliveryMethods,
            long deliveryFeeCents,
            @OmitIfNull FreightPolicy freightPolicy,
            String fulfillmentMode,
            long contentVersion,
            Instant expiresAt) implements ClearanceView {
        @Override
        public ClearanceSummaryView withPausedAvailability() {
            return new ClearanceSummaryView(
                    id, scene, merchantId, merchantName, sellerType, listingVersion, 0, AVAILABILITY_PAUSED,
                    title, category, saleMode, unit, baseUnit, unitsPerPackage, packagingSpecText,
                    referenceBaseUnitPriceText, supportsSingleUnit, supportsSampleBuy, supportsMixedBatch,
                    supportsInspection, priceCents, minPurchaseTotalCents, negotiable, disclosure, assets,
                    deliveryMethods, deliveryFeeCents, freightPolicy, fulfillmentMode, contentVersion, expiresAt);
        }

        @Override
        public ClearanceDetailView withPickupPoints(List<CatalogQueryService.PickupPointView> points) {
            return new ClearanceDetailView(
                    id, scene, merchantId, merchantName, sellerType, listingVersion, available, availability,
                    title, category, saleMode, unit, baseUnit, unitsPerPackage, packagingSpecText,
                    referenceBaseUnitPriceText, supportsSingleUnit, supportsSampleBuy, supportsMixedBatch,
                    supportsInspection, priceCents, minPurchaseTotalCents, negotiable, disclosure, assets,
                    deliveryMethods, deliveryFeeCents, freightPolicy, fulfillmentMode, contentVersion, expiresAt,
                    points);
        }
    }

    record ClearanceDetailView(
            String id,
            String scene,
            String merchantId,
            String merchantName,
            String sellerType,
            long listingVersion,
            int available,
            String availability,
            String title,
            String category,
            String saleMode,
            String unit,
            String baseUnit,
            int unitsPerPackage,
            @OmitIfNull String packagingSpecText,
            @OmitIfNull String referenceBaseUnitPriceText,
            boolean supportsSingleUnit,
            boolean supportsSampleBuy,
            boolean supportsMixedBatch,
            boolean supportsInspection,
            long priceCents,
            long minPurchaseTotalCents,
            boolean negotiable,
            Disclosure disclosure,
            List<PublicAssetView> assets,
            List<String> deliveryMethods,
            long deliveryFeeCents,
            @OmitIfNull FreightPolicy freightPolicy,
            String fulfillmentMode,
            long contentVersion,
            Instant expiresAt,
            List<CatalogQueryService.PickupPointView> pickupPoints) implements ClearanceView {
        @Override
        public ClearanceDetailView withPausedAvailability() {
            return new ClearanceDetailView(
                    id, scene, merchantId, merchantName, sellerType, listingVersion, 0, AVAILABILITY_PAUSED,
                    title, category, saleMode, unit, baseUnit, unitsPerPackage, packagingSpecText,
                    referenceBaseUnitPriceText, supportsSingleUnit, supportsSampleBuy, supportsMixedBatch,
                    supportsInspection, priceCents, minPurchaseTotalCents, negotiable, disclosure, assets,
                    deliveryMethods, deliveryFeeCents, freightPolicy, fulfillmentMode, contentVersion, expiresAt,
                    pickupPoints);
        }

        @Override
        public ClearanceDetailView withPickupPoints(List<CatalogQueryService.PickupPointView> points) {
            return new ClearanceDetailView(
                    id, scene, merchantId, merchantName, sellerType, listingVersion, available, availability,
                    title, category, saleMode, unit, baseUnit, unitsPerPackage, packagingSpecText,
                    referenceBaseUnitPriceText, supportsSingleUnit, supportsSampleBuy, supportsMixedBatch,
                    supportsInspection, priceCents, minPurchaseTotalCents, negotiable, disclosure, assets,
                    deliveryMethods, deliveryFeeCents, freightPolicy, fulfillmentMode, contentVersion, expiresAt,
                    points);
        }
    }

    record WholesaleSummaryView(
            String id,
            String scene,
            String merchantId,
            String merchantName,
            String sellerType,
            long listingVersion,
            int available,
            String availability,
            String title,
            String category,
            String spuId,
            String skuCode,
            Map<String, String> specs,
            String unit,
            String baseUnit,
            int unitsPerPackage,
            @OmitIfNull String packagingSpecText,
            @OmitIfNull String referenceBaseUnitPriceText,
            boolean supportsSingleUnit,
            boolean supportsSampleBuy,
            @OmitIfNull Long sampleUnitPriceCents,
            @OmitIfNull Integer maxSampleQty,
            boolean supportsMixedBatch,
            boolean supportsInspection,
            int minOrderQty,
            int purchaseStep,
            List<WholesaleOffer.Tier> tiers,
            long priceCents,
            long moqUnitPriceCents,
            long minPurchaseTotalCents,
            long lowestUnitPriceCents,
            boolean mixedMoqWaivable,
            String mixedGroupId,
            String description,
            List<String> images,
            List<String> deliveryMethods,
            long deliveryFeeCents,
            @OmitIfNull FreightPolicy freightPolicy,
            String fulfillmentMode,
            long contentVersion) implements WholesaleView {
        @Override
        public WholesaleSummaryView withPausedAvailability() {
            return new WholesaleSummaryView(
                    id, scene, merchantId, merchantName, sellerType, listingVersion, 0, AVAILABILITY_PAUSED,
                    title, category, spuId, skuCode, specs, unit, baseUnit, unitsPerPackage, packagingSpecText,
                    referenceBaseUnitPriceText, supportsSingleUnit, supportsSampleBuy, sampleUnitPriceCents,
                    maxSampleQty, supportsMixedBatch, supportsInspection, minOrderQty, purchaseStep, tiers, priceCents,
                    moqUnitPriceCents, minPurchaseTotalCents, lowestUnitPriceCents, mixedMoqWaivable,
                    mixedGroupId, description, images, deliveryMethods, deliveryFeeCents, freightPolicy,
                    fulfillmentMode, contentVersion);
        }

        WholesaleMixedSummaryView withMixedPolicy(MixedBatchPolicy mixedPolicy) {
            return new WholesaleMixedSummaryView(
                    id, scene, merchantId, merchantName, sellerType, listingVersion, available, availability,
                    title, category, spuId, skuCode, specs, unit, baseUnit, unitsPerPackage, packagingSpecText,
                    referenceBaseUnitPriceText, supportsSingleUnit, supportsSampleBuy, sampleUnitPriceCents,
                    maxSampleQty, supportsMixedBatch, supportsInspection, minOrderQty, purchaseStep, tiers, priceCents,
                    moqUnitPriceCents, minPurchaseTotalCents, lowestUnitPriceCents, mixedMoqWaivable,
                    mixedGroupId, mixedPolicy, description, images, deliveryMethods, deliveryFeeCents, freightPolicy,
                    fulfillmentMode, contentVersion);
        }

        @Override
        public WholesaleDetailView withDetailAttachments(
                List<CatalogQueryService.PickupPointView> points, List<SiblingSkuView> siblings) {
            return new WholesaleDetailView(
                    id, scene, merchantId, merchantName, sellerType, listingVersion, available, availability,
                    title, category, spuId, skuCode, specs, unit, baseUnit, unitsPerPackage, packagingSpecText,
                    referenceBaseUnitPriceText, supportsSingleUnit, supportsSampleBuy, sampleUnitPriceCents,
                    maxSampleQty, supportsMixedBatch, supportsInspection, minOrderQty, purchaseStep, tiers, priceCents,
                    moqUnitPriceCents, minPurchaseTotalCents, lowestUnitPriceCents, mixedMoqWaivable,
                    mixedGroupId, description, images, deliveryMethods, deliveryFeeCents, freightPolicy,
                    fulfillmentMode, contentVersion, points, siblings);
        }
    }

    record WholesaleMixedSummaryView(
            String id,
            String scene,
            String merchantId,
            String merchantName,
            String sellerType,
            long listingVersion,
            int available,
            String availability,
            String title,
            String category,
            String spuId,
            String skuCode,
            Map<String, String> specs,
            String unit,
            String baseUnit,
            int unitsPerPackage,
            @OmitIfNull String packagingSpecText,
            @OmitIfNull String referenceBaseUnitPriceText,
            boolean supportsSingleUnit,
            boolean supportsSampleBuy,
            @OmitIfNull Long sampleUnitPriceCents,
            @OmitIfNull Integer maxSampleQty,
            boolean supportsMixedBatch,
            boolean supportsInspection,
            int minOrderQty,
            int purchaseStep,
            List<WholesaleOffer.Tier> tiers,
            long priceCents,
            long moqUnitPriceCents,
            long minPurchaseTotalCents,
            long lowestUnitPriceCents,
            boolean mixedMoqWaivable,
            String mixedGroupId,
            MixedBatchPolicy mixedPolicy,
            String description,
            List<String> images,
            List<String> deliveryMethods,
            long deliveryFeeCents,
            @OmitIfNull FreightPolicy freightPolicy,
            String fulfillmentMode,
            long contentVersion) implements WholesaleView {
        @Override
        public WholesaleMixedSummaryView withPausedAvailability() {
            return new WholesaleMixedSummaryView(
                    id, scene, merchantId, merchantName, sellerType, listingVersion, 0, AVAILABILITY_PAUSED,
                    title, category, spuId, skuCode, specs, unit, baseUnit, unitsPerPackage, packagingSpecText,
                    referenceBaseUnitPriceText, supportsSingleUnit, supportsSampleBuy, sampleUnitPriceCents,
                    maxSampleQty, supportsMixedBatch, supportsInspection, minOrderQty, purchaseStep, tiers, priceCents,
                    moqUnitPriceCents, minPurchaseTotalCents, lowestUnitPriceCents, mixedMoqWaivable,
                    mixedGroupId, mixedPolicy, description, images, deliveryMethods, deliveryFeeCents, freightPolicy,
                    fulfillmentMode, contentVersion);
        }

        @Override
        public WholesaleMixedDetailView withDetailAttachments(
                List<CatalogQueryService.PickupPointView> points, List<SiblingSkuView> siblings) {
            return new WholesaleMixedDetailView(
                    id, scene, merchantId, merchantName, sellerType, listingVersion, available, availability,
                    title, category, spuId, skuCode, specs, unit, baseUnit, unitsPerPackage, packagingSpecText,
                    referenceBaseUnitPriceText, supportsSingleUnit, supportsSampleBuy, sampleUnitPriceCents,
                    maxSampleQty, supportsMixedBatch, supportsInspection, minOrderQty, purchaseStep, tiers, priceCents,
                    moqUnitPriceCents, minPurchaseTotalCents, lowestUnitPriceCents, mixedMoqWaivable,
                    mixedGroupId, mixedPolicy, description, images, deliveryMethods, deliveryFeeCents, freightPolicy,
                    fulfillmentMode, contentVersion, points, siblings);
        }
    }

    record WholesaleDetailView(
            String id,
            String scene,
            String merchantId,
            String merchantName,
            String sellerType,
            long listingVersion,
            int available,
            String availability,
            String title,
            String category,
            String spuId,
            String skuCode,
            Map<String, String> specs,
            String unit,
            String baseUnit,
            int unitsPerPackage,
            @OmitIfNull String packagingSpecText,
            @OmitIfNull String referenceBaseUnitPriceText,
            boolean supportsSingleUnit,
            boolean supportsSampleBuy,
            @OmitIfNull Long sampleUnitPriceCents,
            @OmitIfNull Integer maxSampleQty,
            boolean supportsMixedBatch,
            boolean supportsInspection,
            int minOrderQty,
            int purchaseStep,
            List<WholesaleOffer.Tier> tiers,
            long priceCents,
            long moqUnitPriceCents,
            long minPurchaseTotalCents,
            long lowestUnitPriceCents,
            boolean mixedMoqWaivable,
            String mixedGroupId,
            String description,
            List<String> images,
            List<String> deliveryMethods,
            long deliveryFeeCents,
            @OmitIfNull FreightPolicy freightPolicy,
            String fulfillmentMode,
            long contentVersion,
            List<CatalogQueryService.PickupPointView> pickupPoints,
            List<SiblingSkuView> siblingSkus) implements WholesaleView {
        @Override
        public WholesaleDetailView withPausedAvailability() {
            return new WholesaleDetailView(
                    id, scene, merchantId, merchantName, sellerType, listingVersion, 0, AVAILABILITY_PAUSED,
                    title, category, spuId, skuCode, specs, unit, baseUnit, unitsPerPackage, packagingSpecText,
                    referenceBaseUnitPriceText, supportsSingleUnit, supportsSampleBuy, sampleUnitPriceCents,
                    maxSampleQty, supportsMixedBatch, supportsInspection, minOrderQty, purchaseStep, tiers, priceCents,
                    moqUnitPriceCents, minPurchaseTotalCents, lowestUnitPriceCents, mixedMoqWaivable,
                    mixedGroupId, description, images, deliveryMethods, deliveryFeeCents, freightPolicy,
                    fulfillmentMode, contentVersion, pickupPoints, siblingSkus);
        }

        @Override
        public WholesaleDetailView withDetailAttachments(
                List<CatalogQueryService.PickupPointView> points, List<SiblingSkuView> siblings) {
            return new WholesaleDetailView(
                    id, scene, merchantId, merchantName, sellerType, listingVersion, available, availability,
                    title, category, spuId, skuCode, specs, unit, baseUnit, unitsPerPackage, packagingSpecText,
                    referenceBaseUnitPriceText, supportsSingleUnit, supportsSampleBuy, sampleUnitPriceCents,
                    maxSampleQty, supportsMixedBatch, supportsInspection, minOrderQty, purchaseStep, tiers, priceCents,
                    moqUnitPriceCents, minPurchaseTotalCents, lowestUnitPriceCents, mixedMoqWaivable,
                    mixedGroupId, description, images, deliveryMethods, deliveryFeeCents, freightPolicy,
                    fulfillmentMode, contentVersion, points, siblings);
        }
    }

    record WholesaleMixedDetailView(
            String id,
            String scene,
            String merchantId,
            String merchantName,
            String sellerType,
            long listingVersion,
            int available,
            String availability,
            String title,
            String category,
            String spuId,
            String skuCode,
            Map<String, String> specs,
            String unit,
            String baseUnit,
            int unitsPerPackage,
            @OmitIfNull String packagingSpecText,
            @OmitIfNull String referenceBaseUnitPriceText,
            boolean supportsSingleUnit,
            boolean supportsSampleBuy,
            @OmitIfNull Long sampleUnitPriceCents,
            @OmitIfNull Integer maxSampleQty,
            boolean supportsMixedBatch,
            boolean supportsInspection,
            int minOrderQty,
            int purchaseStep,
            List<WholesaleOffer.Tier> tiers,
            long priceCents,
            long moqUnitPriceCents,
            long minPurchaseTotalCents,
            long lowestUnitPriceCents,
            boolean mixedMoqWaivable,
            String mixedGroupId,
            MixedBatchPolicy mixedPolicy,
            String description,
            List<String> images,
            List<String> deliveryMethods,
            long deliveryFeeCents,
            @OmitIfNull FreightPolicy freightPolicy,
            String fulfillmentMode,
            long contentVersion,
            List<CatalogQueryService.PickupPointView> pickupPoints,
            List<SiblingSkuView> siblingSkus) implements WholesaleView {
        @Override
        public WholesaleMixedDetailView withPausedAvailability() {
            return new WholesaleMixedDetailView(
                    id, scene, merchantId, merchantName, sellerType, listingVersion, 0, AVAILABILITY_PAUSED,
                    title, category, spuId, skuCode, specs, unit, baseUnit, unitsPerPackage, packagingSpecText,
                    referenceBaseUnitPriceText, supportsSingleUnit, supportsSampleBuy, sampleUnitPriceCents,
                    maxSampleQty, supportsMixedBatch, supportsInspection, minOrderQty, purchaseStep, tiers, priceCents,
                    moqUnitPriceCents, minPurchaseTotalCents, lowestUnitPriceCents, mixedMoqWaivable,
                    mixedGroupId, mixedPolicy, description, images, deliveryMethods, deliveryFeeCents, freightPolicy,
                    fulfillmentMode, contentVersion, pickupPoints, siblingSkus);
        }

        @Override
        public WholesaleMixedDetailView withDetailAttachments(
                List<CatalogQueryService.PickupPointView> points, List<SiblingSkuView> siblings) {
            return new WholesaleMixedDetailView(
                    id, scene, merchantId, merchantName, sellerType, listingVersion, available, availability,
                    title, category, spuId, skuCode, specs, unit, baseUnit, unitsPerPackage, packagingSpecText,
                    referenceBaseUnitPriceText, supportsSingleUnit, supportsSampleBuy, sampleUnitPriceCents,
                    maxSampleQty, supportsMixedBatch, supportsInspection, minOrderQty, purchaseStep, tiers, priceCents,
                    moqUnitPriceCents, minPurchaseTotalCents, lowestUnitPriceCents, mixedMoqWaivable,
                    mixedGroupId, mixedPolicy, description, images, deliveryMethods, deliveryFeeCents, freightPolicy,
                    fulfillmentMode, contentVersion, points, siblings);
        }
    }
}
