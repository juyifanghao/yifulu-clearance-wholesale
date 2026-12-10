package com.yifulu.market.domain.identity.model.valobj;

import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.types.BusinessException;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 平台与商家固定角色枚举（取代旧动态 RBAC 4 表）。
 *
 * <p>数据库 {@code user_role} 仅存储 {@code (user_id, scope_type, scope_id, role_code)} 绑定关系；
 * 角色对应的受控权限集合在编译期固定，零动态角色定义表与权限修订号开销。
 */
public enum Role {
    // 平台域角色（4 项）
    ADMIN(
            "平台管理员",
            RoleScopeType.PLATFORM,
            Set.of(
                    PermissionCatalog.PLATFORM_MERCHANT_REVIEW,
                    PermissionCatalog.PLATFORM_CLEARANCE_REVIEW,
                    PermissionCatalog.PLATFORM_WHOLESALE_REVIEW,
                    PermissionCatalog.PLATFORM_CATALOG_MANAGE,
                    PermissionCatalog.PLATFORM_ORDER_READ,
                    PermissionCatalog.PLATFORM_AFTERSALES_DECIDE,
                    PermissionCatalog.PLATFORM_PAYMENT_VERIFY,
                    PermissionCatalog.PLATFORM_RECONCILIATION_READ,
                    PermissionCatalog.PLATFORM_ROLE_MANAGE,
                    PermissionCatalog.PLATFORM_AUDIT_READ)), REVIEWER(
                            "平台审核员",
                            RoleScopeType.PLATFORM,
                            Set.of(
                                    PermissionCatalog.PLATFORM_MERCHANT_REVIEW,
                                    PermissionCatalog.PLATFORM_CLEARANCE_REVIEW,
                                    PermissionCatalog.PLATFORM_WHOLESALE_REVIEW,
                                    PermissionCatalog.PLATFORM_CATALOG_MANAGE)), FINANCE(
                                            "平台财务",
                                            RoleScopeType.PLATFORM,
                                            Set.of(
                                                    PermissionCatalog.PLATFORM_PAYMENT_VERIFY,
                                                    PermissionCatalog.PLATFORM_RECONCILIATION_READ)), SUPPORT(
                                                            "平台客服",
                                                            RoleScopeType.PLATFORM,
                                                            Set.of(
                                                                    PermissionCatalog.PLATFORM_ORDER_READ,
                                                                    PermissionCatalog.PLATFORM_AFTERSALES_DECIDE)),

    // 商家域角色（3 项；店主主账号天然拥有全部商家域权限，不需写入 user_role）
    CATALOG(
            "商品运营",
            RoleScopeType.MERCHANT,
            Set.of(
                    PermissionCatalog.MERCHANT_CLEARANCE_CREATE,
                    PermissionCatalog.MERCHANT_CLEARANCE_EDIT,
                    PermissionCatalog.MERCHANT_WHOLESALE_CREATE,
                    PermissionCatalog.MERCHANT_WHOLESALE_EDIT,
                    PermissionCatalog.MERCHANT_INVENTORY_READ,
                    PermissionCatalog.MERCHANT_INVENTORY_ADJUST,
                    PermissionCatalog.MERCHANT_QUOTE_READ,
                    PermissionCatalog.MERCHANT_QUOTE_REPLY,
                    PermissionCatalog.MERCHANT_SHOP_EDIT)), FULFILLMENT(
                            "履约专员",
                            RoleScopeType.MERCHANT,
                            Set.of(
                                    PermissionCatalog.MERCHANT_INVENTORY_READ,
                                    PermissionCatalog.MERCHANT_ORDER_READ,
                                    PermissionCatalog.MERCHANT_ORDER_SHIP,
                                    PermissionCatalog.MERCHANT_PICKUP_VERIFY)), AFTERSALES(
                                            "售后专员",
                                            RoleScopeType.MERCHANT,
                                            Set.of(
                                                    PermissionCatalog.MERCHANT_ORDER_READ,
                                                    PermissionCatalog.MERCHANT_AFTERSALES_READ,
                                                    PermissionCatalog.MERCHANT_AFTERSALES_REVIEW,
                                                    PermissionCatalog.MERCHANT_REFUND_REQUEST));

    private static final Map<String, Role> BY_CODE = Arrays.stream(values())
            .collect(Collectors.toUnmodifiableMap(Role::code, role -> role));
    private static final List<Role> PLATFORM_ROLES = List.of(ADMIN, REVIEWER, FINANCE, SUPPORT);
    private static final List<Role> MERCHANT_ROLES = List.of(CATALOG, FULFILLMENT, AFTERSALES);

    private final String displayName;
    private final RoleScopeType scopeType;
    private final Set<String> permissions;

    Role(String displayName, RoleScopeType scopeType, Set<String> permissions) {
        this.displayName = displayName;
        this.scopeType = scopeType;
        this.permissions = Set.copyOf(permissions);
    }

    public String code() {
        return name();
    }

    public String displayName() {
        return displayName;
    }

    public RoleScopeType scopeType() {
        return scopeType;
    }

    public Set<String> permissions() {
        return permissions;
    }

    public StaticRoleView toView(String scopeId) {
        String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
        return new StaticRoleView(code(), 0L, scopeType.name(), normalizedScopeId, code(), displayName, permissions,
                true);
    }

    public static Optional<Role> tryParse(String code) {
        if (code == null || code.isBlank()) {
            return Optional.empty();
        }
        return Optional.ofNullable(BY_CODE.get(code.strip()));
    }

    public static Optional<Role> tryParse(RoleScopeType scopeType, String code) {
        if (scopeType == null) {
            return Optional.empty();
        }
        return tryParse(code).filter(role -> role.scopeType() == scopeType);
    }

    public static Role parse(RoleScopeType scopeType, String code) {
        return tryParse(scopeType, code)
                .orElseThrow(() -> new BusinessException(IdentityErrorCode.INVALID_ROLE_CODE));
    }

    public static List<Role> forScope(RoleScopeType scopeType) {
        if (scopeType == null) {
            return List.of();
        }
        return scopeType.isPlatform() ? PLATFORM_ROLES : MERCHANT_ROLES;
    }
}
