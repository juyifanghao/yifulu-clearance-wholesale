package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot.AssetLine;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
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

    static CommandResponses.Category from(Category value) {
        if (value == null)
            return null;
        return new CommandResponses.Category(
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

    static CommandResponses.ClearanceLot from(ClearanceLot value) {
        if (value == null)
            return null;
        return new CommandResponses.ClearanceLot(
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
                value.stockId());
    }

    static CommandResponses.AssetLine from(AssetLine value) {
        if (value == null)
            return null;
        return new CommandResponses.AssetLine(
                value.assetRef(),
                value.name(),
                value.quantity(),
                value.unit());
    }

    static CommandResponses.Disclosure from(Disclosure value) {
        if (value == null)
            return null;
        return new CommandResponses.Disclosure(
                value.condition(),
                value.defects(),
                value.manufactureYear(),
                value.publicLocation(),
                value.images(),
                value.handoverTerms(),
                value.afterSalesTerms(),
                value.policyVersion(),
                value.ownershipDeclaration());
    }

    static CommandResponses.Listing from(Listing value) {
        if (value == null)
            return null;
        return new CommandResponses.Listing(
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

    static CommandResponses.InventoryItem from(InventoryItem value) {
        if (value == null)
            return null;
        return new CommandResponses.InventoryItem(
                value.id(),
                value.version(),
                value.merchantId(),
                value.onHand(),
                value.reserved(),
                value.sold(),
                value.replenishable(),
                value.refundRestockQuota());
    }

    static CommandResponses.MixedBatchPolicy from(MixedBatchPolicy value) {
        if (value == null)
            return null;
        return new CommandResponses.MixedBatchPolicy(
                value.id(),
                value.version(),
                value.merchantId(),
                value.thresholdType(),
                value.minimum(),
                value.waiveSkuMinimum(),
                value.quantityUnit(),
                value.enabled());
    }

    static CommandResponses.WholesaleOffer from(WholesaleOffer value) {
        if (value == null)
            return null;
        return new CommandResponses.WholesaleOffer(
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
                value.stockId());
    }

    static CommandResponses.Tier from(Tier value) {
        if (value == null)
            return null;
        return new CommandResponses.Tier(
                value.threshold(),
                value.unitPriceCents());
    }
}
