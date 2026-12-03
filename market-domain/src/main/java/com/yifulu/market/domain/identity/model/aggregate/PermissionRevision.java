package com.yifulu.market.domain.identity.model.aggregate;

import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import static com.yifulu.market.types.BusinessException.require;

/** 权限与成员变更的单调递增修订号（按 PLATFORM 或具体 MERCHANT 作用域独立计数）。 */
@AggregateCode("PermissionRevision")
public record PermissionRevision(
        String id,
        long version,
        String scopeType,
        String scopeId,
        long revision,
        Instant updatedAt) implements Aggregate {
    public PermissionRevision {
        Checks.text(id, "REVISION_ID", 100);
        RoleScopeType parsedScope = RoleScopeType.parse(scopeType);
        scopeType = parsedScope.name();
        scopeId = parsedScope.normalizeScopeId(scopeId);
        require(revision >= 1, IdentityErrorCode.INVALID_PERMISSION_REVISION);
        require(updatedAt != null, IdentityErrorCode.TIMESTAMP_REQUIRED);
    }

    public RoleScopeType scopeTypeEnum() {
        return RoleScopeType.parse(scopeType);
    }

    public static String keyOf(RoleScopeType scopeType, String scopeId) {
        require(scopeType != null, IdentityErrorCode.INVALID_ROLE_SCOPE);
        return scopeType.isMerchant()
                ? RoleScopeType.MERCHANT.name() + ":" + scopeType.normalizeScopeId(scopeId)
                : RoleScopeType.PLATFORM.name();
    }

    public static String keyOf(String scopeType, String scopeId) {
        return keyOf(RoleScopeType.parse(scopeType), scopeId);
    }

    @Override
    public String merchantId() {
        return scopeTypeEnum().isMerchant() ? scopeId : "";
    }

    public PermissionRevision next(Instant now) {
        return new PermissionRevision(id, version + 1, scopeType, scopeId, revision + 1, now);
    }
}
