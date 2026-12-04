package com.yifulu.market.cases;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccountLifecycleState;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import static com.yifulu.market.types.BusinessException.require;

/** 角色定义和成员绑定的用例层。权限码本身由 PermissionCatalog 维护。 */
public final class AuthorizationCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;

    public AuthorizationCases(CaseSupport support) {
        this(support, support, support, support);
    }

    public AuthorizationCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public RoleDefinition create(Actor actor, String key, ScalarRequests.RoleCreate command) {
        return commandKernel.write(actor, CommandId.ROLE_CREATE, key, command, RoleDefinition.class,
                tx -> {
                    RoleScopeType scope = authorizeScope(tx, actor, command.scopeType(), command.scopeId(), true);
                    validatePermissions(scope, command.permissions());
                    if (scope.isMerchant()) {
                        requireSubsetGrant(
                                tx,
                                actor,
                                scope.normalizeScopeId(command.scopeId()),
                                command.permissions());
                    }
                },
                tx -> {
                    // 1. 解析作用域并校验权限前缀与子集授权边界
                    RoleScopeType scope = RoleScopeType.parse(command.scopeType());
                    validatePermissions(scope, command.permissions());
                    String scopeId = scope.normalizeScopeId(command.scopeId());
                    if (scope.isMerchant()) {
                        requireSubsetGrant(tx, actor, scopeId, command.permissions());
                    }
                    // 2. 同作用域角色编码判重并占用唯一声明，落库并递增权限修订号
                    String cursor = null;
                    do {
                        var page = tx.query(RoleDefinition.class,
                                new Repository.Query(null, scopeId, null, cursor, 100));
                        for (var role : page) {
                            require(!role.code().equals(command.code())
                                    || role.scopeTypeEnum() != scope, IdentityErrorCode.ROLE_CODE_CONFLICT);
                        }
                        cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
                    } while (cursor != null);
                    String roleId = runtime.id("role");
                    String claimKey = runtime.security()
                            .hash(scope.name() + "|" + scopeId + "|" + command.code());
                    require(tx.claimOwner("roleCode", claimKey).isEmpty(), IdentityErrorCode.ROLE_CODE_CONFLICT);
                    try {
                        tx.claim("roleCode", claimKey, roleId);
                    } catch (BusinessException ex) {
                        if (CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code().equals(ex.code())) {
                            throw new BusinessException(IdentityErrorCode.ROLE_CODE_CONFLICT);
                        }
                        throw ex;
                    }
                    var role = new RoleDefinition(roleId, 0, scope.name(), scopeId, command.code(),
                            command.name(), command.permissions(), true);
                    tx.save(role, -1);
                    authorization.bumpPermissionRevision(tx, scope.name(), scopeId);
                    eventJournal.emit(tx, actor, OutboxEventType.ROLE_CREATED, role);
                    return role;
                });
    }

    public RoleDefinition update(Actor actor, String key, ScalarRequests.RoleUpdate command) {
        return commandKernel.write(
                actor,
                CommandId.ROLE_UPDATE,
                key,
                command,
                RoleDefinition.class,
                tx -> {
                    var existingRole = tx.get(RoleDefinition.class, command.roleId());
                    RoleScopeType scope = existingRole.scopeTypeEnum();
                    authorizeScope(tx, actor, scope, existingRole.scopeId(), true);
                    if (scope.isMerchant()) {
                        requireSubsetGrant(tx, actor, existingRole.scopeId(), existingRole.permissions());
                        if (command.permissions() != null
                                && command.permissions().stream().allMatch(Objects::nonNull)
                                && PermissionCatalog.ALL.containsAll(command.permissions())) {
                            requireSubsetGrant(tx, actor, existingRole.scopeId(), command.permissions());
                        }
                    }
                },
                tx -> {
                    var old = tx.get(RoleDefinition.class, command.roleId());
                    RoleScopeType scope = old.scopeTypeEnum();
                    require(!PermissionCatalog.isPreset(scope, old.code()), IdentityErrorCode.PRESET_ROLE_IMMUTABLE);
                    validatePermissions(scope, command.permissions());
                    if (scope.isMerchant()) {
                        requireSubsetGrant(tx, actor, old.scopeId(), old.permissions());
                        requireSubsetGrant(tx, actor, old.scopeId(), command.permissions());
                    }
                    var next = old.update(command.name(), command.permissions(), command.enabled());
                    tx.save(next, old.version());
                    authorization.bumpPermissionRevision(tx, scope.name(), old.scopeId());
                    eventJournal.emit(tx, actor, OutboxEventType.ROLE_UPDATED, next);
                    return next;
                },
                (tx, updatedRole) -> {
                    RoleScopeType scope = updatedRole.scopeTypeEnum();
                    authorizeScope(tx, actor, scope, updatedRole.scopeId(), true);
                    if (scope.isMerchant()) {
                        requireSubsetGrant(tx, actor, updatedRole.scopeId(), updatedRole.permissions());
                        tx.find(RoleDefinition.class, updatedRole.id())
                                .ifPresent(currentRole -> requireSubsetGrant(
                                        tx, actor, updatedRole.scopeId(), currentRole.permissions()));
                    }
                });
    }

    private record VerifiedBindingTarget(RoleScopeType scope, String scopeId, RoleDefinition role) {}

    public RoleBinding bind(Actor actor, String key, ScalarRequests.RoleBindingChange command) {
        return commandKernel.write(actor, CommandId.ROLE_BINDING, key, command, RoleBinding.class,
                tx -> authorizeBindingCommand(tx, actor, command),
                tx -> {
                    // 1. 先锁目标账号，再校验角色作用域、启用状态及商家子集授权 / 末位管理员保底
                    VerifiedBindingTarget target = lockAndValidateBindingTarget(tx, actor, command);
                    // 2. 合并历史重复绑定并按确定性绑定 ID 幂等落库、递增权限修订号
                    List<RoleBinding> matching = findMatchingRoleBindings(
                            tx, command.userId(), target.scope(), target.scopeId(), target.role().id());
                    RoleBinding next = persistDeduplicatedRoleBinding(tx, command, target, matching);
                    eventJournal.emit(tx, actor,
                            command.enabled() ? OutboxEventType.ROLE_BOUND : OutboxEventType.ROLE_UNBOUND, next);
                    return next;
                },
                (tx, binding) -> authorizeBindingReplay(tx, actor, binding));
    }

    private void authorizeBindingCommand(ReadRepository tx, Actor actor, ScalarRequests.RoleBindingChange command) {
        RoleScopeType scope = authorizeScope(tx, actor, command.scopeType(), command.scopeId(), command.enabled());
        if (!scope.isMerchant()) {
            return;
        }
        String targetScope = scope.normalizeScopeId(command.scopeId());
        var roleOpt = tx.find(RoleDefinition.class, command.roleId());
        if (roleOpt.isPresent()
                && roleOpt.get().scopeTypeEnum().isMerchant()
                && roleOpt.get().scopeId().equals(targetScope)) {
            requireSubsetGrant(tx, actor, targetScope, roleOpt.get().permissions());
        }
    }

    private VerifiedBindingTarget lockAndValidateBindingTarget(
            Repository tx, Actor actor, ScalarRequests.RoleBindingChange command) {
        RoleScopeType scope = RoleScopeType.parse(command.scopeType());
        var lockedUser = tx.getForUpdate(UserAccount.class, command.userId());
        if (command.enabled()) {
            require(lockedUser.enabled(), CommonErrorCode.ACCOUNT_DISABLED);
        }
        var role = tx.get(RoleDefinition.class, command.roleId());
        require(role.scopeTypeEnum() == scope, IdentityErrorCode.ROLE_SCOPE_MISMATCH);
        String scopeId = scope.normalizeScopeId(command.scopeId());
        require(role.scopeId().equals(scopeId), IdentityErrorCode.ROLE_SCOPE_MISMATCH);
        require(role.enabled() || !command.enabled(), IdentityErrorCode.ROLE_DISABLED);
        if (scope.isMerchant()) {
            enforceMerchantBindingAuthority(tx, actor, scopeId, command, role);
        } else if (PermissionCatalog.ROLE_ADMIN.equals(role.code()) && !command.enabled()) {
            tx.getForUpdate(RoleDefinition.class, role.id());
            require(hasOtherActiveAdmin(tx, role.id(), command.userId()),
                    IdentityErrorCode.LAST_ADMIN_CANNOT_BE_REMOVED);
        }
        return new VerifiedBindingTarget(scope, scopeId, role);
    }

    private void enforceMerchantBindingAuthority(
            Repository tx,
            Actor actor,
            String scopeId,
            ScalarRequests.RoleBindingChange command,
            RoleDefinition role) {
        var merchant = tx.get(Merchant.class, scopeId);
        if (merchant.ownerId().equals(actor.userId())) {
            return;
        }
        if (command.enabled()) {
            require(!command.userId().equals(actor.userId()), CommonErrorCode.SELF_ROLE_BINDING_FORBIDDEN);
        }
        requireSubsetGrant(tx, actor, scopeId, role.permissions());
    }

    private List<RoleBinding> findMatchingRoleBindings(
            Repository tx, String userId, RoleScopeType scope, String scopeId, String roleId) {
        var matching = new ArrayList<RoleBinding>();
        String cursor = null;
        do {
            var page = tx.query(RoleBinding.class, new Repository.Query(userId, scopeId, null, cursor, 100));
            for (var binding : page) {
                if (binding.roleId().equals(roleId)
                        && binding.scopeTypeEnum() == scope
                        && binding.scopeId().equals(scopeId)) {
                    matching.add(binding);
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return matching;
    }

    private RoleBinding persistDeduplicatedRoleBinding(
            Repository tx,
            ScalarRequests.RoleBindingChange command,
            VerifiedBindingTarget target,
            List<RoleBinding> matching) {
        RoleScopeType scope = target.scope();
        String scopeId = target.scopeId();
        RoleDefinition role = target.role();
        String detBindingId = PermissionCatalog.isPreset(role.scopeTypeEnum(), role.code())
                && role.id().equals(presetRoleId(role.scopeTypeEnum(), scopeId, role.code()))
                        ? presetBindingId(command.userId(), role.scopeTypeEnum(), scopeId, role.code())
                        : roleBindingId(command.userId(), scope, scopeId, role.id());
        if (!matching.isEmpty()) {
            var primary = matching.get(0);
            RoleBinding next = primary.enabled() == command.enabled() ? primary : primary.enable(command.enabled());
            if (next != primary) {
                tx.save(next, primary.version());
            }
            for (int i = 1; i < matching.size(); i++) {
                var dup = matching.get(i);
                if (dup.enabled()) {
                    tx.save(dup.enable(false), dup.version());
                }
            }
            authorization.bumpPermissionRevision(tx, scope.name(), scopeId);
            return next;
        }
        if (command.enabled()) {
            var created = new RoleBinding(detBindingId, 0, command.userId(), scope.name(), scopeId, role.id(), true);
            tx.save(created, -1);
            authorization.bumpPermissionRevision(tx, scope.name(), scopeId);
            return created;
        }
        return new RoleBinding(detBindingId, 0, command.userId(), scope.name(), scopeId, role.id(), false);
    }

    private void authorizeBindingReplay(ReadRepository tx, Actor actor, RoleBinding binding) {
        RoleScopeType scope = binding.scopeTypeEnum();
        authorizeScope(tx, actor, scope, binding.scopeId(), binding.enabled());
        if (scope.isMerchant()) {
            var boundRole = tx.get(RoleDefinition.class, binding.roleId());
            requireSubsetGrant(tx, actor, binding.scopeId(), boundRole.permissions());
        }
    }

    /**
     * 把旧版 UserAccount.platformRoles 和 Merchant.members 物化为动态绑定。
     * 先在只读快照中筛查差异；无历史迁移数据时零写事务、零锁表；有待迁移数据时按单主体小事务幂等落库。
     */
    public void migrateLegacyRoles() {
        record PendingUser(String userId, Set<String> roles) {}
        record PendingMember(String merchantId, String userId, Set<String> roles) {}
        var pendingUsers = new ArrayList<PendingUser>();
        var pendingMembers = new ArrayList<PendingMember>();
        runtime.uow().readOnly(tx -> {
            String userCursor = null;
            do {
                var page = tx.query(UserAccount.class, new Repository.Query(null, null, null, userCursor, 200));
                for (var user : page) {
                    if (!user.platformRoles().isEmpty()
                            && needsPresetSync(tx, user.id(), RoleScopeType.PLATFORM, "", user.platformRoles())) {
                        pendingUsers.add(new PendingUser(user.id(), user.platformRoles()));
                    }
                }
                userCursor = page.size() == 200 ? page.get(page.size() - 1).id() : null;
            } while (userCursor != null);

            String merchantCursor = null;
            do {
                var page = tx.query(Merchant.class, new Repository.Query(null, null, null, merchantCursor, 200));
                for (var merchant : page) {
                    for (var member : merchant.members().entrySet()) {
                        if (!member.getValue().isEmpty() && needsPresetSync(tx, member.getKey(),
                                RoleScopeType.MERCHANT, merchant.id(), member.getValue())) {
                            pendingMembers.add(new PendingMember(merchant.id(), member.getKey(), member.getValue()));
                        }
                    }
                }
                merchantCursor = page.size() == 200 ? page.get(page.size() - 1).id() : null;
            } while (merchantCursor != null);
            return null;
        });
        for (var pendingUser : pendingUsers) {
            runtime.uow().transact(tx -> {
                replacePresetRoles(tx, pendingUser.userId(), RoleScopeType.PLATFORM, "", pendingUser.roles());
                return null;
            });
        }
        for (var pendingMember : pendingMembers) {
            runtime.uow().transact(tx -> {
                replacePresetRoles(tx, pendingMember.userId(), RoleScopeType.MERCHANT, pendingMember.merchantId(),
                        pendingMember.roles());
                return null;
            });
        }
    }

    private boolean needsPresetSync(
            ReadRepository tx,
            String userId,
            RoleScopeType scopeType,
            String scopeId,
            Set<String> desired) {
        String target = scopeType.normalizeScopeId(scopeId);
        Set<String> seen = new HashSet<>();
        String cursor = null;
        do {
            var page = tx.query(RoleBinding.class, new Repository.Query(userId, target, null, cursor, 200));
            for (var binding : page) {
                var role = tx.find(RoleDefinition.class, binding.roleId());
                if (role.isEmpty() || role.get().scopeTypeEnum() != scopeType)
                    continue;
                String code = role.get().code();
                if (!PermissionCatalog.isPreset(scopeType, code))
                    continue;
                seen.add(code);
                if (binding.enabled() != desired.contains(code))
                    return true;
                if (!role.get().permissions().equals(PermissionCatalog.preset(scopeType, code)))
                    return true;
            }
            cursor = page.size() == 200 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        for (String code : desired) {
            if (!seen.contains(code))
                return true;
            var role = tx.find(RoleDefinition.class, presetRoleId(scopeType, target, code));
            if (role.isEmpty() || !role.get().permissions().equals(PermissionCatalog.preset(scopeType, code)))
                return true;
        }
        return false;
    }

    /** 将某作用域内的预设角色替换为目标集合，自定义角色不受影响。 */
    public int replacePresetRoles(
            Repository tx,
            String userId,
            String scopeType,
            String scopeId,
            Set<String> roleCodes) {
        return replacePresetRoles(tx, userId, RoleScopeType.parse(scopeType), scopeId, roleCodes);
    }

    /** 将某作用域内的预设角色替换为目标集合，自定义角色不受影响。 */
    public int replacePresetRoles(
            Repository tx,
            String userId,
            RoleScopeType scopeType,
            String scopeId,
            Set<String> roleCodes) {
        require(scopeType != null, IdentityErrorCode.INVALID_ROLE_SCOPE);
        String target = scopeType.normalizeScopeId(scopeId);
        Set<String> desired = roleCodes == null ? Set.of() : Set.copyOf(roleCodes);
        for (String code : desired) {
            require(PermissionCatalog.isPreset(scopeType, code), IdentityErrorCode.INVALID_ROLE_CODE);
        }
        // Bootstrap and legacy migration also replace bindings. Serialize them with invoice publication.
        if (scopeType.isPlatform())
            tx.getForUpdate(UserAccount.class, userId);
        int changed = 0;
        Set<String> seen = new HashSet<>();
        String cursor = null;
        do {
            var page = tx.query(RoleBinding.class, new Repository.Query(userId, target, null, cursor, 200));
            for (var binding : page) {
                var role = tx.find(RoleDefinition.class, binding.roleId());
                if (role.isEmpty() || role.get().scopeTypeEnum() != scopeType) {
                    continue;
                }
                String code = role.get().code();
                if (!PermissionCatalog.isPreset(scopeType, code)) {
                    continue;
                }
                boolean firstSeen = seen.add(code);
                boolean enabled = firstSeen && desired.contains(code);
                if (binding.enabled() != enabled) {
                    tx.save(binding.enable(enabled), binding.version());
                    changed++;
                }
            }
            cursor = page.size() == 200 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        // A legacy definition may need repair here. Take multiple definition write locks in publication order.
        var missingRoles = desired.stream().filter(code -> !seen.contains(code))
                .sorted(Comparator.comparing(code -> presetRoleId(scopeType, target, code))).toList();
        for (String code : missingRoles) {
            var role = ensurePresetRole(tx, scopeType, target, code);
            String bindingId = presetBindingId(userId, scopeType, target, code);
            tx.save(new RoleBinding(bindingId, 0, userId, scopeType.name(), target, role.id(), true), -1);
            changed++;
        }
        if (changed > 0) {
            authorization.bumpPermissionRevision(tx, scopeType.name(), target);
        }
        return changed;
    }

    public RoleDefinition ensurePresetRole(
            Repository tx,
            String scopeType,
            String scopeId,
            String code) {
        return ensurePresetRole(tx, RoleScopeType.parse(scopeType), scopeId, code);
    }

    public RoleDefinition ensurePresetRole(
            Repository tx,
            RoleScopeType scopeType,
            String scopeId,
            String code) {
        require(scopeType != null, IdentityErrorCode.INVALID_ROLE_SCOPE);
        String target = scopeType.normalizeScopeId(scopeId);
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
        var role = new RoleDefinition(roleId, 0, scopeType.name(), target, code, code, permissions, true);
        tx.save(role, -1);
        return role;
    }

    private String presetRoleId(RoleScopeType scopeType, String scopeId, String code) {
        return "role_" + runtime.security().hash(scopeType.name() + "|" + scopeId + "|PRESET|" + code)
                .substring(0, 40);
    }

    private String presetBindingId(String userId, RoleScopeType scopeType, String scopeId, String code) {
        return "bind_" + runtime.security().hash(userId + "|" + scopeType.name() + "|" + scopeId + "|" + code)
                .substring(0, 40);
    }

    private String roleBindingId(String userId, RoleScopeType scopeType, String scopeId, String roleId) {
        return "bind_" + runtime.security()
                .hash(userId + "|" + scopeType.name() + "|" + scopeId + "|ROLE|" + roleId)
                .substring(0, 40);
    }

    private void authorizeRole(ReadRepository tx, Actor actor, String roleId) {
        var role = tx.get(RoleDefinition.class, roleId);
        authorizeScope(tx, actor, role.scopeTypeEnum(), role.scopeId(), true);
    }

    private RoleScopeType authorizeScope(
            ReadRepository tx, Actor actor, String scopeType, String scopeId, boolean requireActiveMerchant) {
        RoleScopeType scope = RoleScopeType.parse(scopeType);
        authorizeScope(tx, actor, scope, scopeId, requireActiveMerchant);
        return scope;
    }

    private void authorizeScope(
            ReadRepository tx, Actor actor, RoleScopeType scope, String scopeId, boolean requireActiveMerchant) {
        require(scope != null, IdentityErrorCode.INVALID_ROLE_SCOPE);
        if (scope.isPlatform()) {
            authorization.role(tx, actor, PermissionCatalog.ROLE_ADMIN);
        } else {
            String normalizedId = scope.normalizeScopeId(scopeId);
            var merchant = authorization.merchant(tx, actor, normalizedId, PermissionCatalog.MERCHANT_STAFF_MANAGE);
            if (requireActiveMerchant) {
                require(merchant.stateEnum().allowsMemberGrant(),
                        MerchantErrorCode.MERCHANT_NOT_ACTIVE);
            }
        }
    }

    private void requireSubsetGrant(ReadRepository tx, Actor actor, String merchantId, Set<String> requested) {
        var merchant = tx.get(Merchant.class, merchantId);
        if (merchant.ownerId().equals(actor.userId()))
            return;
        var held = authorization.merchantPermissions(tx, actor, merchantId);
        require(held.containsAll(requested), CommonErrorCode.PRIVILEGE_ESCALATION_FORBIDDEN);
    }

    public boolean hasOtherActiveAdmin(Repository tx, String excludedUserId) {
        String adminRoleId = presetRoleId(RoleScopeType.PLATFORM, "", PermissionCatalog.ROLE_ADMIN);
        tx.findForUpdate(RoleDefinition.class, adminRoleId);
        return hasOtherActiveAdmin(tx, adminRoleId, excludedUserId);
    }

    private boolean hasOtherActiveAdmin(Repository tx, String adminRoleId, String excludedUserId) {
        String cursor = null;
        do {
            var page = tx.query(RoleBinding.class,
                    new Repository.Query(null, "", AccountLifecycleState.ACTIVE.name(), cursor, 100));
            for (var binding : page) {
                if (binding.scopeTypeEnum().isPlatform()
                        && binding.roleId().equals(adminRoleId)
                        && !binding.ownerId().equals(excludedUserId)
                        && tx.find(UserAccount.class, binding.ownerId()).map(UserAccount::enabled).orElse(false)) {
                    return true;
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return false;
    }

    private static void validatePermissions(RoleScopeType scope, Set<String> permissions) {
        require(permissions != null
                && permissions.stream().allMatch(Objects::nonNull)
                && PermissionCatalog.ALL.containsAll(permissions),
                IdentityErrorCode.UNKNOWN_PERMISSION_CODE);
        String prefix = scope.permissionPrefix();
        require(permissions.stream().allMatch(permission -> permission.startsWith(prefix)),
                IdentityErrorCode.ROLE_PERMISSION_SCOPE_MISMATCH);
    }
}
