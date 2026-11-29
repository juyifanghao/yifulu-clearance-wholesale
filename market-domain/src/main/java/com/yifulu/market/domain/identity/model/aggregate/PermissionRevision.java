package com.yifulu.market.domain.identity.model.aggregate;

import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.Set;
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
        require(Set.of("PLATFORM", "MERCHANT").contains(scopeType), "INVALID_ROLE_SCOPE");
        if (scopeType.equals("MERCHANT"))
            Checks.text(scopeId, "ROLE_SCOPE_ID", 80);
        else
            scopeId = "";
        require(revision >= 1, "INVALID_PERMISSION_REVISION");
        Objects.requireNonNull(updatedAt);
    }

    private static final class Objects {
        static <T> void requireNonNull(T v) {
            require(v != null, "TIMESTAMP_REQUIRED");
        }
    }

    public static String keyOf(String scopeType, String scopeId) {
        return scopeType.equals("MERCHANT") ? "MERCHANT:" + Checks.text(scopeId, "ROLE_SCOPE_ID", 80) : "PLATFORM";
    }

    @Override
    public String merchantId() {
        return scopeType.equals("MERCHANT") ? scopeId : "";
    }

    public PermissionRevision next(Instant now) {
        return new PermissionRevision(id, version + 1, scopeType, scopeId, revision + 1, now);
    }
}
