package com.yifulu.market.domain.identity.model.valobj;

import com.yifulu.market.types.Checks;
import java.util.Collections;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/**
 * 每次请求从权威存储实时解析的不可变身份与数据作用域上下文。
 * 同一自然人可同时具备普通买家、一个或多个商家成员、代发供应商成员及平台角色，各作用域严格隔离不串联。
 */
public record AccessContext(
        String userId,
        String login,
        String phone,
        boolean admin,
        Set<String> platformRoles,
        Set<String> platformPermissions,
        long platformRevision,
        Map<String, MerchantScope> merchants,
        Map<String, SupplierScope> suppliers) {
    public AccessContext {
        Checks.text(userId, "USER_ID", 80);
        Checks.text(login, "LOGIN", 100);
        phone = phone == null ? "" : phone.strip();
        platformRoles = Set.copyOf(platformRoles);
        platformPermissions = Set.copyOf(platformPermissions);
        merchants = Collections.unmodifiableMap(new LinkedHashMap<>(merchants));
        suppliers = suppliers == null ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(suppliers));
    }

    public AccessContext(
            String userId,
            String login,
            boolean admin,
            Set<String> platformRoles,
            Set<String> platformPermissions,
            long platformRevision,
            Map<String, MerchantScope> merchants,
            Map<String, SupplierScope> suppliers) {
        this(userId, login, "", admin, platformRoles, platformPermissions, platformRevision, merchants, suppliers);
    }

    public AccessContext(
            String userId,
            String login,
            boolean admin,
            Set<String> platformRoles,
            Set<String> platformPermissions,
            long platformRevision,
            Map<String, MerchantScope> merchants) {
        this(userId, login, "", admin, platformRoles, platformPermissions, platformRevision, merchants, Map.of());
    }

    public boolean hasPlatformPermission(String permission) {
        return admin || platformPermissions.contains(permission);
    }

    public boolean hasMerchantPermission(String merchantId, String permission) {
        var scope = merchants.get(merchantId);
        return scope != null && scope.allows(permission);
    }

    public boolean hasPermission(RoleScopeType scopeType, String scopeId, String permission) {
        if (scopeType == null) {
            return false;
        }
        return scopeType.isPlatform()
                ? hasPlatformPermission(permission)
                : hasMerchantPermission(scopeId, permission);
    }

    public boolean hasActiveSupplier(String supplierId) {
        var scope = suppliers.get(supplierId);
        return scope != null && scope.isActive();
    }

    public Set<WorkspaceType> availableWorkspaces() {
        var set = EnumSet.of(WorkspaceType.BUYER);
        if (admin || !platformPermissions.isEmpty())
            set.add(WorkspaceType.PLATFORM);
        if (!merchants.isEmpty())
            set.add(WorkspaceType.MERCHANT);
        if (suppliers.values().stream().anyMatch(SupplierScope::isActive))
            set.add(WorkspaceType.SUPPLIER);
        return Collections.unmodifiableSet(set);
    }
}
