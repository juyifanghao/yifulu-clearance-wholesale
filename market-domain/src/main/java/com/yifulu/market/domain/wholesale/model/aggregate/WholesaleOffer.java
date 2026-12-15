package com.yifulu.market.domain.wholesale.model.aggregate;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.catalog.model.valobj.PackagingRule;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.wholesale.model.valobj.SamplePolicy;
import com.yifulu.market.domain.wholesale.model.valobj.WholesaleErrorCode;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import static com.yifulu.market.types.BusinessException.require;
/** 一个可售 SKU 的供货政策聚合：承载定价、规格及审核上架生命周期状态；spuId 用于同商品多规格分组，offerId 是库存与订单引用。 */
@AggregateCode("WholesaleOffer")
public record WholesaleOffer(String id, long version, String merchantId, String spuId, String skuCode,
        String title, String category, String unit, int minOrderQty, int purchaseStep,
        List<Tier> tiers, String mixedGroupId, Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents,
        String description, List<String> images, Map<String, String> specs,
        FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode,
        Long supplierCostCents,
        String state, String reviewReason, Instant publishedAt, String stockId,
        PackagingRule packagingRule, SamplePolicy samplePolicy) implements Aggregate {
    public record Tier(int threshold, long unitPriceCents) {
        public Tier {
            Checks.qty(threshold);
            Checks.amount(unitPriceCents);
            require(unitPriceCents > 0, SharedDomainErrorCode.PRICE_MUST_BE_POSITIVE);
        }
    }
    public WholesaleOffer {
        Checks.text(id, "ID", 80);
        Checks.text(merchantId, "MERCHANT", 80);
        Checks.text(spuId, "SPU", 80);
        Checks.text(skuCode, "SKU", 80);
        Checks.text(title, "TITLE", 160);
        Checks.text(category, "CATEGORY", 80);
        unit = Checks.text(unit, "UNIT", 30);
        Checks.qty(minOrderQty);
        Checks.qty(purchaseStep);
        require(tiers != null && !tiers.isEmpty() && tiers.size() <= 30, WholesaleErrorCode.INVALID_TIERS);
        tiers = List.copyOf(tiers);
        require(tiers.get(0).threshold() == 1, WholesaleErrorCode.FIRST_TIER_MUST_START_AT_ONE);
        for (int i = 1; i < tiers.size(); i++) {
            require(tiers.get(i).threshold() > tiers.get(i - 1).threshold(),
                    WholesaleErrorCode.TIERS_NOT_STRICTLY_INCREASING);
            require(tiers.get(i).unitPriceCents() <= tiers.get(i - 1).unitPriceCents(),
                    WholesaleErrorCode.TIER_PRICE_INCREASE);
        }
        mixedGroupId = mixedGroupId == null ? "" : mixedGroupId;
        require(deliveryMethods != null && !deliveryMethods.isEmpty(), CommonErrorCode.INVALID_DELIVERY);
        deliveryMethods = Set.copyOf(deliveryMethods);
        Checks.amount(deliveryFeeCents);
        Checks.text(description, "DESCRIPTION", 3000);
        require(images != null && !images.isEmpty() && images.size() <= 12, SharedDomainErrorCode.IMAGES_REQUIRED);
        images = List.copyOf(images);
        if (specs == null || specs.isEmpty())
            specs = Map.of();
        else {
            require(specs.size() <= 10, WholesaleErrorCode.TOO_MANY_SPECS);
            var normalized = new TreeMap<String, String>();
            specs.forEach((k, v) -> normalized.put(Checks.text(k, "SPEC_NAME", 40), Checks.text(v, "SPEC_VALUE", 80)));
            specs = Collections.unmodifiableMap(normalized);
        }
        fulfillmentMode = fulfillmentMode == null ? FulfillmentMode.COMPANY_WAREHOUSE : fulfillmentMode;
        supplierId = supplierId == null ? "" : supplierId.strip();
        supplierSkuCode = supplierSkuCode == null ? "" : supplierSkuCode.strip();
        if (!supplierSkuCode.isEmpty())
            Checks.text(supplierSkuCode, "SUPPLIER_SKU_CODE", 80);
        if (fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP) {
            Checks.text(supplierId, "SUPPLIER_ID", 80);
            require(!deliveryMethods.contains(DeliveryMethod.PICKUP),
                    SharedDomainErrorCode.DROPSHIP_PICKUP_NOT_SUPPORTED);
        } else {
            require(supplierId.isEmpty(), SharedDomainErrorCode.WAREHOUSE_SUPPLIER_NOT_ALLOWED);
            require(supplierSkuCode.isEmpty(), SharedDomainErrorCode.WAREHOUSE_SUPPLIER_NOT_ALLOWED);
            require(supplierCostCents == null, SharedDomainErrorCode.WAREHOUSE_SUPPLIER_NOT_ALLOWED);
        }
        if (supplierCostCents != null)
            Checks.amount(supplierCostCents);
        state = state == null || state.isBlank()
                ? ListingState.PENDING_REVIEW.name()
                : ListingState.parse(state).name();
        reviewReason = reviewReason == null ? "" : reviewReason;
        if (!reviewReason.isEmpty()) {
            Checks.text(reviewReason, "REVIEW_REASON", 500);
        }
        stockId = stockId == null || stockId.isBlank() ? id : stockId.strip();
        packagingRule = packagingRule == null ? PackagingRule.single(unit) : packagingRule;
        require(packagingRule.saleUnit().equals(unit), CatalogErrorCode.INVALID_PACKAGING_RULE);
    }
    public WholesaleOffer(String id, long version, String merchantId, String spuId, String skuCode,
            String title, String category, String unit, int minOrderQty, int purchaseStep,
            List<Tier> tiers, String mixedGroupId, Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents,
            String description, List<String> images, Map<String, String> specs,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode,
            Long supplierCostCents,
            String state, String reviewReason, Instant publishedAt, String stockId) {
        this(id, version, merchantId, spuId, skuCode, title, category, unit, minOrderQty, purchaseStep, tiers,
                mixedGroupId, deliveryMethods, deliveryFeeCents, description, images, specs,
                fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents,
                state, reviewReason, publishedAt, stockId, null, null);
    }
    public WholesaleOffer(String id, long version, String merchantId, String spuId, String skuCode,
            String title, String category, String unit, int minOrderQty, int purchaseStep,
            List<Tier> tiers, String mixedGroupId, Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents,
            String description, List<String> images, Map<String, String> specs,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode,
            Long supplierCostCents) {
        this(id, version, merchantId, spuId, skuCode, title, category, unit, minOrderQty, purchaseStep, tiers,
                mixedGroupId, deliveryMethods, deliveryFeeCents, description, images, specs,
                fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents,
                ListingState.PENDING_REVIEW.name(), "", null, id, null, null);
    }
    public WholesaleOffer(String id, long version, String merchantId, String spuId, String skuCode,
            String title, String category, String unit, int minOrderQty, int purchaseStep,
            List<Tier> tiers, String mixedGroupId, Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents,
            String description, List<String> images, Map<String, String> specs) {
        this(id, version, merchantId, spuId, skuCode, title, category, unit, minOrderQty, purchaseStep, tiers,
                mixedGroupId, deliveryMethods, deliveryFeeCents, description, images, specs,
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", null,
                ListingState.PENDING_REVIEW.name(), "", null, id, null, null);
    }
    public WholesaleOffer(String id, long version, String merchantId, String spuId, String skuCode,
            String title, String category, String unit, int minOrderQty, int purchaseStep,
            List<Tier> tiers, String mixedGroupId, Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents,
            String description, List<String> images) {
        this(id, version, merchantId, spuId, skuCode, title, category, unit, minOrderQty, purchaseStep, tiers,
                mixedGroupId, deliveryMethods, deliveryFeeCents, description, images, Map.of(),
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", null,
                ListingState.PENDING_REVIEW.name(), "", null, id, null, null);
    }
    public record PublicDisclosure(
            String id,
            long version,
            String merchantId,
            String spuId,
            String skuCode,
            String title,
            String category,
            String unit,
            int minOrderQty,
            int purchaseStep,
            List<Tier> tiers,
            String mixedGroupId,
            Set<DeliveryMethod> deliveryMethods,
            long deliveryFeeCents,
            String description,
            List<String> images,
            Map<String, String> specs,
            FulfillmentMode fulfillmentMode,
            PackagingRule packagingRule,
            SamplePolicy samplePolicy) {}

    /** 供订单披露快照使用的脱敏视图：不向买家暴露内部供应商成本与货号。 */
    public PublicDisclosure publicDisclosureMap() {
        return new PublicDisclosure(
                id,
                version,
                merchantId,
                spuId,
                skuCode,
                title,
                category,
                unit,
                minOrderQty,
                purchaseStep,
                tiers,
                mixedGroupId,
                deliveryMethods,
                deliveryFeeCents,
                description,
                images,
                specs,
                fulfillmentMode,
                packagingRule,
                samplePolicy);
    }
    public boolean isValidStep(int quantity, boolean waiveMinimum) {
        if (quantity <= 0) {
            return false;
        }
        if (waiveMinimum) {
            return quantity % purchaseStep == 0
                    || (quantity >= minOrderQty && (quantity - minOrderQty) % purchaseStep == 0);
        }
        return quantity >= minOrderQty && (quantity - minOrderQty) % purchaseStep == 0;
    }

    public boolean isValidQuantity(int quantity, boolean waiveMinimum) {
        return isValidStep(quantity, waiveMinimum);
    }

    public long unitPrice(int quantity, boolean waiveMinimum) {
        Checks.qty(quantity);
        if (!waiveMinimum) {
            require(quantity >= minOrderQty, WholesaleErrorCode.BELOW_MINIMUM);
        }
        require(isValidStep(quantity, waiveMinimum), WholesaleErrorCode.INVALID_PURCHASE_STEP);
        return tierPrice(quantity);
    }
    public Tier matchedTier(int quantity) {
        Checks.qty(quantity);
        Tier matched = tiers.get(0);
        for (var tier : tiers)
            if (quantity >= tier.threshold())
                matched = tier;
        return matched;
    }
    public long tierPrice(int quantity) {
        return matchedTier(quantity).unitPriceCents();
    }
    public ListingState reviewState() {
        return ListingState.parse(state);
    }

    public ListingState stateEnum() {
        return reviewState();
    }

    public boolean isPublished() {
        return reviewState().isPublished();
    }

    public boolean isSuspended() {
        return reviewState().isSuspended();
    }

    public void purchasable() {
        require(isPublished(), CatalogErrorCode.LISTING_NOT_PUBLISHED);
    }

    public WholesaleOffer review(boolean approved, String reason, long expectedContentVersion, Instant now) {
        require(reviewState().isReviewable(), CatalogErrorCode.INVALID_LISTING_STATE);
        require(version == expectedContentVersion, CatalogErrorCode.CONTENT_VERSION_CONFLICT);
        Checks.text(reason, "REVIEW_REASON", 500);
        return new WholesaleOffer(id, version + 1, merchantId, spuId, skuCode, title, category, unit, minOrderQty,
                purchaseStep, tiers, mixedGroupId, deliveryMethods, deliveryFeeCents, description, images, specs,
                fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents,
                (approved ? ListingState.PUBLISHED : ListingState.REJECTED).name(), reason, approved ? now : null,
                stockId, packagingRule, samplePolicy);
    }

    public WholesaleOffer suspend(String reason) {
        require(reviewState().isPublished(), CatalogErrorCode.INVALID_LISTING_STATE);
        Checks.text(reason, "REASON", 500);
        return new WholesaleOffer(id, version + 1, merchantId, spuId, skuCode, title, category, unit, minOrderQty,
                purchaseStep, tiers, mixedGroupId, deliveryMethods, deliveryFeeCents, description, images, specs,
                fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents, ListingState.SUSPENDED.name(), reason,
                publishedAt, stockId, packagingRule, samplePolicy);
    }

    public WholesaleOffer resubmit() {
        require(reviewState().isResubmittable(), CatalogErrorCode.INVALID_LISTING_STATE);
        return new WholesaleOffer(id, version + 1, merchantId, spuId, skuCode, title, category, unit, minOrderQty,
                purchaseStep, tiers, mixedGroupId, deliveryMethods, deliveryFeeCents, description, images, specs,
                fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents, ListingState.PENDING_REVIEW.name(),
                "", null, stockId, packagingRule, samplePolicy);
    }

    /** 归档 0 成交且 0 预占的废品，并改写释放原 skuCode 以便重用。 */
    public WholesaleOffer archive(String reason) {
        require(reviewState().isArchivable(), CatalogErrorCode.INVALID_LISTING_STATE);
        String normalizedReason = (reason == null || reason.isBlank()) ? "已归档释放货号" : Checks.text(reason, "REASON", 500);
        String suffix = id.length() > 8 ? id.substring(id.length() - 8) : id;
        String archivedSku = "ARCH-" + suffix + "-" + skuCode;
        if (archivedSku.length() > 80) {
            archivedSku = archivedSku.substring(0, 80);
        }
        return new WholesaleOffer(id, version + 1, merchantId, spuId, archivedSku, title, category, unit, minOrderQty,
                purchaseStep, tiers, mixedGroupId, deliveryMethods, deliveryFeeCents, description, images, specs,
                fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents, ListingState.ARCHIVED.name(),
                normalizedReason, null, stockId, packagingRule, samplePolicy);
    }

    public WholesaleOffer withReviewProjection(
            String nextState, String nextReviewReason, Instant nextPublishedAt, String nextStockId) {
        return new WholesaleOffer(id, version, merchantId, spuId, skuCode, title, category, unit, minOrderQty,
                purchaseStep, tiers, mixedGroupId, deliveryMethods, deliveryFeeCents, description, images, specs,
                fulfillmentMode, supplierId, supplierSkuCode, supplierCostCents, nextState, nextReviewReason,
                nextPublishedAt, nextStockId, packagingRule, samplePolicy);
    }

    /** 构造统一只读挂牌投影视图，供审核列表与兼容接口响应复用。 */
    public Listing toListing() {
        return new Listing(id, version, merchantId, MarketScene.WHOLESALE.name(), id, version, state, reviewReason,
                publishedAt, stockId);
    }

    public WholesaleOffer reprice(int minimum, int step, List<Tier> prices) {
        return reprice(minimum, step, prices, false, null);
    }

    public WholesaleOffer reprice(int minimum, int step, List<Tier> prices, boolean keepPublished, Instant now) {
        boolean stayLive = keepPublished && isPublished();
        String nextState = stayLive ? ListingState.PUBLISHED.name() : ListingState.PENDING_REVIEW.name();
        String nextReason = stayLive ? "自营在售调价直通生效" : "价规变更重新审核";
        Instant nextPublishedAt = stayLive ? (publishedAt != null ? publishedAt : now) : null;
        return new WholesaleOffer(id, version + 1, merchantId, spuId, skuCode, title, category, unit, minimum, step,
                prices, mixedGroupId, deliveryMethods, deliveryFeeCents, description, images, specs, fulfillmentMode,
                supplierId, supplierSkuCode, supplierCostCents, nextState, nextReason,
                nextPublishedAt, stockId, packagingRule, samplePolicy);
    }

    public WholesaleOffer revise(String newTitle, String newDescription, List<String> newImages,
            Set<DeliveryMethod> methods, long feeCents, Map<String, String> newSpecs) {
        return revise(newTitle, newDescription, newImages, methods, feeCents, newSpecs, fulfillmentMode, supplierId,
                supplierSkuCode, supplierCostCents, packagingRule, samplePolicy, false, null);
    }

    public WholesaleOffer revise(String newTitle, String newDescription, List<String> newImages,
            Set<DeliveryMethod> methods, long feeCents, Map<String, String> newSpecs,
            FulfillmentMode nextFulfillmentMode, String nextSupplierId, String nextSupplierSkuCode,
            Long nextSupplierCostCents) {
        return revise(newTitle, newDescription, newImages, methods, feeCents, newSpecs, nextFulfillmentMode,
                nextSupplierId, nextSupplierSkuCode, nextSupplierCostCents, packagingRule, samplePolicy, false, null);
    }

    public WholesaleOffer revise(String newTitle, String newDescription, List<String> newImages,
            Set<DeliveryMethod> methods, long feeCents, Map<String, String> newSpecs,
            FulfillmentMode nextFulfillmentMode, String nextSupplierId, String nextSupplierSkuCode,
            Long nextSupplierCostCents, PackagingRule nextPackagingRule, SamplePolicy nextSamplePolicy) {
        return revise(newTitle, newDescription, newImages, methods, feeCents, newSpecs, nextFulfillmentMode,
                nextSupplierId, nextSupplierSkuCode, nextSupplierCostCents, nextPackagingRule, nextSamplePolicy,
                false, null);
    }

    public WholesaleOffer revise(String newTitle, String newDescription, List<String> newImages,
            Set<DeliveryMethod> methods, long feeCents, Map<String, String> newSpecs,
            FulfillmentMode nextFulfillmentMode, String nextSupplierId, String nextSupplierSkuCode,
            Long nextSupplierCostCents, PackagingRule nextPackagingRule, SamplePolicy nextSamplePolicy,
            boolean keepPublished, Instant now) {
        FulfillmentMode resolvedMode = nextFulfillmentMode == null ? fulfillmentMode : nextFulfillmentMode;
        String resolvedSupplier = nextSupplierId == null
                ? (resolvedMode == FulfillmentMode.COMPANY_WAREHOUSE ? "" : supplierId)
                : nextSupplierId.strip();
        String resolvedSku = resolvedMode == FulfillmentMode.COMPANY_WAREHOUSE
                ? (nextSupplierSkuCode == null ? "" : nextSupplierSkuCode.strip())
                : (nextSupplierSkuCode == null ? supplierSkuCode : nextSupplierSkuCode.strip());
        Long resolvedCost = resolvedMode == FulfillmentMode.COMPANY_WAREHOUSE
                ? nextSupplierCostCents
                : (nextSupplierCostCents == null ? supplierCostCents : nextSupplierCostCents);
        boolean stayLive = keepPublished && isPublished();
        String nextState = stayLive ? ListingState.PUBLISHED.name() : ListingState.PENDING_REVIEW.name();
        String nextReason = stayLive ? "自营在售修订直通生效" : "修订内容，须重新审核";
        Instant nextPublishedAt = stayLive ? (publishedAt != null ? publishedAt : now) : null;
        return new WholesaleOffer(id, version + 1, merchantId, spuId, skuCode, newTitle, category, unit, minOrderQty,
                purchaseStep, tiers, mixedGroupId, methods, feeCents, newDescription, newImages,
                newSpecs == null ? specs : newSpecs, resolvedMode, resolvedSupplier, resolvedSku, resolvedCost,
                nextState, nextReason, nextPublishedAt, stockId,
                nextPackagingRule == null ? packagingRule : nextPackagingRule, nextSamplePolicy);
    }
}
