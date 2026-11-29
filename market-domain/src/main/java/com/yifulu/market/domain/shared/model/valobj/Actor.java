package com.yifulu.market.domain.shared.model.valobj;
import com.yifulu.market.types.Checks;
/** 仅由认证适配器构造；商家与平台权限每次从权威用户/商家聚合重新读取。 */
public record Actor(String userId) {
    public Actor {
        Checks.text(userId, "USER_ID", 80);
    }
}
