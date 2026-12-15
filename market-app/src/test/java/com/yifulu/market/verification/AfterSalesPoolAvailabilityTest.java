package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIssueRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.yifulu.market.cases.shared.Commands.*;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import java.time.Duration;
import java.util.*;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class AfterSalesPoolAvailabilityTest {
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private static String issueToken(MarketTestWorld f, Actor actor) {
        String token = f.s.security.token();
        f.db.transact(tx -> {
            f.s.userSessionStore().insert(new Session(f.s.security.hash(token), 0, actor.userId(),
                    f.time.instant().plusSeconds(3600), false));
            return null;
        });
        return token;
    }

    private static JsonNode getPools(MockMvcApiDriver api, MarketTestWorld f, String token, String orderId,
            int expectedStatus) {
        var response = api.send("GET", "/api/orders/" + orderId + "/aftersales-pools",
                Map.of(), Map.of("authorization", "Bearer " + token), "", "local");
        String body = response.bodyText();
        assertEquals(expectedStatus, response.status(), body);
        return MAPPER.valueToTree(f.json.parse(body));
    }

    @Test
    void issue135SplitFulfillmentMultiPoolOccupancyAndLifecycleTransitions() {
        try (var f = new MarketTestWorld()) {
            var router = MockMvcApiDriver.of(f);
            String buyerTok = issueToken(f, BUYER);

            // Issue #135 setup: 10 units -> Shipment 1 delivered/received 4, Shipment 2 in-transit 3, 3 unshipped.
            var offer = f.offer(1, 1, 50);
            var order = f.order(offer.id(), 10);
            f.paid(order);
            String lineId = order.lines().get(0).lineId();
            var ship1 = f.ship(order, 4);
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(ship1.id(), Map.of(lineId, 4)));
            var ship2 = f.ship(order, 3);

            // Initial pools before W1
            var p0 = getPools(router, f, buyerTok, order.id(), 200).required("data").required("lines").required(lineId);
            assertEquals(10, p0.required("wholeRemaining").intValue());
            assertEquals(4, p0.required("received").intValue());
            assertEquals(4, p0.required("postReceiptAvailable").intValue());
            assertEquals(0, p0.required("postReceiptOccupied").intValue());
            assertEquals(3, p0.required("unshippedAvailable").intValue());
            assertEquals(3, p0.required("inTransitByShipment").required(ship2.id()).intValue());
            assertEquals(6, p0.required("preReceiptAutoAvailable").intValue());
            assertTrue(p0.required("requiresPoolSelection").booleanValue());
            assertFalse(p0.required("requiresShipmentSelection").booleanValue());

            // W1: RETURN_REFUND 2 units -> occupies post-receipt pool = 2
            var w1 = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(order.id(), "RETURN_REFUND",
                    Map.of(lineId, 2), false, "W1退货2件", List.of(f.proof(BUYER, "AFTERSALES").id())));
            var p1 = getPools(router, f, buyerTok, order.id(), 200).required("data").required("lines").required(lineId);
            assertEquals(8, p1.required("wholeRemaining").intValue());
            assertEquals(2, p1.required("postReceiptAvailable").intValue());
            assertEquals(2, p1.required("postReceiptOccupied").intValue());
            assertEquals(3, p1.required("unshippedAvailable").intValue());
            assertEquals(3, p1.required("inTransitByShipment").required(ship2.id()).intValue());
            assertEquals(6, p1.required("preReceiptAutoAvailable").intValue());

            // W2: REFUND_ONLY on Shipment 2 for 2 units; W3: REFUND_ONLY POST_RECEIPT for 1 unit
            f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(order.id(), "REFUND_ONLY",
                    Map.of(lineId, 2), false, "W2在途包裹2退2件", List.of(f.proof(BUYER, "AFTERSALES").id()),
                    "PRE_RECEIPT", ship2.id()));
            var w3 = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(order.id(), "REFUND_ONLY",
                    Map.of(lineId, 1), false, "W3已签收仅退1件", List.of(f.proof(BUYER, "AFTERSALES").id()),
                    "POST_RECEIPT", null));

            // 4th open: post-receipt pool must be 1 (4 received - 3 occupied), Shipment 2 remaining = 1
            var p3 = getPools(router, f, buyerTok, order.id(), 200).required("data").required("lines").required(lineId);
            assertEquals(5, p3.required("wholeRemaining").intValue());
            assertEquals(4, p3.required("received").intValue());
            assertEquals(1, p3.required("postReceiptAvailable").intValue());
            assertEquals(3, p3.required("postReceiptOccupied").intValue());
            assertEquals(3, p3.required("unshippedAvailable").intValue());
            assertEquals(1, p3.required("inTransitByShipment").required(ship2.id()).intValue());
            assertEquals(4, p3.required("preReceiptAutoAvailable").intValue());
            assertTrue(p3.required("requiresPoolSelection").booleanValue());

            // Backend enforcement matches: requesting 2 on RETURN_REFUND fails, 1 succeeds
            var ex = assertThrows(BusinessException.class, () -> f.after.open(BUYER, f.key(),
                    new AfterSalesOpenRequestDTO(order.id(), "RETURN_REFUND", Map.of(lineId, 2), false, "超退2件",
                            List.of(f.proof(BUYER, "AFTERSALES").id()))));
            assertEquals("RETURN_QUANTITY_EXCEEDS_RECEIPT", ex.code());

            // Merchant REJECTED (non-terminal; buyer can still dispute) keeps pool occupied until CLOSED
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(w1.id(), false, "暂不同意"));
            var pRejected = getPools(router, f, buyerTok, order.id(), 200).required("data").required("lines")
                    .required(lineId);
            assertEquals(1, pRejected.required("postReceiptAvailable").intValue());
            assertEquals(3, pRejected.required("postReceiptOccupied").intValue());

            // Confirming W3 refund (terminal REFUNDED) transitions occupancy into confirmedReceived with zero double-count
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(w3.id(), true, "同意仅退1件"));
            var rf3 = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(w3.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(rf3.id(), "RF-135-W3", rf3.amountCents()));
            var pRefunded = getPools(router, f, buyerTok, order.id(), 200).required("data").required("lines")
                    .required(lineId);
            assertEquals(1, pRefunded.required("postReceiptAvailable").intValue());
            assertEquals(3, pRefunded.required("postReceiptOccupied").intValue());

            // Buyer withdraws W1 (terminal CLOSED) -> releases its 2 units back into postReceiptAvailable (1 -> 3)
            f.after.withdraw(BUYER, f.key(), new AfterSalesIdRequestDTO(w1.id()));
            var pWithdrawn = getPools(router, f, buyerTok, order.id(), 200).required("data").required("lines")
                    .required(lineId);
            assertEquals(3, pWithdrawn.required("postReceiptAvailable").intValue());
            assertEquals(1, pWithdrawn.required("postReceiptOccupied").intValue());
        }
    }

    @Test
    void multiShipmentPickupNonDivisibleAndAuthorizationBoundaries() {
        try (var f = new MarketTestWorld()) {
            var router = MockMvcApiDriver.of(f);
            String buyerTok = issueToken(f, BUYER);
            String otherTok = issueToken(f, OTHER);
            String sellerTok = issueToken(f, SELLER);

            // 1. Unpaid order rejected with 422 ORDER_NOT_PAID
            var offer = f.offer(1, 1, 50);
            var unpaid = f.order(offer.id(), 4);
            var unpaidErr = getPools(router, f, buyerTok, unpaid.id(), 422);
            assertEquals("ORDER_NOT_PAID", unpaidErr.required("code").textValue());

            // 2. Two in-transit parcels + unshipped: requiresShipmentSelection=true, preReceiptAutoAvailable=unshipped
            var multi = f.order(offer.id(), 7);
            f.paid(multi);
            String mLine = multi.lines().get(0).lineId();
            var mShip1 = f.ship(multi, 3);
            var mShip2 = f.ship(multi, 2);
            var multiLine = getPools(router, f, buyerTok, multi.id(), 200).required("data").required("lines")
                    .required(mLine);
            assertEquals(2, multiLine.required("unshippedAvailable").intValue());
            assertEquals(2, multiLine.required("preReceiptAutoAvailable").intValue());
            assertEquals(3, multiLine.required("inTransitByShipment").required(mShip1.id()).intValue());
            assertEquals(2, multiLine.required("inTransitByShipment").required(mShip2.id()).intValue());
            assertTrue(multiLine.required("requiresShipmentSelection").booleanValue());
            assertFalse(multiLine.required("requiresPoolSelection").booleanValue());

            // 3. Authorization: unrelated buyer (cross-role) and merchant (cross-merchant/non-owner) get 404; logged-out owner gets 401
            getPools(router, f, otherTok, multi.id(), 404);
            getPools(router, f, sellerTok, multi.id(), 404);
            var secondShopOwner = f.identity.register("pool_other_shop", "SafePass_123456!");
            String secondTok = issueToken(f, new Actor(secondShopOwner.userId()));
            getPools(router, f, secondTok, multi.id(), 404);

            // 4. PICKUP order folds READY pickup shipments into unshippedAvailable and clears inTransitByShipment
            var pkOffer = f.listings.wholesale(SELLER, f.key(), new WholesaleCreate(
                    f.merchant.id(), "spu-pk-135", "sku-pk-135", "自提料箱", "GENERAL", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1000)), "", Set.of(DeliveryMethod.PICKUP, DeliveryMethod.SHIP),
                    0, "说明", List.of(f.proof(SELLER, "PRODUCT").id()), 20));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(pkOffer.id(), pkOffer.version(), true, "ok"));
            var pkOrd = f.checkout.place(BUYER, f.key(), PlaceOrder.fromQuote(f.previewPickup(pkOffer.id(), 4)));
            f.paid(pkOrd);
            String pkLine = pkOrd.lines().get(0).lineId();
            f.fulfill.ship(SELLER, f.key(), new ShipRequestDTO(pkOrd.id(), Map.of(pkLine, 2), "", "", "一号仓",
                    f.time.instant().plus(Duration.ofDays(3))));
            var pkPool = getPools(router, f, buyerTok, pkOrd.id(), 200).required("data").required("lines")
                    .required(pkLine);
            assertEquals(4, pkPool.required("unshippedAvailable").intValue());
            assertEquals(4, pkPool.required("preReceiptAutoAvailable").intValue());
            assertEquals(0, pkPool.required("inTransitByShipment").size());

            // 5. Non-divisible negotiated clearance line with active after-sales reports blockedCode and zero caps
            var lot = f.lot("PIECE", 3);
            var qReq = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(lot.id(), 3, "3件10元"));
            var qIss = f.quotations.issueQuote(SELLER, f.key(),
                    new QuoteIssueRequestDTO(qReq.id(), 1000L, f.time.instant().plusSeconds(3600)));
            var qAcc = f.quotations.acceptQuote(BUYER, f.key(), new QuoteIdRequestDTO(qIss.id()));
            var ndPrev = f.checkout.preview(BUYER, f.key(),
                    new Preview(List.of(new Selection(lot.id(), 3, qAcc.id())), MarketTestWorld.delivery("PICKUP")));
            var ndBase = PlaceOrder.fromQuote(ndPrev);
            var ndOrd = f.checkout.place(BUYER, f.key(), new PlaceOrder(
                    ndBase.selections(), ndBase.delivery(), ndBase.pickupPointId(), ndBase.fromCart(),
                    ndBase.expectedTotalCents(), ndBase.expectedPreviewId(), ndBase.purchasePurpose(), true));
            f.paid(ndOrd);
            String ndLine = ndOrd.lines().get(0).lineId();
            f.after.open(BUYER, f.key(),
                    new AfterSalesOpenRequestDTO(ndOrd.id(), "REFUND_ONLY", Map.of(ndLine, 1), false,
                            "首件售后", List.of(f.proof(BUYER, "AFTERSALES").id())));
            var ndPool = getPools(router, f, buyerTok, ndOrd.id(), 200).required("data").required("lines")
                    .required(ndLine);
            assertEquals("NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS", ndPool.required("blockedCode").textValue());
            assertEquals(0, ndPool.required("postReceiptAvailable").intValue());
            assertEquals(0, ndPool.required("preReceiptAutoAvailable").intValue());

            // 6. Revoked session denied 401
            f.identity.logout(buyerTok);
            getPools(router, f, buyerTok, multi.id(), 401);
        }
    }
}
