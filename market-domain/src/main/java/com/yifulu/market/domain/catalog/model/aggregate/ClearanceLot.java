package com.yifulu.market.domain.catalog.model.aggregate;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.ClearanceSaleMode;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.Money;
import java.time.Instant;
import static com.yifulu.market.types.BusinessException.require;
/** 清仓批次只维护物理组成/销售定义；可售、预占、已售数量由 InventoryItem 唯一维护。 */
@AggregateCode("ClearanceLot")
public record ClearanceLot(String id, long version, String merchantId, String title, String category,
        String saleMode, List<AssetLine> assets, long unitOrLotPriceCents,
        boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
        long deliveryFeeCents, Instant expiresAt,
        FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode,
        Long supplierCostCents) implements Aggregate {
    public record AssetLine(String assetRef, String name, int quantity, String unit) {
        public AssetLine {
            Checks.text(assetRef, "ASSET_REF", 100);
            Checks.text(name, "ASSET_NAME", 200);
            Checks.qty(quantity);
            Checks.text(unit, "UNIT", 30);
        }
    }
    public ClearanceLot {
        Checks.text(id, "ID", 80);
        Checks.text(merchantId, "MERCHANT", 80);
        Checks.text(title, "TITLE", 160);
        Checks.text(category, "CATEGORY", 80);
        ClearanceSaleMode parsedSaleMode = ClearanceSaleMode.parse(saleMode);
        saleMode = parsedSaleMode.name();
        require(assets != null && !assets.isEmpty() && assets.size() <= 100, CatalogErrorCode.INVALID_ASSET_LINES);
        assets = List.copyOf(assets);
        require(assets.stream()
                .map(asset -> asset.assetRef().strip().toUpperCase(Locale.ROOT))
                .distinct()
                .count() == assets.size(), CatalogErrorCode.DUPLICATE_ASSET);
        require(!parsedSaleMode.isPiece() || assets.size() == 1, CatalogErrorCode.PIECE_REQUIRES_HOMOGENEOUS_ASSET);
        Checks.amount(unitOrLotPriceCents);
        require(unitOrLotPriceCents > 0, SharedDomainErrorCode.PRICE_MUST_BE_POSITIVE);
        Checks.notNull(disclosure, "DISCLOSURE");
        require(deliveryMethods != null && !deliveryMethods.isEmpty(), CommonErrorCode.INVALID_DELIVERY);
        deliveryMethods = Set.copyOf(deliveryMethods);
        Checks.amount(deliveryFeeCents);
        Checks.notNull(expiresAt, "EXPIRY");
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
    }
    public ClearanceLot(String id, long version, String merchantId, String title, String category,
            String saleMode, List<AssetLine> assets, long unitOrLotPriceCents,
            boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
            long deliveryFeeCents, Instant expiresAt) {
        this(id, version, merchantId, title, category, saleMode, assets, unitOrLotPriceCents, negotiable, disclosure,
                deliveryMethods, deliveryFeeCents, expiresAt, FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
    }
    public record PublicDisclosure(
            String id,
            long version,
            String merchantId,
            String title,
            String category,
            String saleMode,
            List<AssetLine> assets,
            long unitOrLotPriceCents,
            boolean negotiable,
            Disclosure disclosure,
            Set<DeliveryMethod> deliveryMethods,
            long deliveryFeeCents,
            Instant expiresAt,
            FulfillmentMode fulfillmentMode) {}

    /** 供订单披露快照使用的脱敏视图：不向买家暴露内部供应商成本与货号。 */
    public PublicDisclosure publicDisclosureMap() {
        return new PublicDisclosure(
                id,
                version,
                merchantId,
                title,
                category,
                saleMode,
                assets,
                unitOrLotPriceCents,
                negotiable,
                disclosure,
                deliveryMethods,
                deliveryFeeCents,
                expiresAt,
                fulfillmentMode);
    }
    public ClearanceLot forConditionReview() {
        return new ClearanceLot(id, version + 1, merchantId, title, category, saleMode, assets, unitOrLotPriceCents,
                negotiable, disclosure, deliveryMethods, deliveryFeeCents, expiresAt, fulfillmentMode, supplierId,
                supplierSkuCode, supplierCostCents);
    }

    public ClearanceSaleMode saleModeEnum() {
        return ClearanceSaleMode.parse(saleMode);
    }

    public boolean isTakeAll() {
        return saleModeEnum().isTakeAll();
    }

    public int sellableUnits() {
        return saleModeEnum().isTakeAll() ? 1 : assets.get(0).quantity();
    }

    public boolean isExpired(Instant now) {
        Checks.notNull(now, "NOW");
        return !now.isBefore(expiresAt);
    }

    public long total(int units) {
        Checks.qty(units);
        require(!saleModeEnum().isTakeAll() || units == 1, CatalogErrorCode.TAKE_ALL_REQUIRES_ONE_LOT);
        return new Money(unitOrLotPriceCents).multiply(units).cents();
    }
}
