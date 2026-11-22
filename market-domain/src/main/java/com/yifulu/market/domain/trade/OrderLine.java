package com.yifulu.market.domain.trade;
import com.yifulu.market.types.*;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;
/** 服务端成交快照；disclosureSnapshot 固化清单/成色/价规，不引用可被覆盖的商品描述；同时固化履约方式与供应商归属。 */
public record OrderLine(String lineId,String listingId,String stockId,long contentVersion,String title,
                        int quantity,long goodsCents,String priceBasis,String disclosureSnapshot,String quotationId,
                        String fulfillmentMode,String supplierId,String supplierSkuCode) {
    public OrderLine{
        Checks.text(lineId,"LINE",80);Checks.text(listingId,"LISTING",80);Checks.text(stockId,"STOCK",80);
        Checks.qty(quantity);Checks.amount(goodsCents);require(goodsCents>0,"PRICE_MUST_BE_POSITIVE");
        Checks.text(disclosureSnapshot,"SNAPSHOT",40000);
        fulfillmentMode=fulfillmentMode==null||fulfillmentMode.isBlank()?"COMPANY_WAREHOUSE":fulfillmentMode.strip();
        require(Set.of("COMPANY_WAREHOUSE","SUPPLIER_DROPSHIP").contains(fulfillmentMode),"INVALID_FULFILLMENT_MODE");
        supplierId=supplierId==null?"":supplierId.strip();
        supplierSkuCode=supplierSkuCode==null?"":supplierSkuCode.strip();
        if(fulfillmentMode.equals("SUPPLIER_DROPSHIP"))Checks.text(supplierId,"SUPPLIER_ID",80);
        else require(supplierId.isEmpty(),"WAREHOUSE_SUPPLIER_NOT_ALLOWED");
    }
    public OrderLine(String lineId,String listingId,String stockId,long contentVersion,String title,
                     int quantity,long goodsCents,String priceBasis,String disclosureSnapshot,String quotationId){
        this(lineId,listingId,stockId,contentVersion,title,quantity,goodsCents,priceBasis,disclosureSnapshot,quotationId,"COMPANY_WAREHOUSE","","");
    }
}
