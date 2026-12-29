package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.catalog.AssetLineRequestDTO;
import com.yifulu.market.api.dto.catalog.CategorySaveRequestDTO;
import com.yifulu.market.api.dto.catalog.ClearanceCreateRequestDTO;
import com.yifulu.market.api.dto.catalog.ClearanceReviseRequestDTO;
import com.yifulu.market.api.dto.catalog.DisclosureRequestDTO;
import com.yifulu.market.api.dto.catalog.FlawHotspotDTO;
import com.yifulu.market.api.dto.catalog.RepriceRequestDTO;
import com.yifulu.market.api.dto.catalog.TierRequestDTO;
import com.yifulu.market.api.dto.catalog.WholesaleCreateRequestDTO;
import com.yifulu.market.api.dto.catalog.WholesaleReviseRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantReviewRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantSellerTypeChangeRequestDTO;
import com.yifulu.market.api.dto.trade.DeliveryRequestDTO;
import com.yifulu.market.api.dto.trade.PlaceOrderRequestDTO;
import com.yifulu.market.api.dto.trade.PreviewRequestDTO;
import com.yifulu.market.api.dto.trade.SelectionRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.FlawHotspot;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Function;

public final class CommandRequestMapper {
    private CommandRequestMapper() {
    }

    public static Commands.MerchantReview from(MerchantReviewRequestDTO r) {
        if (r == null)
            return null;
        return new Commands.MerchantReview(r.merchantId(), r.approve(), r.reason(), r.payeeRef(),
                enumValue(SellerType.class, r.sellerType()));
    }

    public static Commands.MerchantSellerTypeChange from(MerchantSellerTypeChangeRequestDTO r) {
        if (r == null)
            return null;
        return new Commands.MerchantSellerTypeChange(r.merchantId(), enumValue(SellerType.class, r.sellerType()),
                r.reason());
    }

    public static Commands.CategorySave from(CategorySaveRequestDTO r) {
        if (r == null)
            return null;
        return new Commands.CategorySave(r.code(), r.name(), r.parentCode(), enumValues(MarketScene.class, r.scenes()),
                r.sortOrder(), r.enabled());
    }

    public static Commands.ClearanceCreate from(ClearanceCreateRequestDTO r) {
        if (r == null)
            return null;
        return new Commands.ClearanceCreate(r.merchantId(), r.title(), r.category(), r.saleMode(),
                mapList(r.assets(), CommandRequestMapper::from), r.priceCents(), r.negotiable(), from(r.disclosure()),
                enumValues(DeliveryMethod.class, r.deliveryMethods()), r.deliveryFeeCents(), r.expiresAt(),
                enumValue(FulfillmentMode.class, r.fulfillmentMode()), r.supplierId(), r.supplierSkuCode(),
                r.supplierCostCents(), r.baseUnit(), r.unitsPerPackage(), r.publishImmediately(),
                r.allowedPickupPointIds());
    }

    public static Commands.ClearanceRevise from(ClearanceReviseRequestDTO r) {
        if (r == null)
            return null;
        return new Commands.ClearanceRevise(r.lotId(), r.expectedVersion(), r.title(), r.priceCents(), r.negotiable(),
                from(r.disclosure()), enumValues(DeliveryMethod.class, r.deliveryMethods()), r.deliveryFeeCents(),
                r.expiresAt(), enumValue(FulfillmentMode.class, r.fulfillmentMode()), r.supplierId(),
                r.supplierSkuCode(), r.supplierCostCents(), r.baseUnit(), r.unitsPerPackage(),
                r.allowedPickupPointIds());
    }

    public static Commands.WholesaleCreate from(WholesaleCreateRequestDTO r) {
        if (r == null)
            return null;
        return new Commands.WholesaleCreate(r.merchantId(), r.spuId(), r.skuCode(), r.title(), r.category(), r.unit(),
                r.minOrderQty(), r.purchaseStep(), mapList(r.tiers(), CommandRequestMapper::from), r.mixedGroupId(),
                enumValues(DeliveryMethod.class, r.deliveryMethods()), r.deliveryFeeCents(), r.description(),
                r.images(), r.stock(), r.specs(), enumValue(FulfillmentMode.class, r.fulfillmentMode()), r.supplierId(),
                r.supplierSkuCode(), r.supplierCostCents(), r.baseUnit(), r.unitsPerPackage(),
                r.sampleUnitPriceCents(), r.maxSampleQty(), r.publishImmediately());
    }

    public static Commands.WholesaleRevise from(WholesaleReviseRequestDTO r) {
        if (r == null)
            return null;
        return new Commands.WholesaleRevise(r.offerId(), r.expectedVersion(), r.title(), r.description(), r.images(),
                enumValues(DeliveryMethod.class, r.deliveryMethods()), r.deliveryFeeCents(), r.specs(),
                enumValue(FulfillmentMode.class, r.fulfillmentMode()), r.supplierId(), r.supplierSkuCode(),
                r.supplierCostCents(), r.baseUnit(), r.unitsPerPackage(), r.sampleUnitPriceCents(), r.maxSampleQty());
    }

    public static Commands.Reprice from(RepriceRequestDTO r) {
        if (r == null)
            return null;
        return new Commands.Reprice(r.offerId(), r.expectedVersion(), r.minOrderQty(), r.purchaseStep(),
                mapList(r.tiers(), CommandRequestMapper::from));
    }

    public static Commands.Preview from(PreviewRequestDTO r) {
        if (r == null)
            return null;
        return new Commands.Preview(mapList(r.selections(), CommandRequestMapper::from), from(r.delivery()),
                r.pickupPointId(), r.fromCart());
    }

    public static Commands.PlaceOrder from(PlaceOrderRequestDTO r) {
        if (r == null)
            return null;
        return new Commands.PlaceOrder(mapList(r.selections(), CommandRequestMapper::from), from(r.delivery()),
                r.pickupPointId(), r.fromCart(), r.expectedTotalCents(), r.expectedPreviewId(),
                r.purchasePurpose(), r.disclosureAcknowledged(), r.confirmDuplicate());
    }

    /**
     * 对 9 条双契约命令的已解码请求 DTO 执行纯 Java 领域值对象构造校验（零额外 Jackson 往返）。
     */
    public static void validatePublishedDomainContract(Object requestDto) {
        if (requestDto instanceof MerchantReviewRequestDTO r) {
            from(r);
        } else if (requestDto instanceof MerchantSellerTypeChangeRequestDTO r) {
            from(r);
        } else if (requestDto instanceof CategorySaveRequestDTO r) {
            from(r);
        } else if (requestDto instanceof ClearanceCreateRequestDTO r) {
            from(r);
        } else if (requestDto instanceof ClearanceReviseRequestDTO r) {
            from(r);
        } else if (requestDto instanceof WholesaleCreateRequestDTO r) {
            from(r);
        } else if (requestDto instanceof WholesaleReviseRequestDTO r) {
            from(r);
        } else if (requestDto instanceof RepriceRequestDTO r) {
            from(r);
        } else if (requestDto instanceof PreviewRequestDTO r) {
            from(r);
        }
    }

    private static ClearanceLot.AssetLine from(AssetLineRequestDTO r) {
        if (r == null)
            return null;
        return new ClearanceLot.AssetLine(r.assetRef(), r.name(), r.quantity(), r.unit(), r.allocatedPriceCents());
    }

    private static Disclosure from(DisclosureRequestDTO r) {
        if (r == null)
            return null;
        try {
            List<FlawHotspot> hotspots = r.flawHotspots() == null
                    ? List.of()
                    : mapList(r.flawHotspots(), CommandRequestMapper::from);
            return new Disclosure(r.condition(), r.defects(), r.manufactureYear(), r.publicLocation(), r.images(),
                    r.handoverTerms(), r.afterSalesTerms(), r.policyVersion(), r.ownershipDeclaration(), hotspots);
        } catch (NullPointerException ex) {
            // Match the strict codec's error for null components rejected by the domain constructor.
            throw new BusinessException("INVALID_RECORD_Disclosure");
        }
    }

    private static FlawHotspot from(FlawHotspotDTO r) {
        if (r == null)
            return null;
        return new FlawHotspot(r.id(), r.xPct(), r.yPct(), r.grade(), r.part(), r.note(), r.evidenceId());
    }

    private static WholesaleOffer.Tier from(TierRequestDTO r) {
        if (r == null)
            return null;
        return new WholesaleOffer.Tier(r.threshold(), r.unitPriceCents());
    }

    private static Commands.Selection from(SelectionRequestDTO r) {
        if (r == null)
            return null;
        return new Commands.Selection(r.listingId(), r.quantity(), r.quotationId());
    }

    private static Delivery from(DeliveryRequestDTO r) {
        if (r == null)
            return null;
        return new Delivery(enumValue(DeliveryMethod.class, r.method()), r.receiver(), r.phone(), r.address(),
                r.pickupPointId(), r.pickupPointName(), r.pickupPointPhone(), r.pickupPointHours());
    }

    private static <E extends Enum<E>> E enumValue(Class<E> type, Enum<?> value) {
        return value == null ? null : Enum.valueOf(type, value.name());
    }

    private static <E extends Enum<E>> Set<E> enumValues(Class<E> type, Set<? extends Enum<?>> values) {
        if (values == null)
            return null;
        var result = new LinkedHashSet<E>();
        for (var value : values)
            result.add(enumValue(type, value));
        return result;
    }

    private static <T, R> List<R> mapList(List<T> values, Function<T, R> mapper) {
        return values == null ? null : values.stream().map(mapper).toList();
    }
}
