package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.catalog.AssetLineResponseDTO;
import com.yifulu.market.api.dto.catalog.CategoryResponseDTO;
import com.yifulu.market.api.dto.catalog.ClearanceLotResponseDTO;
import com.yifulu.market.api.dto.catalog.DisclosureResponseDTO;
import com.yifulu.market.api.dto.catalog.FlawHotspotDTO;
import com.yifulu.market.api.dto.catalog.ListingResponseDTO;
import com.yifulu.market.api.dto.catalog.MixedBatchPolicyResponseDTO;
import com.yifulu.market.api.dto.catalog.TierResponseDTO;
import com.yifulu.market.api.dto.catalog.WholesaleOfferResponseDTO;
import com.yifulu.market.api.dto.inventory.InventoryItemResponseDTO;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot.AssetLine;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.FlawHotspot;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer.Tier;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

/** 类目、清仓批次、上架、库存与批发供货响应映射。 */
final class CatalogResponseMapper {
    private CatalogResponseMapper() {
    }

    static CategoryResponseDTO from(Category value) {
        if (value == null)
            return null;
        return new CategoryResponseDTO(
                value.id(),
                value.version(),
                value.code(),
                value.name(),
                value.parentCode(),
                value.scenes() == null
                        ? Set.of()
                        : value.scenes().stream().map(Enum::name).collect(Collectors.toUnmodifiableSet()),
                value.sortOrder(),
                value.enabled());
    }

    static ClearanceLotResponseDTO from(ClearanceLot value) {
        if (value == null)
            return null;
        return new ClearanceLotResponseDTO(
                value.id(),
                value.version(),
                value.merchantId(),
                value.title(),
                value.category(),
                value.saleMode(),
                value.assets() == null
                        ? List.of()
                        : value.assets().stream().map(CatalogResponseMapper::from).toList(),
                value.unitOrLotPriceCents(),
                value.negotiable(),
                from(value.disclosure()),
                value.deliveryMethods() == null
                        ? Set.of()
                        : value.deliveryMethods().stream().map(Enum::name).collect(Collectors.toUnmodifiableSet()),
                value.deliveryFeeCents(),
                value.expiresAt(),
                value.fulfillmentMode() == null ? null : value.fulfillmentMode().name(),
                value.supplierId(),
                value.supplierSkuCode(),
                value.supplierCostCents(),
                value.state(),
                value.reviewReason(),
                value.publishedAt(),
                value.stockId(),
                value.packagingRule().baseUnit(),
                value.packagingRule().unitsPerPackage(),
                value.allowedPickupPointIds());
    }

    static AssetLineResponseDTO from(AssetLine value) {
        if (value == null)
            return null;
        return new AssetLineResponseDTO(
                value.assetRef(),
                value.name(),
                value.quantity(),
                value.unit(),
                value.allocatedPriceCents());
    }

    static DisclosureResponseDTO from(Disclosure value) {
        if (value == null)
            return null;
        List<FlawHotspotDTO> hotspots = value.flawHotspots() == null
                ? List.of()
                : value.flawHotspots().stream().map(CatalogResponseMapper::from).toList();
        return new DisclosureResponseDTO(
                value.condition(),
                value.defects(),
                value.manufactureYear(),
                value.publicLocation(),
                value.images(),
                value.handoverTerms(),
                value.afterSalesTerms(),
                value.policyVersion(),
                value.ownershipDeclaration(),
                hotspots);
    }

    static FlawHotspotDTO from(FlawHotspot value) {
        if (value == null)
            return null;
        return new FlawHotspotDTO(
                value.id(),
                value.xPct(),
                value.yPct(),
                value.grade(),
                value.part(),
                value.note(),
                value.evidenceId());
    }

    static ListingResponseDTO from(Listing value) {
        if (value == null)
            return null;
        return new ListingResponseDTO(
                value.id(),
                value.version(),
                value.merchantId(),
                value.scene(),
                value.targetId(),
                value.contentVersion(),
                value.state(),
                value.reviewReason(),
                value.publishedAt(),
                value.stockId());
    }

    static InventoryItemResponseDTO from(InventoryItem value) {
        if (value == null)
            return null;
        return new InventoryItemResponseDTO(
                value.id(),
                value.version(),
                value.merchantId(),
                value.onHand(),
                value.reserved(),
                value.sold(),
                value.replenishable(),
                value.refundRestockQuota());
    }

    static MixedBatchPolicyResponseDTO from(MixedBatchPolicy value) {
        if (value == null)
            return null;
        return new MixedBatchPolicyResponseDTO(
                value.id(),
                value.version(),
                value.merchantId(),
                value.thresholdType(),
                value.minimum(),
                value.waiveSkuMinimum(),
                value.quantityUnit(),
                value.enabled());
    }

    static WholesaleOfferResponseDTO from(WholesaleOffer value) {
        if (value == null)
            return null;
        return new WholesaleOfferResponseDTO(
                value.id(),
                value.version(),
                value.merchantId(),
                value.spuId(),
                value.skuCode(),
                value.title(),
                value.category(),
                value.unit(),
                value.minOrderQty(),
                value.purchaseStep(),
                value.tiers() == null
                        ? List.of()
                        : value.tiers().stream().map(CatalogResponseMapper::from).toList(),
                value.mixedGroupId(),
                value.deliveryMethods() == null
                        ? Set.of()
                        : value.deliveryMethods().stream().map(Enum::name).collect(Collectors.toUnmodifiableSet()),
                value.deliveryFeeCents(),
                value.description(),
                value.images(),
                value.specs(),
                value.fulfillmentMode() == null ? null : value.fulfillmentMode().name(),
                value.supplierId(),
                value.supplierSkuCode(),
                value.supplierCostCents(),
                value.state(),
                value.reviewReason(),
                value.publishedAt(),
                value.stockId(),
                value.packagingRule().baseUnit(),
                value.packagingRule().unitsPerPackage(),
                value.samplePolicy() == null ? null : value.samplePolicy().sampleUnitPriceCents(),
                value.samplePolicy() == null ? null : value.samplePolicy().maxSampleQty());
    }

    static TierResponseDTO from(Tier value) {
        if (value == null)
            return null;
        return new TierResponseDTO(
                value.threshold(),
                value.unitPriceCents());
    }
}
