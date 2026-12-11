package com.yifulu.market.cases.identity;

import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.DefaultCaseRuntime;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.time.Clock;
import java.util.Objects;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 标准主体现时授权实现：委托 {@link AccessPolicy} 统一执行用户、平台、商家、供应商与归属校验。 */
@Service
public class DefaultActorAuthorization implements ActorAuthorization {
    private final AccessPolicy access;

    @Autowired
    public DefaultActorAuthorization(AccessPolicy access) {
        this.access = Objects.requireNonNull(access, "access");
    }

    public DefaultActorAuthorization(CaseRuntime runtime) {
        this(resolveAccessPolicy(Objects.requireNonNull(runtime, "runtime")));
    }

    private static AccessPolicy resolveAccessPolicy(CaseRuntime runtime) {
        if (runtime instanceof DefaultCaseRuntime defaultRuntime) {
            return defaultRuntime.accessPolicy();
        }
        return new AccessPolicy(runtime.clock(), runtime.userRoleStore());
    }

    public final AccessPolicy accessPolicy() {
        return access;
    }

    @Override
    public final UserAccount user(ReadRepository tx, Actor actor) {
        return access.user(tx, actor);
    }

    @Override
    public final UserAccount lockActiveUser(Repository tx, Actor actor) {
        return access.lockActiveUser(tx, actor);
    }

    @Override
    public final void role(ReadRepository tx, Actor actor, String role) {
        access.role(tx, actor, role);
    }

    @Override
    public final void platform(ReadRepository tx, Actor actor, String permission) {
        access.platform(tx, actor, permission);
    }

    @Override
    public final void platformAny(ReadRepository tx, Actor actor, Set<String> permissions) {
        access.platformAny(tx, actor, permissions);
    }

    @Override
    public final void requirePlatformAnyForPublication(Repository tx, Actor actor, Set<String> permissions) {
        access.requirePlatformAnyForPublication(tx, actor, permissions);
    }

    @Override
    public final boolean hasPlatformPermission(ReadRepository tx, Actor actor, String permission) {
        return access.hasPlatformPermission(tx, actor, permission);
    }

    @Override
    public final boolean hasPlatformAny(ReadRepository tx, Actor actor, Set<String> permissions) {
        return access.hasPlatformAny(tx, actor, permissions);
    }

    @Override
    public final Set<String> platformPermissions(ReadRepository tx, Actor actor) {
        return access.platformPermissions(tx, actor);
    }

    @Override
    public final Set<String> platformRoles(ReadRepository tx, Actor actor) {
        return access.platformRoles(tx, actor);
    }

    @Override
    public final Set<String> platformRolesForUser(ReadRepository tx, String userId) {
        return access.platformRolesForUser(tx, userId);
    }

    @Override
    public final Merchant merchant(ReadRepository tx, Actor actor, String id, String permission) {
        return access.merchant(tx, actor, id, permission);
    }

    @Override
    public final Merchant merchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
        return access.merchantAny(tx, actor, id, permissions);
    }

    @Override
    public final boolean hasMerchantPermission(ReadRepository tx, Actor actor, String id, String permission) {
        return access.hasMerchantPermission(tx, actor, id, permission);
    }

    @Override
    public final boolean hasMerchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
        return access.hasMerchantAny(tx, actor, id, permissions);
    }

    @Override
    public final Set<String> merchantPermissions(ReadRepository tx, Actor actor, String id) {
        return access.merchantPermissions(tx, actor, id);
    }

    @Override
    public final Set<String> merchantRoles(ReadRepository tx, Actor actor, String id) {
        return access.merchantRoles(tx, actor, id);
    }

    @Override
    public final Set<String> merchantRolesForUser(ReadRepository tx, String userId, String id) {
        return access.merchantRolesForUser(tx, userId, id);
    }

    @Override
    public final boolean isMerchantMember(ReadRepository tx, Actor actor, String id) {
        return access.isMerchantMember(tx, actor, id);
    }

    @Override
    public final boolean isMerchantMemberUser(ReadRepository tx, String userId, String id) {
        return access.isMerchantMemberUser(tx, userId, id);
    }

    @Override
    public final long permissionRevision(ReadRepository tx, String scopeType, String scopeId) {
        return access.permissionRevision(tx, scopeType, scopeId);
    }

    @Override
    public final AccessContext accessContext(ReadRepository tx, Actor actor) {
        return access.accessContext(tx, actor);
    }

    @Override
    public final Supplier supplier(ReadRepository tx, Actor actor, String supplierId) {
        return access.supplier(tx, actor, supplierId);
    }

    @Override
    public final boolean isActiveSupplierMember(ReadRepository tx, Actor actor, String supplierId) {
        return access.isActiveSupplierMember(tx, actor, supplierId);
    }

    @Override
    public final Set<String> activeSupplierIds(ReadRepository tx, Actor actor) {
        return access.activeSupplierIds(tx, actor);
    }

    @Override
    public final void owner(Actor actor, Aggregate value) {
        access.owner(actor, value);
    }

    @Override
    public final void owner(Actor actor, String ownerId) {
        access.owner(actor, ownerId);
    }
}
