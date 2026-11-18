package com.yifulu.market.domain.catalog;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 清仓批次只维护物理组成/销售定义；可售、预占、已售数量由 InventoryItem 唯一维护。 */
public record ClearanceLot(String id,long version,String merchantId,String title,String category,
                           String saleMode,List<AssetLine> assets,long unitOrLotPriceCents,
                           boolean negotiable,Disclosure disclosure,Set<String> deliveryMethods,
                           long deliveryFeeCents,Instant expiresAt) implements Aggregate {
    public record AssetLine(String assetRef,String name,int quantity,String unit){
        public AssetLine{Checks.text(assetRef,"ASSET_REF",100);Checks.text(name,"ASSET_NAME",200);Checks.qty(quantity);Checks.text(unit,"UNIT",30);}
    }
    public ClearanceLot{
        Checks.text(id,"ID",80);Checks.text(merchantId,"MERCHANT",80);Checks.text(title,"TITLE",160);Checks.text(category,"CATEGORY",80);
        require(Set.of("PIECE","TAKE_ALL").contains(saleMode),"INVALID_SALE_MODE");
        assets=List.copyOf(assets);require(!assets.isEmpty()&&assets.size()<=100,"INVALID_ASSET_LINES");
        require(assets.stream().map(AssetLine::assetRef).distinct().count()==assets.size(),"DUPLICATE_ASSET");
        // 首期 PIECE 是一个同质资产行。异构拆售应新建明确的资产行发布，不能称模糊的一件。
        require(!saleMode.equals("PIECE")||assets.size()==1,"PIECE_REQUIRES_HOMOGENEOUS_ASSET");
        Checks.amount(unitOrLotPriceCents);require(unitOrLotPriceCents>0,"PRICE_MUST_BE_POSITIVE");
        Checks.notNull(disclosure,"DISCLOSURE");deliveryMethods=Set.copyOf(deliveryMethods);
        require(!deliveryMethods.isEmpty()&&Set.of("SHIP","PICKUP").containsAll(deliveryMethods),"INVALID_DELIVERY");
        Checks.amount(deliveryFeeCents);Checks.notNull(expiresAt,"EXPIRY");
    }
    public int sellableUnits(){return saleMode.equals("TAKE_ALL")?1:assets.get(0).quantity();}
    public long total(int units){Checks.qty(units);require(!saleMode.equals("TAKE_ALL")||units==1,"TAKE_ALL_REQUIRES_ONE_LOT");return new Money(unitOrLotPriceCents).multiply(units).cents();}
}
