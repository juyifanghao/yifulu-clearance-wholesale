package com.yifulu.market.domain.identity.service;

import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import java.util.Collections;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Collectors;

/**
 * 服务端受控权限目录。
 *
 * 菜单可以动态排序和隐藏，但权限码必须来自这个目录，避免把任意字符串
 * 或前端路由误当成服务端授权。后续 SDD-014 的 Role/RolePermission 持久化
 * 只负责组合这些权限，不允许创建新的可执行权限。
 */
public final class PermissionCatalog {
    // 平台域受控权限码（10 项）
    public static final String PLATFORM_MERCHANT_REVIEW = "platform.merchant.review";
    public static final String PLATFORM_CLEARANCE_REVIEW = "platform.clearance.review";
    public static final String PLATFORM_WHOLESALE_REVIEW = "platform.wholesale.review";
    public static final String PLATFORM_CATALOG_MANAGE = "platform.catalog.manage";
    public static final String PLATFORM_ORDER_READ = "platform.order.read";
    public static final String PLATFORM_AFTERSALES_DECIDE = "platform.aftersales.decide";
    public static final String PLATFORM_PAYMENT_VERIFY = "platform.payment.verify";
    public static final String PLATFORM_RECONCILIATION_READ = "platform.reconciliation.read";
    public static final String PLATFORM_ROLE_MANAGE = "platform.role.manage";
    public static final String PLATFORM_AUDIT_READ = "platform.audit.read";

    // 商家域受控权限码（16 项）
    public static final String MERCHANT_CLEARANCE_CREATE = "merchant.clearance.create";
    public static final String MERCHANT_CLEARANCE_EDIT = "merchant.clearance.edit";
    public static final String MERCHANT_WHOLESALE_CREATE = "merchant.wholesale.create";
    public static final String MERCHANT_WHOLESALE_EDIT = "merchant.wholesale.edit";
    public static final String MERCHANT_INVENTORY_READ = "merchant.inventory.read";
    public static final String MERCHANT_INVENTORY_ADJUST = "merchant.inventory.adjust";
    public static final String MERCHANT_QUOTE_READ = "merchant.quote.read";
    public static final String MERCHANT_QUOTE_REPLY = "merchant.quote.reply";
    public static final String MERCHANT_ORDER_READ = "merchant.order.read";
    public static final String MERCHANT_ORDER_SHIP = "merchant.order.ship";
    public static final String MERCHANT_PICKUP_VERIFY = "merchant.pickup.verify";
    public static final String MERCHANT_AFTERSALES_READ = "merchant.aftersales.read";
    public static final String MERCHANT_AFTERSALES_REVIEW = "merchant.aftersales.review";
    public static final String MERCHANT_REFUND_REQUEST = "merchant.refund.request";
    public static final String MERCHANT_STAFF_MANAGE = "merchant.staff.manage";
    public static final String MERCHANT_SHOP_EDIT = "merchant.shop.edit";

    // 系统预置角色标识（自定义企业角色编码仍由 RoleDefinition 动态管理）
    public static final String ROLE_ADMIN = "ADMIN";
    public static final String ROLE_REVIEWER = "REVIEWER";
    public static final String ROLE_FINANCE = "FINANCE";
    public static final String ROLE_SUPPORT = "SUPPORT";
    public static final String ROLE_OWNER = "OWNER";
    public static final String ROLE_CATALOG = "CATALOG";
    public static final String ROLE_FULFILLMENT = "FULFILLMENT";
    public static final String ROLE_AFTERSALES = "AFTERSALES";

    public static final Set<String> ALL = Set.of(
            PLATFORM_MERCHANT_REVIEW, PLATFORM_CLEARANCE_REVIEW, PLATFORM_WHOLESALE_REVIEW,
            PLATFORM_CATALOG_MANAGE, PLATFORM_ORDER_READ, PLATFORM_AFTERSALES_DECIDE,
            PLATFORM_PAYMENT_VERIFY, PLATFORM_RECONCILIATION_READ, PLATFORM_ROLE_MANAGE, PLATFORM_AUDIT_READ,
            MERCHANT_CLEARANCE_CREATE, MERCHANT_CLEARANCE_EDIT, MERCHANT_WHOLESALE_CREATE,
            MERCHANT_WHOLESALE_EDIT, MERCHANT_INVENTORY_READ, MERCHANT_INVENTORY_ADJUST,
            MERCHANT_QUOTE_READ, MERCHANT_QUOTE_REPLY, MERCHANT_ORDER_READ,
            MERCHANT_ORDER_SHIP, MERCHANT_PICKUP_VERIFY, MERCHANT_AFTERSALES_READ,
            MERCHANT_AFTERSALES_REVIEW, MERCHANT_REFUND_REQUEST, MERCHANT_STAFF_MANAGE, MERCHANT_SHOP_EDIT);

    private static final Map<String, Set<String>> PLATFORM = Map.of(
            ROLE_REVIEWER,
            Set.of(PLATFORM_MERCHANT_REVIEW, PLATFORM_CLEARANCE_REVIEW, PLATFORM_WHOLESALE_REVIEW,
                    PLATFORM_CATALOG_MANAGE),
            ROLE_FINANCE, Set.of(PLATFORM_PAYMENT_VERIFY, PLATFORM_RECONCILIATION_READ),
            ROLE_SUPPORT, Set.of(PLATFORM_ORDER_READ, PLATFORM_AFTERSALES_DECIDE));
    private static final Map<String, Set<String>> MERCHANT = Map.of(
            ROLE_CATALOG,
            Set.of(MERCHANT_CLEARANCE_CREATE, MERCHANT_CLEARANCE_EDIT, MERCHANT_WHOLESALE_CREATE,
                    MERCHANT_WHOLESALE_EDIT, MERCHANT_INVENTORY_READ, MERCHANT_INVENTORY_ADJUST,
                    MERCHANT_QUOTE_READ, MERCHANT_QUOTE_REPLY, MERCHANT_SHOP_EDIT),
            ROLE_FULFILLMENT,
            Set.of(MERCHANT_INVENTORY_READ, MERCHANT_ORDER_READ, MERCHANT_ORDER_SHIP, MERCHANT_PICKUP_VERIFY),
            ROLE_AFTERSALES,
            Set.of(MERCHANT_ORDER_READ, MERCHANT_AFTERSALES_READ, MERCHANT_AFTERSALES_REVIEW, MERCHANT_REFUND_REQUEST));

    private static final Set<String> PLATFORM_ALL = ALL.stream()
            .filter(x -> x.startsWith("platform."))
            .collect(Collectors.toUnmodifiableSet());
    private static final Set<String> MERCHANT_ALL = ALL.stream()
            .filter(x -> x.startsWith("merchant."))
            .collect(Collectors.toUnmodifiableSet());

    private PermissionCatalog() {
    }

    public static Set<String> platformAll() {
        return PLATFORM_ALL;
    }

    public static Set<String> merchantAll() {
        return MERCHANT_ALL;
    }

    public static Set<String> platformPreset(String code) {
        if (ROLE_ADMIN.equals(code)) {
            return PLATFORM_ALL;
        }
        return PLATFORM.get(code);
    }

    public static Set<String> merchantPreset(String code) {
        return MERCHANT.get(code);
    }

    public static boolean isPreset(RoleScopeType scopeType, String code) {
        if (scopeType == null) {
            return false;
        }
        return scopeType.isPlatform() ? platformPreset(code) != null : merchantPreset(code) != null;
    }

    public static boolean isPreset(String scopeType, String code) {
        return isPreset(RoleScopeType.parse(scopeType), code);
    }

    public static Set<String> preset(RoleScopeType scopeType, String code) {
        var permissions = scopeType != null && scopeType.isPlatform() ? platformPreset(code) : merchantPreset(code);
        if (scopeType == null || permissions == null) {
            throw new IllegalArgumentException("Unknown preset role " + scopeType + ":" + code);
        }
        return permissions;
    }

    public static Set<String> preset(String scopeType, String code) {
        return preset(RoleScopeType.parse(scopeType), code);
    }

    public static Set<String> platform(Set<String> roles) {
        if (roles.contains(ROLE_ADMIN)) {
            return PLATFORM_ALL;
        }
        var permissions = new TreeSet<String>();
        roles.forEach(role -> permissions.addAll(PLATFORM.getOrDefault(role, Set.of())));
        return Collections.unmodifiableSet(permissions);
    }

    public static Set<String> merchant(Set<String> roles, boolean owner) {
        if (owner) {
            return MERCHANT_ALL;
        }
        var permissions = new TreeSet<String>();
        roles.forEach(role -> {
            if (MERCHANT.containsKey(role)) {
                permissions.addAll(MERCHANT.get(role));
            } else if (ALL.contains(role)) {
                permissions.add(role);
            }
        });
        return Collections.unmodifiableSet(permissions);
    }

    public static boolean merchantAllows(Set<String> roles, String permission) {
        return roles.contains(permission) || roles.contains(ROLE_OWNER)
                || roles.stream().anyMatch(role -> MERCHANT.getOrDefault(role, Set.of()).contains(permission));
    }
}
