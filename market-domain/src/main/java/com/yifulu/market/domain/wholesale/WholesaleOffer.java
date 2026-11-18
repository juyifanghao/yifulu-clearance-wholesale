package com.yifulu.market.domain.wholesale;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 一个可售 SKU 的供货政策；spuId 用于商品分组，offerId 是库存与订单引用。 */
public record WholesaleOffer(String id,long version,String merchantId,String spuId,String skuCode,
                             String title,String category,String unit,int minOrderQty,int purchaseStep,
                             List<Tier> tiers,String mixedGroupId,Set<String> deliveryMethods,long deliveryFeeCents,
                             String description,List<String> images) implements Aggregate {
    public record Tier(int threshold,long unitPriceCents){public Tier{Checks.qty(threshold);Checks.amount(unitPriceCents);require(unitPriceCents>0,"PRICE_MUST_BE_POSITIVE");}}
    public WholesaleOffer{
        Checks.text(id,"ID",80);Checks.text(merchantId,"MERCHANT",80);Checks.text(spuId,"SPU",80);Checks.text(skuCode,"SKU",80);
        Checks.text(title,"TITLE",160);Checks.text(category,"CATEGORY",80);Checks.text(unit,"UNIT",30);Checks.qty(minOrderQty);Checks.qty(purchaseStep);
        tiers=List.copyOf(tiers);require(!tiers.isEmpty()&&tiers.size()<=30,"INVALID_TIERS");
        // 基础档必须覆盖 1 件，保证显式混批豁免起批时仍有价格；起批规则另行执行。
        require(tiers.get(0).threshold()==1,"FIRST_TIER_MUST_START_AT_ONE");
        for(int i=1;i<tiers.size();i++){require(tiers.get(i).threshold()>tiers.get(i-1).threshold(),"TIERS_NOT_STRICTLY_INCREASING");require(tiers.get(i).unitPriceCents()<=tiers.get(i-1).unitPriceCents(),"TIER_PRICE_INCREASE");}
        mixedGroupId=mixedGroupId==null?"":mixedGroupId;
        deliveryMethods=Set.copyOf(deliveryMethods);require(!deliveryMethods.isEmpty()&&Set.of("SHIP","PICKUP").containsAll(deliveryMethods),"INVALID_DELIVERY");
        Checks.amount(deliveryFeeCents);Checks.text(description,"DESCRIPTION",3000);images=List.copyOf(images);require(!images.isEmpty()&&images.size()<=12,"IMAGES_REQUIRED");
    }
    public long unitPrice(int quantity,boolean waiveMinimum){
        Checks.qty(quantity);
        if(waiveMinimum)require(quantity%purchaseStep==0,"INVALID_PURCHASE_STEP");
        else{require(quantity>=minOrderQty,"BELOW_MINIMUM");require((quantity-minOrderQty)%purchaseStep==0,"INVALID_PURCHASE_STEP");}
        return tierPrice(quantity);
    }
    public long tierPrice(int quantity){Checks.qty(quantity);long price=tiers.get(0).unitPriceCents();for(var tier:tiers)if(quantity>=tier.threshold())price=tier.unitPriceCents();return price;}
    public WholesaleOffer reprice(int minimum,int step,List<Tier> prices){return new WholesaleOffer(id,version+1,merchantId,spuId,skuCode,title,category,unit,minimum,step,prices,mixedGroupId,deliveryMethods,deliveryFeeCents,description,images);}
}
