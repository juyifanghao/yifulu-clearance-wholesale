package com.yifulu.market.domain.identity.adapter.repository;

import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.identity.model.valobj.MerchantScope;
import com.yifulu.market.domain.identity.model.valobj.SupplierScope;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/**
 * 面向 {@code /api/me} 的关系型只读权限上下文快照。
 *
 * <p>单次加载以固定索引查询（≤ 4 条 SQL）聚合当前用户的平台权限、关联商家作用域（含店主直属与动态角色展开）
 * 及活跃供应商作用域，与全库商家数和供应商总数解耦。
 */
public record RelationalAccessContext(
        String userId,
        String login,
        String phone,
        boolean enabled,
        boolean admin,
        long platformRevision,
        Set<String> platformRoles,
        Set<String> platformPermissions,
        Map<String, MerchantScope> merchants,
        Map<String, SupplierScope> suppliers) {
    public RelationalAccessContext {
        userId = Checks.text(userId, "USER_ID", 80);
        login = Checks.text(login, "LOGIN", 100);
        phone = phone == null ? "" : phone.strip();
        platformRoles = platformRoles == null ? Set.of() : Set.copyOf(platformRoles);
        platformPermissions = platformPermissions == null ? Set.of() : Set.copyOf(platformPermissions);
        merchants = merchants == null
                ? Map.of()
                : Collections.unmodifiableMap(new LinkedHashMap<>(merchants));
        suppliers = suppliers == null
                ? Map.of()
                : Collections.unmodifiableMap(new LinkedHashMap<>(suppliers));
    }

    public RelationalAccessContext(
            String userId,
            String login,
            boolean enabled,
            boolean admin,
            long platformRevision,
            Set<String> platformRoles,
            Set<String> platformPermissions,
            Map<String, MerchantScope> merchants,
            Map<String, SupplierScope> suppliers) {
        this(userId, login, "", enabled, admin, platformRevision, platformRoles, platformPermissions, merchants,
                suppliers);
    }

    /**
     * 转换为现有领域层标准 {@link AccessContext} 值对象。
     *
     * <p>与 {@code AccessPolicy} 停用防线对齐：若账号已停用（{@code enabled == false}），
     * 强制抛出 {@link CommonErrorCode#ACCOUNT_DISABLED}，避免下游调用方遗漏检查。
     */
    public AccessContext toAccessContext() {
        BusinessException.require(enabled, CommonErrorCode.ACCOUNT_DISABLED);
        return new AccessContext(
                userId,
                login,
                phone,
                admin,
                platformRoles,
                platformPermissions,
                platformRevision,
                merchants,
                suppliers);
    }
}
