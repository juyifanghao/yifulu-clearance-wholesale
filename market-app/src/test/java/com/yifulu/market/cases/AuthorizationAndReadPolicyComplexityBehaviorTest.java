package com.yifulu.market.cases;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.identity.ReadAccessPolicy;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.model.valobj.UserRole;
import com.yifulu.market.domain.identity.model.valobj.UserRoleBinding;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Wave 3 W3-06 行为锁定特征测试（收敛至固定角色枚举与 user_role）：
 * 1) AuthorizationCases.bind 锁定 UserAccount 锁序、末位管理员保底、商家子集授权/禁止自授、
 *    重复绑定幂等收敛与未存在解绑安全空操作；
 * 2) ReadAccessPolicy.authorizeResource 锁定防枚举 404 NOT_FOUND、无属主快路径、分场景挂牌、代发供应商与商家权限边界。
 */
class AuthorizationAndReadPolicyComplexityBehaviorTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-10-20T08:00:00Z");
    private static final String TEST_SECRET = "0123456789abcdef0123456789abcdef";

    @Test
    void bindEnforcesLockOrderLastAdminGuardSubsetAuthorityAndDeduplication() {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter(TEST_SECRET);
        var lockOrder = new ArrayList<String>();

        try (var memory = new MemoryUnitOfWork()) {
            UnitOfWork instrumented = recordingLockUnitOfWork(memory, lockOrder);
            var support = new CaseSupport(instrumented, codec, security, clock, Settings.local());
            Actor admin1 = new Actor("admin-1");
            Actor admin2 = new Actor("admin-2");
            Actor owner = new Actor("owner-1");
            Actor staffMgr = new Actor("staff-mgr");
            Actor targetUser = new Actor("staff-target");
            String merchantId = "mch-a1";

            // 模拟拥有 MERCHANT_STAFF_MANAGE + AFTERSALES 子集权限的非店主员工管理员，覆盖自授与越权授予保护分支
            ActorAuthorization staffMgrOverride = withMerchantPermissionsOverride(
                    support,
                    staffMgr.userId(),
                    merchantId,
                    Set.of(
                            PermissionCatalog.MERCHANT_STAFF_MANAGE,
                            PermissionCatalog.MERCHANT_ORDER_READ,
                            PermissionCatalog.MERCHANT_AFTERSALES_READ,
                            PermissionCatalog.MERCHANT_AFTERSALES_REVIEW,
                            PermissionCatalog.MERCHANT_REFUND_REQUEST));
            var auth = new AuthorizationCases(support, staffMgrOverride, support, support, support.userRoleStore());

            memory.transact(tx -> {
                tx.save(new UserAccount(admin1.userId(), 0, "admin1", "h", "", Set.of(), true), -1);
                tx.save(new UserAccount(admin2.userId(), 0, "admin2", "h", "", Set.of(), true), -1);
                tx.save(new UserAccount(owner.userId(), 0, "owner1", "h", "", Set.of(), true), -1);
                tx.save(new UserAccount(staffMgr.userId(), 0, "staffmgr", "h", "", Set.of(), true), -1);
                tx.save(new UserAccount(targetUser.userId(), 0, "target", "h", "", Set.of(), true), -1);
                tx.save(new Merchant(merchantId, 0, owner.userId(), "权限测试商户", "QUAL-A1",
                        Set.of("GENERAL"), Map.of(), "ACTIVE", "", "payee-a1", true, SellerType.SELF_OPERATED), -1);
                memory.userRoleStore().grant(admin1.userId(), RoleScopeType.PLATFORM, "", Role.ADMIN.code());
                memory.userRoleStore().grant(
                        targetUser.userId(), RoleScopeType.MERCHANT, merchantId, Role.AFTERSALES.code());
                return null;
            });

            // 1) 移除唯一平台管理员：先锁 UserAccount，拒绝 LAST_ADMIN_CANNOT_BE_REMOVED
            lockOrder.clear();
            BusinessException lastAdmin = assertThrows(BusinessException.class, () -> auth.bind(
                    admin1, "key-last-admin",
                    new RoleBindingChangeRequestDTO(admin1.userId(), Role.ADMIN.code(), "PLATFORM", "", false)));
            assertEquals("LAST_ADMIN_CANNOT_BE_REMOVED", lastAdmin.code());
            assertEquals(List.of("UserAccount:admin-1"), lockOrder);

            // 1b) 新增第二位平台管理员后可安全解绑原管理员
            UserRoleBinding admin2Bound = auth.bind(admin1, "key-add-admin2",
                    new RoleBindingChangeRequestDTO(admin2.userId(), Role.ADMIN.code(), "PLATFORM", "", true));
            assertTrue(admin2Bound.enabled());
            UserRoleBinding admin1Unbound = auth.bind(admin2, "key-remove-admin1",
                    new RoleBindingChangeRequestDTO(admin1.userId(), Role.ADMIN.code(), "PLATFORM", "", false));
            assertFalse(admin1Unbound.enabled());

            // 2) 非店主员工管理员禁止给自己绑权；且禁止授予超出自身子集的发货角色
            BusinessException selfBind = assertThrows(BusinessException.class, () -> auth.bind(
                    staffMgr, "key-self-bind",
                    new RoleBindingChangeRequestDTO(
                            staffMgr.userId(), Role.AFTERSALES.code(), "MERCHANT", merchantId, true)));
            assertEquals("SELF_ROLE_BINDING_FORBIDDEN", selfBind.code());

            BusinessException supersetBind = assertThrows(BusinessException.class, () -> auth.bind(
                    staffMgr, "key-superset",
                    new RoleBindingChangeRequestDTO(
                            targetUser.userId(), Role.FULFILLMENT.code(), "MERCHANT", merchantId, true)));
            assertEquals("PRIVILEGE_ESCALATION_FORBIDDEN", supersetBind.code());

            // 3) 合法重复绑定幂等收敛：不产生重复记录，保持启用
            UserRoleBinding merged = auth.bind(staffMgr, "key-dedup",
                    new RoleBindingChangeRequestDTO(
                            targetUser.userId(), Role.AFTERSALES.code(), "MERCHANT", merchantId, true));
            assertTrue(merged.enabled());
            assertEquals(
                    Set.of(Role.AFTERSALES.code()),
                    memory.userRoleStore().findByUserAndScope(targetUser.userId(), RoleScopeType.MERCHANT, merchantId)
                            .stream().map(UserRole::roleCode).collect(Collectors.toSet()));

            // 4) 对不存在的绑定执行 enabled=false：返回 disabled 视图且不影响既有绑定
            UserRoleBinding noopUnbind = auth.bind(owner, "key-noop-unbind",
                    new RoleBindingChangeRequestDTO(
                            targetUser.userId(), Role.FULFILLMENT.code(), "MERCHANT", merchantId, false));
            assertFalse(noopUnbind.enabled());
            assertEquals(
                    Set.of(Role.AFTERSALES.code()),
                    memory.userRoleStore().findByUserAndScope(targetUser.userId(), RoleScopeType.MERCHANT, merchantId)
                            .stream().map(UserRole::roleCode).collect(Collectors.toSet()));
        }
    }

    @Test
    void authorizeResourceEnforcesAntiEnumerationSceneListingAndSupplierRules() {
        var codec = new StrictJacksonJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter(TEST_SECRET);

        try (var memory = new MemoryUnitOfWork()) {
            var support = new CaseSupport(memory, codec, security, clock, Settings.local());
            var policy = new ReadAccessPolicy(support);

            Actor outsider = new Actor("outsider-1");
            Actor platClearance = new Actor("plat-clr");
            Actor platWholesale = new Actor("plat-wh");
            Actor mchAftersales = new Actor("mch-as");
            Actor supplierMember = new Actor("sup-mem");
            String merchantId = "mch-p1";
            String supplierId = "sup-p1";

            memory.transact(tx -> {
                for (Actor a : List.of(outsider, platClearance, platWholesale, mchAftersales, supplierMember)) {
                    tx.save(new UserAccount(a.userId(), 0, a.userId(), "h", "", Set.of(), true), -1);
                }
                tx.save(new Merchant(merchantId, 0, "owner-p1", "鉴权商户", "QUAL-P1",
                        Set.of("GENERAL"), Map.of(), "ACTIVE", "", "payee-p1", true, SellerType.SELF_OPERATED), -1);
                tx.save(new Supplier(supplierId, 0, merchantId, "代发供应商", "联系人", "13800001111",
                        "ACTIVE", Set.of(supplierMember.userId()), "", "", "备注"), -1);
                memory.userRoleStore().grant(platClearance.userId(), RoleScopeType.PLATFORM, "", Role.REVIEWER.code());
                memory.userRoleStore().grant(platWholesale.userId(), RoleScopeType.PLATFORM, "", Role.SUPPORT.code());
                memory.userRoleStore().grant(
                        mchAftersales.userId(), RoleScopeType.MERCHANT, merchantId, Role.AFTERSALES.code());
                return null;
            });

            var clearanceListing = new Listing("lst-clr", 0, merchantId, "CLEARANCE", "lot-1", 0, "PUBLISHED",
                    "ok", FIXED_NOW, "stk-1");
            var dropshipShipment = new Shipment("shp-ds", 0, "buyer-x", merchantId, "ord-x", DeliveryMethod.SHIP,
                    Map.of("l1", 1), Map.of(), "顺丰", "TRK1", "", null, "", "SHIPPED",
                    FulfillmentMode.SUPPLIER_DROPSHIP, supplierId, "dsp-1", "OPS_MANUAL", "SF", "", 0, "", "",
                    Map.of(), Set.of());
            var warehouseShipment = new Shipment("shp-wh", 0, "buyer-x", merchantId, "ord-x", DeliveryMethod.SHIP,
                    Map.of("l1", 1), Map.of(), "顺丰", "TRK2", "", null, "", "SHIPPED",
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", "OPS_MANUAL", "SF", "", 0, "", "",
                    Map.of(), Set.of());
            var selfRoleBinding = new UserRoleBinding("rb-self", 0, outsider.userId(), "MERCHANT", merchantId,
                    Role.AFTERSALES.code(), true);
            var voucher = new PaymentVoucher("voc-1", 0, "buyer-x", merchantId, "pay-x",
                    List.of("ev-1"), "转账回单", "SUBMITTED", "", "", FIXED_NOW);

            memory.readOnly(tx -> {
                // 分场景挂牌：清仓挂牌放行平台审核员，拒绝客服与无商品权限的商家成员（防枚举 NOT_FOUND）
                assertDoesNotThrow(() -> policy.authorizeResource(tx, platClearance, clearanceListing, "listings"));
                assertEquals("NOT_FOUND", assertThrows(BusinessException.class,
                        () -> policy.authorizeResource(tx, platWholesale, clearanceListing, "listings")).code());
                assertEquals("NOT_FOUND", assertThrows(BusinessException.class,
                        () -> policy.authorizeResource(tx, mchAftersales, clearanceListing, "listings")).code());

                // 代发包裹放行对应供应商成员，非代发包裹拒绝供应商成员
                assertDoesNotThrow(() -> policy.authorizeResource(tx, supplierMember, dropshipShipment, "shipments"));
                assertEquals("NOT_FOUND", assertThrows(BusinessException.class,
                        () -> policy.authorizeResource(tx, supplierMember, warehouseShipment, "shipments")).code());

                // NO_OWNER_FAST_PATH_KINDS: 即使 roleBindings.ownerId == outsider，无管理权限亦拒 NOT_FOUND
                assertEquals("NOT_FOUND", assertThrows(BusinessException.class,
                        () -> policy.authorizeResource(
                                tx, outsider, selfRoleBinding.ownerId(), selfRoleBinding.merchantId(),
                                "roleBindings"))
                        .code());

                // vouchers 不对商家成员开放（即便具备本商户其他权限）
                assertEquals("NOT_FOUND", assertThrows(BusinessException.class,
                        () -> policy.authorizeResource(tx, mchAftersales, voucher, "vouchers")).code());
                return null;
            });
        }
    }

    private static ActorAuthorization withMerchantPermissionsOverride(
            ActorAuthorization delegate, String actorId, String merchantId, Set<String> permissions) {
        return new ActorAuthorization() {
            @Override
            public UserAccount user(ReadRepository tx, Actor actor) {
                return delegate.user(tx, actor);
            }

            @Override
            public UserAccount lockActiveUser(Repository tx, Actor actor) {
                return delegate.lockActiveUser(tx, actor);
            }

            @Override
            public void role(ReadRepository tx, Actor actor, String role) {
                delegate.role(tx, actor, role);
            }

            @Override
            public Set<String> platformRoles(ReadRepository tx, Actor actor) {
                return delegate.platformRoles(tx, actor);
            }

            @Override
            public Set<String> platformRolesForUser(ReadRepository tx, String userId) {
                return delegate.platformRolesForUser(tx, userId);
            }

            @Override
            public Set<String> platformPermissions(ReadRepository tx, Actor actor) {
                return delegate.platformPermissions(tx, actor);
            }

            @Override
            public boolean hasPlatformPermission(ReadRepository tx, Actor actor, String permission) {
                return delegate.hasPlatformPermission(tx, actor, permission);
            }

            @Override
            public boolean hasPlatformAny(ReadRepository tx, Actor actor, Set<String> required) {
                return delegate.hasPlatformAny(tx, actor, required);
            }

            @Override
            public void platform(ReadRepository tx, Actor actor, String permission) {
                delegate.platform(tx, actor, permission);
            }

            @Override
            public void platformAny(ReadRepository tx, Actor actor, Set<String> required) {
                delegate.platformAny(tx, actor, required);
            }

            @Override
            public void requirePlatformAnyForPublication(Repository tx, Actor actor, Set<String> permissions) {
                delegate.requirePlatformAnyForPublication(tx, actor, permissions);
            }

            @Override
            public Set<String> merchantPermissions(ReadRepository tx, Actor actor, String targetMerchantId) {
                if (actor.userId().equals(actorId) && merchantId.equals(targetMerchantId)) {
                    return permissions;
                }
                return delegate.merchantPermissions(tx, actor, targetMerchantId);
            }

            @Override
            public Set<String> merchantRoles(ReadRepository tx, Actor actor, String targetMerchantId) {
                return delegate.merchantRoles(tx, actor, targetMerchantId);
            }

            @Override
            public Set<String> merchantRolesForUser(ReadRepository tx, String userId, String targetMerchantId) {
                return delegate.merchantRolesForUser(tx, userId, targetMerchantId);
            }

            @Override
            public boolean isMerchantMember(ReadRepository tx, Actor actor, String targetMerchantId) {
                return delegate.isMerchantMember(tx, actor, targetMerchantId);
            }

            @Override
            public boolean hasMerchantPermission(
                    ReadRepository tx, Actor actor, String targetMerchantId, String permission) {
                return merchantPermissions(tx, actor, targetMerchantId).contains(permission);
            }

            @Override
            public boolean hasMerchantAny(
                    ReadRepository tx, Actor actor, String targetMerchantId, Set<String> required) {
                Set<String> held = merchantPermissions(tx, actor, targetMerchantId);
                return required.stream().anyMatch(held::contains);
            }

            @Override
            public Merchant merchant(ReadRepository tx, Actor actor, String targetMerchantId, String permission) {
                if (!hasMerchantPermission(tx, actor, targetMerchantId, permission)) {
                    throw new BusinessException(com.yifulu.market.types.CommonErrorCode.FORBIDDEN);
                }
                return tx.get(Merchant.class, targetMerchantId);
            }

            @Override
            public Merchant merchantAny(ReadRepository tx, Actor actor, String targetMerchantId, Set<String> required) {
                if (!hasMerchantAny(tx, actor, targetMerchantId, required)) {
                    throw new BusinessException(com.yifulu.market.types.CommonErrorCode.FORBIDDEN);
                }
                return tx.get(Merchant.class, targetMerchantId);
            }

            @Override
            public long permissionRevision(ReadRepository tx, String scopeType, String scopeId) {
                return delegate.permissionRevision(tx, scopeType, scopeId);
            }

            @Override
            public AccessContext accessContext(ReadRepository tx, Actor actor) {
                return delegate.accessContext(tx, actor);
            }

            @Override
            public Set<String> activeSupplierIds(ReadRepository tx, Actor actor) {
                return delegate.activeSupplierIds(tx, actor);
            }

            @Override
            public boolean isActiveSupplierMember(ReadRepository tx, Actor actor, String supplierId) {
                return delegate.isActiveSupplierMember(tx, actor, supplierId);
            }

            @Override
            public Supplier supplier(ReadRepository tx, Actor actor, String supplierId) {
                return delegate.supplier(tx, actor, supplierId);
            }

            @Override
            public void owner(Actor actor, Aggregate value) {
                delegate.owner(actor, value);
            }
        };
    }

    private static UnitOfWork recordingLockUnitOfWork(UnitOfWork delegate, List<String> lockOrder) {
        return new MemoryUnitOfWork.DelegatingUnitOfWork(delegate) {
            @Override
            public <T> T transact(Function<Repository, T> work) {
                return delegate.transact(tx -> work.apply(recordingLockRepository(tx, lockOrder)));
            }
        };
    }

    private static Repository recordingLockRepository(Repository delegate, List<String> lockOrder) {
        return (Repository) Proxy.newProxyInstance(
                Repository.class.getClassLoader(),
                new Class<?>[]{Repository.class},
                (proxy, method, args) -> {
                    String name = method.getName();
                    if (("getForUpdate".equals(name) || "findForUpdate".equals(name))
                            && args != null && args.length == 2 && args[0] instanceof Class<?> type) {
                        lockOrder.add(type.getSimpleName() + ":" + args[1]);
                    }
                    try {
                        return method.invoke(delegate, args);
                    } catch (InvocationTargetException ex) {
                        throw ex.getTargetException();
                    }
                });
    }
}
