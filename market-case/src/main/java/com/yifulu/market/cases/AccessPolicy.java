package com.yifulu.market.cases;

import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.identity.model.aggregate.PermissionRevision;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.identity.model.valobj.AccountLifecycleState;
import com.yifulu.market.domain.identity.model.valobj.MerchantScope;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.model.valobj.SupplierScope;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.SupplierState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.time.Clock;
import java.util.function.Function;
import static com.yifulu.market.types.BusinessException.require;

/** 统一解析平台、商家和动态角色授权；业务用例不得自行拼接权限判断。 */
public final class AccessPolicy {
    private final Clock clock;

    public AccessPolicy(Clock clock) {
        this.clock = clock;
    }

    public UserAccount user(ReadRepository tx, Actor actor) {
        var user = tx.get(UserAccount.class, actor.userId());
        require(user.enabled(), CommonErrorCode.ACCOUNT_DISABLED);
        return user;
    }

    /** 用户生命周期排他锁：仅用于新建/重开用户义务或修改注销清理范围内的用户私有状态，且必须作为事务内首把行锁获取。 */
    public UserAccount lockActiveUser(Repository tx, Actor actor) {
        var user = tx.getForUpdate(UserAccount.class, actor.userId());
        require(user.enabled(), CommonErrorCode.ACCOUNT_DISABLED);
        return user;
    }

    public void role(ReadRepository tx, Actor actor, String role) {
        require(platformRoles(tx, actor).contains(role), CommonErrorCode.FORBIDDEN);
    }

    public void platform(ReadRepository tx, Actor actor, String permission) {
        require(hasPlatformPermission(tx, actor, permission), CommonErrorCode.FORBIDDEN);
    }

    public void platformAny(ReadRepository tx, Actor actor, Set<String> permissions) {
        require(hasPlatformAny(tx, actor, permissions), CommonErrorCode.FORBIDDEN);
    }

    /** Caller holds the account lock. Keep the contributing role definitions stable through publication. */
    void requirePlatformAnyForPublication(Repository tx, Actor actor, Set<String> permissions) {
        var granted = dynamicPermissions(tx, actor.userId(), RoleScopeType.PLATFORM.name(), "",
                roleId -> tx.findForUpdate(RoleDefinition.class, roleId));
        require(permissions.stream().anyMatch(granted::contains), CommonErrorCode.FORBIDDEN);
    }

    public boolean hasPlatformPermission(ReadRepository tx, Actor actor, String permission) {
        return platformPermissions(tx, actor).contains(permission);
    }

    public boolean hasPlatformAny(ReadRepository tx, Actor actor, Set<String> permissions) {
        var granted = platformPermissions(tx, actor);
        return permissions.stream().anyMatch(granted::contains);
    }

    public Set<String> platformPermissions(ReadRepository tx, Actor actor) {
        user(tx, actor);
        var result = new TreeSet<String>();
        result.addAll(dynamicPermissions(tx, actor.userId(), RoleScopeType.PLATFORM.name(), ""));
        return Collections.unmodifiableSet(result);
    }

    public Set<String> platformRoles(ReadRepository tx, Actor actor) {
        user(tx, actor);
        return platformRolesForUser(tx, actor.userId());
    }

    public Set<String> platformRolesForUser(ReadRepository tx, String userId) {
        tx.get(UserAccount.class, userId);
        return Collections.unmodifiableSet(dynamicRoleCodes(tx, userId, RoleScopeType.PLATFORM.name(), ""));
    }

    public Merchant merchant(ReadRepository tx, Actor actor, String id, String permission) {
        var merchant = tx.get(Merchant.class, id);
        require(hasMerchantPermission(tx, actor, id, permission), CommonErrorCode.FORBIDDEN);
        return merchant;
    }

    public Merchant merchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
        var merchant = tx.get(Merchant.class, id);
        require(hasMerchantAny(tx, actor, id, permissions), CommonErrorCode.FORBIDDEN);
        return merchant;
    }

    public boolean hasMerchantPermission(ReadRepository tx, Actor actor, String id, String permission) {
        return merchantPermissions(tx, actor, id).contains(permission);
    }

    public boolean hasMerchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
        var granted = merchantPermissions(tx, actor, id);
        return permissions.stream().anyMatch(granted::contains);
    }

    public Set<String> merchantPermissions(ReadRepository tx, Actor actor, String id) {
        user(tx, actor);
        var merchant = tx.get(Merchant.class, id);
        var result = new TreeSet<String>();
        if (merchant.ownerId().equals(actor.userId())) {
            PermissionCatalog.ALL.stream()
                    .filter(permission -> permission.startsWith(RoleScopeType.MERCHANT.permissionPrefix()))
                    .forEach(result::add);
        }
        result.addAll(dynamicPermissions(tx, actor.userId(), RoleScopeType.MERCHANT.name(), id));
        return Collections.unmodifiableSet(result);
    }

    public Set<String> merchantRoles(ReadRepository tx, Actor actor, String id) {
        user(tx, actor);
        tx.get(Merchant.class, id);
        var result = new TreeSet<String>();
        result.addAll(dynamicRoleCodes(tx, actor.userId(), RoleScopeType.MERCHANT.name(), id));
        return Collections.unmodifiableSet(result);
    }

    public Set<String> merchantRolesForUser(ReadRepository tx, String userId, String id) {
        tx.get(UserAccount.class, userId);
        tx.get(Merchant.class, id);
        return Collections.unmodifiableSet(dynamicRoleCodes(tx, userId, RoleScopeType.MERCHANT.name(), id));
    }

    public boolean isMerchantMember(ReadRepository tx, Actor actor, String id) {
        user(tx, actor);
        var merchant = tx.get(Merchant.class, id);
        if (merchant.ownerId().equals(actor.userId())) {
            return true;
        }
        return !activeBindings(tx, actor.userId(), RoleScopeType.MERCHANT.name(), id).isEmpty();
    }

    public long permissionRevision(ReadRepository tx, String scopeType, String scopeId) {
        return tx.find(PermissionRevision.class, PermissionRevision.keyOf(scopeType, scopeId))
                .map(PermissionRevision::revision)
                .orElse(0L);
    }

    public PermissionRevision bumpPermissionRevision(Repository tx, String scopeType, String scopeId) {
        String key = PermissionRevision.keyOf(scopeType, scopeId);
        var old = tx.findForUpdate(PermissionRevision.class, key);
        var next = old.isPresent()
                ? old.get().next(clock.instant())
                : new PermissionRevision(key, 0, scopeType,
                        RoleScopeType.MERCHANT.name().equals(scopeType) ? scopeId : "", 1,
                        clock.instant());
        tx.save(next, old.map(PermissionRevision::version).orElse(-1L));
        return next;
    }

    public AccessContext accessContext(ReadRepository tx, Actor actor) {
        if (tx instanceof com.yifulu.market.domain.identity.adapter.repository.AccessContextReadRepository accessRepo) {
            var pushed = accessRepo.findAccessContext(actor.userId());
            if (pushed.isPresent()) {
                return pushed.get();
            }
        }
        var user = user(tx, actor);
        var scopes = new LinkedHashMap<String, MerchantScope>();
        String cursor = null;
        do {
            var page = tx.query(Merchant.class, new Repository.Query(null, null, null, cursor, 100));
            for (var merchant : page) {
                boolean owner = merchant.ownerId().equals(actor.userId());
                var roles = merchantRoles(tx, actor, merchant.id());
                if (owner || !roles.isEmpty()) {
                    scopes.put(merchant.id(), new MerchantScope(
                            merchant.id(),
                            merchant.legalName(),
                            merchant.state(),
                            merchant.sellerType(),
                            owner,
                            roles,
                            merchantPermissions(tx, actor, merchant.id()),
                            permissionRevision(tx, RoleScopeType.MERCHANT.name(), merchant.id())));
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        var supplierScopes = new LinkedHashMap<String, SupplierScope>();
        String supCursor = null;
        do {
            var page = tx.query(Supplier.class,
                    new Repository.Query(null, null, SupplierState.ACTIVE.name(), supCursor, 100));
            for (var supplier : page) {
                if (supplier.hasMember(actor.userId())) {
                    supplierScopes.put(supplier.id(), new SupplierScope(
                            supplier.id(),
                            supplier.merchantId(),
                            supplier.name(),
                            supplier.state()));
                }
            }
            supCursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (supCursor != null);
        return new AccessContext(
                user.id(),
                user.login(),
                platformRoles(tx, actor).contains(PermissionCatalog.ROLE_ADMIN),
                platformRoles(tx, actor),
                platformPermissions(tx, actor),
                permissionRevision(tx, RoleScopeType.PLATFORM.name(), ""),
                scopes,
                supplierScopes);
    }

    public Supplier supplier(ReadRepository tx, Actor actor, String supplierId) {
        user(tx, actor);
        var supplier = tx.get(Supplier.class, supplierId);
        require(supplier.active(), MerchantErrorCode.SUPPLIER_DISABLED);
        require(supplier.hasMember(actor.userId()), CommonErrorCode.FORBIDDEN);
        return supplier;
    }

    public boolean isActiveSupplierMember(ReadRepository tx, Actor actor, String supplierId) {
        if (supplierId == null || supplierId.isBlank())
            return false;
        user(tx, actor);
        return tx.find(Supplier.class, supplierId)
                .map(supplier -> supplier.active() && supplier.hasMember(actor.userId()))
                .orElse(false);
    }

    public Set<String> activeSupplierIds(ReadRepository tx, Actor actor) {
        user(tx, actor);
        var pushed = tx.findActiveSupplierIdsByUser(actor.userId());
        if (pushed.isPresent()) {
            return pushed.get();
        }
        var ids = new LinkedHashSet<String>();
        String cursor = null;
        do {
            var page = tx.query(Supplier.class,
                    new Repository.Query(null, null, SupplierState.ACTIVE.name(), cursor, 100));
            for (var supplier : page) {
                if (supplier.hasMember(actor.userId()))
                    ids.add(supplier.id());
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return Collections.unmodifiableSet(ids);
    }

    public void owner(Actor actor, Aggregate value) {
        owner(actor, value.ownerId());
    }

    public void owner(Actor actor, String ownerId) {
        require(ownerId != null && ownerId.equals(actor.userId()), CommonErrorCode.NOT_FOUND);
    }

    private List<RoleBinding> activeBindings(ReadRepository tx, String userId, String scopeType, String scopeId) {
        String target = RoleScopeType.MERCHANT.name().equals(scopeType) ? scopeId : "";
        var result = new ArrayList<RoleBinding>();
        String cursor = null;
        do {
            var page = tx.query(RoleBinding.class,
                    new Repository.Query(userId, target, AccountLifecycleState.ACTIVE.name(), cursor, 100));
            for (var binding : page) {
                if (binding.scopeType().equals(scopeType) && binding.scopeId().equals(target)) {
                    result.add(binding);
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return result;
    }

    private Set<String> dynamicPermissions(ReadRepository tx, String userId, String scopeType, String scopeId) {
        return dynamicPermissions(tx, userId, scopeType, scopeId, roleId -> tx.find(RoleDefinition.class, roleId));
    }

    private Set<String> dynamicPermissions(ReadRepository tx, String userId, String scopeType, String scopeId,
            Function<String, Optional<RoleDefinition>> loadRole) {
        var result = new TreeSet<String>();
        String prefix = RoleScopeType.PLATFORM.name().equals(scopeType)
                ? RoleScopeType.PLATFORM.permissionPrefix()
                : RoleScopeType.MERCHANT.permissionPrefix();
        var roleIds = new TreeSet<String>();
        for (var binding : activeBindings(tx, userId, scopeType, scopeId))
            roleIds.add(binding.roleId());
        for (String roleId : roleIds) {
            var role = loadRole.apply(roleId);
            if (role.isPresent()
                    && role.get().enabled()
                    && role.get().scopeType().equals(scopeType)
                    && role.get().scopeId().equals(scopeId)) {
                for (String permission : role.get().permissions()) {
                    if (PermissionCatalog.ALL.contains(permission) && permission.startsWith(prefix)) {
                        result.add(permission);
                    }
                }
            }
        }
        return result;
    }

    private Set<String> dynamicRoleCodes(ReadRepository tx, String userId, String scopeType, String scopeId) {
        var result = new TreeSet<String>();
        for (var binding : activeBindings(tx, userId, scopeType, scopeId)) {
            var role = tx.find(RoleDefinition.class, binding.roleId());
            if (role.isPresent()
                    && role.get().enabled()
                    && role.get().scopeType().equals(scopeType)
                    && role.get().scopeId().equals(binding.scopeId())) {
                result.add(role.get().code());
            }
        }
        return result;
    }
}
