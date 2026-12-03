package com.yifulu.market.domain.identity.model.valobj;

import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CodedEnum;

/** 权限角色与修订号的数据作用域类型：平台级（无 scopeId） vs 商家级（必须绑定具体 merchantId）。 */
public enum RoleScopeType implements CodedEnum {
    PLATFORM, MERCHANT;

    @Override
    public ErrorCode invalidError() {
        return IdentityErrorCode.INVALID_ROLE_SCOPE;
    }

    public static RoleScopeType parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(IdentityErrorCode.INVALID_ROLE_SCOPE);
        }
        String normalized = raw.strip();
        for (RoleScopeType value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(IdentityErrorCode.INVALID_ROLE_SCOPE);
    }

    public boolean isPlatform() {
        return this == PLATFORM;
    }

    public boolean isMerchant() {
        return this == MERCHANT;
    }

    /** 对应作用域允许授予的权限码前缀。 */
    public String permissionPrefix() {
        return isPlatform() ? "platform." : "merchant.";
    }

    /** 规范化作用域归属标识：商家级要求非空合法 ID，平台级固定为空字符串。 */
    public String normalizeScopeId(String scopeId) {
        return isMerchant() ? Checks.text(scopeId, "ROLE_SCOPE_ID", 80) : "";
    }
}
