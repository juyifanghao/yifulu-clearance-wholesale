package com.yifulu.market.domain.identity.model.valobj;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 身份认证、账号生命周期与动态角色权限领域错误码。 */
public enum IdentityErrorCode implements ErrorCode {
    ACCOUNT_HAS_ACTIVE_OBLIGATIONS(ErrorCategory.CONFLICT,
            true), ADMIN_CANNOT_BE_CHANGED_HERE, BOOTSTRAP_CONFIG_REQUIRED, INVALID_CONFIRMATION, INVALID_LOGIN, INVALID_PERMISSION_REVISION, INVALID_PLATFORM_ROLES, INVALID_ROLE_CODE, INVALID_ROLE_SCOPE, LAST_ADMIN_CANNOT_BE_REMOVED(
                    ErrorCategory.CONFLICT,
                    true), LOGIN_ALREADY_EXISTS, PHONE_ALREADY_BOUND(ErrorCategory.CONFLICT,
                            true), PRESET_ROLE_IMMUTABLE, RESERVED_LOGIN, ROLE_CODE_CONFLICT(
                                    ErrorCategory.CONFLICT,
                                    true), ROLE_DISABLED, ROLE_PERMISSION_SCOPE_MISMATCH, ROLE_SCOPE_MISMATCH, TARGET_ACCOUNT_DISABLED, TIMESTAMP_REQUIRED, UNKNOWN_PERMISSION_CODE, WECHAT_LOGIN_NOT_CONFIGURED(
                                            ErrorCategory.SERVICE_UNAVAILABLE, true);

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    IdentityErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    IdentityErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    IdentityErrorCode(ErrorCategory category, boolean definiteRejection) {
        this.category = category;
        this.definiteRejection = definiteRejection;
    }

    @Override
    public String code() {
        return name();
    }

    @Override
    public ErrorCategory category() {
        return category;
    }

    @Override
    public boolean definiteRejection() {
        return definiteRejection;
    }
}
