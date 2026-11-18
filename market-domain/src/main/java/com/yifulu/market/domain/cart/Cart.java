package com.yifulu.market.domain.cart;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 车内只保存购买意图。跨商家可存放，结算必须选择一个商家；清仓不通过车占库存。 */
public record Cart(String id,long version,String ownerId,List<Item> items) implements Aggregate {
    public record Item(String offerId,String merchantId,int quantity,long seenVersion){public Item{Checks.qty(quantity);}}
    public Cart{items=List.copyOf(items);require(items.size()<=100,"CART_LIMIT");require(items.stream().map(Item::offerId).distinct().count()==items.size(),"DUPLICATE_CART_ITEM");}
    public Cart change(String offer,String merchant,int quantity,long seenVersion){
        var updated=new ArrayList<>(items);updated.removeIf(x->x.offerId().equals(offer));
        if(quantity>0)updated.add(new Item(offer,merchant,quantity,seenVersion));else require(quantity==0,"INVALID_QUANTITY");
        return new Cart(id,version+1,ownerId,updated);
    }
}
