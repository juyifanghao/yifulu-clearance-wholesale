package com.yifulu.market.domain.trade;
import com.yifulu.market.types.*;
/** 服务端成交快照；disclosureSnapshot 固化清单/成色/价规，不引用可被覆盖的商品描述。 */
public record OrderLine(String lineId,String listingId,String stockId,long contentVersion,String title,
                        int quantity,long goodsCents,String priceBasis,String disclosureSnapshot,String quotationId) {
    public OrderLine{Checks.text(lineId,"LINE",80);Checks.text(listingId,"LISTING",80);Checks.text(stockId,"STOCK",80);Checks.qty(quantity);Checks.amount(goodsCents);BusinessException.require(goodsCents>0,"PRICE_MUST_BE_POSITIVE");Checks.text(disclosureSnapshot,"SNAPSHOT",40000);}
}
