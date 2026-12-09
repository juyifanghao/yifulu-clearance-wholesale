package com.yifulu.market.verification;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.ApiRouter;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class DedicatedHttpContractTest {
    @Test
    void everyHttpDataImplementationHasAClosedJsonTypeGraph() {
        var classes = new com.tngtech.archunit.core.importer.ClassFileImporter()
                .withImportOption(new com.tngtech.archunit.core.importer.ImportOption.DoNotIncludeTests())
                .importPackages("com.yifulu.market");
        var models = classes.stream()
                .filter(c -> c.isAssignableTo(com.yifulu.market.api.dto.HttpData.class) && !c.isInterface())
                .toList();
        assertFalse(models.isEmpty());
        models.forEach(model -> verifyClosedHttpType(model.reflect()));
    }

    private static void verifyClosedHttpType(java.lang.reflect.Type type) {
        if (type instanceof java.lang.reflect.ParameterizedType parameterized) {
            java.lang.reflect.Type[] args = parameterized.getActualTypeArguments();
            if (parameterized.getRawType() == Map.class && args[0] == String.class) {
                verifyClosedHttpType(args[1]);
                return;
            }
            if (parameterized.getRawType() == List.class || parameterized.getRawType() == Set.class) {
                verifyClosedHttpType(args[0]);
                return;
            }
        }
        if (type instanceof Class<?> c) {
            if (Set.of(String.class, java.time.Instant.class, long.class, int.class, boolean.class,
                    Long.class, Integer.class, Boolean.class).contains(c)) {
                return;
            }
            if (c.isRecord() && c.getPackageName().equals("com.yifulu.market.api.dto")) {
                for (var component : c.getRecordComponents()) {
                    verifyClosedHttpType(component.getGenericType());
                }
                return;
            }
        }
        throw new AssertionError("Unpublished HTTP response type: " + type);
    }

    @Test
    void publishedCatalogAndOwnWorkspaceKeepTheirNestedFields() {
        try (var f = new MarketTestWorld()) {
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    f.commands);
            var user = f.identity.register("dedicated_contract", "ContractPass#1234");
            var actor = new Actor(user.userId());
            var lot = f.lot("TAKE_ALL", 1);
            var offer = f.offer(1, 1, 10);
            f.cart.cart(actor, f.key(), new ScalarRequests.CartChange(offer.id(), 2, -1));
            for (var listing : List.of(lot.id(), offer.id())) {
                assertSameJson(f, router, "/api/catalog/" + listing, user.token(), f.query.detail(listing));
            }
            assertSameJson(f, router, "/api/shops/" + f.merchant.id(), user.token(), f.query.shop(f.merchant.id()));
            assertSameJson(f, router, "/api/me", user.token(), f.query.me(actor));
            assertSameJson(f, router, "/api/cart", user.token(), f.query.cartView(actor));
        }
    }

    @Test
    void multiWorkspaceIdentityMePreservesNestedMerchantAndSupplierJsonContract() {
        try (var f = new MarketTestWorld()) {
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    f.commands);
            var user = f.identity.register("dedicated_multi_ws", "ContractPass#1234");
            var actor = new Actor(user.userId());
            f.identity.grant(MarketTestWorld.ADMIN, f.key(),
                    new ScalarRequests.RoleChange(user.userId(), Set.of("SUPPORT")));
            f.merchantCases.member(MarketTestWorld.SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), user.userId(), Set.of("CATALOG")));
            var supplier = f.suppliers.create(MarketTestWorld.SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "契约代发厂", "赵", "13900001234", ""));
            f.suppliers.setMembers(MarketTestWorld.SELLER, f.key(),
                    new ScalarRequests.SupplierMembersSet(supplier.id(), Set.of(user.userId())));

            var view = f.query.me(actor);
            assertEquals(List.of("BUYER", "MERCHANT", "PLATFORM", "SUPPLIER"), view.workspaces());
            assertSameJson(f, router, "/api/me", user.token(), view);

            var response = router.handle(new Request("GET", "/api/me", Map.of(),
                    Map.of("authorization", "Bearer " + user.token()), "", "local"));
            var envelope = (Map<?, ?>) f.json.parse(new String(response.body(), StandardCharsets.UTF_8));
            var data = (Map<?, ?>) envelope.get("data");
            assertEquals(Set.of("id", "login", "workspaces", "platformRoles", "permissions",
                    "platformRevision", "merchants", "suppliers"), data.keySet());
            var merchants = (List<?>) data.get("merchants");
            assertEquals(1, merchants.size());
            assertEquals(Set.of("id", "name", "state", "sellerType", "owner", "roles", "permissions", "revision"),
                    ((Map<?, ?>) merchants.get(0)).keySet());
            var suppliers = (List<?>) data.get("suppliers");
            assertEquals(1, suppliers.size());
            assertEquals(Set.of("id", "merchantId", "name", "state"), ((Map<?, ?>) suppliers.get(0)).keySet());
        }
    }

    private static void assertSameJson(MarketTestWorld f, ApiRouter router, String path, String token,
            Object published) {
        var response = router.handle(new Request("GET", path, Map.of(), Map.of("authorization", "Bearer " + token),
                "", "local"));
        assertEquals(200, response.status(), path);
        var envelope = (Map<?, ?>) f.json.parse(new String(response.body(), StandardCharsets.UTF_8));
        assertEquals(f.json.parse(f.json.encode(published)), envelope.get("data"), path);
    }
}
