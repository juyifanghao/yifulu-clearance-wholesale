package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.identity.*;
import com.yifulu.market.types.*;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
public final class IdentityCases {
    public record LoginResult(String token, String userId, Set<String> platformRoles) {}
    private final CaseSupport s;
    private final WechatIdentityPort wechat;
    private final AuthorizationCases authorization;
    public IdentityCases(CaseSupport s, WechatIdentityPort wechat, AuthorizationCases authorization) {
        this.s = s;
        this.wechat = wechat;
        this.authorization = authorization;
    }
    public UserAccount bootstrap(String login, String password) {
        require(login != null && password != null, "BOOTSTRAP_CONFIG_REQUIRED");
        String normalized = normalize(login);
        String hash = s.security.hashPassword(password);
        return s.uow.transact(tx -> {
            var old = tx.claimOwner("login", normalized);
            if (old.isPresent()) {
                var existing = tx.get(UserAccount.class, old.get());
                boolean alreadyAdmin = s.platformRolesForUser(tx, existing.id()).contains("ADMIN")
                        || existing.platformRoles().contains("ADMIN");
                boolean passwordMatches = !existing.passwordHash().isBlank()
                        && s.security.verifyPassword(password, existing.passwordHash());
                if (!alreadyAdmin && !passwordMatches)
                    throw new IllegalStateException(
                            "Refusing to grant ADMIN to pre-existing non-admin account with mismatched password: "
                                    + normalized);
                authorization.replacePresetRoles(tx, existing.id(), "PLATFORM", "", Set.of("ADMIN"));
                return existing;
            }
            var user = new UserAccount(s.id("usr"), 0, normalized, hash, "", Set.of(), true);
            tx.claim("login", normalized, user.id());
            tx.save(user, -1);
            authorization.replacePresetRoles(tx, user.id(), "PLATFORM", "", Set.of("ADMIN"));
            return user;
        });
    }
    public LoginResult register(String login, String password) {
        String normalized = normalize(login);
        if (s.settings.liveMode() && isReservedLogin(normalized))
            throw new BusinessException("RESERVED_LOGIN");
        String hash = s.security.hashPassword(password);
        UserAccount user = s.uow.transact(tx -> {
            require(tx.claimOwner("login", normalized).isEmpty(), "LOGIN_ALREADY_EXISTS");
            var u = new UserAccount(s.id("usr"), 0, normalized, hash, "", Set.of(), true);
            tx.claim("login", normalized, u.id());
            tx.save(u, -1);
            return u;
        });
        return session(user);
    }
    public LoginResult login(String login, String password) {
        String normalized = normalize(login);
        Checks.text(password, "PASSWORD", 200);
        UserAccount user = s.uow.transact(tx -> {
            String id = tx.claimOwner("login", normalized)
                    .orElseThrow(() -> new BusinessException("INVALID_CREDENTIALS"));
            return tx.get(UserAccount.class, id);
        });
        require(user.enabled() && s.security.matches(password, user.passwordHash()), "INVALID_CREDENTIALS");
        return session(user);
    }
    public LoginResult wechat(String code) {
        Checks.text(code, "WECHAT_CODE", 200);
        String openId = wechat.exchangeCode(code);
        Checks.text(openId, "OPENID", 160);
        UserAccount user = s.uow.transact(tx -> {
            var owner = tx.claimOwner("wechatOpenId", s.security.hash(openId));
            if (owner.isPresent())
                return tx.get(UserAccount.class, owner.get());
            var u = new UserAccount(s.id("usr"), 0, "wx_" + s.security.hash(openId).substring(0, 32), "", openId,
                    Set.of(), true);
            tx.claim("wechatOpenId", s.security.hash(openId), u.id());
            tx.save(u, -1);
            return u;
        });
        require(user.enabled(), "ACCOUNT_DISABLED");
        return session(user);
    }
    private LoginResult session(UserAccount user) {
        String token = s.security.token();
        var roles = s.uow.transact(tx -> {
            var current = tx.get(UserAccount.class, user.id());
            require(current.enabled(), "ACCOUNT_DISABLED");
            tx.save(new Session(s.security.hash(token), 0, user.id(), s.now().plusSeconds(8 * 3600), false), -1);
            return s.platformRoles(tx, new Actor(user.id()));
        });
        return new LoginResult(token, user.id(), roles);
    }
    public Actor authenticate(String token) {
        require(token != null && token.length() >= 40 && token.length() <= 100, "UNAUTHORIZED");
        return s.uow.readOnly(tx -> {
            var session = tx.find(Session.class, s.security.hash(token))
                    .orElseThrow(() -> new BusinessException("UNAUTHORIZED"));
            require(!session.revoked() && s.now().isBefore(session.expiresAt()), "UNAUTHORIZED");
            var actor = new Actor(session.ownerId());
            s.user(tx, actor);
            return actor;
        });
    }
    public void logout(String token) {
        Actor actor = authenticate(token);
        s.uow.transact(tx -> {
            var session = tx.get(Session.class, s.security.hash(token));
            s.owner(actor, session);
            tx.save(session.revoke(), session.version());
            return null;
        });
    }
    public UserAccount grant(Actor actor, String key, Commands.RoleChange cmd) {
        return s.write(actor, "GrantRoles", key, cmd, UserAccount.class, tx -> s.role(tx, actor, "ADMIN"), tx -> {
            require(Set.of("REVIEWER", "FINANCE", "SUPPORT").containsAll(cmd.roles()), "INVALID_PLATFORM_ROLES");
            var user = tx.get(UserAccount.class, cmd.userId());
            require(!s.platformRolesForUser(tx, cmd.userId()).contains("ADMIN"), "ADMIN_CANNOT_BE_CHANGED_HERE");
            authorization.replacePresetRoles(tx, user.id(), "PLATFORM", "", cmd.roles());
            s.emit(tx, actor, "PlatformRolesChanged", user);
            return user;
        });
    }
    public UserAccount changeStatus(Actor actor, String key, Commands.UserStatusChange cmd) {
        return s.write(actor, "ChangeUserStatus", key, cmd, UserAccount.class, tx -> s.role(tx, actor, "ADMIN"), tx -> {
            Checks.text(cmd.reason(), "REASON", 500);
            require(!actor.userId().equals(cmd.userId()), "SELF_DISABLE_FORBIDDEN");
            var user = tx.get(UserAccount.class, cmd.userId());
            require(!s.platformRolesForUser(tx, cmd.userId()).contains("ADMIN"), "ADMIN_CANNOT_BE_CHANGED_HERE");
            var updated = user.setEnabled(cmd.enabled());
            tx.save(updated, user.version());
            s.bumpPermissionRevision(tx, "PLATFORM", "");
            s.emit(tx, actor, cmd.enabled() ? "UserEnabled" : "UserDisabled", updated);
            return updated;
        });
    }
    private String normalize(String login) {
        String value = Checks.text(login, "LOGIN", 80).toLowerCase(Locale.ROOT);
        require(value.matches("[a-z0-9][a-z0-9_.-]{2,79}") && !value.startsWith("wx_"), "INVALID_LOGIN");
        return value;
    }
    private static boolean isReservedLogin(String normalized) {
        return Set.of("admin", "market_admin", "root", "system").contains(normalized)
                || normalized.startsWith("demo_")
                || normalized.startsWith("buyer_demo_");
    }
}
