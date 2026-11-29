package com.yifulu.market.verification;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.cases.*;
import com.yifulu.market.cases.IdentityCases.LoginResult;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.trigger.ApiRouter;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.*;
import static com.yifulu.market.verification.CoreVerification.*;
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
    private final Fixture f = new Fixture();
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
