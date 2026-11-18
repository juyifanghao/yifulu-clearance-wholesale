package com.yifulu.market.domain.identity;

import com.yifulu.market.types.Checks;
import java.util.*;

/**
 * 每次请求从权威存储实时解析的不可变身份与数据作用域上下文。
 * 同一自然人可同时具备普通买家、一个或多个商家成员及平台角色，各作用域严格隔离不串联。
 */
public record AccessContext(
        String userId,
        String login,
        boolean admin,
        Set<String> platformRoles,
        Set<String> platformPermissions,
        long platformRevision,
        Map<String, MerchantScope> merchants
) {
    public AccessContext {
        Checks.text(userId, "USER_ID", 80);
        Checks.text(login, "LOGIN", 100);
        platformRoles = Set.copyOf(platformRoles);
        platformPermissions = Set.copyOf(platformPermissions);
        merchants = Collections.unmodifiableMap(new LinkedHashMap<>(merchants));
    }

    public boolean hasPlatformPermission(String permission) {
        return admin || platformPermissions.contains(permission);
    }

    public boolean hasMerchantPermission(String merchantId, String permission) {
        var scope = merchants.get(merchantId);
        return scope != null && scope.allows(permission);
    }

    public Set<WorkspaceType> availableWorkspaces() {
        var set = EnumSet.of(WorkspaceType.BUYER);
        if (admin || !platformPermissions.isEmpty()) set.add(WorkspaceType.PLATFORM);
        if (!merchants.isEmpty()) set.add(WorkspaceType.MERCHANT);
        return Collections.unmodifiableSet(set);
    }
}
