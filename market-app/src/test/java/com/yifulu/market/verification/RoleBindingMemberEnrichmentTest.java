package com.yifulu.market.verification;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.trigger.ApiRouter;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Counterexample & invariant tests for Issue #145:
 * Authorized merchant/platform roleBindings list queries with enrich=true must batch-attach
 * non-PII _ownerLogin and _ownerStatus in a single read-only transaction (1 findAll, zero N+1),
 * strictly isolated by tenant/scope, with honest null degradation for deleted/missing user archives
 * and full backward compatibility when enrich is omitted.
 */
class RoleBindingMemberEnrichmentTest {

    private static final Set<String> FORBIDDEN_USER_PII_KEYS = Set.of(
            "passwordHash", "openId", "platformRoles", "phone", "mobile", "email", "idCard", "token");

    private static final Set<String> PLAIN_ROLE_BINDING_KEYS = Set.of(
            "id", "version", "ownerId", "scopeType", "scopeId", "roleId", "enabled");

    @Test
    void merchantAndPlatformRoleBindingsEnrichMemberLoginsWithZeroPiiAndBoundedBatchQueries() {
        var readTxCount = new AtomicInteger();
        var userFindAllCount = new AtomicInteger();
        var nonActorUserPointFindCount = new AtomicInteger();
        var activeActorId = new AtomicReference<>("");

        var countingDb = new MemoryUnitOfWork() {
            @Override
            public synchronized <T> T readOnly(Function<ReadRepository, T> work) {
                readTxCount.incrementAndGet();
                return super.readOnly(delegate -> work.apply(new ReadRepository() {
                    @Override
                    public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                        if (type == UserAccount.class && !Objects.equals(activeActorId.get(), id)) {
                            nonActorUserPointFindCount.incrementAndGet();
                        }
                        return delegate.find(type, id);
                    }

                    @Override
                    public <A extends Aggregate> Map<String, A> findAll(Class<A> type, Collection<String> ids) {
                        if (type == UserAccount.class) {
                            userFindAllCount.incrementAndGet();
                        }
                        return delegate.findAll(type, ids);
                    }

                    @Override
                    public <A extends Aggregate> List<A> query(Class<A> type, Repository.Query q) {
                        return delegate.query(type, q);
                    }

                    @Override
                    public Optional<String> claimOwner(String namespace, String claimKey) {
                        return delegate.claimOwner(namespace, claimKey);
                    }
                }));
            }
        };

        try (var f = new MarketTestWorld(countingDb)) {
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases,
                    f.query, f.jobs, f.commands);

            // Merchant A staff roles & bindings
            var roleCatalog = f.authorization.create(SELLER, f.key(), new ScalarRequests.RoleCreate(
                    "MERCHANT", f.merchant.id(), "M_CATALOG_145", "商品运营专员",
                    Set.of("merchant.wholesale.edit")));
            var roleFulfill = f.authorization.create(SELLER, f.key(), new ScalarRequests.RoleCreate(
                    "MERCHANT", f.merchant.id(), "M_FULFILL_145", "订单履约专员",
                    Set.of("merchant.order.read", "merchant.order.ship")));
            var roleStaffMgr = f.authorization.create(SELLER, f.key(), new ScalarRequests.RoleCreate(
                    "MERCHANT", f.merchant.id(), "M_STAFF_MGR_145", "店铺人事管理",
                    Set.of("merchant.staff.manage")));

            var merchantAStaffMgr = f.identity.register("t11_merchant_a_mgr", "MgrPass#12345");
            var mgrBinding = f.authorization.bind(SELLER, f.key(), new ScalarRequests.RoleBindingChange(
                    merchantAStaffMgr.userId(), roleStaffMgr.id(), "MERCHANT", f.merchant.id(), true));

            // Multi-role employee (same ownerId bound to 2 roles in Merchant A)
            var staffRevoke = f.identity.register("t11_staff_revoke", "RevokePass#123");
            var revokeBinding1 = f.authorization.bind(SELLER, f.key(), new ScalarRequests.RoleBindingChange(
                    staffRevoke.userId(), roleCatalog.id(), "MERCHANT", f.merchant.id(), true));
            var revokeBinding2 = f.authorization.bind(SELLER, f.key(), new ScalarRequests.RoleBindingChange(
                    staffRevoke.userId(), roleFulfill.id(), "MERCHANT", f.merchant.id(), true));

            // Disabled employee (bound to Merchant A, then disabled by platform admin)
            var staffDisable = f.identity.register("t11_staff_disable", "DisablePass#12");
            var disableBinding = f.authorization.bind(SELLER, f.key(), new ScalarRequests.RoleBindingChange(
                    staffDisable.userId(), roleFulfill.id(), "MERCHANT", f.merchant.id(), true));
            f.identity.changeStatus(ADMIN, f.key(), new ScalarRequests.UserStatusChange(
                    staffDisable.userId(), false, "测试停用账号辨识"));

            // Self-deleted (anonymized) employee with historical disabled binding
            var staffDeleted = f.identity.register("t11_staff_deleted", "DeletePass#123");
            var deletedBinding = f.authorization.bind(SELLER, f.key(), new ScalarRequests.RoleBindingChange(
                    staffDeleted.userId(), roleCatalog.id(), "MERCHANT", f.merchant.id(), true));
            f.authorization.bind(SELLER, f.key(), new ScalarRequests.RoleBindingChange(
                    staffDeleted.userId(), roleCatalog.id(), "MERCHANT", f.merchant.id(), false));
            f.identity.deleteAccount(new Actor(staffDeleted.userId()), f.key(),
                    new ScalarRequests.AccountDelete("DELETE"));

            // Historical binding whose UserAccount archive is missing (orphan ownerId)
            var orphanBinding = new RoleBinding("rb_orphan_145", 0, "usr_missing_archive_145",
                    "MERCHANT", f.merchant.id(), roleCatalog.id(), false);
            countingDb.transact(tx -> {
                tx.save(orphanBinding, -1);
                return null;
            });

            // WeChat-linked user with secret openId & platformRoles to verify zero PII/cross-scope leak
            var wechatUser = new UserAccount("usr_wx_145", 0, "wx_9a8b7c6d5e4f3a2b1c0d",
                    "$2a$secret_password_hash", "oSecretWechatOpenId145", Set.of("ADMIN"), true);
            var wechatBinding = new RoleBinding("rb_wx_145", 0, wechatUser.id(),
                    "MERCHANT", f.merchant.id(), roleCatalog.id(), true);
            countingDb.transact(tx -> {
                tx.save(wechatUser, -1);
                tx.save(wechatBinding, -1);
                return null;
            });

            // Merchant B (independent tenant) with its own staff binding
            var merchantBOwnerLogin = f.identity.register("merchant_b_owner_145", "OwnerBPass#123");
            var merchantBOwner = new Actor(merchantBOwnerLogin.userId());
            var merchantB = f.merchantCases.apply(merchantBOwner, f.key(), new ScalarRequests.MerchantApply(
                    "隔离测试商家B有限公司", f.proof(merchantBOwner, "QUALIFICATION").id(), Set.of("GENERAL")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(), new Commands.MerchantReview(
                    merchantB.id(), true, "准入通过", "payee-b-145", "MERCHANT"));
            var roleMerchantB = f.authorization.create(merchantBOwner, f.key(), new ScalarRequests.RoleCreate(
                    "MERCHANT", merchantB.id(), "MB_CLERK_145", "商家B员工",
                    Set.of("merchant.order.read")));
            var merchantBStaff = f.identity.register("merchant_b_secret_staff", "SecretBPass#12");
            var merchantBBinding = f.authorization.bind(merchantBOwner, f.key(), new ScalarRequests.RoleBindingChange(
                    merchantBStaff.userId(), roleMerchantB.id(), "MERCHANT", merchantB.id(), true));

            // Platform scope bindings
            var platformRoleMgr = f.identity.register("t11_platform_role_mgr", "PlatMgrPass#12");
            var rolePlatMgr = f.authorization.create(ADMIN, f.key(), new ScalarRequests.RoleCreate(
                    "PLATFORM", "", "P_ROLE_MGR_145", "平台权限管理员",
                    Set.of("platform.role.manage")));
            var platMgrBinding = f.authorization.bind(ADMIN, f.key(), new ScalarRequests.RoleBindingChange(
                    platformRoleMgr.userId(), rolePlatMgr.id(), "PLATFORM", "", true));

            var platformOps = f.identity.register("t11_platform_ops", "PlatOpsPass#12");
            var rolePlatOps = f.authorization.create(ADMIN, f.key(), new ScalarRequests.RoleCreate(
                    "PLATFORM", "", "P_OPS_145", "平台商品巡检",
                    Set.of("platform.catalog.manage")));
            var platOpsBinding = f.authorization.bind(ADMIN, f.key(), new ScalarRequests.RoleBindingChange(
                    platformOps.userId(), rolePlatOps.id(), "PLATFORM", "", true));

            var platformDisabled = f.identity.register("t11_platform_disabled", "PlatDisPass#12");
            var platDisabledBinding = f.authorization.bind(ADMIN, f.key(), new ScalarRequests.RoleBindingChange(
                    platformDisabled.userId(), rolePlatOps.id(), "PLATFORM", "", true));
            f.identity.changeStatus(ADMIN, f.key(), new ScalarRequests.UserStatusChange(
                    platformDisabled.userId(), false, "平台账号停用验证"));

            var ordinaryBuyer = f.identity.register("ordinary_buyer_145", "BuyerPass#1234");

            // 1) Merchant A enrich=true: resolves real logins, multi-role, disabled, deleted, orphan, zero PII, 1 findAll
            activeActorId.set(merchantAStaffMgr.userId());
            readTxCount.set(0);
            userFindAllCount.set(0);
            nonActorUserPointFindCount.set(0);

            var merchantPage = okData(f, router, merchantAStaffMgr.token(), "/api/query",
                    Map.of("view", "roleBindings", "scope", "merchant", "merchantId", f.merchant.id(),
                            "enrich", "true"));
            @SuppressWarnings("unchecked")
            var merchantItems = (List<Map<String, Object>>) merchantPage.get("items");
            assertFalse(merchantItems.isEmpty(), "merchant A roleBindings must not be empty");

            // Tenant isolation: zero Merchant B or Platform rows
            for (var row : merchantItems) {
                assertEquals("MERCHANT", row.get("scopeType"), "merchant scope must only return MERCHANT bindings");
                assertEquals(f.merchant.id(), row.get("scopeId"), "merchant scope must not leak other merchant");
                assertNotEquals(merchantBBinding.id(), row.get("id"));
                assertNotEquals("merchant_b_secret_staff", row.get("_ownerLogin"));
                assertNoForbiddenPii(row, "merchant roleBindings");
            }

            // Multi-role employee gets login on BOTH rows
            var r1 = findRow(merchantItems, revokeBinding1.id());
            var r2 = findRow(merchantItems, revokeBinding2.id());
            assertEquals("t11_staff_revoke", r1.get("_ownerLogin"));
            assertEquals("ACTIVE", r1.get("_ownerStatus"));
            assertEquals("t11_staff_revoke", r2.get("_ownerLogin"));
            assertEquals("ACTIVE", r2.get("_ownerStatus"));

            // Disabled account keeps real login + DISABLED status
            var disRow = findRow(merchantItems, disableBinding.id());
            assertEquals("t11_staff_disable", disRow.get("_ownerLogin"));
            assertEquals("DISABLED", disRow.get("_ownerStatus"));

            // Self-deleted account degrades honestly: _ownerLogin=null, _ownerStatus=DELETED
            var delRow = findRow(merchantItems, deletedBinding.id());
            assertTrue(delRow.containsKey("_ownerLogin"), "deleted user row must include _ownerLogin key");
            assertNull(delRow.get("_ownerLogin"), "deleted user must not leak raw deleted_ tombstone as login");
            assertEquals("DELETED", delRow.get("_ownerStatus"));

            // Orphan binding degrades honestly without NPE: both null
            var orphRow = findRow(merchantItems, orphanBinding.id());
            assertTrue(orphRow.containsKey("_ownerLogin"), "orphan row must include _ownerLogin key");
            assertNull(orphRow.get("_ownerLogin"));
            assertTrue(orphRow.containsKey("_ownerStatus"), "orphan row must include _ownerStatus key");
            assertNull(orphRow.get("_ownerStatus"));

            // WeChat user exposes normalized login handle only, NEVER openId/passwordHash/platformRoles
            var wxRow = findRow(merchantItems, wechatBinding.id());
            assertEquals("wx_9a8b7c6d5e4f3a2b1c0d", wxRow.get("_ownerLogin"));
            assertEquals("ACTIVE", wxRow.get("_ownerStatus"));
            assertNoForbiddenPii(wxRow, "wechat merchant roleBinding");

            // Bounded query cost invariant (zero N+1)
            assertEquals(2, readTxCount.get(), "merchant query must run in 2 read-only txs (1 auth + 1 query/enrich)");
            assertEquals(1, userFindAllCount.get(),
                    "merchant enrichment must execute exactly 1 batched UserAccount findAll");
            assertEquals(0, nonActorUserPointFindCount.get(),
                    "merchant enrichment must not execute per-row UserAccount point lookups (zero N+1)");

            // 2) Plain query backward compatibility (enrich omitted and enrich=false)
            for (var queryParams : List.of(
                    Map.of("view", "roleBindings", "scope", "merchant", "merchantId", f.merchant.id()),
                    Map.of("view", "roleBindings", "scope", "merchant", "merchantId", f.merchant.id(),
                            "enrich", "false"))) {
                var plainPage = okData(f, router, merchantAStaffMgr.token(), "/api/query", queryParams);
                @SuppressWarnings("unchecked")
                var plainItems = (List<Map<String, Object>>) plainPage.get("items");
                assertFalse(plainItems.isEmpty());
                for (var row : plainItems) {
                    assertEquals(PLAIN_ROLE_BINDING_KEYS, row.keySet(),
                            "plain roleBindings query must preserve exact 7-field CommandResponses.RoleBinding shape");
                }
            }

            // Detail endpoint preserves plain 7-field shape
            var detailRow = okData(f, router, merchantAStaffMgr.token(),
                    "/api/resources/roleBindings/" + revokeBinding1.id(), Map.of());
            assertEquals(PLAIN_ROLE_BINDING_KEYS, detailRow.keySet(),
                    "roleBindings detail must preserve exact 7-field shape");

            // 3) Platform scope enrich=true
            activeActorId.set(platformRoleMgr.userId());
            readTxCount.set(0);
            userFindAllCount.set(0);
            nonActorUserPointFindCount.set(0);

            var platformPage = okData(f, router, platformRoleMgr.token(), "/api/query",
                    Map.of("view", "roleBindings", "scope", "platform", "enrich", "true"));
            @SuppressWarnings("unchecked")
            var platformItems = (List<Map<String, Object>>) platformPage.get("items");
            assertFalse(platformItems.isEmpty(), "platform roleBindings must not be empty");

            for (var row : platformItems) {
                assertEquals("PLATFORM", row.get("scopeType"), "platform scope must only return PLATFORM bindings");
                assertEquals("", row.get("scopeId"));
                assertNotEquals(revokeBinding1.id(), row.get("id"));
                assertNotEquals(merchantBBinding.id(), row.get("id"));
                assertNoForbiddenPii(row, "platform roleBindings");
            }
            var pOps = findRow(platformItems, platOpsBinding.id());
            assertEquals("t11_platform_ops", pOps.get("_ownerLogin"));
            assertEquals("ACTIVE", pOps.get("_ownerStatus"));
            var pDis = findRow(platformItems, platDisabledBinding.id());
            assertEquals("t11_platform_disabled", pDis.get("_ownerLogin"));
            assertEquals("DISABLED", pDis.get("_ownerStatus"));

            assertEquals(2, readTxCount.get(), "platform query must run in 2 read-only txs (1 auth + 1 query/enrich)");
            assertEquals(1, userFindAllCount.get(),
                    "platform enrichment must execute exactly 1 batched UserAccount findAll");
            assertEquals(0, nonActorUserPointFindCount.get(),
                    "platform enrichment must not execute per-row UserAccount point lookups (zero N+1)");

            // Platform plain query backward compatibility
            var plainPlatformPage = okData(f, router, platformRoleMgr.token(), "/api/query",
                    Map.of("view", "roleBindings", "scope", "platform"));
            @SuppressWarnings("unchecked")
            var plainPlatformItems = (List<Map<String, Object>>) plainPlatformPage.get("items");
            assertFalse(plainPlatformItems.isEmpty());
            for (var row : plainPlatformItems) {
                assertEquals(PLAIN_ROLE_BINDING_KEYS, row.keySet(),
                        "plain platform roleBindings must omit enrichment fields");
            }

            // 4) Negative cross-tenant, cross-role, buyer, and unauthenticated security checks
            assertDenied(f, router, merchantAStaffMgr.token(), "/api/query",
                    Map.of("view", "roleBindings", "scope", "merchant", "merchantId", merchantB.id(),
                            "enrich", "true"),
                    403, "FORBIDDEN");
            assertDenied(f, router, merchantAStaffMgr.token(), "/api/query",
                    Map.of("view", "roleBindings", "scope", "platform", "enrich", "true"),
                    403, "FORBIDDEN");
            assertDenied(f, router, platformRoleMgr.token(), "/api/query",
                    Map.of("view", "roleBindings", "scope", "merchant", "merchantId", f.merchant.id(),
                            "enrich", "true"),
                    403, "FORBIDDEN");
            assertDenied(f, router, ordinaryBuyer.token(), "/api/query",
                    Map.of("view", "roleBindings", "enrich", "true"),
                    403, "FORBIDDEN");
            assertDenied(f, router, ordinaryBuyer.token(), "/api/query",
                    Map.of("view", "roleBindings", "scope", "platform", "enrich", "true"),
                    403, "FORBIDDEN");
            assertDenied(f, router, ordinaryBuyer.token(), "/api/query",
                    Map.of("view", "roleBindings", "scope", "merchant", "merchantId", f.merchant.id(),
                            "enrich", "true"),
                    403, "FORBIDDEN");
            assertDenied(f, router, null, "/api/query",
                    Map.of("view", "roleBindings", "scope", "platform", "enrich", "true"),
                    401, "UNAUTHORIZED");

            // 5) Permission revocation immediately denies enriched query on the same live token
            f.authorization.bind(SELLER, f.key(), new ScalarRequests.RoleBindingChange(
                    merchantAStaffMgr.userId(), mgrBinding.roleId(), "MERCHANT", f.merchant.id(), false));
            assertDenied(f, router, merchantAStaffMgr.token(), "/api/query",
                    Map.of("view", "roleBindings", "scope", "merchant", "merchantId", f.merchant.id(),
                            "enrich", "true"),
                    403, "FORBIDDEN");

            f.authorization.bind(ADMIN, f.key(), new ScalarRequests.RoleBindingChange(
                    platformRoleMgr.userId(), platMgrBinding.roleId(), "PLATFORM", "", false));
            assertDenied(f, router, platformRoleMgr.token(), "/api/query",
                    Map.of("view", "roleBindings", "scope", "platform", "enrich", "true"),
                    403, "FORBIDDEN");
        }
    }

    private static Map<String, Object> findRow(List<Map<String, Object>> items, String id) {
        return items.stream()
                .filter(row -> id.equals(row.get("id")))
                .findFirst()
                .orElseThrow(() -> new AssertionError("Missing binding row " + id));
    }

    private static void assertNoForbiddenPii(Map<String, Object> row, String context) {
        for (String forbidden : FORBIDDEN_USER_PII_KEYS) {
            assertFalse(row.containsKey(forbidden), context + " must not leak forbidden key: " + forbidden);
        }
        for (Object value : row.values()) {
            if (value instanceof String s) {
                assertFalse(s.contains("oSecretWechatOpenId145"), context + " must not leak raw WeChat openId");
                assertFalse(s.contains("secret_password_hash"), context + " must not leak passwordHash");
            }
        }
    }

    private static Map<?, ?> okData(MarketTestWorld f, ApiRouter router, String token, String path,
            Map<String, String> query) {
        var headers = token == null ? Map.<String, String>of() : Map.of("authorization", "Bearer " + token);
        var response = router.handle(new Request("GET", path, query, headers, "", "local"));
        assertEquals(200, response.status(), path + " " + query);
        var body = assertInstanceOf(Map.class,
                f.json.parse(new String(response.body(), StandardCharsets.UTF_8)));
        return assertInstanceOf(Map.class, body.get("data"));
    }

    private static void assertDenied(MarketTestWorld f, ApiRouter router, String token, String path,
            Map<String, String> query, int expectedStatus, String expectedCode) {
        var headers = token == null ? Map.<String, String>of() : Map.of("authorization", "Bearer " + token);
        var response = router.handle(new Request("GET", path, query, headers, "", "local"));
        assertEquals(expectedStatus, response.status(), path + " " + query);
        var body = assertInstanceOf(Map.class,
                f.json.parse(new String(response.body(), StandardCharsets.UTF_8)));
        assertEquals(expectedCode, body.get("code"), path + " " + query);
        assertFalse(body.containsKey("data"), path + " " + query);
    }
}
