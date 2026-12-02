package com.yifulu.market.domain.identity.model.valobj;

import java.util.Optional;

/**
 * 身份与权限聚合（{@code UserAccount}、{@code RoleDefinition}、{@code RoleBinding}）的规范启停状态投影。
 * 由聚合 {@code boolean enabled} 派生并用于仓储状态索引查询，不作为客户端外部请求枚举，不引入额外业务错误码。
 */
public enum AccountLifecycleState {
    ACTIVE, DISABLED;

    public static AccountLifecycleState fromEnabled(boolean enabled) {
        return enabled ? ACTIVE : DISABLED;
    }

    public static Optional<AccountLifecycleState> tryParse(String raw) {
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        String normalized = raw.strip();
        for (AccountLifecycleState value : values()) {
            if (value.name().equals(normalized)) {
                return Optional.of(value);
            }
        }
        return Optional.empty();
    }

    public static AccountLifecycleState parse(String raw) {
        return tryParse(raw).orElseThrow(
                () -> new IllegalArgumentException("Invalid account lifecycle state: " + raw));
    }

    public boolean isActive() {
        return this == ACTIVE;
    }

    public boolean isDisabled() {
        return this == DISABLED;
    }

    public boolean isEnabled() {
        return this == ACTIVE;
    }
}
