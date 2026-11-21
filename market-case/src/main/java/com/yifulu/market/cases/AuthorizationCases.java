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

    /** 新组织默认未认证；P0 企业专享价和下单必须由后续业务再校验认证状态。 */
    public BuyerOrganization createBuyerOrganization(Actor actor,String key,Commands.BuyerOrganizationCreate command) {
        return s.write(actor,"CreateBuyerOrganization",key,command,BuyerOrganization.class,
                tx -> s.user(tx,actor),
                tx -> {
                    var org=new BuyerOrganization(s.id("borg"),0,actor.userId(),command.legalName(),
                            command.subjectType(),"UNVERIFIED",true);
                    tx.save(org,-1);s.emit(tx,actor,"BuyerOrganizationCreated",org);return org;
                });
    }

    public RoleDefinition create(Actor actor, String key, Commands.RoleCreate command) {
        return s.write(actor, "CreateRole", key, command, RoleDefinition.class,
                tx -> authorizeScope(tx, actor, command.scopeType(), command.scopeId()),
                tx -> {
                    validatePermissions(command.scopeType(), command.permissions());
                    String scopeId = command.scopeType().equals("PLATFORM") ? "" : Checks.text(command.scopeId(), "ROLE_SCOPE_ID", 80);
                    String cursor = null;
                    if (command.scopeType().equals("BUYER_ORG")) {
                        // 新采购组织作用域不复用商家 merchant_id 索引；使用数据库唯一认领防并发重复角色码。
                        require(tx.claimOwner("buyerRoleCode:" + scopeId, command.code()).isEmpty(), "ROLE_CODE_CONFLICT");
                    } else do {
                        var page = tx.query(RoleDefinition.class, new Repository.Query(null, scopeId, null, cursor, 100));
                        for (var role : page) {
                            require(!role.code().equals(command.code()) || !role.scopeType().equals(command.scopeType()), "ROLE_CODE_CONFLICT");
                        }
                        cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
                    } while (cursor != null);
                    var role = new RoleDefinition(s.id("role"), 0, command.scopeType(), scopeId, command.code(), command.name(), command.permissions(), true);
                    if (command.scopeType().equals("BUYER_ORG")) tx.claim("buyerRoleCode:" + scopeId, command.code(), role.id());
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
                tx -> { if(command.scopeType().equals("BUYER_ORG")) s.buyerOrganization(tx,actor,Checks.text(command.scopeId(),"ROLE_SCOPE_ID",80),"buyer.member.manage");
                        else authorizeScope(tx, actor, command.scopeType(), command.scopeId()); tx.get(UserAccount.class, command.userId()); },
                tx -> {
                    var role = tx.get(RoleDefinition.class, command.roleId());
                    require(role.scopeType().equals(command.scopeType()), "ROLE_SCOPE_MISMATCH");
                    String scopeId = command.scopeType().equals("PLATFORM") ? "" : Checks.text(command.scopeId(), "ROLE_SCOPE_ID", 80);
                    require(role.scopeId().equals(scopeId), "ROLE_SCOPE_MISMATCH");
                    require(role.enabled() || !command.enabled(), "ROLE_DISABLED");
                    Optional<RoleBinding> existing = Optional.empty();
                    String cursor = null;
                    do {
                        var page = tx.query(RoleBinding.class, new Repository.Query(command.userId(), command.scopeType().equals("MERCHANT") ? scopeId : null, null, cursor, 100));
                        existing = page.stream().filter(x -> x.roleId().equals(role.id()) && x.scopeType().equals(command.scopeType()) && x.scopeId().equals(scopeId)).findFirst();
                        cursor = existing.isEmpty() && page.size() == 100 ? page.get(page.size() - 1).id() : null;
                    } while (cursor != null);
                    RoleBinding next;
                    if (existing.isPresent()) { var old = existing.get(); next = old.enable(command.enabled()); tx.save(next, old.version()); }
                    else { next = new RoleBinding(s.id("binding"), 0, command.userId(), command.scopeType(), scopeId, role.id(), command.enabled()); tx.save(next, -1); }
                    s.bumpPermissionRevision(tx, command.scopeType(), scopeId); s.emit(tx, actor, command.enabled() ? "RoleBound" : "RoleUnbound", next); return next;
                });
    }

    private void authorizeRole(Repository tx, Actor actor, String roleId) {
        var role = tx.get(RoleDefinition.class, roleId);
        authorizeScope(tx, actor, role.scopeType(), role.scopeId());
    }

    private void authorizeScope(Repository tx, Actor actor, String scopeType, String scopeId) {
        require(Set.of("PLATFORM", "MERCHANT", "BUYER_ORG").contains(scopeType), "INVALID_ROLE_SCOPE");
        if (scopeType.equals("PLATFORM")) s.role(tx, actor, "ADMIN");
        else if (scopeType.equals("MERCHANT")) s.merchant(tx, actor, Checks.text(scopeId, "ROLE_SCOPE_ID", 80), "merchant.staff.manage");
        else s.buyerOrganization(tx, actor, Checks.text(scopeId, "ROLE_SCOPE_ID", 80), "buyer.role.manage");
    }

    private static void validatePermissions(String scopeType, Set<String> permissions) {
        require(permissions != null && PermissionCatalog.ALL.containsAll(permissions), "UNKNOWN_PERMISSION_CODE");
        String prefix = switch (scopeType) { case "PLATFORM" -> "platform."; case "MERCHANT" -> "merchant."; case "BUYER_ORG" -> "buyer."; default -> throw new IllegalArgumentException("scopeType"); };
        require(permissions.stream().allMatch(x -> x.startsWith(prefix)), "ROLE_PERMISSION_SCOPE_MISMATCH");
    }
}
