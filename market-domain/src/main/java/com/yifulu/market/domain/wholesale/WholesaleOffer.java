package com.yifulu.market.domain.wholesale;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 一个可售 SKU 的供货政策；spuId 用于同商品多规格分组，offerId 是库存与订单引用。 */
public record WholesaleOffer(String id,long version,String merchantId,String spuId,String skuCode,
                             String title,String category,String unit,int minOrderQty,int purchaseStep,
                             List<Tier> tiers,String mixedGroupId,Set<String> deliveryMethods,long deliveryFeeCents,
                             String description,List<String> images,Map<String,String> specs) implements Aggregate {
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
        if(specs==null||specs.isEmpty())specs=Map.of();
        else{
            require(specs.size()<=10,"TOO_MANY_SPECS");
            var normalized=new TreeMap<String,String>();
            specs.forEach((k,v)->normalized.put(Checks.text(k,"SPEC_NAME",40),Checks.text(v,"SPEC_VALUE",80)));
            specs=Collections.unmodifiableMap(normalized);
        }
    }
    public WholesaleOffer(String id,long version,String merchantId,String spuId,String skuCode,
                          String title,String category,String unit,int minOrderQty,int purchaseStep,
                          List<Tier> tiers,String mixedGroupId,Set<String> deliveryMethods,long deliveryFeeCents,
                          String description,List<String> images){
        this(id,version,merchantId,spuId,skuCode,title,category,unit,minOrderQty,purchaseStep,tiers,mixedGroupId,deliveryMethods,deliveryFeeCents,description,images,Map.of());
    }
    public long unitPrice(int quantity,boolean waiveMinimum){
        Checks.qty(quantity);
        if(waiveMinimum)require(quantity%purchaseStep==0,"INVALID_PURCHASE_STEP");
        else{require(quantity>=minOrderQty,"BELOW_MINIMUM");require((quantity-minOrderQty)%purchaseStep==0,"INVALID_PURCHASE_STEP");}
        return tierPrice(quantity);
    }
    public Tier matchedTier(int quantity){Checks.qty(quantity);Tier matched=tiers.get(0);for(var tier:tiers)if(quantity>=tier.threshold())matched=tier;return matched;}
    public long tierPrice(int quantity){return matchedTier(quantity).unitPriceCents();}
    public WholesaleOffer reprice(int minimum,int step,List<Tier> prices){return new WholesaleOffer(id,version+1,merchantId,spuId,skuCode,title,category,unit,minimum,step,prices,mixedGroupId,deliveryMethods,deliveryFeeCents,description,images,specs);}
    public WholesaleOffer revise(String newTitle,String newDescription,List<String> newImages,Set<String> methods,long feeCents,Map<String,String> newSpecs){
        return new WholesaleOffer(id,version+1,merchantId,spuId,skuCode,newTitle,category,unit,minOrderQty,purchaseStep,tiers,mixedGroupId,methods,feeCents,newDescription,newImages,newSpecs==null?specs:newSpecs);
    }
}
