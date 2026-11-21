package com.yifulu.market.domain.identity;

import com.yifulu.market.types.Checks;
import static com.yifulu.market.types.BusinessException.require;

/** 买方作用域的不可变值对象；传入的组织 ID 必须由服务端再次鉴权。 */
public record BuyerRef(String type, String id) {
    public BuyerRef {
        require(java.util.Set.of("PERSONAL", "ORGANIZATION").contains(type), "INVALID_BUYER_TYPE");
        Checks.text(id, "BUYER_ID", 80);
    }
    public static BuyerRef personal(String userId) { return new BuyerRef("PERSONAL", userId); }
    public static BuyerRef organization(String orgId) { return new BuyerRef("ORGANIZATION", orgId); }
}
