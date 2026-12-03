package com.yifulu.market.domain.trade.model.entity;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.types.Checks;
import static com.yifulu.market.types.BusinessException.require;
/** 服务端成交快照；disclosureSnapshot 固化清单/成色/价规，不引用可被覆盖的商品描述；同时固化履约方式与供应商归属。 */
public record OrderLine(String lineId, String listingId, String stockId, long contentVersion, String title,
        int quantity, long goodsCents, String priceBasis, String disclosureSnapshot, String quotationId,
        FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {
    public OrderLine {
        Checks.text(lineId, "LINE", 80);
        Checks.text(listingId, "LISTING", 80);
        Checks.text(stockId, "STOCK", 80);
        Checks.qty(quantity);
        Checks.amount(goodsCents);
        require(goodsCents > 0, SharedDomainErrorCode.PRICE_MUST_BE_POSITIVE);
        Checks.text(disclosureSnapshot, "SNAPSHOT", 40000);
        fulfillmentMode = fulfillmentMode == null ? FulfillmentMode.COMPANY_WAREHOUSE : fulfillmentMode;
        supplierId = supplierId == null ? "" : supplierId.strip();
        supplierSkuCode = supplierSkuCode == null ? "" : supplierSkuCode.strip();
        if (fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP) {
            Checks.text(supplierId, "SUPPLIER_ID", 80);
            if (supplierCostCents != null)
                Checks.amount(supplierCostCents);
        } else {
            require(supplierId.isEmpty(), SharedDomainErrorCode.WAREHOUSE_SUPPLIER_NOT_ALLOWED);
            supplierCostCents = null;
        }
    }
    public OrderLine(String lineId, String listingId, String stockId, long contentVersion, String title,
            int quantity, long goodsCents, String priceBasis, String disclosureSnapshot, String quotationId,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode) {
        this(lineId, listingId, stockId, contentVersion, title, quantity, goodsCents, priceBasis, disclosureSnapshot,
                quotationId, fulfillmentMode, supplierId, supplierSkuCode, null);
    }
    public OrderLine(String lineId, String listingId, String stockId, long contentVersion, String title,
            int quantity, long goodsCents, String priceBasis, String disclosureSnapshot, String quotationId,
            String rawFulfillmentMode, String supplierId, String supplierSkuCode) {
        this(lineId, listingId, stockId, contentVersion, title, quantity, goodsCents, priceBasis, disclosureSnapshot,
                quotationId, FulfillmentMode.fromNullable(rawFulfillmentMode), supplierId, supplierSkuCode, null);
    }
    public OrderLine(String lineId, String listingId, String stockId, long contentVersion, String title,
            int quantity, long goodsCents, String priceBasis, String disclosureSnapshot, String quotationId) {
        this(lineId, listingId, stockId, contentVersion, title, quantity, goodsCents, priceBasis, disclosureSnapshot,
                quotationId, FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
    }
    public OrderLine withoutSupplierCost() {
        return supplierCostCents == null
                ? this
                : new OrderLine(lineId, listingId, stockId, contentVersion, title, quantity, goodsCents, priceBasis,
                        disclosureSnapshot, quotationId, fulfillmentMode, supplierId, supplierSkuCode, null);
    }
}
