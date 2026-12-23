package com.yifulu.market.verification;
import com.yifulu.market.api.dto.cart.CartChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierMembersSetRequestDTO;
import com.yifulu.market.domain.shared.model.valobj.Actor;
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
                .filter(c -> c.isAssignableTo(com.yifulu.market.api.dto.common.HttpData.class) && !c.isInterface())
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
            if (c.isRecord() && c.getPackageName().startsWith("com.yifulu.market.api.dto.")) {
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
            var router = MockMvcApiDriver.of(f);
            var user = f.identity.register("dedicated_contract", "ContractPass#1234");
            var actor = new Actor(user.userId());
            var lot = f.lot("TAKE_ALL", 1);
            var offer = f.offer(1, 1, 10);
            f.cart.cart(actor, f.key(), new CartChangeRequestDTO(offer.id(), 2, -1));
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
            var router = MockMvcApiDriver.of(f);
            var user = f.identity.register("dedicated_multi_ws", "ContractPass#1234");
            var actor = new Actor(user.userId());
            f.identity.grant(MarketTestWorld.ADMIN, f.key(),
                    new RoleChangeRequestDTO(user.userId(), Set.of("SUPPORT")));
            f.merchantCases.member(MarketTestWorld.SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), user.userId(), Set.of("CATALOG")));
            var supplier = f.suppliers.create(MarketTestWorld.SELLER, f.key(),
                    new SupplierCreateRequestDTO(f.merchant.id(), "契约代发厂", "赵", "13900001234", ""));
            f.suppliers.setMembers(MarketTestWorld.SELLER, f.key(),
                    new SupplierMembersSetRequestDTO(supplier.id(), Set.of(user.userId())));

            var view = f.query.me(actor);
            assertEquals(List.of("BUYER", "MERCHANT", "PLATFORM", "SUPPLIER"), view.workspaces());
            assertSameJson(f, router, "/api/me", user.token(), view);

            var response = router.get("/api/me", user.token());
            var envelope = (Map<?, ?>) f.json.parse(response.bodyText());
            var data = (Map<?, ?>) envelope.get("data");
            assertEquals(Set.of("id", "login", "phone", "workspaces", "platformRoles", "permissions",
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

    private static void assertSameJson(MarketTestWorld f, MockMvcApiDriver api, String path, String token,
            Object published) {
        var response = api.get(path, token);
        assertEquals(200, response.status(), path);
        var envelope = (Map<?, ?>) f.json.parse(response.bodyText());
        assertEquals(f.json.parse(f.json.encode(published)), envelope.get("data"), path);
    }
}
