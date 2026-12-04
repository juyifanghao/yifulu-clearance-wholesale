package com.yifulu.market.cases;

import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.aggregate.PermissionRevision;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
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
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Wave 3 W3-06 行为锁定特征测试：
 * 1) AuthorizationCases.bind 锁定 UserAccount -> RoleDefinition 锁序、末位管理员保底、商家子集授权/禁止自授、
 *    重复绑定合并与未存在解绑不升版本号；
 * 2) ReadAccessPolicy.authorizeResource 锁定防枚举 404 NOT_FOUND、无属主快路径、分场景挂牌、代发供应商与商家权限边界。
 */
class AuthorizationAndReadPolicyComplexityBehaviorTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-10-20T08:00:00Z");
    private static final String TEST_SECRET = "0123456789abcdef0123456789abcdef";

    @Test
    void bindEnforcesLockOrderLastAdminGuardSubsetAuthorityAndDeduplication() {
        var codec = new RecordJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter(TEST_SECRET);
        var lockOrder = new ArrayList<String>();

        try (var memory = new MemoryUnitOfWork()) {
            UnitOfWork instrumented = recordingLockUnitOfWork(memory, lockOrder);
            var support = new CaseSupport(instrumented, codec, security, clock, Settings.local());
            var auth = new AuthorizationCases(support);

            Actor admin1 = new Actor("admin-1");
            Actor admin2 = new Actor("admin-2");
            Actor owner = new Actor("owner-1");
            Actor staffMgr = new Actor("staff-mgr");
            Actor targetUser = new Actor("staff-target");
            String merchantId = "mch-a1";

            memory.transact(tx -> {
                tx.save(new UserAccount(admin1.userId(), 0, "admin1", "h", "", Set.of(), true), -1);
                tx.save(new UserAccount(admin2.userId(), 0, "admin2", "h", "", Set.of(), true), -1);
                tx.save(new UserAccount(owner.userId(), 0, "owner1", "h", "", Set.of(), true), -1);
                tx.save(new UserAccount(staffMgr.userId(), 0, "staffmgr", "h", "", Set.of(), true), -1);
                tx.save(new UserAccount(targetUser.userId(), 0, "target", "h", "", Set.of(), true), -1);
                tx.save(new Merchant(merchantId, 0, owner.userId(), "权限测试商户", "QUAL-A1",
                        Set.of("GENERAL"), Map.of(), "ACTIVE", "", "payee-a1", true, SellerType.SELF_OPERATED), -1);
                tx.save(new RoleDefinition("role-admin", 0, "PLATFORM", "", PermissionCatalog.ROLE_ADMIN, "平台管理员",
                        PermissionCatalog.platform(Set.of(PermissionCatalog.ROLE_ADMIN)), true), -1);
                tx.save(new RoleBinding("rb-admin-1", 0, admin1.userId(), "PLATFORM", "", "role-admin", true), -1);
                tx.save(new RoleDefinition("role-mch-mgr", 0, "MERCHANT", merchantId, "STAFF_MGR", "员工管理",
                        Set.of(PermissionCatalog.MERCHANT_STAFF_MANAGE, PermissionCatalog.MERCHANT_ORDER_READ), true),
                        -1);
                tx.save(new RoleDefinition("role-mch-ship", 0, "MERCHANT", merchantId, "SHIP_ROLE", "发货角色",
                        Set.of(PermissionCatalog.MERCHANT_ORDER_SHIP), true), -1);
                tx.save(new RoleDefinition("role-mch-read", 0, "MERCHANT", merchantId, "READ_ROLE", "只读角色",
                        Set.of(PermissionCatalog.MERCHANT_ORDER_READ), true), -1);
                tx.save(new RoleBinding("rb-mgr", 0, staffMgr.userId(), "MERCHANT", merchantId, "role-mch-mgr", true),
                        -1);
                // 预置两条重复历史绑定，测试合并去重
                tx.save(new RoleBinding("rb-dup-1", 0, targetUser.userId(), "MERCHANT", merchantId,
                        "role-mch-read", true), -1);
                tx.save(new RoleBinding("rb-dup-2", 0, targetUser.userId(), "MERCHANT", merchantId,
                        "role-mch-read", true), -1);
                return null;
            });

            // 1) 移除唯一平台管理员：严格先锁 UserAccount 再锁 RoleDefinition，拒绝 LAST_ADMIN_CANNOT_BE_REMOVED
            lockOrder.clear();
            BusinessException lastAdmin = assertThrows(BusinessException.class, () -> auth.bind(
                    admin1, "key-last-admin",
                    new ScalarRequests.RoleBindingChange(admin1.userId(), "role-admin", "PLATFORM", "", false)));
            assertEquals("LAST_ADMIN_CANNOT_BE_REMOVED", lastAdmin.code());
            assertEquals(List.of("UserAccount:admin-1", "RoleDefinition:role-admin"), lockOrder);

            // 1b) 新增第二位平台管理员后可安全解绑原管理员
            RoleBinding admin2Bound = auth.bind(admin1, "key-add-admin2",
                    new ScalarRequests.RoleBindingChange(admin2.userId(), "role-admin", "PLATFORM", "", true));
            assertTrue(admin2Bound.enabled());
            RoleBinding admin1Unbound = auth.bind(admin2, "key-remove-admin1",
                    new ScalarRequests.RoleBindingChange(admin1.userId(), "role-admin", "PLATFORM", "", false));
            assertFalse(admin1Unbound.enabled());

            // 2) 非店主员工管理员禁止给自己绑权；且禁止授予超出自身子集的发货角色
            BusinessException selfBind = assertThrows(BusinessException.class, () -> auth.bind(
                    staffMgr, "key-self-bind",
                    new ScalarRequests.RoleBindingChange(
                            staffMgr.userId(), "role-mch-read", "MERCHANT", merchantId, true)));
            assertEquals("SELF_ROLE_BINDING_FORBIDDEN", selfBind.code());

            BusinessException supersetBind = assertThrows(BusinessException.class, () -> auth.bind(
                    staffMgr, "key-superset",
                    new ScalarRequests.RoleBindingChange(
                            targetUser.userId(), "role-mch-ship", "MERCHANT", merchantId, true)));
            assertEquals("PRIVILEGE_ESCALATION_FORBIDDEN", supersetBind.code());

            // 3) 合法绑定合并重复记录：主记录保持启用，重复记录被禁用，且递增权限版本号
            RoleBinding merged = auth.bind(staffMgr, "key-dedup",
                    new ScalarRequests.RoleBindingChange(
                            targetUser.userId(), "role-mch-read", "MERCHANT", merchantId, true));
            assertTrue(merged.enabled());
            assertFalse(memory.readOnly(tx -> tx.get(RoleBinding.class, "rb-dup-2")).enabled());
            long revAfterDedup = memory.readOnly(tx -> tx.find(PermissionRevision.class, "MERCHANT:" + merchantId))
                    .map(PermissionRevision::revision).orElse(0L);
            assertEquals(1L, revAfterDedup);

            // 4) 对不存在的绑定执行 enabled=false：返回 disabled 视图且不写库、不升版本号
            RoleBinding noopUnbind = auth.bind(owner, "key-noop-unbind",
                    new ScalarRequests.RoleBindingChange(
                            targetUser.userId(), "role-mch-ship", "MERCHANT", merchantId, false));
            assertFalse(noopUnbind.enabled());
            assertTrue(memory.readOnly(tx -> tx.find(RoleBinding.class, noopUnbind.id())).isEmpty());
            long revAfterNoop = memory.readOnly(tx -> tx.find(PermissionRevision.class, "MERCHANT:" + merchantId))
                    .map(PermissionRevision::revision).orElse(0L);
            assertEquals(1L, revAfterNoop);
        }
    }

    @Test
    void authorizeResourceEnforcesAntiEnumerationSceneListingAndSupplierRules() {
        var codec = new RecordJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter(TEST_SECRET);

        try (var memory = new MemoryUnitOfWork()) {
            var support = new CaseSupport(memory, codec, security, clock, Settings.local());
            var policy = new ReadAccessPolicy(support);

            Actor outsider = new Actor("outsider-1");
            Actor platClearance = new Actor("plat-clr");
            Actor platWholesale = new Actor("plat-wh");
            Actor mchWholesale = new Actor("mch-wh");
            Actor supplierMember = new Actor("sup-mem");
            String merchantId = "mch-p1";
            String supplierId = "sup-p1";

            memory.transact(tx -> {
                for (Actor a : List.of(outsider, platClearance, platWholesale, mchWholesale, supplierMember)) {
                    tx.save(new UserAccount(a.userId(), 0, a.userId(), "h", "", Set.of(), true), -1);
                }
                tx.save(new Merchant(merchantId, 0, "owner-p1", "鉴权商户", "QUAL-P1",
                        Set.of("GENERAL"), Map.of(), "ACTIVE", "", "payee-p1", true, SellerType.SELF_OPERATED), -1);
                tx.save(new Supplier(supplierId, 0, merchantId, "代发供应商", "联系人", "13800001111",
                        "ACTIVE", Set.of(supplierMember.userId()), "", "", "备注"), -1);
                tx.save(new RoleDefinition("r-p-clr", 0, "PLATFORM", "", "P_CLR", "清仓审",
                        Set.of(PermissionCatalog.PLATFORM_CLEARANCE_REVIEW), true), -1);
                tx.save(new RoleDefinition("r-p-wh", 0, "PLATFORM", "", "P_WH", "批发审",
                        Set.of(PermissionCatalog.PLATFORM_WHOLESALE_REVIEW), true), -1);
                tx.save(new RoleDefinition("r-m-wh", 0, "MERCHANT", merchantId, "M_WH", "商户批发",
                        Set.of(PermissionCatalog.MERCHANT_WHOLESALE_CREATE), true), -1);
                tx.save(new RoleBinding("b-p-clr", 0, platClearance.userId(), "PLATFORM", "", "r-p-clr", true), -1);
                tx.save(new RoleBinding("b-p-wh", 0, platWholesale.userId(), "PLATFORM", "", "r-p-wh", true), -1);
                tx.save(new RoleBinding("b-m-wh", 0, mchWholesale.userId(), "MERCHANT", merchantId, "r-m-wh", true),
                        -1);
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
            var selfRoleBinding = new RoleBinding("rb-self", 0, outsider.userId(), "MERCHANT", merchantId,
                    "r-m-wh", true);
            var voucher = new PaymentVoucher("voc-1", 0, "buyer-x", merchantId, "pay-x",
                    List.of("ev-1"), "转账回单", "SUBMITTED", "", "", FIXED_NOW);

            memory.readOnly(tx -> {
                // 分场景挂牌：清仓挂牌放行清仓审核员，拒绝批发审核员与仅具批发权限的商家成员（防枚举 NOT_FOUND）
                assertDoesNotThrow(() -> policy.authorizeResource(tx, platClearance, clearanceListing, "listings"));
                assertEquals("NOT_FOUND", assertThrows(BusinessException.class,
                        () -> policy.authorizeResource(tx, platWholesale, clearanceListing, "listings")).code());
                assertEquals("NOT_FOUND", assertThrows(BusinessException.class,
                        () -> policy.authorizeResource(tx, mchWholesale, clearanceListing, "listings")).code());

                // 代发包裹放行对应供应商成员，非代发包裹拒绝供应商成员
                assertDoesNotThrow(() -> policy.authorizeResource(tx, supplierMember, dropshipShipment, "shipments"));
                assertEquals("NOT_FOUND", assertThrows(BusinessException.class,
                        () -> policy.authorizeResource(tx, supplierMember, warehouseShipment, "shipments")).code());

                // NO_OWNER_FAST_PATH_KINDS: 即使 roleBindings.ownerId == outsider，无管理权限亦拒 NOT_FOUND
                assertEquals("NOT_FOUND", assertThrows(BusinessException.class,
                        () -> policy.authorizeResource(tx, outsider, selfRoleBinding, "roleBindings")).code());

                // vouchers 不对商家成员开放（即便具备本商户其他权限）
                assertEquals("NOT_FOUND", assertThrows(BusinessException.class,
                        () -> policy.authorizeResource(tx, mchWholesale, voucher, "vouchers")).code());
                return null;
            });
        }
    }

    private static UnitOfWork recordingLockUnitOfWork(UnitOfWork delegate, List<String> lockOrder) {
        return new UnitOfWork() {
            @Override
            public <T> T transact(Function<Repository, T> work) {
                return delegate.transact(tx -> work.apply(recordingLockRepository(tx, lockOrder)));
            }

            @Override
            public <T> T readOnly(Function<ReadRepository, T> work) {
                return delegate.readOnly(work);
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
