package com.yifulu.market.verification;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.ApiRouter;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class ScopedResponseContractTest {
    private static final Set<String> PROFILE = Set.of("id", "version", "merchantId", "name", "contactName",
            "contactPhone", "state", "memberUserIds", "apiKeyPrefix", "note");

    @Test
    void supplierCommandsHonorTenantAndCurrentBindingEvenAfterSuccess() {
        try (var f = new MarketTestWorld()) {
            var staff = f.identity.register("profile_manager", "ContractPass#1234");
            var reader = f.identity.register("profile_reader", "ContractPass#1234");
            var other = f.identity.register("other_shop_owner", "ContractPass#1234");
            var owner = new Actor(other.userId());
            var otherShop = f.merchantCases.apply(owner, f.key(), new ScalarRequests.MerchantApply("Second shop",
                    f.proof(owner, "QUALIFICATION").id(), Set.of("GENERAL")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(), new Commands.MerchantReview(otherShop.id(), true,
                    "approved", "second-payee"));
            f.suppliers.create(owner, f.key(),
                    new ScalarRequests.SupplierCreate(otherShop.id(), "Second supplier", "", "", ""));
            String merchant = f.merchant.id();
            var role = f.authorization.create(SELLER, f.key(), new ScalarRequests.RoleCreate("MERCHANT", merchant,
                    "SUPPLIER_MANAGER", "Supplier manager", Set.of("merchant.staff.manage")));
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(staff.userId(), role.id(), "MERCHANT", merchant, true));
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(merchant, reader.userId(), Set.of("FULFILLMENT")));
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    f.commands);
            var requests = new ArrayList<Request>();
            var create = command(f, staff.token(), "supplier.create",
                    new ScalarRequests.SupplierCreate(merchant, "Factory", "Office", "12345", "note"));
            requests.add(create);
            var profile = success(f, router, create);
            String id = (String) profile.get("id");
            String path = "/api/suppliers/" + id + "/api-key";
            var rotate = new Request("POST", path, Map.of(), Map.of("authorization", "Bearer " + staff.token()), "",
                    "local");
            var key = success(f, router, rotate);
            assertEquals(Set.of("supplierId", "apiKey", "apiKeyPrefix"), key.keySet());
            assertEquals(id, key.get("supplierId"));
            assertTrue(((String) key.get("apiKey")).startsWith((String) key.get("apiKeyPrefix")));
            assertEquals(f.s.security.hash((String) key.get("apiKey")),
                    f.db.readOnly(tx -> tx.get(Supplier.class, id)).apiKeyHash());

            requests.add(command(f, staff.token(), "supplier.update",
                    new ScalarRequests.SupplierUpdate(id, "Updated", "Sales", "23456", "revised")));
            requests.add(command(f, staff.token(), "supplier.setMembers",
                    new ScalarRequests.SupplierMembersSet(id, Set.of(BUYER.userId()))));
            requests.add(command(f, staff.token(), "supplier.revokeApiKey", new ScalarRequests.SupplierId(id)));
            requests.add(command(f, staff.token(), "supplier.setState",
                    new ScalarRequests.SupplierStateChange(id, "DISABLED", "paused")));
            var receipts = new ArrayList<Map<?, ?>>();
            receipts.add(profile);
            for (var req : requests.subList(1, requests.size()))
                receipts.add(success(f, router, req));
            for (var result : receipts) {
                assertEquals(PROFILE, result.keySet());
                assertEquals(merchant, result.get("merchantId"));
                assertEquals(id, result.get("id"));
            }
            assertEquals("Factory", profile.get("name"));
            assertEquals("Updated", receipts.get(1).get("name"));
            assertEquals(key.get("apiKeyPrefix"), receipts.get(1).get("apiKeyPrefix"));
            assertEquals(List.of(BUYER.userId()), receipts.get(2).get("memberUserIds"));
            assertEquals("", receipts.get(3).get("apiKeyPrefix"));
            assertEquals("DISABLED", receipts.get(4).get("state"));

            var detail = new Request("GET", "/api/resources/suppliers/" + id, Map.of(), rotate.headers(), "", "local");
            var list = new Request("GET", "/api/query",
                    Map.of("view", "suppliers", "scope", "merchant", "merchantId", merchant), rotate.headers(), "",
                    "local");
            for (var allowed : List.of(staff.token(), reader.token())) {
                assertEquals(receipts.get(4), success(f, router, as(detail, allowed)));
                assertEquals(List.of(receipts.get(4)), success(f, router, as(list, allowed)).get("items"));
            }
            denied(f, router, as(detail, other.token()), 404, "NOT_FOUND");
            denied(f, router, as(list, other.token()), 403, "FORBIDDEN");
            f.suppliers.setState(SELLER, f.key(), new ScalarRequests.SupplierStateChange(id, "ACTIVE", "resumed"));
            var frozen = f.db.readOnly(tx -> tx.get(Supplier.class, id));
            long count = f.count(CommandReceipt.class);
            for (int i = 0; i < requests.size(); i++) {
                var req = requests.get(i);
                assertEquals(receipts.get(i), success(f, router, req));
                denied(f, router, as(req, reader.token()), 403, "FORBIDDEN");
                denied(f, router, as(req, other.token()), 403, "FORBIDDEN");
            }
            for (var outsider : List.of(reader.token(), other.token()))
                denied(f, router, as(rotate, outsider), 403, "FORBIDDEN");
            assertEquals(count, f.count(CommandReceipt.class));
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(staff.userId(), role.id(), "MERCHANT", merchant, false));
            long afterUnbind = f.count(CommandReceipt.class);
            for (var req : requests)
                denied(f, router, req, 403, "FORBIDDEN");
            denied(f, router, rotate, 403, "FORBIDDEN");
            denied(f, router, list, 403, "FORBIDDEN");
            denied(f, router, detail, 404, "NOT_FOUND");
            assertEquals(afterUnbind, f.count(CommandReceipt.class));
            assertEquals(frozen, f.db.readOnly(tx -> tx.get(Supplier.class, id)));
            assertEquals(2, f.count(Supplier.class));
        }
    }

    @Test
    void invoiceProfileDetailAndWriteHonorDifferentAuthorities() {
        try (var f = new MarketTestWorld()) {
            var buyer = f.identity.register("profile_holder", "ContractPass#1234");
            var admin = f.identity.register("profile_admin", "ContractPass#1234");
            String adminRole = f.query.list(ADMIN, "roles", "platform", null, null, null).items().stream()
                    .map(RoleDefinition.class::cast).filter(role -> role.code().equals("ADMIN")).findFirst()
                    .orElseThrow().id();
            f.authorization.bind(ADMIN, f.key(),
                    new ScalarRequests.RoleBindingChange(admin.userId(), adminRole, "PLATFORM", "", true));
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    f.commands);
            var input = new ScalarRequests.InvoiceProfileSave(null, "NORMAL", "ENTERPRISE", "Example Co",
                    "91330100MA27X66666",
                    "owner@example.test", "", "", "", "");
            var create = command(f, buyer.token(), "invoice.profileSave", input);
            var profile = success(f, router, create);
            assertEquals(input.taxId(), profile.get("taxId"));
            assertEquals(input.email(), profile.get("email"));
            assertEquals(profile, success(f, router, create));
            String id = (String) profile.get("id");
            var detail = new Request("GET", "/api/resources/invoiceProfiles/" + id, Map.of(), create.headers(), "",
                    "local");
            var platform = new Request("GET", "/api/query", Map.of("view", "invoiceProfiles", "scope", "platform"),
                    detail.headers(), "", "local");
            var own = new Request("GET", "/api/query", Map.of("view", "invoiceProfiles"), detail.headers(), "",
                    "local");
            assertEquals(profile, success(f, router, detail));
            assertEquals(profile, success(f, router, as(detail, admin.token())));
            assertEquals(List.of(profile), success(f, router, own).get("items"));
            assertEquals(List.of(), success(f, router, as(own, admin.token())).get("items"));
            denied(f, router, as(platform, admin.token()), 403, "FORBIDDEN");
            var edit = command(f, buyer.token(), "invoice.profileSave",
                    new ScalarRequests.InvoiceProfileSave(id, "NORMAL",
                            "ENTERPRISE", "Example Co updated", input.taxId(), input.email(), "", "", "", ""));
            var delete = command(f, buyer.token(), "invoice.profileDelete",
                    new ScalarRequests.InvoiceProfileDelete(id));
            long before = f.count(CommandReceipt.class);
            denied(f, router, as(edit, admin.token()), 404, "NOT_FOUND");
            denied(f, router, as(delete, admin.token()), 404, "NOT_FOUND");
            assertEquals(before, f.count(CommandReceipt.class));
            assertEquals(profile, success(f, router, detail));
            var edited = success(f, router, edit);
            assertEquals("Example Co updated", edited.get("title"));
            var deleted = success(f, router, delete);
            assertEquals("DELETED", deleted.get("state"));
            assertEquals(edited, success(f, router, edit));
            assertEquals(deleted, success(f, router, delete));
            f.authorization.bind(ADMIN, f.key(),
                    new ScalarRequests.RoleBindingChange(admin.userId(), adminRole, "PLATFORM", "", false));
            denied(f, router, as(detail, admin.token()), 404, "NOT_FOUND");
            assertEquals(deleted, success(f, router, detail));
        }
    }

    @Test
    void merchantViewsFilterTwoPublishedCatalogsAndRecheckRemovedMembership() {
        try (var f = new MarketTestWorld()) {
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    f.commands);
            var staff = f.identity.register("catalog_staff", "ContractPass#1234");
            var second = f.identity.register("second_publisher", "ContractPass#1234");
            var secondOwner = new Actor(second.userId());
            String firstId = f.merchant.id();
            String secondId = f.merchantCases
                    .apply(secondOwner, f.key(), new ScalarRequests.MerchantApply("Other catalog",
                            f.proof(secondOwner, "QUALIFICATION").id(), Set.of("GENERAL")))
                    .id();
            f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(secondId, true, "ok", "second-payee"));
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(firstId, staff.userId(), Set.of("CATALOG", "FULFILLMENT")));
            var first = f.offer(1, 1, 10);
            var other = f.listings.wholesale(secondOwner, f.key(), new Commands.WholesaleCreate(secondId,
                    "second-spu", "second-sku", "Other offer", "GENERAL", first.unit(), 1, 1, first.tiers(),
                    "", first.deliveryMethods(), 300, "Other specification",
                    List.of(f.proof(secondOwner, "PRODUCT").id()), 10));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(other.id(), other.version(), true, "approved"));
            var firstOrder = f.order(first.id(), 1);
            var otherOrder = f.order(other.id(), 1);

            record Resources(String view, String own, String foreign) {}
            var views = List.of(new Resources("listings", first.id(), other.id()),
                    new Resources("offers", first.id(), other.id()), new Resources("inventory", first.id(), other.id()),
                    new Resources("storefronts", firstId, secondId),
                    new Resources("orders", firstOrder.id(), otherOrder.id()));
            for (var v : views) {
                var local = merchantPage(staff.token(), v.view(), firstId);
                var abroad = merchantPage(staff.token(), v.view(), secondId);
                var ownRow = onlyRow(success(f, router, local));
                assertEquals(v.own(), ownRow.get("id"), v.view());
                assertEquals(firstId, ownRow.get("merchantId"));
                assertEquals(v.foreign(), onlyRow(success(f, router, as(abroad, second.token()))).get("id"), v.view());
                denied(f, router, abroad, 403, "FORBIDDEN");
                var detail = resource(staff.token(), v.view(), v.own());
                var foreign = resource(staff.token(), v.view(), v.foreign());
                assertEquals(v.own(), success(f, router, detail).get("id"));
                assertEquals(v.foreign(), success(f, router, as(foreign, second.token())).get("id"));
                denied(f, router, foreign, 404, "NOT_FOUND");
                if (v.view().equals("listings")) {
                    assertEquals(first.id(), ((Map<?, ?>) ownRow.get("_inventory")).get("id"));
                    assertEquals(first.skuCode(), ((Map<?, ?>) ownRow.get("_detail")).get("skuCode"));
                }
            }
            f.merchantCases.member(SELLER, f.key(), new ScalarRequests.MemberChange(firstId, staff.userId(), Set.of()));
            for (var v : views) {
                denied(f, router, merchantPage(staff.token(), v.view(), firstId), 403, "FORBIDDEN");
                denied(f, router, resource(staff.token(), v.view(), v.own()), 404, "NOT_FOUND");
            }
            var editOnly = f.authorization.create(SELLER, f.key(), new ScalarRequests.RoleCreate("MERCHANT", firstId,
                    "WHOLESALE_EDIT_ONLY", "Edit listing", Set.of("merchant.wholesale.edit")));
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(staff.userId(), editOnly.id(), "MERCHANT", firstId, true));
            var listing = onlyRow(success(f, router, merchantPage(staff.token(), "listings", firstId)));
            assertEquals(first.skuCode(), ((Map<?, ?>) listing.get("_detail")).get("skuCode"));
            assertTrue(listing.containsKey("_inventory"));
            assertNull(listing.get("_inventory"));
            denied(f, router, resource(staff.token(), "inventory", first.id()), 404, "NOT_FOUND");
        }
    }

    private static Request merchantPage(String token, String view, String merchant) {
        return new Request("GET", "/api/query", Map.of("view", view, "scope", "merchant", "merchantId", merchant,
                "enrich", "true"), Map.of("authorization", "Bearer " + token), "", "local");
    }

    private static Request resource(String token, String view, String id) {
        return new Request("GET", "/api/resources/" + view + "/" + id, Map.of(),
                Map.of("authorization", "Bearer " + token), "", "local");
    }

    private static Map<?, ?> onlyRow(Map<?, ?> page) {
        var items = (List<?>) page.get("items");
        assertEquals(1, items.size());
        return (Map<?, ?>) items.get(0);
    }

    private static Request command(MarketTestWorld f, String token, String name, Object payload) {
        return new Request("POST", "/api/commands/" + name, Map.of(),
                Map.of("authorization", "Bearer " + token, "idempotency-key", f.key()), f.json.encode(payload),
                "local");
    }

    private static Request as(Request request, String token) {
        var headers = new HashMap<>(request.headers());
        headers.put("authorization", "Bearer " + token);
        return new Request(request.method(), request.path(), request.query(), headers, request.body(),
                request.remoteAddress());
    }

    private static Map<?, ?> envelope(MarketTestWorld f, ApiRouter router, Request req, int status) {
        var response = router.handle(req);
        assertEquals(status, response.status(), req.path());
        return (Map<?, ?>) f.json.parse(new String(response.body(), StandardCharsets.UTF_8));
    }

    private static Map<?, ?> success(MarketTestWorld f, ApiRouter router, Request req) {
        return (Map<?, ?>) envelope(f, router, req, 200).get("data");
    }

    private static void denied(MarketTestWorld f, ApiRouter router, Request req, int status, String code) {
        var error = envelope(f, router, req, status);
        assertEquals(code, error.get("code"), req.path());
        assertFalse(error.containsKey("data"), req.path());
    }
}
