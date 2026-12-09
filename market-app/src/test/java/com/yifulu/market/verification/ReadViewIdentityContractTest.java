package com.yifulu.market.verification;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.cases.*;
import com.yifulu.market.cases.IdentityCases.LoginResult;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.trigger.ApiRouter;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.*;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReadViewIdentityContractTest {
    private static final List<String> MERCHANT_VIEWS = List.of("orders", "storefronts", "pickupPoints", "suppliers",
            "reviews", "roles", "roleBindings", "listings", "lots", "offers", "mixed", "inventory", "quotes",
            "appointments", "payments", "refunds", "shipments", "dispatches", "wechatShipping", "aftersales",
            "invoices");
    private static final List<String> PLATFORM_VIEWS = List.of("merchants", "categories", "vouchers", "reconciliation",
            "audit");
    private static final List<String> OWNER_VIEWS = List.of("invoiceProfiles", "inbox");
    private final MarketTestWorld f = new MarketTestWorld();
    private final ApiRouter router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases,
            f.query, f.jobs, f.commands);
    private ReadTenantFixture a, b;
    private LoginResult outsider;
    private String adminRole;

    @BeforeAll
    void setUp() {
        var secondSeller = new Actor(f.identity.register("view_second_seller", "ContractPass#1234").userId());
        var other = f.merchantCases.apply(secondSeller, f.key(), new ScalarRequests.MerchantApply("Other merchant",
                f.proof(secondSeller, "QUALIFICATION").id(), Set.of("GENERAL", "EQUIPMENT")));
        f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                new Commands.MerchantReview(other.id(), true, "approved", "other-payee"));
        a = new ReadTenantFixture(f, "first", SELLER, f.merchant.id());
        b = new ReadTenantFixture(f, "second", secondSeller, other.id());
        for (var t : List.of(a, b)) {
            var category = f.merchantCases.saveCategory(ADMIN, f.key(), new Commands.CategorySave(
                    t == a ? "FIRST_CAT" : "SECOND_CAT", "Category " + t.merchant, "", Set.of(MarketScene.CLEARANCE),
                    12, true));
            t.rows.put("categories", new ReadTenantFixture.Row(category.id(), "name", category.name()));
        }
        outsider = f.identity.register("view_outsider", "ContractPass#1234");
        var roleManager = f.authorization.create(ADMIN, f.key(), new ScalarRequests.RoleCreate("PLATFORM", "",
                "VIEW_ROLE_MANAGER", "Role manager", Set.of("platform.role.manage")));
        platformBinding(outsider, roleManager.id(), true);
        adminRole = f.query.list(ADMIN, "roles", "platform", null, null, null).items().stream()
                .map(RoleDefinition.class::cast)
                .filter(role -> role.code().equals("ADMIN")).findFirst().orElseThrow().id();
        var subjects = new HashSet<>(MERCHANT_VIEWS);
        subjects.addAll(PLATFORM_VIEWS);
        subjects.addAll(OWNER_VIEWS);
        subjects.add("outbox");
        var registered = new HashSet<String>();
        for (var view : ReadView.values())
            registered.add(view.view());
        assertEquals(registered, subjects);
        assertEquals(subjects, a.rows.keySet());
        assertEquals(subjects, b.rows.keySet());
    }

    @AfterAll
    void close() {
        f.close();
    }

    @Test
    void merchantRowsRequireCurrentGrantAtTheTargetMerchant() {
        for (var view : MERCHANT_VIEWS) {
            for (var tenant : List.of(a, b)) {
                var query = merchant(view, tenant);
                var rows = rows(tenant.staff, query);
                var item = checkRow(rows, tenant.rows.get(view));
                for (var row : rows) {
                    assertEquals(tenant.merchant,
                            row.get(Set.of("roles", "roleBindings").contains(view) ? "scopeId" : "merchantId"), view);
                }
                var detail = checkDetail(tenant.staff, view, tenant.rows.get(view));
                for (var record : List.of(item, detail)) {
                    if ("orders".equals(view))
                        orderLine(record, tenant, true);
                    if ("dispatches".equals(view))
                        dispatchLine(record, tenant, 300L);
                }
                deny(outsider, query, 403);
                denyDetail(outsider, view, tenant.rows.get(view));
            }
            deny(a.staff, merchant(view, b), 403);
            denyDetail(a.staff, view, b.rows.get(view));
        }
        f.authorization.bind(a.seller, f.key(),
                new ScalarRequests.RoleBindingChange(a.staff.userId(), a.readerRole, "MERCHANT", a.merchant, false));
        live(a.staff);
        for (var view : MERCHANT_VIEWS) {
            deny(a.staff, merchant(view, a), 403);
            denyDetail(a.staff, view, a.rows.get(view));
        }
    }

    @Test
    void platformViewsSpanBothMerchantsOnlyWhileAuthorized() {
        var reader = f.identity.register("view_platform", "ContractPass#1234");
        var role = f.authorization.create(ADMIN, f.key(), new ScalarRequests.RoleCreate("PLATFORM", "", "VIEW_PLATFORM",
                "Read platform rows",
                Set.of("platform.catalog.manage", "platform.merchant.review", "platform.payment.verify",
                        "platform.reconciliation.read", "platform.audit.read")));
        platformBinding(reader, role.id(), true);
        for (var view : PLATFORM_VIEWS) {
            var query = Map.of("view", view, "scope", "platform");
            var rows = rows(reader, query);
            for (var t : List.of(a, b)) {
                checkRow(rows, t.rows.get(view));
                checkDetail(reader, view, t.rows.get(view));
                denyDetail(outsider, view, t.rows.get(view));
            }
            deny(outsider, query, 403);
            deny(b.staff, query, 403);
            denyDetail(b.staff, view, a.rows.get(view));
            if ("merchants".equals(view))
                checkDetail(b.staff, view, b.rows.get(view));
        }
        // A voucher belongs to its buyer even when a merchant staff member can read the associated payment.
        for (var t : List.of(a, b)) {
            deny(b.staff, merchant("vouchers", t), 403);
            denyDetail(b.staff, "vouchers", t.rows.get("vouchers"));
            checkRow(rows(t.buyer, Map.of("view", "vouchers")), t.rows.get("vouchers"));
            checkDetail(t.buyer, "vouchers", t.rows.get("vouchers"));
        }
        checkDetail(b.staff, "payments", b.rows.get("payments"));
        platformBinding(reader, role.id(), false);
        live(reader);
        for (var view : PLATFORM_VIEWS) {
            deny(reader, Map.of("view", view, "scope", "platform"), 403);
            denyDetail(reader, view, a.rows.get(view));
        }
    }

    @Test
    void outboxRequiresCurrentAdminAcrossBothMerchants() {
        var reader = f.identity.register("view_event_admin", "ContractPass#1234");
        platformBinding(reader, adminRole, true);
        var query = Map.of("view", "outbox", "scope", "platform");
        var rows = rows(reader, query);
        for (var t : List.of(a, b)) {
            var expected = t.rows.get("outbox");
            checkRow(rows, expected);
            checkDetail(reader, "outbox", expected);
            denyDetail(t.buyer, "outbox", expected);
            deny(t.buyer, query, 403);
            denyDetail(b.staff, "outbox", expected);
        }
        platformBinding(reader, adminRole, false);
        live(reader);
        deny(reader, query, 403);
        denyDetail(reader, "outbox", a.rows.get("outbox"));
    }

    @Test
    void buyersReadOnlyTheirOwnTransactionRows() {
        for (var view : List.of("orders", "quotes", "appointments", "payments", "vouchers", "refunds",
                "shipments", "aftersales", "invoices")) {
            for (var t : List.of(a, b)) {
                var rows = rows(t.buyer, Map.of("view", view));
                var item = checkRow(rows, t.rows.get(view));
                assertTrue(rows.stream().noneMatch(row -> (t == a ? b : a).rows.get(view).id().equals(row.get("id"))),
                        view);
                var detail = checkDetail(t.buyer, view, t.rows.get(view));
                if ("orders".equals(view)) {
                    orderLine(item, t, false);
                    orderLine(detail, t, false);
                }
                denyDetail(t.buyer, view, (t == a ? b : a).rows.get(view));
            }
        }
    }

    @Test
    void ownerListsStayPersonalAndRevokedAdminLosesForeignDetails() {
        var queryBuyer = a.buyer;
        platformBinding(queryBuyer, adminRole, true);
        for (var view : OWNER_VIEWS) {
            var query = Map.of("view", view);
            for (var t : List.of(a, b)) {
                var rows = rows(t.buyer, query);
                checkRow(rows, t.rows.get(view));
                assertTrue(rows.stream().allMatch(row -> t.buyer.userId().equals(row.get("ownerId"))), view);
                checkDetail(t.buyer, view, t.rows.get(view));
            }
            checkDetail(queryBuyer, view, b.rows.get(view));
            denyDetail(b.buyer, view, a.rows.get(view));
            assertTrue(rows(outsider, query).isEmpty(), view);
            denyDetail(outsider, view, a.rows.get(view));
        }
        platformBinding(queryBuyer, adminRole, false);
        live(queryBuyer);
        for (var view : OWNER_VIEWS) {
            denyDetail(queryBuyer, view, b.rows.get(view));
            var rows = rows(queryBuyer, Map.of("view", view));
            checkRow(rows, a.rows.get(view));
            assertTrue(rows.stream().allMatch(row -> queryBuyer.userId().equals(row.get("ownerId"))), view);
            checkDetail(queryBuyer, view, a.rows.get(view));
        }
    }

    @Test
    void supplierListAndDetailFollowCurrentMembershipAndMaskDispatchCost() {
        var member = f.identity.register("view_supplier", "ContractPass#1234");
        f.suppliers.setMembers(a.seller, f.key(),
                new ScalarRequests.SupplierMembersSet(a.supplier, Set.of(member.userId())));
        for (var view : List.of("shipments", "dispatches")) {
            var query = Map.of("view", view, "scope", "supplier", "supplierId", a.supplier);
            var expected = a.rows.get(view);
            var rows = rows(member, query);
            var row = checkRow(rows, expected);
            assertTrue(rows.stream().allMatch(item -> a.supplier.equals(item.get("supplierId"))), view);
            var detail = checkDetail(member, view, expected);
            if ("dispatches".equals(view)) {
                dispatchLine(row, a, null);
                dispatchLine(detail, a, null);
            }
            deny(member, Map.of("view", view, "scope", "supplier", "supplierId", b.supplier), 403);
            denyDetail(member, view, b.rows.get(view));
            deny(outsider, query, 403);
        }
        f.suppliers.setMembers(a.seller, f.key(), new ScalarRequests.SupplierMembersSet(a.supplier, Set.of()));
        live(member);
        for (var view : List.of("dispatches", "shipments")) {
            deny(member, Map.of("view", view, "scope", "supplier", "supplierId", a.supplier), 403);
            denyDetail(member, view, a.rows.get(view));
        }
    }

    @Test
    void everySinglePermissionMatchesPreRefactorBehaviorAcrossListDetailCrossMerchantAndRevocation() {
        var platformPerms = PermissionCatalog.ALL.stream().filter(p -> p.startsWith("platform.")).sorted().toList();
        var merchantPerms = PermissionCatalog.ALL.stream().filter(p -> p.startsWith("merchant.")).sorted().toList();
        assertEquals(10, platformPerms.size());
        assertEquals(16, merchantPerms.size());

        // 1. Exhaustive platform single-permission equivalence (all 29 views, list vs detail, scene/scope hooks, revocation)
        for (String perm : platformPerms) {
            var user = f.identity.register("eq_plat_" + perm.replace('.', '_'), "ContractPass#1234");
            var role = f.authorization.create(ADMIN, f.key(), new ScalarRequests.RoleCreate(
                    "PLATFORM", "", "EQ_P_" + perm.replace('.', '_').toUpperCase(Locale.ROOT), perm, Set.of(perm)));
            platformBinding(user, role.id(), true);

            for (var viewEnum : ReadView.values()) {
                String view = viewEnum.view();
                var listQuery = Map.of("view", view, "scope", "platform");
                if ("inbox".equals(view)) {
                    assertTrue(rows(user, listQuery).isEmpty(), "inbox platform scope stays personal");
                } else if (legacyPlatformListAllows(view, perm)) {
                    var items = rows(user, listQuery);
                    if ("listings".equals(view)) {
                        var aClearance = new ReadTenantFixture.Row(a.rows.get("lots").id(), "targetId",
                                a.rows.get("lots").id());
                        var bClearance = new ReadTenantFixture.Row(b.rows.get("lots").id(), "targetId",
                                b.rows.get("lots").id());
                        if (Set.of("platform.wholesale.review", "platform.catalog.manage").contains(perm)) {
                            checkRow(items, a.rows.get("listings"));
                            checkRow(items, b.rows.get("listings"));
                        } else {
                            assertFalse(items.stream().anyMatch(m -> a.rows.get("listings").id().equals(m.get("id"))));
                            assertFalse(items.stream().anyMatch(m -> b.rows.get("listings").id().equals(m.get("id"))));
                        }
                        if (Set.of("platform.clearance.review", "platform.catalog.manage").contains(perm)) {
                            checkRow(items, aClearance);
                            checkRow(items, bClearance);
                        } else {
                            assertFalse(items.stream().anyMatch(m -> aClearance.id().equals(m.get("id"))));
                            assertFalse(items.stream().anyMatch(m -> bClearance.id().equals(m.get("id"))));
                        }
                    } else if ("roles".equals(view)) {
                        checkRow(items, new ReadTenantFixture.Row(adminRole, "code", "ADMIN"));
                        assertFalse(items.stream().anyMatch(m -> a.rows.get("roles").id().equals(m.get("id"))));
                        assertFalse(items.stream().anyMatch(m -> b.rows.get("roles").id().equals(m.get("id"))));
                    } else if ("roleBindings".equals(view)) {
                        assertTrue(items.stream().anyMatch(m -> role.id().equals(m.get("roleId"))
                                && user.userId().equals(m.get("ownerId"))));
                        assertFalse(items.stream().anyMatch(m -> a.rows.get("roleBindings").id().equals(m.get("id"))));
                        assertFalse(items.stream().anyMatch(m -> b.rows.get("roleBindings").id().equals(m.get("id"))));
                    } else {
                        checkRow(items, a.rows.get(view));
                        checkRow(items, b.rows.get(view));
                    }
                } else {
                    deny(user, listQuery, 403);
                }

                // Detail checks, including scene-specific listings and scope-specific roles/roleBindings
                if ("listings".equals(view)) {
                    var wholesaleRow = a.rows.get("listings");
                    var clearanceRow = new ReadTenantFixture.Row(a.rows.get("lots").id(), "targetId",
                            a.rows.get("lots").id());
                    if (Set.of("platform.wholesale.review", "platform.catalog.manage").contains(perm))
                        checkDetail(user, "listings", wholesaleRow);
                    else
                        denyDetail(user, "listings", wholesaleRow);
                    if (Set.of("platform.clearance.review", "platform.catalog.manage").contains(perm))
                        checkDetail(user, "listings", clearanceRow);
                    else
                        denyDetail(user, "listings", clearanceRow);
                } else if (Set.of("roles", "roleBindings").contains(view)) {
                    denyDetail(user, view, a.rows.get(view));
                    if ("roles".equals(view)) {
                        var adminRow = new ReadTenantFixture.Row(adminRole, "code", "ADMIN");
                        if ("platform.role.manage".equals(perm))
                            checkDetail(user, "roles", adminRow);
                        else
                            denyDetail(user, "roles", adminRow);
                    }
                } else if (legacyPlatformListAllows(view, perm)) {
                    checkDetail(user, view, a.rows.get(view));
                    checkDetail(user, view, b.rows.get(view));
                } else {
                    denyDetail(user, view, a.rows.get(view));
                }
            }

            platformBinding(user, role.id(), false);
            live(user);
            for (var viewEnum : ReadView.values()) {
                String view = viewEnum.view();
                if (!"inbox".equals(view)) {
                    deny(user, Map.of("view", view, "scope", "platform"), 403);
                }
                denyDetail(user, view, a.rows.get(view));
            }
        }

        // 2. Exhaustive merchant single-permission equivalence (all 29 views, list vs detail, cross-merchant b denial, revocation)
        for (String perm : merchantPerms) {
            var user = f.identity.register("eq_mer_" + perm.replace('.', '_'), "ContractPass#1234");
            var role = f.authorization.create(a.seller, f.key(), new ScalarRequests.RoleCreate(
                    "MERCHANT", a.merchant, "EQ_M_" + perm.replace('.', '_').toUpperCase(Locale.ROOT), perm,
                    Set.of(perm)));
            f.authorization.bind(a.seller, f.key(),
                    new ScalarRequests.RoleBindingChange(user.userId(), role.id(), "MERCHANT", a.merchant, true));

            for (var viewEnum : ReadView.values()) {
                String view = viewEnum.view();
                var ownList = merchant(view, a);
                var foreignList = merchant(view, b);
                if ("inbox".equals(view)) {
                    assertTrue(rows(user, ownList).isEmpty());
                    assertTrue(rows(user, foreignList).isEmpty());
                } else {
                    if (legacyMerchantListAllows(view, perm)) {
                        checkRow(rows(user, ownList), a.rows.get(view));
                    } else {
                        deny(user, ownList, 403);
                    }
                    deny(user, foreignList, 403);
                    deny(user, Map.of("view", view, "scope", "platform"), 403);
                }

                // Target merchant a detail vs cross-merchant b detail
                if ("merchants".equals(view)) {
                    checkDetail(user, "merchants", a.rows.get("merchants"));
                    denyDetail(user, "merchants", b.rows.get("merchants"));
                } else if ("listings".equals(view)) {
                    var wholesaleRow = a.rows.get("listings");
                    var clearanceRow = new ReadTenantFixture.Row(a.rows.get("lots").id(), "targetId",
                            a.rows.get("lots").id());
                    if (Set.of("merchant.wholesale.create", "merchant.wholesale.edit", "merchant.inventory.read")
                            .contains(perm))
                        checkDetail(user, "listings", wholesaleRow);
                    else
                        denyDetail(user, "listings", wholesaleRow);
                    if (Set.of("merchant.clearance.create", "merchant.clearance.edit", "merchant.inventory.read")
                            .contains(perm))
                        checkDetail(user, "listings", clearanceRow);
                    else
                        denyDetail(user, "listings", clearanceRow);
                    denyDetail(user, "listings", b.rows.get("listings"));
                } else if (legacyMerchantListAllows(view, perm)) {
                    checkDetail(user, view, a.rows.get(view));
                    denyDetail(user, view, b.rows.get(view));
                } else {
                    denyDetail(user, view, a.rows.get(view));
                    denyDetail(user, view, b.rows.get(view));
                }
            }

            f.authorization.bind(a.seller, f.key(),
                    new ScalarRequests.RoleBindingChange(user.userId(), role.id(), "MERCHANT", a.merchant, false));
            live(user);
            for (var viewEnum : ReadView.values()) {
                String view = viewEnum.view();
                if (!"inbox".equals(view)) {
                    deny(user, merchant(view, a), 403);
                }
                denyDetail(user, view, a.rows.get(view));
            }
        }
    }

    @Test
    void sensitiveFinancialResourcesEnforceOwnerFastPathBlockCostMaskingAndEvidenceIsolation() {
        // 1. Reconciliation author (ownerId == actor.userId()) MUST NOT bypass revocation via owner fast-path
        var finAuthor = f.identity.register("eq_fin_author", "ContractPass#1234");
        var finRole = f.authorization.create(ADMIN, f.key(), new ScalarRequests.RoleCreate(
                "PLATFORM", "", "EQ_FIN_RECON", "Finance recon",
                Set.of("platform.payment.verify", "platform.reconciliation.read")));
        platformBinding(finAuthor, finRole.id(), true);
        var authoredRecon = f.reconciliation.reconcile(new Actor(finAuthor.userId()), f.key(),
                new ScalarRequests.Reconcile(a.merchant, "author-owned-statement", List.of()));
        assertEquals(finAuthor.userId(), authoredRecon.ownerId());
        var reconRow = new ReadTenantFixture.Row(authoredRecon.id(), "sourceReference", "author-owned-statement");
        checkDetail(finAuthor, "reconciliation", reconRow);

        platformBinding(finAuthor, finRole.id(), false);
        live(finAuthor);
        deny(finAuthor, Map.of("view", "reconciliation", "scope", "platform"), 403);
        deny(finAuthor, Map.of("view", "reconciliation"), 403);
        denyDetail(finAuthor, "reconciliation", reconRow);

        // 2. Payment voucher evidence & supplier reconciliation report isolation across roles/merchants
        String voucherId = a.rows.get("vouchers").id();
        String paymentEvidenceId = f.get(PaymentVoucher.class, voucherId).evidenceIds().get(0);
        assertEquals(200, router.handle(new Request("GET", "/api/evidence/" + paymentEvidenceId, Map.of(),
                Map.of("authorization", "Bearer " + a.buyer.token()), "", "local")).status());
        assertEquals(404, router.handle(new Request("GET", "/api/evidence/" + paymentEvidenceId, Map.of(),
                Map.of("authorization", "Bearer " + b.staff.token()), "", "local")).status());
        assertEquals(404, router.handle(new Request("GET", "/api/evidence/" + paymentEvidenceId, Map.of(),
                Map.of("authorization", "Bearer " + b.buyer.token()), "", "local")).status());

        platformBinding(finAuthor, finRole.id(), true);
        assertEquals(200, router.handle(new Request("GET", "/api/evidence/" + paymentEvidenceId, Map.of(),
                Map.of("authorization", "Bearer " + finAuthor.token()), "", "local")).status());
        platformBinding(finAuthor, finRole.id(), false);
        assertEquals(404, router.handle(new Request("GET", "/api/evidence/" + paymentEvidenceId, Map.of(),
                Map.of("authorization", "Bearer " + finAuthor.token()), "", "local")).status());

        // 3. Supplier cost masking on orders & dispatches: platform.order.read masks cost; platform.reconciliation.read exposes cost
        var orderReader = f.identity.register("eq_order_only", "ContractPass#1234");
        var orderReadRole = f.authorization.create(ADMIN, f.key(), new ScalarRequests.RoleCreate(
                "PLATFORM", "", "EQ_ORDER_ONLY", "Order read only", Set.of("platform.order.read")));
        platformBinding(orderReader, orderReadRole.id(), true);
        var orderDetailWithoutRecon = checkDetail(orderReader, "orders", a.rows.get("orders"));
        assertNull(onlyLine(orderDetailWithoutRecon, a).get("supplierCostCents"));
        var dispatchDetailWithoutRecon = checkDetail(orderReader, "dispatches", a.rows.get("dispatches"));
        dispatchLine(dispatchDetailWithoutRecon, a, null);
        assertEquals(403, router.handle(new Request("GET", "/api/reports/supplier-reconciliation",
                Map.of("merchantId", a.merchant), Map.of("authorization", "Bearer " + orderReader.token()), "",
                "local")).status());

        platformBinding(finAuthor, finRole.id(), true);
        var orderDetailWithRecon = checkDetail(finAuthor, "orders", a.rows.get("orders"));
        assertEquals(BigDecimal.valueOf(300), onlyLine(orderDetailWithRecon, a).get("supplierCostCents"));
        var dispatchDetailWithRecon = checkDetail(finAuthor, "dispatches", a.rows.get("dispatches"));
        dispatchLine(dispatchDetailWithRecon, a, 300L);
        assertEquals(200, router.handle(new Request("GET", "/api/reports/supplier-reconciliation",
                Map.of("merchantId", a.merchant), Map.of("authorization", "Bearer " + finAuthor.token()), "",
                "local")).status());
        platformBinding(finAuthor, finRole.id(), false);
        platformBinding(orderReader, orderReadRole.id(), false);
    }

    private static boolean legacyPlatformListAllows(String view, String perm) {
        return switch (view) {
            case "merchants", "storefronts" -> "platform.merchant.review".equals(perm);
            case "pickupPoints" ->
                Set.of("platform.merchant.review", "platform.order.read", "platform.catalog.manage").contains(perm);
            case "reviews" -> Set.of("platform.merchant.review", "platform.clearance.review",
                    "platform.wholesale.review", "platform.audit.read").contains(perm);
            case "lots" -> Set.of("platform.clearance.review", "platform.catalog.manage").contains(perm);
            case "offers", "mixed" -> Set.of("platform.wholesale.review", "platform.catalog.manage").contains(perm);
            case "listings" -> Set.of("platform.clearance.review", "platform.wholesale.review",
                    "platform.catalog.manage").contains(perm);
            case "wechatShipping" -> Set.of("platform.payment.verify", "platform.order.read").contains(perm);
            case "payments", "vouchers", "refunds", "invoices" ->
                Set.of("platform.payment.verify", "platform.reconciliation.read").contains(perm);
            case "reconciliation" -> "platform.reconciliation.read".equals(perm);
            case "aftersales" -> "platform.aftersales.decide".equals(perm);
            case "orders" ->
                Set.of("platform.order.read", "platform.aftersales.decide", "platform.payment.verify").contains(perm);
            case "shipments" -> Set.of("platform.order.read", "platform.aftersales.decide").contains(perm);
            case "suppliers" -> Set.of("platform.merchant.review", "platform.order.read",
                    "platform.reconciliation.read").contains(perm);
            case "dispatches" -> Set.of("platform.order.read", "platform.reconciliation.read").contains(perm);
            case "roles", "roleBindings" -> "platform.role.manage".equals(perm);
            case "audit" -> "platform.audit.read".equals(perm);
            case "categories" -> "platform.catalog.manage".equals(perm);
            default -> false;
        };
    }

    private static boolean legacyMerchantListAllows(String view, String perm) {
        return switch (view) {
            case "lots" ->
                Set.of("merchant.clearance.create", "merchant.clearance.edit", "merchant.inventory.read")
                        .contains(perm);
            case "offers", "mixed" ->
                Set.of("merchant.wholesale.create", "merchant.wholesale.edit", "merchant.inventory.read")
                        .contains(perm);
            case "listings" -> Set.of("merchant.clearance.create", "merchant.clearance.edit",
                    "merchant.wholesale.create", "merchant.wholesale.edit", "merchant.inventory.read").contains(perm);
            case "inventory" -> Set.of("merchant.inventory.read", "merchant.inventory.adjust").contains(perm);
            case "quotes", "appointments" -> Set.of("merchant.quote.read", "merchant.quote.reply").contains(perm);
            case "roles", "roleBindings" -> "merchant.staff.manage".equals(perm);
            case "storefronts" -> Set.of("merchant.shop.edit", "merchant.staff.manage").contains(perm);
            case "pickupPoints" -> Set.of("merchant.shop.edit", "merchant.order.read", "merchant.order.ship",
                    "merchant.pickup.verify", "merchant.staff.manage").contains(perm);
            case "reviews" -> Set.of("merchant.clearance.create", "merchant.clearance.edit",
                    "merchant.wholesale.create", "merchant.wholesale.edit", "merchant.shop.edit",
                    "merchant.staff.manage").contains(perm);
            case "aftersales", "payments", "refunds" ->
                Set.of("merchant.aftersales.read", "merchant.aftersales.review", "merchant.refund.request")
                        .contains(perm);
            case "invoices" -> "merchant.order.read".equals(perm);
            case "wechatShipping" -> Set.of("merchant.order.read", "merchant.order.ship").contains(perm);
            case "orders", "shipments" ->
                Set.of("merchant.order.read", "merchant.order.ship", "merchant.pickup.verify").contains(perm);
            case "suppliers" -> Set.of("merchant.staff.manage", "merchant.order.read", "merchant.order.ship",
                    "merchant.wholesale.create", "merchant.wholesale.edit", "merchant.clearance.create",
                    "merchant.clearance.edit").contains(perm);
            case "dispatches" -> Set.of("merchant.order.read", "merchant.order.ship").contains(perm);
            default -> false;
        };
    }

    private static Map<?, ?> onlyLine(Map<?, ?> record, ReadTenantFixture tenant) {
        var lines = (List<?>) record.get("lines");
        assertEquals(1, lines.size());
        var line = (Map<?, ?>) lines.get(0);
        assertEquals(tenant.rows.get("offers").id(), line.get("listingId"));
        assertEquals(BigDecimal.valueOf(3), line.get("quantity"));
        return line;
    }

    private static void orderLine(Map<?, ?> record, ReadTenantFixture tenant, boolean merchantReader) {
        var line = onlyLine(record, tenant);
        var keys = new HashSet<>(Set.of("lineId", "listingId", "stockId", "contentVersion", "title", "quantity",
                "goodsCents", "priceBasis", "disclosureSnapshot", "quotationId", "fulfillmentMode"));
        assertEquals("SUPPLIER_DROPSHIP", line.get("fulfillmentMode"));
        if (merchantReader) {
            keys.addAll(Set.of("supplierId", "supplierSkuCode", "supplierCostCents"));
            assertEquals(tenant.supplier, line.get("supplierId"));
            assertEquals("fixture-sku", line.get("supplierSkuCode"));
            assertEquals(BigDecimal.valueOf(300), line.get("supplierCostCents"));
        }
        assertEquals(keys, line.keySet());
    }

    private static void dispatchLine(Map<?, ?> record, ReadTenantFixture tenant, Long cost) {
        var line = onlyLine(record, tenant);
        assertEquals(Set.of("lineId", "listingId", "title", "supplierSkuCode", "quantity", "supplierCostCents"),
                line.keySet());
        assertEquals("fixture-sku", line.get("supplierSkuCode"));
        assertEquals(cost == null ? null : BigDecimal.valueOf(cost), line.get("supplierCostCents"));
    }

    private static Map<String, String> merchant(String view, ReadTenantFixture t) {
        return Map.of("view", view, "scope", "merchant", "merchantId", t.merchant);
    }
    private void platformBinding(LoginResult reader, String role, boolean enabled) {
        f.authorization.bind(ADMIN, f.key(),
                new ScalarRequests.RoleBindingChange(reader.userId(), role, "PLATFORM", "", enabled));
    }
    private void live(LoginResult user) {
        envelope(user, "/api/me", Map.of(), 200);
    }
    private Map<?, ?> checkDetail(LoginResult user, String view, ReadTenantFixture.Row expected) {
        var data = data(user, "/api/resources/" + view + "/" + expected.id(), Map.of());
        assertEquals(expected.id(), data.get("id"), view);
        assertEquals(expected.value(), data.get(expected.field()), view);
        return data;
    }
    private static Map<?, ?> checkRow(List<Map<?, ?>> rows, ReadTenantFixture.Row expected) {
        var matches = rows.stream().filter(r -> expected.id().equals(r.get("id"))).toList();
        assertEquals(1, matches.size(), expected.toString());
        var row = matches.get(0);
        assertEquals(expected.value(), row.get(expected.field()), expected.toString());
        return row;
    }
    private List<Map<?, ?>> rows(LoginResult user, Map<String, String> query) {
        var result = new ArrayList<Map<?, ?>>();
        var args = new HashMap<>(query);
        var seen = new HashSet<String>();
        while (true) {
            var page = data(user, "/api/query", args);
            for (var item : (List<?>) page.get("items"))
                result.add((Map<?, ?>) item);
            var next = (String) page.get("nextCursor");
            if (next == null || next.isEmpty())
                return result;
            assertTrue(seen.add(next), "repeated cursor");
            args.put("cursor", next);
        }
    }
    private Map<?, ?> data(LoginResult user, String path, Map<String, String> query) {
        return (Map<?, ?>) envelope(user, path, query, 200).get("data");
    }
    private void deny(LoginResult user, Map<String, String> query, int status) {
        envelope(user, "/api/query", query, status);
    }
    private void denyDetail(LoginResult user, String view, ReadTenantFixture.Row row) {
        envelope(user, "/api/resources/" + view + "/" + row.id(), Map.of(), 404);
    }
    private Map<?, ?> envelope(LoginResult user, String path, Map<String, String> query, int status) {
        var response = router.handle(
                new Request("GET", path, query, Map.of("authorization", "Bearer " + user.token()), "", "local"));
        var envelope = (Map<?, ?>) f.json.parse(new String(response.body(), StandardCharsets.UTF_8));
        assertEquals(status, response.status(), path + " " + query + " " + envelope.get("code"));
        if (status != 200) {
            assertEquals(status == 403 ? "FORBIDDEN" : "NOT_FOUND", envelope.get("code"));
            assertFalse(envelope.containsKey("data"), path);
        }
        return envelope;
    }
}
