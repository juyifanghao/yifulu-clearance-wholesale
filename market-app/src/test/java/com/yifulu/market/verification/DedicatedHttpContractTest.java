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
        models.forEach(model -> CommandContractVerification.verifyType(model.reflect()));
    }

    @Test
    void publishedCatalogAndOwnWorkspaceKeepTheirNestedFields() {
        try (var f = new CoreVerification.Fixture()) {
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

    private static void assertSameJson(CoreVerification.Fixture f, ApiRouter router, String path, String token,
            Object published) {
        var response = router.handle(new Request("GET", path, Map.of(), Map.of("authorization", "Bearer " + token),
                "", "local"));
        assertEquals(200, response.status(), path);
        var envelope = (Map<?, ?>) f.json.parse(new String(response.body(), StandardCharsets.UTF_8));
        assertEquals(f.json.parse(f.json.encode(published)), envelope.get("data"), path);
    }
}
