package com.yifulu.market.cases;

import com.yifulu.market.domain.identity.*;
import com.yifulu.market.domain.merchant.Merchant;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.Checks;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;

/** 角色定义和成员绑定的用例层。权限码本身由 PermissionCatalog 维护。 */
public final class AuthorizationCases {
    private final CaseSupport s;
    public AuthorizationCases(CaseSupport support) { this.s = support; }

    /** 采购组织建档不等于认证通过，后续认证价与认证采购必须独立授权。 */
    public BuyerOrganization createBuyerOrganization(
            Actor actor,
            String key,
            Commands.BuyerOrganizationCreate command
    ) {
        return s.write(
                actor,
                "CreateBuyerOrganization",
                key,
                command,
                BuyerOrganization.class,
                tx -> s.user(tx, actor),
                tx -> {
                    var organization = new BuyerOrganization(
                            s.id("borg"),
                            0,
                            actor.userId(),
                            command.legalName(),
                            command.subjectType(),
                            "UNVERIFIED",
                            true
                    );
                    tx.save(organization, -1);
                    s.emit(tx, actor, "BuyerOrganizationCreated", organization);
                    return organization;
                }
        );
    }

    public RoleDefinition create(Actor actor, String key, Commands.RoleCreate command) {
        return s.write(actor, "CreateRole", key, command, RoleDefinition.class,
                tx -> authorizeScope(tx, actor, command.scopeType(), command.scopeId()),
                tx -> {
                    validatePermissions(command.scopeType(), command.permissions());
                    String scopeId = command.scopeType().equals("PLATFORM")
                            ? ""
                            : Checks.text(command.scopeId(), "ROLE_SCOPE_ID", 80);
                    if (command.scopeType().equals("BUYER_ORG")) {
                        String claimKey = scopeId + "\n" + command.code();
                        require(tx.claimOwner("buyerRoleCode", claimKey).isEmpty(), "ROLE_CODE_CONFLICT");
                    } else {
                        String cursor = null;
                        do {
                            var page = tx.query(
                                    RoleDefinition.class,
                                    new Repository.Query(null, scopeId, null, cursor, 100)
                            );
                            for (var role : page) {
                                require(
                                        !role.code().equals(command.code())
                                                || !role.scopeType().equals(command.scopeType()),
                                        "ROLE_CODE_CONFLICT"
                                );
                            }
                            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
                        } while (cursor != null);
                    }
                    var role = new RoleDefinition(s.id("role"), 0, command.scopeType(), scopeId, command.code(), command.name(), command.permissions(), true);
                    if (command.scopeType().equals("BUYER_ORG")) {
                        tx.claim("buyerRoleCode", scopeId + "\n" + command.code(), role.id());
                    }
                    tx.save(role, -1); s.bumpPermissionRevision(tx, command.scopeType(), scopeId); s.emit(tx, actor, "RoleCreated", role); return role;
                });
    }

    public RoleDefinition update(Actor actor, String key, Commands.RoleUpdate command) {
        return s.write(actor, "UpdateRole", key, command, RoleDefinition.class,
                tx -> authorizeRole(tx, actor, command.roleId()),
                tx -> {
                    var old = tx.get(RoleDefinition.class, command.roleId());
                    validatePermissions(old.scopeType(), command.permissions());
                    var next = old.update(command.name(), command.permissions(), command.enabled());
                    tx.save(next, old.version()); s.bumpPermissionRevision(tx, old.scopeType(), old.scopeId()); s.emit(tx, actor, "RoleUpdated", next); return next;
                });
    }

    public RoleBinding bind(Actor actor, String key, Commands.RoleBindingChange command) {
        return s.write(actor, "ChangeRoleBinding", key, command, RoleBinding.class,
                tx -> {
                    if (command.scopeType().equals("BUYER_ORG")) {
                        s.buyerOrganization(
                                tx,
                                actor,
                                Checks.text(command.scopeId(), "ROLE_SCOPE_ID", 80),
                                "buyer.member.manage"
                        );
                    } else {
                        authorizeScope(tx, actor, command.scopeType(), command.scopeId());
                    }
                    tx.get(UserAccount.class, command.userId());
                },
                tx -> {
                    var role = tx.get(RoleDefinition.class, command.roleId());
                    require(role.scopeType().equals(command.scopeType()), "ROLE_SCOPE_MISMATCH");
                    String scopeId = command.scopeType().equals("PLATFORM")
                            ? ""
                            : Checks.text(command.scopeId(), "ROLE_SCOPE_ID", 80);
                    require(role.scopeId().equals(scopeId), "ROLE_SCOPE_MISMATCH");
                    require(role.enabled() || !command.enabled(), "ROLE_DISABLED");
                    Optional<RoleBinding> existing = Optional.empty();
                    String cursor = null;
                    do {
                        var page = tx.query(
                                RoleBinding.class,
                                new Repository.Query(
                                        command.userId(),
                                        command.scopeType().equals("MERCHANT") ? scopeId : null,
                                        null,
                                        cursor,
                                        100
                                )
                        );
                        existing = page.stream()
                                .filter(binding -> binding.roleId().equals(role.id())
                                        && binding.scopeType().equals(command.scopeType())
                                        && binding.scopeId().equals(scopeId))
                                .findFirst();
                        cursor = existing.isEmpty() && page.size() == 100 ? page.get(page.size() - 1).id() : null;
                    } while (cursor != null);
                    RoleBinding next;
                    if (existing.isPresent()) { var old = existing.get(); next = old.enable(command.enabled()); tx.save(next, old.version()); }
                    else {
                        next = new RoleBinding(s.id("binding"), 0, command.userId(), command.scopeType(), scopeId, role.id(), command.enabled());
                        if (command.scopeType().equals("BUYER_ORG")) {
                            String claimKey = command.userId() + "\n" + scopeId + "\n" + role.id();
                            require(tx.claimOwner("buyerOrgBinding", claimKey).isEmpty(), "ROLE_BINDING_CONFLICT");
                            tx.claim("buyerOrgBinding", claimKey, next.id());
                        }
                        tx.save(next, -1);
                    }
                    s.bumpPermissionRevision(tx, command.scopeType(), scopeId); s.emit(tx, actor, command.enabled() ? "RoleBound" : "RoleUnbound", next); return next;
                });
    }

    /**
     * 把旧版 UserAccount.platformRoles 和 Merchant.members 物化为动态绑定。
     * 迁移是幂等的；运行时此后只读取 RoleDefinition/RoleBinding。
     */
    public void migrateLegacyRoles() {
        s.uow.transact(tx -> {
            String userCursor = null;
            do {
                var page = tx.query(UserAccount.class, new Repository.Query(null, null, null, userCursor, 200));
                for (var user : page) {
                    if (!user.platformRoles().isEmpty()) {
                        replacePresetRoles(tx, user.id(), "PLATFORM", "", user.platformRoles());
                    }
                }
                userCursor = page.size() == 200 ? page.get(page.size() - 1).id() : null;
            } while (userCursor != null);

            String merchantCursor = null;
            do {
                var page = tx.query(Merchant.class, new Repository.Query(null, null, null, merchantCursor, 200));
                for (var merchant : page) {
                    for (var member : merchant.members().entrySet()) {
                        if (!member.getValue().isEmpty()) {
                            replacePresetRoles(
                                    tx,
                                    member.getKey(),
                                    "MERCHANT",
                                    merchant.id(),
                                    member.getValue()
                            );
                        }
                    }
                }
                merchantCursor = page.size() == 200 ? page.get(page.size() - 1).id() : null;
            } while (merchantCursor != null);
            return null;
        });
    }

    /** 将某作用域内的预设角色替换为目标集合，自定义角色不受影响。 */
    public int replacePresetRoles(
            Repository tx,
            String userId,
            String scopeType,
            String scopeId,
            Set<String> roleCodes
    ) {
        String target = scopeType.equals("MERCHANT") ? Checks.text(scopeId, "ROLE_SCOPE_ID", 80) : "";
        Set<String> desired = roleCodes == null ? Set.of() : Set.copyOf(roleCodes);
        for (String code : desired) {
            require(PermissionCatalog.isPreset(scopeType, code), "INVALID_ROLE_CODE");
        }
        int changed = 0;
        Set<String> seen = new HashSet<>();
        String cursor = null;
        do {
            var page = tx.query(RoleBinding.class, new Repository.Query(userId, target, null, cursor, 200));
            for (var binding : page) {
                var role = tx.find(RoleDefinition.class, binding.roleId());
                if (role.isEmpty() || !role.get().scopeType().equals(scopeType)) {
                    continue;
                }
                String code = role.get().code();
                if (!PermissionCatalog.isPreset(scopeType, code)) {
                    continue;
                }
                seen.add(code);
                boolean enabled = desired.contains(code);
                if (binding.enabled() != enabled) {
                    tx.save(binding.enable(enabled), binding.version());
                    changed++;
                }
            }
            cursor = page.size() == 200 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        for (String code : desired) {
            if (!seen.contains(code)) {
                ensurePresetRole(tx, scopeType, target, code);
                String roleId = presetRoleId(scopeType, target, code);
                String bindingId = presetBindingId(userId, scopeType, target, code);
                tx.save(new RoleBinding(bindingId, 0, userId, scopeType, target, roleId, true), -1);
                changed++;
            }
        }
        if (changed > 0) {
            s.bumpPermissionRevision(tx, scopeType, target);
        }
        return changed;
    }

    public RoleDefinition ensurePresetRole(
            Repository tx,
            String scopeType,
            String scopeId,
            String code
    ) {
        String target = scopeType.equals("MERCHANT") ? Checks.text(scopeId, "ROLE_SCOPE_ID", 80) : "";
        Set<String> permissions = PermissionCatalog.preset(scopeType, code);
        String roleId = presetRoleId(scopeType, target, code);
        var existing = tx.find(RoleDefinition.class, roleId);
        if (existing.isPresent()) {
            var role = existing.get();
            if (!role.permissions().equals(permissions)) {
                var next = role.update(role.name(), permissions, true);
                tx.save(next, role.version());
                return next;
            }
            return role;
        }
        var role = new RoleDefinition(roleId, 0, scopeType, target, code, code, permissions, true);
        tx.save(role, -1);
        return role;
    }

    private String presetRoleId(String scopeType, String scopeId, String code) {
        return "role_" + s.security.hash(scopeType + "|" + scopeId + "|PRESET|" + code).substring(0, 40);
    }

    private String presetBindingId(String userId, String scopeType, String scopeId, String code) {
        return "bind_" + s.security.hash(userId + "|" + scopeType + "|" + scopeId + "|" + code).substring(0, 40);
    }

    private void authorizeRole(Repository tx, Actor actor, String roleId) {
        var role = tx.get(RoleDefinition.class, roleId);
        authorizeScope(tx, actor, role.scopeType(), role.scopeId());
    }

    private void authorizeScope(Repository tx, Actor actor, String scopeType, String scopeId) {
        require(Set.of("PLATFORM", "MERCHANT", "BUYER_ORG").contains(scopeType), "INVALID_ROLE_SCOPE");
        if (scopeType.equals("PLATFORM")) s.role(tx, actor, "ADMIN");
        else if (scopeType.equals("MERCHANT")) {
            s.merchant(tx, actor, Checks.text(scopeId, "ROLE_SCOPE_ID", 80), "merchant.staff.manage");
        } else {
            s.buyerOrganization(
                    tx,
                    actor,
                    Checks.text(scopeId, "ROLE_SCOPE_ID", 80),
                    scopeType.equals("BUYER_ORG") ? "buyer.role.manage" : "buyer.member.manage"
            );
        }
    }

    private static void validatePermissions(String scopeType, Set<String> permissions) {
        require(permissions != null && PermissionCatalog.ALL.containsAll(permissions), "UNKNOWN_PERMISSION_CODE");
        String prefix = switch (scopeType) {
            case "PLATFORM" -> "platform.";
            case "MERCHANT" -> "merchant.";
            case "BUYER_ORG" -> "buyer.";
            default -> throw new IllegalArgumentException("INVALID_ROLE_SCOPE");
        };
        require(permissions.stream().allMatch(x -> x.startsWith(prefix)), "ROLE_PERMISSION_SCOPE_MISMATCH");
    }
}
