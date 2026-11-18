package com.yifulu.market.domain.trade;
import com.yifulu.market.types.*;
import static com.yifulu.market.types.BusinessException.require;
/** 订单保存地址快照，不依赖用户后续修改地址。具体地址不返回公开商品目录。 */
public record Delivery(String method,String receiver,String phone,String address) {
    public Delivery{
        require(java.util.Set.of("SHIP","PICKUP").contains(method),"INVALID_DELIVERY");
        Checks.text(receiver,"RECEIVER",80);Checks.text(phone,"PHONE",40);Checks.text(address,"ADDRESS",500);
    }
}
