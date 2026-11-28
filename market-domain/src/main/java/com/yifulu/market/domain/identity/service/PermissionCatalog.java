package com.yifulu.market.domain.identity.service;

import java.util.*;

/**
 * 服务端受控权限目录。
 *
 * 菜单可以动态排序和隐藏，但权限码必须来自这个目录，避免把任意字符串
 * 或前端路由误当成服务端授权。后续 SDD-014 的 Role/RolePermission 持久化
 * 只负责组合这些权限，不允许创建新的可执行权限。
 */
public final class PermissionCatalog {
    public static final Set<String> ALL = Set.of(
            "platform.merchant.review", "platform.clearance.review", "platform.wholesale.review",
            "platform.catalog.manage", "platform.order.read", "platform.aftersales.decide",
            "platform.payment.verify", "platform.reconciliation.read", "platform.role.manage", "platform.audit.read",
            "merchant.clearance.create", "merchant.clearance.edit", "merchant.wholesale.create",
            "merchant.wholesale.edit", "merchant.inventory.read", "merchant.inventory.adjust",
            "merchant.quote.read", "merchant.quote.reply", "merchant.order.read",
            "merchant.order.ship", "merchant.pickup.verify", "merchant.aftersales.read",
            "merchant.aftersales.review", "merchant.refund.request", "merchant.staff.manage", "merchant.shop.edit");

    private static final Map<String, Set<String>> PLATFORM = Map.of(
            "REVIEWER",
            Set.of("platform.merchant.review", "platform.clearance.review", "platform.wholesale.review",
                    "platform.catalog.manage"),
            "FINANCE", Set.of("platform.payment.verify", "platform.reconciliation.read"),
            "SUPPORT", Set.of("platform.order.read", "platform.aftersales.decide"));
    private static final Map<String, Set<String>> MERCHANT = Map.of(
            "CATALOG",
            Set.of("merchant.clearance.create", "merchant.clearance.edit", "merchant.wholesale.create",
                    "merchant.wholesale.edit", "merchant.inventory.read", "merchant.inventory.adjust",
                    "merchant.quote.read", "merchant.quote.reply", "merchant.shop.edit"),
            "FULFILLMENT",
            Set.of("merchant.inventory.read", "merchant.order.read", "merchant.order.ship", "merchant.pickup.verify"),
            "AFTERSALES", Set.of("merchant.order.read", "merchant.aftersales.read", "merchant.aftersales.review",
                    "merchant.refund.request"));

    private PermissionCatalog() {
    }

    public static Set<String> platformPreset(String code) {
        if (code.equals("ADMIN")) {
            return ALL.stream().filter(x -> x.startsWith("platform."))
                    .collect(java.util.stream.Collectors.toUnmodifiableSet());
        }
        return PLATFORM.get(code);
    }

    public static Set<String> merchantPreset(String code) {
        return MERCHANT.get(code);
    }

    public static boolean isPreset(String scopeType, String code) {
        return scopeType.equals("PLATFORM") ? platformPreset(code) != null : merchantPreset(code) != null;
    }

    public static Set<String> preset(String scopeType, String code) {
        var permissions = scopeType.equals("PLATFORM") ? platformPreset(code) : merchantPreset(code);
        if (permissions == null) {
            throw new IllegalArgumentException("Unknown preset role " + scopeType + ":" + code);
        }
        return permissions;
    }

    public static Set<String> platform(Set<String> roles) {
        if (roles.contains("ADMIN"))
            return ALL;
        var permissions = new TreeSet<String>();
        roles.forEach(role -> permissions.addAll(PLATFORM.getOrDefault(role, Set.of())));
        return Collections.unmodifiableSet(permissions);
    }

    public static Set<String> merchant(Set<String> roles, boolean owner) {
        if (owner)
            return ALL.stream().filter(x -> x.startsWith("merchant."))
                    .collect(java.util.stream.Collectors.toUnmodifiableSet());
        var permissions = new TreeSet<String>();
        roles.forEach(role -> {
            if (MERCHANT.containsKey(role))
                permissions.addAll(MERCHANT.get(role));
            else if (ALL.contains(role))
                permissions.add(role);
        });
        return Collections.unmodifiableSet(permissions);
    }

    public static boolean merchantAllows(Set<String> roles, String permission) {
        return roles.contains(permission) || roles.contains("OWNER")
                || roles.stream().anyMatch(role -> MERCHANT.getOrDefault(role, Set.of()).contains(permission));
    }
}
