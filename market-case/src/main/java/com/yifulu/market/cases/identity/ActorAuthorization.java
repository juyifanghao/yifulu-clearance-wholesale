package com.yifulu.market.cases.identity;

import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.util.Set;

/** 统一主体现时授权能力：用户、角色、平台、商家、供应商与资源归属复核。 */
public interface ActorAuthorization {
    UserAccount user(ReadRepository tx, Actor actor);

    UserAccount lockActiveUser(Repository tx, Actor actor);

    void role(ReadRepository tx, Actor actor, String role);

    void platform(ReadRepository tx, Actor actor, String permission);

    void platformAny(ReadRepository tx, Actor actor, Set<String> permissions);

    void requirePlatformAnyForPublication(Repository tx, Actor actor, Set<String> permissions);

    boolean hasPlatformPermission(ReadRepository tx, Actor actor, String permission);

    boolean hasPlatformAny(ReadRepository tx, Actor actor, Set<String> permissions);

    Set<String> platformPermissions(ReadRepository tx, Actor actor);

    Set<String> platformRoles(ReadRepository tx, Actor actor);

    Set<String> platformRolesForUser(ReadRepository tx, String userId);

    Merchant merchant(ReadRepository tx, Actor actor, String id, String permission);

    Merchant merchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions);

    boolean hasMerchantPermission(ReadRepository tx, Actor actor, String id, String permission);

    boolean hasMerchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions);

    Set<String> merchantPermissions(ReadRepository tx, Actor actor, String id);

    Set<String> merchantRoles(ReadRepository tx, Actor actor, String id);

    Set<String> merchantRolesForUser(ReadRepository tx, String userId, String id);

    boolean isMerchantMember(ReadRepository tx, Actor actor, String id);

    default boolean isMerchantMemberUser(ReadRepository tx, String userId, String id) {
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
        return tx.find(UserAccount.class, userId).isPresent() && !merchantRolesForUser(tx, userId, id).isEmpty();
    }

    long permissionRevision(ReadRepository tx, String scopeType, String scopeId);

    AccessContext accessContext(ReadRepository tx, Actor actor);

    Supplier supplier(ReadRepository tx, Actor actor, String supplierId);

    boolean isActiveSupplierMember(ReadRepository tx, Actor actor, String supplierId);

    Set<String> activeSupplierIds(ReadRepository tx, Actor actor);

    void owner(Actor actor, Aggregate value);

    default void owner(Actor actor, String ownerId) {
        BusinessException.require(
                actor != null && ownerId != null && ownerId.equals(actor.userId()), CommonErrorCode.NOT_FOUND);
    }
}
