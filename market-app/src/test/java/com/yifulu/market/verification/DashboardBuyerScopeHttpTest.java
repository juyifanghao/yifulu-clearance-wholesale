package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIssueRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

class DashboardBuyerScopeHttpTest {
    private static final String PASSWORD = "BuyerDash#12345";

    @Test
    @SuppressWarnings("unchecked")
    void zeroRoleBuyerAccessesOwnBuyerDashboardOverHttpWithQuoteExpiryAndStrictIsolation() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            var offer = f.offer(1, 1, 30);
            var lot = f.lot("PIECE", 10);

            var buyerALogin = f.identity.register("buyer_dash_http_a", PASSWORD);
            var buyerBLogin = f.identity.register("buyer_dash_http_b", PASSWORD);
            Actor buyerA = new Actor(buyerALogin.userId());
            Actor buyerB = new Actor(buyerBLogin.userId());

            // Buyer A: 2 PENDING_PAYMENT + 1 ACTIVE order, 1 active aftersales, 1 ISSUED quote (2h TTL), 1 appointment
            f.checkout.place(buyerA, f.key(), Commands.PlaceOrder.fromQuote(f.preview(buyerA, offer.id(), 1)));
            f.checkout.place(
                    buyerA,
                    f.key(),
                    Commands.PlaceOrder.fromQuote(f.preview(buyerA, offer.id(), 1)).withConfirmDuplicate(true));
            var paidOrderA = f.checkout.place(
                    buyerA, f.key(), Commands.PlaceOrder.fromQuote(f.preview(buyerA, offer.id(), 2)));
            f.paid(paidOrderA);

            String lineIdA = paidOrderA.lines().get(0).lineId();
            String proofA = f.proof(buyerA, "AFTERSALES").id();
            f.after.open(
                    buyerA,
                    f.key(),
                    new AfterSalesOpenRequestDTO(
                            paidOrderA.id(),
                            "REFUND_ONLY",
                            Map.of(lineIdA, 1),
                            false,
                            "买家A部分退款",
                            List.of(proofA),
                            "PRE_RECEIPT",
                            null));

            var quoteA = f.quotations.requestQuote(buyerA, f.key(), new QuoteRequestDTO(lot.id(), 1, "买家A询价"));
            f.quotations.issueQuote(
                    SELLER,
                    f.key(),
                    new QuoteIssueRequestDTO(quoteA.id(), 8800L, f.time.instant().plus(Duration.ofHours(2))));

            f.appointments.appointment(
                    buyerA,
                    f.key(),
                    new AppointmentCreateRequestDTO(
                            lot.id(), f.time.instant().plus(Duration.ofHours(6)), "买家A看货"));

            // Buyer B: 1 PENDING_PAYMENT order + 1 REQUESTED quote (must never leak into Buyer A)
            f.checkout.place(buyerB, f.key(), Commands.PlaceOrder.fromQuote(f.preview(buyerB, offer.id(), 1)));
            f.quotations.requestQuote(buyerB, f.key(), new QuoteRequestDTO(lot.id(), 1, "买家B询价"));

            // Ordinary buyer without platform/merchant roles must be rejected on platform/merchant scopes
            assertEquals(
                    403,
                    api.get("/api/dashboard", Map.of("scope", "platform", "window", "all"), buyerALogin.token())
                            .status());
            assertEquals(
                    403,
                    api.get(
                            "/api/dashboard",
                            Map.of("scope", "merchant", "merchantId", f.merchant.id(), "window", "all"),
                            buyerALogin.token())
                            .status());

            // Buyer A accesses scope=buyer&window=all (even if merchantId query param is passed, merchantId is "")
            var respA = api.get(
                    "/api/dashboard",
                    Map.of("scope", "buyer", "merchantId", f.merchant.id(), "window", "all"),
                    buyerALogin.token());
            assertEquals(200, respA.status());
            var dataA = (Map<String, Object>) ((Map<String, Object>) f.json.parse(respA.bodyText())).get("data");
            assertEquals(
                    Set.of(
                            "scope",
                            "merchantId",
                            "window",
                            "windowStart",
                            "generatedAt",
                            "metricDefinitions",
                            "ordersCreated",
                            "ordersByState",
                            "pendingQuotes",
                            "pendingAppointments",
                            "pendingAfterSales",
                            "pendingPay",
                            "pendingReceive",
                            "pendingPickup",
                            "invoiceCount"),
                    dataA.keySet());
            assertEquals("buyer", dataA.get("scope"));
            assertEquals("", dataA.get("merchantId"));
            assertEquals("all", dataA.get("window"));
            assertEquals(3, ((Number) dataA.get("ordersCreated")).intValue());
            var statesA = (Map<String, Object>) dataA.get("ordersByState");
            assertEquals(2, ((Number) statesA.get("PENDING_PAYMENT")).intValue());
            assertEquals(1, ((Number) statesA.get("ACTIVE")).intValue());
            assertEquals(1, ((Number) dataA.get("pendingQuotes")).intValue());
            assertEquals(1, ((Number) dataA.get("pendingAppointments")).intValue());
            assertEquals(1, ((Number) dataA.get("pendingAfterSales")).intValue());
            assertFalse(dataA.containsKey("paidGmvCents"));
            assertFalse(dataA.containsKey("pendingShipments"));

            // Advance clock past quoteA's 2h expiry: pendingQuotes must automatically drop to 0 for Buyer A,
            // while Buyer B's REQUESTED quote (no quote expiry, lot valid for 24h) stays 1
            f.time.add(7201);
            var respAAfterExpiry = api.get(
                    "/api/dashboard", Map.of("scope", "buyer", "window", "all"), buyerALogin.token());
            assertEquals(200, respAAfterExpiry.status());
            var dataAAfter = (Map<String, Object>) ((Map<String, Object>) f.json.parse(respAAfterExpiry.bodyText()))
                    .get("data");
            assertEquals(0, ((Number) dataAAfter.get("pendingQuotes")).intValue());

            var respB = api.get("/api/dashboard", Map.of("scope", "buyer", "window", "all"), buyerBLogin.token());
            assertEquals(200, respB.status());
            var dataB = (Map<String, Object>) ((Map<String, Object>) f.json.parse(respB.bodyText())).get("data");
            assertEquals(1, ((Number) dataB.get("ordersCreated")).intValue());
            assertEquals(1, ((Number) dataB.get("pendingQuotes")).intValue());
            assertEquals(0, ((Number) dataB.get("pendingAppointments")).intValue());
            assertEquals(0, ((Number) dataB.get("pendingAfterSales")).intValue());
        }
    }
}
