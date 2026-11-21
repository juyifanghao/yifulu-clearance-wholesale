package com.yifulu.market.domain.identity;

import com.yifulu.market.types.Checks;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

/**
 * 不可歧义的买方作用域。
 *
 * 本值对象本身不证明权限；组织 ID 必须在实际业务事务中重新校验
 * 当前成员资格、权限和状态。
 */
public record BuyerRef(String type, String id) {
    public BuyerRef {
        require(Set.of("PERSONAL", "ORGANIZATION").contains(type), "INVALID_BUYER_TYPE");
        Checks.text(id, "BUYER_ID", 80);
    }

    public static BuyerRef personal(String userId) {
        return new BuyerRef("PERSONAL", userId);
    }

    public static BuyerRef organization(String organizationId) {
        return new BuyerRef("ORGANIZATION", organizationId);
    }
}
