package com.yifulu.market.domain.identity.model.aggregate;
import com.yifulu.market.domain.identity.model.valobj.AccountLifecycleState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;
import java.util.Set;
/** platformRoles 仅保留旧快照兼容；运行时授权统一来自 RoleBinding。 */
@AggregateCode("UserAccount")
public record UserAccount(String id, long version, String login, String passwordHash, String openId,
        String phone, Set<String> platformRoles, boolean enabled) implements Aggregate {
    public UserAccount {
        Checks.text(id, "ID", 80);
        Checks.text(login, "LOGIN", 100);
        phone = phone == null ? "" : phone.strip();
        if (!phone.isEmpty()) {
            Checks.text(phone, "PHONE", 32);
        }
        platformRoles = Set.copyOf(platformRoles);
    }

    public UserAccount(String id, long version, String login, String passwordHash, String openId,
            Set<String> platformRoles, boolean enabled) {
        this(id, version, login, passwordHash, openId, "", platformRoles, enabled);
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
    public UserAccount changeRoles(Set<String> roles) {
        return new UserAccount(id, version + 1, login, passwordHash, openId, phone, roles, enabled);
    }
    public UserAccount bindPhone(String nextPhone) {
        String normalized = Checks.text(nextPhone, "PHONE", 32);
        return new UserAccount(id, version + 1, login, passwordHash, openId, normalized, platformRoles, enabled);
    }
    public UserAccount setEnabled(boolean nextEnabled) {
        return new UserAccount(id, version + 1, login, passwordHash, openId, phone, platformRoles, nextEnabled);
    }
    public UserAccount disable() {
        return setEnabled(false);
    }
    public UserAccount anonymizeDeleted() {
        String tombstoned = "deleted_" + id;
        if (tombstoned.length() > 100)
            tombstoned = tombstoned.substring(0, 100);
        return new UserAccount(id, version + 1, tombstoned, "", "", "", Set.of(), false);
    }
}
