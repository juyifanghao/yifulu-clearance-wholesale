package com.yifulu.market.verification;

import com.yifulu.market.api.dto.fulfillment.PickupLookupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.PickupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static com.yifulu.market.verification.MarketTestWorld.delivery;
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
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            var clerk = f.identity.register("w312b_pickup_clerk", "StrongPass!12345");
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), clerk.userId(), Set.of("FULFILLMENT")));
            var outsider = f.identity.register("w312b_pickup_outsider", "StrongPass!12345");

            String offerId = f.offer(1, 1, 10).id();
            var quote = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offerId, 5, "")), delivery("PICKUP")));
            var order = f.checkout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(quote));
            f.paid(order);

            // 1) Partial pickup (2 of 5): willCompleteOrder=false
            var sh1 = f.fulfill.ship(SELLER, f.key(), new ShipRequestDTO(order.id(), Map.of(offerId, 2),
                    "", "", "杭州萧山1号自提台", f.time.instant().plusSeconds(1800)));
            String code1 = f.fulfill.pickupCode(BUYER, sh1.id());
            var resp1 = api.post("/api/pickup-code/lookup", clerk.token(),
                    f.json.encode(new PickupLookupRequestDTO(f.merchant.id(), code1)));
            assertEquals(200, resp1.status());
            var body1 = assertInstanceOf(Map.class, f.json.parse(resp1.bodyText()));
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
            var forbidden = api.post("/api/pickup-code/lookup", outsider.token(),
                    f.json.encode(new PickupLookupRequestDTO(f.merchant.id(), code1)));
            assertEquals(403, forbidden.status());
            var badCode = api.post("/api/pickup-code/lookup", clerk.token(),
                    f.json.encode(new PickupLookupRequestDTO(f.merchant.id(), "bad-code")));
            assertEquals(422, badCode.status());
            var badCodeBody = assertInstanceOf(Map.class, f.json.parse(badCode.bodyText()));
            assertEquals("INVALID_PICKUP_CODE", badCodeBody.get("code"));

            // 3) Hand over first batch, prepare remaining 3 -> willCompleteOrder=true, receivedQty=2
            f.fulfill.pickup(SELLER, f.key(), new PickupRequestDTO(sh1.id(), code1));
            var sh2 = f.fulfill.ship(SELLER, f.key(), new ShipRequestDTO(order.id(), Map.of(offerId, 3),
                    "", "", "杭州萧山1号自提台", f.time.instant().plusSeconds(1800)));
            String code2 = f.fulfill.pickupCode(BUYER, sh2.id());
            var resp2 = api.post("/api/pickup-code/lookup", clerk.token(),
                    f.json.encode(new PickupLookupRequestDTO(f.merchant.id(), code2)));
            assertEquals(200, resp2.status());
            var data2 = assertInstanceOf(Map.class,
                    assertInstanceOf(Map.class, f.json.parse(resp2.bodyText())).get("data"));
            assertEquals(Boolean.TRUE, data2.get("willCompleteOrder"));
            var row2 = assertInstanceOf(Map.class, assertInstanceOf(List.class, data2.get("lines")).get(0));
            assertEquals(3L, ((Number) row2.get("shipmentQty")).longValue());
            assertEquals(5L, ((Number) row2.get("orderedQty")).longValue());
            assertEquals(2L, ((Number) row2.get("receivedQty")).longValue());
        }
    }

    @Test
    void supplierReconciliationRoutePreservesJsonCsvHeadersAndInstantValidation() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            var staff = f.identity.register("w312b_recon_staff", "StrongPass!12345");
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), staff.userId(), Set.of("FULFILLMENT")));

            // 1) JSON report with valid from/to window
            var jsonResp = api.get(
                    "/api/reports/supplier-reconciliation",
                    Map.of("merchantId", f.merchant.id(), "from", "2026-01-01T00:00:00Z", "to", "2026-12-31T23:59:59Z"),
                    staff.token());
            assertEquals(200, jsonResp.status());
            var jsonBody = assertInstanceOf(Map.class, f.json.parse(jsonResp.bodyText()));
            var reportData = assertInstanceOf(Map.class, jsonBody.get("data"));
            assertTrue(reportData.containsKey("summary"));
            assertTrue(reportData.containsKey("rows"));

            // 2) CSV export preserves exact Content-Type, headers, and UTF-8 BOM header line
            var csvResp = api.get(
                    "/api/reports/supplier-reconciliation",
                    Map.of("merchantId", f.merchant.id(), "format", "CSV"),
                    staff.token());
            assertEquals(200, csvResp.status());
            assertEquals(new MediaType("text", "csv", StandardCharsets.UTF_8),
                    MediaType.parseMediaType(csvResp.contentType()));
            assertEquals("no-store", csvResp.headers().get("Cache-Control"));
            assertEquals("nosniff", csvResp.headers().get("X-Content-Type-Options"));
            assertEquals("attachment; filename=\"supplier-reconciliation.csv\"",
                    csvResp.headers().get("Content-Disposition"));
            String csvText = csvResp.bodyText();
            assertTrue(csvText.startsWith("\uFEFFdispatchId,"), "CSV must start with UTF-8 BOM and header");

            // 3) Invalid instant fails closed with 422 INVALID_INSTANT
            var invalidResp = api.get(
                    "/api/reports/supplier-reconciliation",
                    Map.of("merchantId", f.merchant.id(), "from", "not-an-instant"),
                    staff.token());
            assertEquals(422, invalidResp.status());
            var errBody = assertInstanceOf(Map.class, f.json.parse(invalidResp.bodyText()));
            assertEquals("INVALID_INSTANT", errBody.get("code"));
        }
    }
}
