package com.yifulu.market.verification;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.dto.ScalarRequests.MemberChange;
import com.yifulu.market.api.dto.ScalarRequests.Pickup;
import com.yifulu.market.api.dto.ScalarRequests.PickupLookup;
import com.yifulu.market.api.dto.ScalarRequests.PlaceOrder;
import com.yifulu.market.api.dto.ScalarRequests.Ship;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.trigger.ApiRouter;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.CoreVerification.BUYER;
import static com.yifulu.market.verification.CoreVerification.Fixture;
import static com.yifulu.market.verification.CoreVerification.SELLER;
import static com.yifulu.market.verification.CoreVerification.delivery;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Behavior-locking HTTP contract tests for W3-12b:
 * POST /api/pickup-code/lookup typed projection and GET /api/reports/supplier-reconciliation dispatch.
 */
class PickupLookupAndDispatcherCharacterizationTest {

    @Test
    void pickupLookupHttpRoutePreservesExactJsonKeysPartialAndCompletingStatesAndAuthGuards() {
        try (var f = new Fixture()) {
            var router = new ApiRouter(
                    f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs, f.commands);
            var clerk = f.identity.register("w312b_pickup_clerk", "StrongPass!12345");
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChange(f.merchant.id(), clerk.userId(), Set.of("FULFILLMENT")));
            var outsider = f.identity.register("w312b_pickup_outsider", "StrongPass!12345");

            String offerId = f.offer(1, 1, 10).id();
            var quote = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offerId, 5, "")), delivery("PICKUP")));
            var order = f.checkout.place(BUYER, f.key(), new PlaceOrder(quote.id()));
            f.paid(order);

            // 1) Partial pickup (2 of 5): willCompleteOrder=false
            var sh1 = f.fulfill.ship(SELLER, f.key(), new Ship(order.id(), Map.of(offerId, 2),
                    "", "", "杭州萧山1号自提台", f.time.instant().plusSeconds(1800)));
            String code1 = f.fulfill.pickupCode(BUYER, sh1.id());
            var resp1 = router.handle(new Request(
                    "POST", "/api/pickup-code/lookup", Map.of(),
                    Map.of("authorization", "Bearer " + clerk.token()),
                    f.json.encode(new PickupLookup(f.merchant.id(), code1)), "127.0.0.1"));
            assertEquals(200, resp1.status());
            var body1 = assertInstanceOf(Map.class, f.json.parse(new String(resp1.body(), StandardCharsets.UTF_8)));
            var data1 = assertInstanceOf(Map.class, body1.get("data"));
            assertEquals(Set.of("shipmentId", "orderId", "merchantId", "receiver", "phone",
                    "pickupLocation", "pickupExpiresAt", "lines", "willCompleteOrder"), data1.keySet());
            assertEquals(sh1.id(), data1.get("shipmentId"));
            assertEquals(order.id(), data1.get("orderId"));
            assertEquals(f.merchant.id(), data1.get("merchantId"));
            assertEquals("杭州萧山1号自提台", data1.get("pickupLocation"));
            assertEquals(sh1.pickupExpiresAt().toString(), data1.get("pickupExpiresAt"));
            assertEquals(Boolean.FALSE, data1.get("willCompleteOrder"));
            var lines1 = assertInstanceOf(List.class, data1.get("lines"));
            assertEquals(1, lines1.size());
            var row1 = assertInstanceOf(Map.class, lines1.get(0));
            assertEquals(Set.of("lineId", "title", "shipmentQty", "orderedQty", "receivedQty"), row1.keySet());
            assertEquals(offerId, row1.get("lineId"));
            assertEquals(2L, ((Number) row1.get("shipmentQty")).longValue());
            assertEquals(5L, ((Number) row1.get("orderedQty")).longValue());
            assertEquals(0L, ((Number) row1.get("receivedQty")).longValue());

            // 2) Cross-merchant forbidden & invalid code rejected
            var forbidden = router.handle(new Request(
                    "POST", "/api/pickup-code/lookup", Map.of(),
                    Map.of("authorization", "Bearer " + outsider.token()),
                    f.json.encode(new PickupLookup(f.merchant.id(), code1)), "127.0.0.1"));
            assertEquals(403, forbidden.status());
            var badCode = router.handle(new Request(
                    "POST", "/api/pickup-code/lookup", Map.of(),
                    Map.of("authorization", "Bearer " + clerk.token()),
                    f.json.encode(new PickupLookup(f.merchant.id(), "bad-code")), "127.0.0.1"));
            assertEquals(422, badCode.status());
            var badCodeBody = assertInstanceOf(Map.class,
                    f.json.parse(new String(badCode.body(), StandardCharsets.UTF_8)));
            assertEquals("INVALID_PICKUP_CODE", badCodeBody.get("code"));

            // 3) Hand over first batch, prepare remaining 3 -> willCompleteOrder=true, receivedQty=2
            f.fulfill.pickup(SELLER, f.key(), new Pickup(sh1.id(), code1));
            var sh2 = f.fulfill.ship(SELLER, f.key(), new Ship(order.id(), Map.of(offerId, 3),
                    "", "", "杭州萧山1号自提台", f.time.instant().plusSeconds(1800)));
            String code2 = f.fulfill.pickupCode(BUYER, sh2.id());
            var resp2 = router.handle(new Request(
                    "POST", "/api/pickup-code/lookup", Map.of(),
                    Map.of("authorization", "Bearer " + clerk.token()),
                    f.json.encode(new PickupLookup(f.merchant.id(), code2)), "127.0.0.1"));
            assertEquals(200, resp2.status());
            var data2 = assertInstanceOf(Map.class,
                    assertInstanceOf(Map.class, f.json.parse(new String(resp2.body(), StandardCharsets.UTF_8)))
                            .get("data"));
            assertEquals(Boolean.TRUE, data2.get("willCompleteOrder"));
            var row2 = assertInstanceOf(Map.class, assertInstanceOf(List.class, data2.get("lines")).get(0));
            assertEquals(3L, ((Number) row2.get("shipmentQty")).longValue());
            assertEquals(5L, ((Number) row2.get("orderedQty")).longValue());
            assertEquals(2L, ((Number) row2.get("receivedQty")).longValue());
        }
    }

    @Test
    void supplierReconciliationRoutePreservesJsonCsvHeadersAndInstantValidation() {
        try (var f = new Fixture()) {
            var router = new ApiRouter(
                    f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs, f.commands);
            var staff = f.identity.register("w312b_recon_staff", "StrongPass!12345");
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChange(f.merchant.id(), staff.userId(), Set.of("FULFILLMENT")));

            // 1) JSON report with valid from/to window
            var jsonResp = router.handle(new Request(
                    "GET", "/api/reports/supplier-reconciliation",
                    Map.of("merchantId", f.merchant.id(), "from", "2026-01-01T00:00:00Z", "to", "2026-12-31T23:59:59Z"),
                    Map.of("authorization", "Bearer " + staff.token()), "", "127.0.0.1"));
            assertEquals(200, jsonResp.status());
            var jsonBody = assertInstanceOf(Map.class,
                    f.json.parse(new String(jsonResp.body(), StandardCharsets.UTF_8)));
            var reportData = assertInstanceOf(Map.class, jsonBody.get("data"));
            assertTrue(reportData.containsKey("summary"));
            assertTrue(reportData.containsKey("rows"));

            // 2) CSV export preserves exact Content-Type, headers, and UTF-8 BOM header line
            var csvResp = router.handle(new Request(
                    "GET", "/api/reports/supplier-reconciliation",
                    Map.of("merchantId", f.merchant.id(), "format", "CSV"),
                    Map.of("authorization", "Bearer " + staff.token()), "", "127.0.0.1"));
            assertEquals(200, csvResp.status());
            assertEquals("text/csv; charset=utf-8", csvResp.contentType());
            assertEquals("no-store", csvResp.headers().get("Cache-Control"));
            assertEquals("nosniff", csvResp.headers().get("X-Content-Type-Options"));
            assertEquals("attachment; filename=\"supplier-reconciliation.csv\"",
                    csvResp.headers().get("Content-Disposition"));
            String csvText = new String(csvResp.body(), StandardCharsets.UTF_8);
            assertTrue(csvText.startsWith("\uFEFFdispatchId,"), "CSV must start with UTF-8 BOM and header");

            // 3) Invalid instant fails closed with 422 INVALID_INSTANT
            var invalidResp = router.handle(new Request(
                    "GET", "/api/reports/supplier-reconciliation",
                    Map.of("merchantId", f.merchant.id(), "from", "not-an-instant"),
                    Map.of("authorization", "Bearer " + staff.token()), "", "127.0.0.1"));
            assertEquals(422, invalidResp.status());
            var errBody = assertInstanceOf(Map.class,
                    f.json.parse(new String(invalidResp.body(), StandardCharsets.UTF_8)));
            assertEquals("INVALID_INSTANT", errBody.get("code"));
        }
    }
}
