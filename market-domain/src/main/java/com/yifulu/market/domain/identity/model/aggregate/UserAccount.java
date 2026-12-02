package com.yifulu.market.domain.identity.model.aggregate;
import com.yifulu.market.domain.identity.model.valobj.AccountLifecycleState;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.*;
import java.util.*;
/** platformRoles 仅保留旧快照兼容；运行时授权统一来自 RoleBinding。 */
@AggregateCode("UserAccount")
public record UserAccount(String id, long version, String login, String passwordHash, String openId,
        Set<String> platformRoles, boolean enabled) implements Aggregate {
    public UserAccount {
        Checks.text(id, "ID", 80);
        Checks.text(login, "LOGIN", 100);
        platformRoles = Set.copyOf(platformRoles);
    }

    public AccountLifecycleState stateEnum() {
        return AccountLifecycleState.fromEnabled(enabled);
    }

    public boolean isAnonymizedDeleted() {
        return login.startsWith("deleted_");
    }

    @Override
    public String ownerId() {
        return id;
    }

    @Override
    public String state() {
        return stateEnum().name();
    }
    @Deprecated
    public boolean has(String role) {
        return enabled && (platformRoles.contains(role) || platformRoles.contains("ADMIN"));
    }
    @Deprecated
    public Set<String> permissions() {
        return enabled ? PermissionCatalog.platform(platformRoles) : Set.of();
    }
    @Deprecated
    public boolean can(String permission) {
        return enabled && (has("ADMIN") || permissions().contains(permission));
    }
    public UserAccount changeRoles(Set<String> roles) {
        return new UserAccount(id, version + 1, login, passwordHash, openId, roles, enabled);
    }
    public UserAccount setEnabled(boolean nextEnabled) {
        return new UserAccount(id, version + 1, login, passwordHash, openId, platformRoles, nextEnabled);
    }
    public UserAccount disable() {
        return setEnabled(false);
    }
    public UserAccount anonymizeDeleted() {
        String tombstoned = "deleted_" + id;
        if (tombstoned.length() > 100)
            tombstoned = tombstoned.substring(0, 100);
        return new UserAccount(id, version + 1, tombstoned, "", "", Set.of(), false);
    }
}
