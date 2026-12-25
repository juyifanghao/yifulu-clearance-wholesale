package com.yifulu.market.cases.identity;

import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.model.valobj.UserRole;
import com.yifulu.market.domain.identity.model.valobj.UserRoleBinding;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 固定角色成员绑定的用例层。角色清单由 {@link Role} 枚举维护，权限码由 {@link PermissionCatalog} 约束。 */
@Service
public class AuthorizationCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final UserRoleStore userRoles;

    public AuthorizationCases(CaseSupport support) {
        this(support, support, support, support, Objects.requireNonNull(support, "support").userRoleStore());
    }

    public AuthorizationCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime) {
        this(commandKernel, authorization, eventJournal, runtime,
                Objects.requireNonNull(runtime, "runtime").userRoleStore());
    }

    @Autowired
    public AuthorizationCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            UserRoleStore userRoles) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.userRoles = Objects.requireNonNull(userRoles, "userRoles");
    }

    public static String bindingId(
            SecurityPort security, String userId, RoleScopeType scopeType, String scopeId, String roleCode) {
        String normalizedScopeId = scopeType.normalizeScopeId(scopeId);
        return "bind_" + security.hash(userId + "|" + scopeType.name() + "|" + normalizedScopeId + "|" + roleCode)
                .substring(0, 40);
    }

    private record VerifiedBindingTarget(RoleScopeType scope, String scopeId, Role role) {}

    @RetryOnDeadlock
    @IdempotentCommand(command = "ChangeRoleBinding")
    public UserRoleBinding bind(Actor actor, String key, RoleBindingChangeRequestDTO command) {
        return commandKernel.write(
                actor,
                CommandId.ROLE_BINDING,
                key,
                command,
                UserRoleBinding.class,
                UserRoleBinding::id,
                UserRoleBinding::merchantId,
                tx -> authorizeBindingCommand(tx, actor, command),
                tx -> {
                    VerifiedBindingTarget target = lockAndValidateBindingTarget(tx, actor, command);
                    if (command.enabled()) {
                        userRoles.grant(command.userId(), target.scope(), target.scopeId(), target.role().code());
                    } else {
                        userRoles.revoke(command.userId(), target.scope(), target.scopeId(), target.role().code());
                    }
                    String id = bindingId(
                            runtime.security(), command.userId(), target.scope(), target.scopeId(),
                            target.role().code());
                    var next = new UserRoleBinding(
                            id,
                            0L,
                            command.userId(),
                            target.scope().name(),
                            target.scopeId(),
                            target.role().code(),
                            command.enabled());
                    eventJournal.emit(
                            tx,
                            actor,
                            command.enabled() ? OutboxEventType.ROLE_BOUND : OutboxEventType.ROLE_UNBOUND,
                            next.ownerId(),
                            next.merchantId(),
                            "RoleBinding",
                            next.id());
                    return next;
                },
                (tx, binding) -> authorizeBindingReplay(tx, actor, binding));
    }

    private void authorizeBindingCommand(ReadRepository tx, Actor actor, RoleBindingChangeRequestDTO command) {
        RoleScopeType scope = authorizeScope(tx, actor, command.scopeType(), command.scopeId(), command.enabled());
        if (!scope.isMerchant()) {
            return;
        }
        String targetScope = scope.normalizeScopeId(command.scopeId());
        Role.tryParse(command.roleId())
                .filter(role -> role.scopeType() == RoleScopeType.MERCHANT)
                .ifPresent(role -> requireSubsetGrant(tx, actor, targetScope, role.permissions()));
    }

    private VerifiedBindingTarget lockAndValidateBindingTarget(
            Repository tx, Actor actor, RoleBindingChangeRequestDTO command) {
        RoleScopeType scope = RoleScopeType.parse(command.scopeType());
        var lockedUser = tx.getForUpdate(UserAccount.class, command.userId());
        if (command.enabled()) {
            require(lockedUser.enabled(), IdentityErrorCode.TARGET_ACCOUNT_DISABLED);
        }
        Role role = Role.tryParse(command.roleId())
                .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
        require(role.scopeType() == scope, IdentityErrorCode.ROLE_SCOPE_MISMATCH);
        String scopeId = scope.normalizeScopeId(command.scopeId());
        if (scope.isMerchant()) {
            enforceMerchantBindingAuthority(tx, actor, scopeId, command, role);
        } else if (role == Role.ADMIN && !command.enabled()) {
            require(hasOtherActiveAdmin(tx, command.userId()), IdentityErrorCode.LAST_ADMIN_CANNOT_BE_REMOVED);
        }
        return new VerifiedBindingTarget(scope, scopeId, role);
    }

    private void enforceMerchantBindingAuthority(
            Repository tx,
            Actor actor,
            String scopeId,
            RoleBindingChangeRequestDTO command,
            Role role) {
        var merchant = tx.get(Merchant.class, scopeId);
        require(!merchant.ownerId().equals(command.userId()), MerchantErrorCode.CANNOT_CHANGE_MERCHANT_OWNER);
        if (merchant.ownerId().equals(actor.userId())) {
            return;
        }
        if (command.enabled()) {
            require(!command.userId().equals(actor.userId()), CommonErrorCode.SELF_ROLE_BINDING_FORBIDDEN);
        }
        requireSubsetGrant(tx, actor, scopeId, role.permissions());
    }

    private void authorizeBindingReplay(ReadRepository tx, Actor actor, UserRoleBinding binding) {
        RoleScopeType scope = binding.scopeTypeEnum();
        authorizeScope(tx, actor, scope, binding.scopeId(), binding.enabled());
        if (scope.isMerchant()) {
            Role role = Role.tryParse(binding.roleId())
                    .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
            requireSubsetGrant(tx, actor, binding.scopeId(), role.permissions());
        }
    }

    /** 将某作用域内的预设角色替换为目标集合。 */
    public int replacePresetRoles(
            Repository tx,
            String userId,
            String scopeType,
            String scopeId,
            Set<String> roleCodes) {
        return replacePresetRoles(tx, userId, RoleScopeType.parse(scopeType), scopeId, roleCodes);
    }

    /** 将某作用域内的预设角色替换为目标集合。 */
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
            require(Role.tryParse(scopeType, code).isPresent(), IdentityErrorCode.INVALID_ROLE_CODE);
        }
        // Serialize platform role replacement with evidence publication and account lifecycle checks.
        if (scopeType.isPlatform()) {
            tx.getForUpdate(UserAccount.class, userId);
        }
        int changed = 0;
        List<UserRole> existing = userRoles.findByUserAndScope(userId, scopeType, target);
        Set<String> existingCodes = new HashSet<>(existing.size());
        for (UserRole row : existing) {
            existingCodes.add(row.roleCode());
            if (!desired.contains(row.roleCode())) {
                if (userRoles.revoke(userId, scopeType, target, row.roleCode())) {
                    changed++;
                }
            }
        }
        for (String code : desired) {
            if (!existingCodes.contains(code)) {
                if (userRoles.grant(userId, scopeType, target, code)) {
                    changed++;
                }
            }
        }
        return changed;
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
                require(merchant.stateEnum().allowsMemberGrant(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
            }
        }
    }

    private void requireSubsetGrant(ReadRepository tx, Actor actor, String merchantId, Set<String> requested) {
        var merchant = tx.get(Merchant.class, merchantId);
        if (merchant.ownerId().equals(actor.userId())) {
            return;
        }
        var held = authorization.merchantPermissions(tx, actor, merchantId);
        require(held.containsAll(requested), CommonErrorCode.PRIVILEGE_ESCALATION_FORBIDDEN);
    }

    public boolean hasOtherActiveAdmin(Repository tx, String excludedUserId) {
        List<String> adminUserIds = userRoles.findUserIdsByRoleForUpdate(
                RoleScopeType.PLATFORM, "", PermissionCatalog.ROLE_ADMIN);
        for (String candidateUserId : adminUserIds) {
            if (!candidateUserId.equals(excludedUserId)
                    && tx.find(UserAccount.class, candidateUserId).map(UserAccount::enabled).orElse(false)) {
                return true;
            }
        }
        return false;
    }
}
