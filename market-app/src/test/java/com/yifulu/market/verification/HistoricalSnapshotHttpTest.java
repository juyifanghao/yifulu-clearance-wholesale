package com.yifulu.market.verification;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.trigger.ApiRouter;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class HistoricalSnapshotHttpTest {
    private static final String HISTORY = """
            {"title":"archive","images":["picture"],"tiers":[{"threshold":1,"unitPriceCents":400,"future":1}],
             "specs":{"color":"red","custom":"S"},"supplierCostCents":125,"extension":true}
            """;
    private static final String PUBLIC = """
            {"title":"archive","images":["picture"],"tiers":[{"threshold":1,"unitPriceCents":400}],
             "specs":{"color":"red","custom":"S"}}
            """;

    @Test
    void orderListAndDetailProjectTheSamePublicHistoryAndKeepRoleSpecificLineFields() {
        try (var f = new MarketTestWorld()) {
            var line = new OrderLine("l", "listing", "stock", 1, "archive", 1, 400, "TIER", HISTORY, "",
                    FulfillmentMode.SUPPLIER_DROPSHIP, "supplier", "sku", 125L);
            var order = new TradeOrder("archive-order", 0, BUYER.userId(), f.merchant.id(), "WHOLESALE", List.of(line),
                    400, 0, 400, delivery("SHIP"), "payee", "PENDING_PAYMENT", "UNPAID", Map.of(), Map.of(),
                    RefundBudget.empty(), f.time.instant(), f.time.instant().plusSeconds(300));
            f.db.transact(tx -> {
                tx.save(order, -1);
                return null;
            });
            var router = router(f);
            for (var actor : List.of(BUYER, SELLER, SUPPORT, FINANCE)) {
                String token = session(f, actor);
                String scope = actor.equals(BUYER) ? "buyer" : actor.equals(SELLER) ? "merchant" : "platform";
                var query = Map.of("view", "orders", "scope", scope, "merchantId", f.merchant.id());
                var detail = data(f, router, token, "/api/resources/orders/" + order.id(), Map.of(), 200);
                var page = data(f, router, token, "/api/query", query, 200);
                for (var result : List.of(detail, row(page, order.id()))) {
                    var item = (Map<?, ?>) ((List<?>) result.get("lines")).get(0);
                    assertEquals(f.json.parse(PUBLIC),
                            f.json.parse(assertInstanceOf(String.class, item.get("disclosureSnapshot"))));
                    assertEquals(!actor.equals(BUYER), item.containsKey("supplierCostCents"));
                    if (actor.equals(SELLER) || actor.equals(FINANCE))
                        assertEquals(f.json.parse("125"), item.get("supplierCostCents"));
                    else
                        assertNull(item.get("supplierCostCents"));
                }
            }
            assertEquals(HISTORY,
                    f.db.readOnly(tx -> tx.get(TradeOrder.class, order.id())).lines().get(0).disclosureSnapshot());
        }
    }

    @Test
    void reviewListAndDetailKeepApprovedListingEvidenceInsideTheExistingAccessScope() {
        try (var f = new MarketTestWorld()) {
            var review = new ReviewRecord("archive-review", 0, REVIEWER.userId(), f.merchant.id(), "WHOLESALE_LISTING",
                    "listing", 0, "APPROVED", "accepted", HISTORY, f.time.instant());
            f.db.transact(tx -> {
                f.s.reviewRecordStore().append(review);
                return null;
            });
            var router = router(f);
            var reviewFields = new LinkedHashMap<Object, Object>((Map<?, ?>) f.json.parse(PUBLIC));
            reviewFields.put("supplierCostCents", f.json.parse("125"));
            for (var actor : List.of(SELLER, REVIEWER)) {
                String token = session(f, actor);
                var page = data(f, router, token, "/api/query", Map.of("view", "reviews", "scope",
                        actor.equals(SELLER) ? "merchant" : "platform", "merchantId", f.merchant.id()), 200);
                var detail = data(f, router, token, "/api/resources/reviews/" + review.id(), Map.of(), 200);
                for (var result : List.of(detail, row(page, review.id())))
                    assertEquals(reviewFields,
                            f.json.parse(assertInstanceOf(String.class, result.get("snapshotJson"))));
            }
            String buyerToken = session(f, BUYER);
            data(f, router, buyerToken, "/api/query", Map.of("view", "reviews"), 403);
            data(f, router, buyerToken, "/api/resources/reviews/" + review.id(), Map.of(), 404);
            assertEquals(HISTORY, f.db.readOnly(
                    tx -> f.s.reviewRecordStore().findById(review.id()).orElseThrow()).snapshotJson());
        }
    }

    private static Map<?, ?> row(Map<?, ?> page, String id) {
        return ((List<?>) page.get("items")).stream().map(Map.class::cast)
                .filter(item -> id.equals(item.get("id"))).findFirst().orElseThrow();
    }

    private static ApiRouter router(MarketTestWorld f) {
        return new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs, f.commands);
    }

    private static String session(MarketTestWorld f, Actor actor) {
        String token = f.s.security.token();
        f.db.transact(tx -> {
            f.s.userSessionStore().insert(
                    new Session(f.s.security.hash(token), 0, actor.userId(), f.time.instant().plusSeconds(300), false));
            return null;
        });
        return token;
    }

    private static Map<?, ?> data(MarketTestWorld f, ApiRouter router, String token, String path,
            Map<String, String> query,
            int expectedStatus) {
        var response = router
                .handle(new Request("GET", path, query, Map.of("authorization", "Bearer " + token), "", "local"));
        var envelope = (Map<?, ?>) f.json.parse(new String(response.body(), StandardCharsets.UTF_8));
        assertEquals(expectedStatus, response.status(), path);
        return (Map<?, ?>) envelope.get("data");
    }
}
