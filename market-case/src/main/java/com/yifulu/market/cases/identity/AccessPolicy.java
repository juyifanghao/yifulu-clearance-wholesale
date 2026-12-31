package com.yifulu.market.cases.identity;

import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.identity.model.valobj.MerchantScope;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.model.valobj.SupplierScope;
import com.yifulu.market.domain.identity.model.valobj.UserRole;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.SupplierState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 统一解析平台与商家固定角色授权；业务用例不得自行拼接权限判断。 */
@Service
public class AccessPolicy {
    private final UserRoleStore userRoles;

    public AccessPolicy(UserRoleStore userRoles) {
        this.userRoles = Objects.requireNonNull(userRoles, "userRoles");
    }

    @Autowired
    public AccessPolicy(Clock ignoredClock, UserRoleStore userRoles) {
        this(userRoles);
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

    /** Caller holds the account lock. Static Role definitions are immutable, so direct check suffices. */
    public void requirePlatformAnyForPublication(Repository tx, Actor actor, Set<String> permissions) {
        platformAny(tx, actor, permissions);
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
        return resolvePermissions(actor.userId(), RoleScopeType.PLATFORM, "");
    }

    public Set<String> platformRoles(ReadRepository tx, Actor actor) {
        user(tx, actor);
        return platformRolesForUser(tx, actor.userId());
    }

    public Set<String> platformRolesForUser(ReadRepository tx, String userId) {
        tx.get(UserAccount.class, userId);
        return resolveRoleCodes(userId, RoleScopeType.PLATFORM, "");
    }

    public Merchant merchant(ReadRepository tx, Actor actor, String id, String permission) {
        var merchant = tx.get(Merchant.class, id);
        require(merchantPermissionsFor(tx, actor, merchant).contains(permission), CommonErrorCode.FORBIDDEN);
        return merchant;
    }

    public Merchant merchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
        var merchant = tx.get(Merchant.class, id);
        var granted = merchantPermissionsFor(tx, actor, merchant);
        require(permissions.stream().anyMatch(granted::contains), CommonErrorCode.FORBIDDEN);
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
        return merchantPermissionsWithoutUserCheck(actor, merchant);
    }

    private Set<String> merchantPermissionsFor(ReadRepository tx, Actor actor, Merchant merchant) {
        user(tx, actor);
        return merchantPermissionsWithoutUserCheck(actor, merchant);
    }

    private Set<String> merchantPermissionsWithoutUserCheck(Actor actor, Merchant merchant) {
        var result = new TreeSet<String>();
        if (merchant.ownerId().equals(actor.userId())) {
            result.addAll(PermissionCatalog.merchantAll());
        }
        result.addAll(resolvePermissions(actor.userId(), RoleScopeType.MERCHANT, merchant.id()));
        return Collections.unmodifiableSet(result);
    }

    public Set<String> merchantRoles(ReadRepository tx, Actor actor, String id) {
        user(tx, actor);
        tx.get(Merchant.class, id);
        return resolveRoleCodes(actor.userId(), RoleScopeType.MERCHANT, id);
    }

    public Set<String> merchantRolesForUser(ReadRepository tx, String userId, String id) {
        tx.get(UserAccount.class, userId);
        tx.get(Merchant.class, id);
        return resolveRoleCodes(userId, RoleScopeType.MERCHANT, id);
    }

    public boolean isMerchantMember(ReadRepository tx, Actor actor, String id) {
        user(tx, actor);
        var merchant = tx.get(Merchant.class, id);
        if (merchant.ownerId().equals(actor.userId())) {
            return true;
        }
        return !userRoles.findByUserAndScope(actor.userId(), RoleScopeType.MERCHANT, id).isEmpty();
    }

    public boolean isMerchantMemberUser(ReadRepository tx, String userId, String id) {
        if (userId == null || userId.isBlank() || id == null || id.isBlank()) {
            return false;
        }
        var merchant = tx.find(Merchant.class, id).orElse(null);
        if (merchant == null) {
            return false;
        }
        if (merchant.ownerId().equals(userId)) {
            return true;
        }
        return !userRoles.findByUserAndScope(userId, RoleScopeType.MERCHANT, id).isEmpty();
    }

    public long permissionRevision(ReadRepository tx, String scopeType, String scopeId) {
        return 0L;
    }

    public AccessContext accessContext(ReadRepository tx, Actor actor) {
        var pushed = userRoles.loadAccessContext(actor.userId());
        if (pushed.isPresent()) {
            var ctx = pushed.get();
            require(ctx.enabled(), CommonErrorCode.ACCOUNT_DISABLED);
            return ctx.toAccessContext();
        }
        var user = user(tx, actor);
        var scopes = new LinkedHashMap<String, MerchantScope>();
        String cursor = null;
        do {
            var page = tx.query(Merchant.class, new Repository.Query(null, null, null, cursor, 100));
            for (var merchant : page) {
                boolean owner = merchant.ownerId().equals(actor.userId());
                var roles = resolveRoleCodes(actor.userId(), RoleScopeType.MERCHANT, merchant.id());
                if (owner || !roles.isEmpty()) {
                    scopes.put(merchant.id(), new MerchantScope(
                            merchant.id(),
                            merchant.legalName(),
                            merchant.state(),
                            merchant.sellerType(),
                            owner,
                            roles,
                            merchantPermissionsWithoutUserCheck(actor, merchant),
                            0L));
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
        Set<String> platformRoleSet = resolveRoleCodes(user.id(), RoleScopeType.PLATFORM, "");
        return new AccessContext(
                user.id(),
                user.login(),
                user.phone(),
                platformRoleSet.contains(PermissionCatalog.ROLE_ADMIN),
                platformRoleSet,
                resolvePermissions(user.id(), RoleScopeType.PLATFORM, ""),
                0L,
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
        if (supplierId == null || supplierId.isBlank()) {
            return false;
        }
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
                if (supplier.hasMember(actor.userId())) {
                    ids.add(supplier.id());
                }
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

    private Set<String> resolveRoleCodes(String userId, RoleScopeType scopeType, String scopeId) {
        List<UserRole> rows = userRoles.findByUserAndScope(userId, scopeType, scopeId);
        if (rows.isEmpty()) {
            return Set.of();
        }
        var result = new TreeSet<String>();
        for (UserRole row : rows) {
            Role.tryParse(scopeType, row.roleCode()).ifPresent(role -> result.add(role.code()));
        }
        return Collections.unmodifiableSet(result);
    }

    private Set<String> resolvePermissions(String userId, RoleScopeType scopeType, String scopeId) {
        List<UserRole> rows = userRoles.findByUserAndScope(userId, scopeType, scopeId);
        if (rows.isEmpty()) {
            return Set.of();
        }
        var result = new TreeSet<String>();
        for (UserRole row : rows) {
            Role.tryParse(scopeType, row.roleCode()).ifPresent(role -> result.addAll(role.permissions()));
        }
        return Collections.unmodifiableSet(result);
    }
}
