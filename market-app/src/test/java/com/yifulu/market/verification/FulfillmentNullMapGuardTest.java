package com.yifulu.market.verification;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.Transport.Response;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.aftersales.service.RefundTargetPolicy;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.types.BusinessException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Issue #172 回归测试：验证履约及关联数量映射命令在缺省、显式 null、空对象或含 null 值/键时，
 * 领域聚合与 HTTP 边界均稳定返回 422 确定性业务拒绝与 txOutcome=REJECTED，绝不抛出未捕获 NPE（500 / UNKNOWN）。
 */
class FulfillmentNullMapGuardTest {

    private static void assertBizError(String expectedCode, org.junit.jupiter.api.function.Executable executable) {
        BusinessException ex = assertThrows(BusinessException.class, executable);
        assertEquals(expectedCode, ex.code());
    }

    private static String issueToken(MarketTestWorld f, Actor actor) {
        String token = f.s.security.token();
        f.db.transact(tx -> {
            f.s.userSessionStore().insert(new Session(f.s.security.hash(token), 0, actor.userId(),
                    f.time.instant().plusSeconds(3600), false));
            return null;
        });
        return token;
    }

    private static Map<?, ?> parseJson(MarketTestWorld f, Response response) {
        return (Map<?, ?>) f.json.parse(new String(response.body(), StandardCharsets.UTF_8));
    }

    private static Response postRawCommand(ApiRouter router, String command, String key, String token, String rawJson) {
        var headers = new LinkedHashMap<String, String>();
        headers.put("authorization", "Bearer " + token);
        headers.put("idempotency-key", key);
        return router.handle(new Request("POST", "/api/commands/" + command, Map.of(), headers, rawJson, "local"));
    }

    private static void assertRejected422(MarketTestWorld f, Response response, String expectedCode) {
        String bodyText = new String(response.body(), StandardCharsets.UTF_8);
        assertEquals(422, response.status(), () -> "Expected 422 " + expectedCode + ", got: " + bodyText);
        var envelope = parseJson(f, response);
        assertEquals(expectedCode, envelope.get("code"), () -> "Unexpected error code in: " + bodyText);
        assertEquals("REJECTED", envelope.get("txOutcome"), () -> "Expected txOutcome=REJECTED in: " + bodyText);
    }

    private static void assertNoReceipt(MarketTestWorld f, ApiRouter router, String token, String command, String key) {
        var receiptResp = router.handle(new Request("GET", "/api/command-receipts",
                Map.of("command", command, "key", key),
                Map.of("authorization", "Bearer " + token), "", "local"));
        assertEquals(200, receiptResp.status());
        var data = (Map<?, ?>) parseJson(f, receiptResp).get("data");
        assertEquals("NOT_FOUND", data.get("status"));
    }

    private static Map<String, Integer> mapWithNullValue(String key) {
        var map = new HashMap<String, Integer>();
        map.put(key, null);
        return map;
    }

    private static Map<String, Integer> mapWithNullKey(Integer value) {
        var map = new HashMap<String, Integer>();
        map.put(null, value);
        return map;
    }

    @Test
    void domainAggregatesRejectNullEmptyAndNullEntryMapsWithoutNpe() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 20);
            var order = f.order(offer.id(), 4);
            f.paid(order);
            var paidOrder = f.get(TradeOrder.class, order.id());
            String lineId = paidOrder.lines().get(0).lineId();

            // TradeOrder.ship self-defends against null / empty / null value / null key
            assertBizError("EMPTY_SHIPMENT", () -> paidOrder.ship(null));
            assertBizError("EMPTY_SHIPMENT", () -> paidOrder.ship(Map.of()));
            assertBizError("INVALID_QUANTITY", () -> paidOrder.ship(mapWithNullValue(lineId)));
            assertBizError("INVALID_ORDER_LINE", () -> paidOrder.ship(mapWithNullKey(1)));

            // Shipment canonical constructor self-defends against null / empty / null entry quantities
            assertBizError("EMPTY_SHIPMENT", () -> new Shipment("ship_null", 0, BUYER.userId(), f.merchant.id(),
                    paidOrder.id(), DeliveryMethod.SHIP, null, Map.of(), "SF", "SF1", "", null, "", "SHIPPED"));
            assertBizError("EMPTY_SHIPMENT", () -> new Shipment("ship_empty", 0, BUYER.userId(), f.merchant.id(),
                    paidOrder.id(), DeliveryMethod.SHIP, Map.of(), Map.of(), "SF", "SF1", "", null, "", "SHIPPED"));
            assertBizError("INVALID_QUANTITY", () -> new Shipment("ship_null_val", 0, BUYER.userId(), f.merchant.id(),
                    paidOrder.id(), DeliveryMethod.SHIP, mapWithNullValue(lineId), Map.of(), "SF", "SF1", "", null, "",
                    "SHIPPED"));
            assertBizError("INVALID_SHIPMENT_LINE", () -> new Shipment("ship_null_key", 0, BUYER.userId(),
                    f.merchant.id(), paidOrder.id(), DeliveryMethod.SHIP, mapWithNullKey(1), Map.of(), "SF", "SF1", "",
                    null, "", "SHIPPED"));

            // Shipment.receive self-defends against null / empty / null value / null key
            var shipment = f.ship(paidOrder, 4);
            assertBizError("EMPTY_RECEIPT", () -> shipment.receive(null));
            assertBizError("EMPTY_RECEIPT", () -> shipment.receive(Map.of()));
            assertBizError("INVALID_RECEIPT_QUANTITY", () -> shipment.receive(mapWithNullValue(lineId)));
            assertBizError("INVALID_SHIPMENT_LINE", () -> shipment.receive(mapWithNullKey(1)));

            // Shipment.refundInTransit self-defends against null / empty / null key / null value
            assertBizError("INVALID_SHIPMENT_REFUND_QUANTITY", () -> shipment.refundInTransit(null));
            assertBizError("INVALID_SHIPMENT_REFUND_QUANTITY", () -> shipment.refundInTransit(Map.of()));
            assertBizError("INVALID_SHIPMENT_LINE", () -> shipment.refundInTransit(mapWithNullKey(1)));
            assertBizError("INVALID_QUANTITY", () -> shipment.refundInTransit(mapWithNullValue(lineId)));

            // TradeOrder.receiveDelta self-defends against null / null key
            var shippedOrder = f.get(TradeOrder.class, order.id());
            assertBizError("NEGATIVE_RECEIPT_DELTA", () -> shippedOrder.receiveDelta(null));
            assertBizError("INVALID_ORDER_LINE", () -> shippedOrder.receiveDelta(mapWithNullKey(1)));
            assertBizError("NEGATIVE_RECEIPT_DELTA", () -> shippedOrder.receiveDelta(null, shipment.id(),
                    shipment.quantities(), shipment.received(), shipment.inTransitRefunded()));
            assertBizError("INVALID_ORDER_LINE", () -> shippedOrder.receiveDelta(mapWithNullKey(1), shipment.id(),
                    shipment.quantities(), shipment.received(), shipment.inTransitRefunded()));

            // Shipment.handover self-defends against null / empty / null key / null value
            var pickupQuote = f.previewPickup(offer.id(), 2);
            var pickupOrder = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(pickupQuote.id()));
            f.paid(pickupOrder);
            String pickupLine = pickupOrder.lines().get(0).lineId();
            var pickupShipment = f.ship(pickupOrder, 2);
            Instant now = f.time.instant();
            assertBizError("OVER_RECEIPT", () -> pickupShipment.handover(null, now));
            assertBizError("OVER_RECEIPT", () -> pickupShipment.handover(Map.of(), now));
            assertBizError("INVALID_SHIPMENT_LINE", () -> pickupShipment.handover(mapWithNullKey(1), now));
            assertBizError("OVER_RECEIPT", () -> pickupShipment.handover(mapWithNullValue(pickupLine), now));

            // After-sales domain siblings: RefundBudget.reserve & RefundTargetPolicy.reserve
            assertBizError("EMPTY_REFUND", () -> paidOrder.refundBudget().reserve(paidOrder.lines(), null, false, 0));
            assertBizError("EMPTY_REFUND", () -> RefundTargetPolicy.reserve(paidOrder, List.of(), Map.of(), null,
                    "REFUND_ONLY", null, null));
            assertBizError("INVALID_ORDER_LINE", () -> RefundTargetPolicy.reserve(paidOrder, List.of(), Map.of(),
                    mapWithNullKey(1), "REFUND_ONLY", null, null));
        }
    }

    @Test
    void httpShipmentReceiveRejectsOmittedNullEmptyAndNullValueMapsWith422AndRejectedOutcome() {
        try (var f = new MarketTestWorld()) {
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    f.commands);
            String buyerToken = issueToken(f, BUYER);

            var offer = f.offer(1, 1, 20);
            var order = f.order(offer.id(), 4);
            f.paid(order);
            var shipment = f.ship(order, 4);
            String lineId = order.lines().get(0).lineId();

            String kOmitted = f.key();
            assertRejected422(f, postRawCommand(router, "shipment.receive", kOmitted, buyerToken,
                    "{\"shipmentId\":\"" + shipment.id() + "\"}"), "EMPTY_RECEIPT");
            assertNoReceipt(f, router, buyerToken, "shipment.receive", kOmitted);

            String kNull = f.key();
            assertRejected422(f, postRawCommand(router, "shipment.receive", kNull, buyerToken,
                    "{\"shipmentId\":\"" + shipment.id() + "\",\"cumulative\":null}"), "EMPTY_RECEIPT");
            assertNoReceipt(f, router, buyerToken, "shipment.receive", kNull);

            String kEmpty = f.key();
            assertRejected422(f, postRawCommand(router, "shipment.receive", kEmpty, buyerToken,
                    "{\"shipmentId\":\"" + shipment.id() + "\",\"cumulative\":{}}"), "EMPTY_RECEIPT");
            assertNoReceipt(f, router, buyerToken, "shipment.receive", kEmpty);

            String kNullVal = f.key();
            assertRejected422(f, postRawCommand(router, "shipment.receive", kNullVal, buyerToken,
                    "{\"shipmentId\":\"" + shipment.id() + "\",\"cumulative\":{\"" + lineId + "\":null}}"),
                    "INVALID_RECEIPT_QUANTITY");
            assertNoReceipt(f, router, buyerToken, "shipment.receive", kNullVal);

            String kUnknownNullVal = f.key();
            assertRejected422(f, postRawCommand(router, "shipment.receive", kUnknownNullVal, buyerToken,
                    "{\"shipmentId\":\"" + shipment.id() + "\",\"cumulative\":{\"unknown_line\":null}}"),
                    "INVALID_SHIPMENT_LINE");
            assertNoReceipt(f, router, buyerToken, "shipment.receive", kUnknownNullVal);

            // Shipment stays unmutated after all rejected requests
            var unchanged = f.get(Shipment.class, shipment.id());
            assertEquals("SHIPPED", unchanged.state());
            assertEquals(shipment.version(), unchanged.version());

            // Normal partial receipt -> full receipt remains green
            var partialResp = postRawCommand(router, "shipment.receive", f.key(), buyerToken,
                    "{\"shipmentId\":\"" + shipment.id() + "\",\"cumulative\":{\"" + lineId + "\":2}}");
            assertEquals(200, partialResp.status());
            var partialEnv = parseJson(f, partialResp);
            assertEquals("COMMITTED", partialEnv.get("txOutcome"));
            assertEquals("PARTIALLY_RECEIVED", ((Map<?, ?>) partialEnv.get("data")).get("state"));

            var fullResp = postRawCommand(router, "shipment.receive", f.key(), buyerToken,
                    "{\"shipmentId\":\"" + shipment.id() + "\",\"cumulative\":{\"" + lineId + "\":4}}");
            assertEquals(200, fullResp.status());
            var fullEnv = parseJson(f, fullResp);
            assertEquals("COMMITTED", fullEnv.get("txOutcome"));
            assertEquals("RECEIVED", ((Map<?, ?>) fullEnv.get("data")).get("state"));
            assertEquals("COMPLETED", f.get(TradeOrder.class, order.id()).state());

            // Direct Java call with null key on completed (non-ACTIVE) order also rejects cleanly via codec without NPE
            assertBizError("JSON_MAP_KEY",
                    () -> f.fulfill.receive(BUYER, f.key(),
                            new ScalarRequests.Receive(shipment.id(), mapWithNullKey(1))));
        }
    }

    @Test
    void httpShipmentCreateRejectsOmittedNullEmptyAndNullValueMapsWith422AndRejectedOutcome() {
        try (var f = new MarketTestWorld()) {
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    f.commands);
            String sellerToken = issueToken(f, SELLER);

            var offer = f.offer(1, 1, 20);
            var order = f.order(offer.id(), 4);
            f.paid(order);
            var paidOrder = f.get(TradeOrder.class, order.id());
            String lineId = paidOrder.lines().get(0).lineId();
            long shipmentsBefore = f.count(Shipment.class);

            String kOmitted = f.key();
            assertRejected422(f, postRawCommand(router, "shipment.create", kOmitted, sellerToken,
                    "{\"orderId\":\"" + order.id() + "\",\"carrier\":\"顺丰速运\",\"trackingNo\":\"SF1001\"}"),
                    "EMPTY_SHIPMENT");
            assertNoReceipt(f, router, sellerToken, "shipment.create", kOmitted);

            String kNull = f.key();
            assertRejected422(f, postRawCommand(router, "shipment.create", kNull, sellerToken,
                    "{\"orderId\":\"" + order.id()
                            + "\",\"quantities\":null,\"carrier\":\"顺丰速运\",\"trackingNo\":\"SF1001\"}"),
                    "EMPTY_SHIPMENT");
            assertNoReceipt(f, router, sellerToken, "shipment.create", kNull);

            String kEmpty = f.key();
            assertRejected422(f, postRawCommand(router, "shipment.create", kEmpty, sellerToken,
                    "{\"orderId\":\"" + order.id()
                            + "\",\"quantities\":{},\"carrier\":\"顺丰速运\",\"trackingNo\":\"SF1001\"}"),
                    "EMPTY_SHIPMENT");
            assertNoReceipt(f, router, sellerToken, "shipment.create", kEmpty);

            String kNullVal = f.key();
            assertRejected422(f, postRawCommand(router, "shipment.create", kNullVal, sellerToken,
                    "{\"orderId\":\"" + order.id() + "\",\"quantities\":{\"" + lineId
                            + "\":null},\"carrier\":\"顺丰速运\",\"trackingNo\":\"SF1001\"}"),
                    "INVALID_QUANTITY");
            assertNoReceipt(f, router, sellerToken, "shipment.create", kNullVal);

            String kUnknownLine = f.key();
            assertRejected422(f, postRawCommand(router, "shipment.create", kUnknownLine, sellerToken,
                    "{\"orderId\":\"" + order.id()
                            + "\",\"quantities\":{\"unknown_line\":1},\"carrier\":\"顺丰速运\",\"trackingNo\":\"SF1001\"}"),
                    "INVALID_ORDER_LINE");
            assertNoReceipt(f, router, sellerToken, "shipment.create", kUnknownLine);

            // Order and shipment count stay unmutated
            assertEquals(shipmentsBefore, f.count(Shipment.class));
            assertEquals(paidOrder.version(), f.get(TradeOrder.class, order.id()).version());

            // Normal partial shipments remain green
            var part1 = postRawCommand(router, "shipment.create", f.key(), sellerToken,
                    "{\"orderId\":\"" + order.id() + "\",\"quantities\":{\"" + lineId
                            + "\":2},\"carrier\":\"顺丰速运\",\"trackingNo\":\"SF2001\"}");
            assertEquals(200, part1.status());
            assertEquals("COMMITTED", parseJson(f, part1).get("txOutcome"));

            var part2 = postRawCommand(router, "shipment.create", f.key(), sellerToken,
                    "{\"orderId\":\"" + order.id() + "\",\"quantities\":{\"" + lineId
                            + "\":2},\"carrier\":\"顺丰速运\",\"trackingNo\":\"SF2002\"}");
            assertEquals(200, part2.status());
            assertEquals("COMMITTED", parseJson(f, part2).get("txOutcome"));
            assertEquals(shipmentsBefore + 2, f.count(Shipment.class));

            // Normal pickup prepare + handover flow remains green
            var pickupQuote = f.previewPickup(offer.id(), 2);
            var pickupOrder = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(pickupQuote.id()));
            f.paid(pickupOrder);
            String pickupLine = pickupOrder.lines().get(0).lineId();
            var prepared = postRawCommand(router, "shipment.create", f.key(), sellerToken,
                    "{\"orderId\":\"" + pickupOrder.id() + "\",\"quantities\":{\"" + pickupLine
                            + "\":2},\"pickupLocation\":\"门店自提柜\",\"pickupExpiresAt\":\""
                            + f.time.instant().plusSeconds(3600) + "\"}");
            assertEquals(200, prepared.status());
            String pickupShipmentId = String.valueOf(((Map<?, ?>) parseJson(f, prepared).get("data")).get("id"));
            String code = f.fulfill.pickupCode(BUYER, pickupShipmentId);
            var handedOver = f.fulfill.pickup(SELLER, f.key(), new ScalarRequests.Pickup(pickupShipmentId, code));
            assertEquals("RECEIVED", handedOver.state());
            assertEquals("COMPLETED", f.get(TradeOrder.class, pickupOrder.id()).state());
        }
    }

    @Test
    void siblingDropshipAndAfterSalesCommandsRejectNullEmptyAndNullValueMapsCleanly() {
        try (var f = new MarketTestWorld()) {
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    f.commands);
            String buyerToken = issueToken(f, BUYER);

            // Set up supplier dropship order
            var sup = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "校验代发厂", "李", "13900002222", ""));
            var supUser = f.identity.register("null_map_sup_1", "SafePass_123456!");
            f.suppliers.setMembers(SELLER, f.key(),
                    new ScalarRequests.SupplierMembersSet(sup.id(), Set.of(supUser.userId())));
            String supToken = supUser.token();
            var rotatedKey = f.suppliers.rotateApiKey(SELLER, sup.id());

            var drop = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-null-1", "sku-null-1", "代发校验商品", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1000)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(f.proof(SELLER, "PRODUCT").id()), 20, Map.of(), "SUPPLIER_DROPSHIP", sup.id(), "SUP-NULL",
                    600L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(drop.id(), drop.version(), true, "ok"));

            var order = f.order(drop.id(), 4);
            f.paid(order);
            String lineId = order.lines().get(0).lineId();
            var dispatch = (FulfillmentDispatch) f.query
                    .list(new Actor(supUser.userId()), "dispatches", "supplier", null, null, null, "PENDING")
                    .items().get(0);

            // 1. dispatch.ship: omitted / null / {} / null-value
            assertRejected422(f, postRawCommand(router, "dispatch.ship", f.key(), supToken,
                    "{\"dispatchId\":\"" + dispatch.id() + "\",\"carrier\":\"顺丰\",\"trackingNo\":\"SF3001\"}"),
                    "EMPTY_SHIPMENT");
            assertRejected422(f, postRawCommand(router, "dispatch.ship", f.key(), supToken,
                    "{\"dispatchId\":\"" + dispatch.id()
                            + "\",\"quantities\":null,\"carrier\":\"顺丰\",\"trackingNo\":\"SF3001\"}"),
                    "EMPTY_SHIPMENT");
            assertRejected422(f, postRawCommand(router, "dispatch.ship", f.key(), supToken,
                    "{\"dispatchId\":\"" + dispatch.id()
                            + "\",\"quantities\":{},\"carrier\":\"顺丰\",\"trackingNo\":\"SF3001\"}"),
                    "EMPTY_SHIPMENT");
            assertRejected422(f, postRawCommand(router, "dispatch.ship", f.key(), supToken,
                    "{\"dispatchId\":\"" + dispatch.id() + "\",\"quantities\":{\"" + lineId
                            + "\":null},\"carrier\":\"顺丰\",\"trackingNo\":\"SF3001\"}"),
                    "INVALID_QUANTITY");

            // 2. POST /api/supplier-api/shipments: omitted / null / {} / null-value
            var apiHeaders = Map.of("x-supplier-id", sup.id(), "x-supplier-key", rotatedKey.apiKey());
            for (String body : List.of(
                    "{\"dispatchId\":\"" + dispatch.id()
                            + "\",\"externalShipmentNo\":\"EXT-1\",\"carrier\":\"顺丰\",\"trackingNo\":\"SF4001\"}",
                    "{\"dispatchId\":\"" + dispatch.id()
                            + "\",\"externalShipmentNo\":\"EXT-2\",\"quantities\":null,\"carrier\":\"顺丰\",\"trackingNo\":\"SF4002\"}",
                    "{\"dispatchId\":\"" + dispatch.id()
                            + "\",\"externalShipmentNo\":\"EXT-3\",\"quantities\":{},\"carrier\":\"顺丰\",\"trackingNo\":\"SF4003\"}")) {
                var resp = router.handle(new Request("POST", "/api/supplier-api/shipments", Map.of(), apiHeaders,
                        body, "local"));
                assertEquals(422, resp.status());
                assertEquals("EMPTY_SHIPMENT", parseJson(f, resp).get("code"));
            }
            var apiNullValResp = router.handle(new Request("POST", "/api/supplier-api/shipments", Map.of(), apiHeaders,
                    "{\"dispatchId\":\"" + dispatch.id()
                            + "\",\"externalShipmentNo\":\"EXT-4\",\"quantities\":{\"" + lineId
                            + "\":null},\"carrier\":\"顺丰\",\"trackingNo\":\"SF4004\"}",
                    "local"));
            assertEquals(422, apiNullValResp.status());
            assertEquals("INVALID_QUANTITY", parseJson(f, apiNullValResp).get("code"));

            // 3. aftersales.open: omitted / null / {} / null-value + direct null-key Java call
            String evidenceId = f.proof(BUYER, "AFTERSALES").id();
            assertRejected422(f, postRawCommand(router, "aftersales.open", f.key(), buyerToken,
                    "{\"orderId\":\"" + order.id()
                            + "\",\"type\":\"REFUND_ONLY\",\"includeFreight\":false,\"reason\":\"缺数量\",\"evidenceIds\":[\""
                            + evidenceId + "\"]}"),
                    "EMPTY_REFUND");
            assertRejected422(f, postRawCommand(router, "aftersales.open", f.key(), buyerToken,
                    "{\"orderId\":\"" + order.id()
                            + "\",\"type\":\"REFUND_ONLY\",\"quantities\":null,\"includeFreight\":false,\"reason\":\"空数量\",\"evidenceIds\":[\""
                            + evidenceId + "\"]}"),
                    "EMPTY_REFUND");
            assertRejected422(f, postRawCommand(router, "aftersales.open", f.key(), buyerToken,
                    "{\"orderId\":\"" + order.id()
                            + "\",\"type\":\"REFUND_ONLY\",\"quantities\":{},\"includeFreight\":false,\"reason\":\"空对象\",\"evidenceIds\":[\""
                            + evidenceId + "\"]}"),
                    "EMPTY_REFUND");
            assertRejected422(f, postRawCommand(router, "aftersales.open", f.key(), buyerToken,
                    "{\"orderId\":\"" + order.id() + "\",\"type\":\"REFUND_ONLY\",\"quantities\":{\"" + lineId
                            + "\":null},\"includeFreight\":false,\"reason\":\"空值\",\"evidenceIds\":[\"" + evidenceId
                            + "\"]}"),
                    "INVALID_QUANTITY");
            assertBizError("JSON_MAP_KEY", () -> f.after.open(BUYER, f.key(), new ScalarRequests.AfterSalesOpen(
                    order.id(), "REFUND_ONLY", mapWithNullKey(1), false, "空键", List.of(evidenceId))));
        }
    }
}
