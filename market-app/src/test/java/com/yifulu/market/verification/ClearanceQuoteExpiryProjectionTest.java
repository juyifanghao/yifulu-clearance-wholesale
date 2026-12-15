package com.yifulu.market.verification;

import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIssueRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Issue #138: Authoritative read-time validity & expiry projection for clearance quotations and lots.
 */
class ClearanceQuoteExpiryProjectionTest {

    @Test
    void expiredIssuedAndAcceptedQuotesExposeExpiredProjectionWhileConsumedStaysConsumed() {
        try (var f = new MarketTestWorld()) {
            var lot = f.lot("PIECE", 10);
            var q2 = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(lot.id(), 2, "Q2"));
            var q4 = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(lot.id(), 2, "Q4"));
            var qConsumed = f.quotations.requestQuote(BUYER, f.key(),
                    new QuoteRequestDTO(lot.id(), 1, "Q-consumed"));

            Instant quoteDeadline = f.time.instant().plusSeconds(5);
            q2 = f.quotations.issueQuote(SELLER, f.key(), new QuoteIssueRequestDTO(q2.id(), 82000, quoteDeadline));
            q4 = f.quotations.issueQuote(SELLER, f.key(), new QuoteIssueRequestDTO(q4.id(), 86000, quoteDeadline));
            q4 = f.quotations.acceptQuote(BUYER, f.key(), new QuoteIdRequestDTO(q4.id()));
            qConsumed = f.quotations.issueQuote(SELLER, f.key(),
                    new QuoteIssueRequestDTO(qConsumed.id(), 45000, quoteDeadline));
            qConsumed = f.quotations.acceptQuote(BUYER, f.key(), new QuoteIdRequestDTO(qConsumed.id()));
            var preview = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(lot.id(), 1, qConsumed.id())),
                            new Delivery(DeliveryMethod.SHIP, "Buyer", "13800000000", "Warehouse"), null, false));
            var basePlace = Commands.PlaceOrder.fromQuote(preview);
            f.checkout.place(BUYER, f.key(), new Commands.PlaceOrder(
                    basePlace.selections(), basePlace.delivery(), basePlace.pickupPointId(), basePlace.fromCart(),
                    basePlace.expectedTotalCents(), basePlace.expectedPreviewId(), basePlace.purchasePurpose(), true));

            var api = MockMvcApiDriver.of(f);

            // Before expiry: Q2 is ISSUED & actionable, Q4 is ACCEPTED & actionable, Q_consumed is CONSUMED
            for (var actor : List.of(BUYER, SELLER)) {
                var rows = queryEnrichedById(f, api, actor, "quotes",
                        actor.equals(BUYER) ? "buyer" : "merchant", lot.merchantId());
                assertEquals("ISSUED", rows.get(q2.id()).get("_effectiveState"));
                assertEquals(false, rows.get(q2.id()).get("_expired"));
                assertNull(rows.get(q2.id()).get("_invalidReason"));
                assertEquals(true, rows.get(q2.id()).get("_actionable"));

                assertEquals("ACCEPTED", rows.get(q4.id()).get("_effectiveState"));
                assertEquals(false, rows.get(q4.id()).get("_expired"));
                assertNull(rows.get(q4.id()).get("_invalidReason"));
                assertEquals(true, rows.get(q4.id()).get("_actionable"));

                assertEquals("CONSUMED", rows.get(qConsumed.id()).get("_effectiveState"));
                assertEquals(false, rows.get(qConsumed.id()).get("_expired"));
                assertNull(rows.get(qConsumed.id()).get("_invalidReason"));
                assertEquals(false, rows.get(qConsumed.id()).get("_actionable"));
            }

            // Advance clock past quoteDeadline
            f.time.add(6);

            for (var actor : List.of(BUYER, SELLER)) {
                var rows = queryEnrichedById(f, api, actor, "quotes",
                        actor.equals(BUYER) ? "buyer" : "merchant", lot.merchantId());
                assertEquals("ISSUED", rows.get(q2.id()).get("state"));
                assertEquals("EXPIRED", rows.get(q2.id()).get("_effectiveState"));
                assertEquals(true, rows.get(q2.id()).get("_expired"));
                assertEquals("EXPIRED", rows.get(q2.id()).get("_invalidReason"));
                assertEquals(false, rows.get(q2.id()).get("_actionable"));

                assertEquals("ACCEPTED", rows.get(q4.id()).get("state"));
                assertEquals("EXPIRED", rows.get(q4.id()).get("_effectiveState"));
                assertEquals(true, rows.get(q4.id()).get("_expired"));
                assertEquals("EXPIRED", rows.get(q4.id()).get("_invalidReason"));
                assertEquals(false, rows.get(q4.id()).get("_actionable"));

                // Consumed historical quote must NEVER flip to EXPIRED
                assertEquals("CONSUMED", rows.get(qConsumed.id()).get("state"));
                assertEquals("CONSUMED", rows.get(qConsumed.id()).get("_effectiveState"));
                assertEquals(false, rows.get(qConsumed.id()).get("_expired"));
                assertNull(rows.get(qConsumed.id()).get("_invalidReason"));
                assertEquals(false, rows.get(qConsumed.id()).get("_actionable"));
            }
        }
    }

    @Test
    void suspendedAndRevisedLotInvalidatesBoundQuotesAndExcludesFromPendingDashboardCount() {
        try (var f = new MarketTestWorld()) {
            var lot = f.lot("PIECE", 6);
            var qReq = f.quotations.requestQuote(BUYER, f.key(),
                    new QuoteRequestDTO(lot.id(), 2, "request"));
            var qAcc = f.quotations.requestQuote(BUYER, f.key(),
                    new QuoteRequestDTO(lot.id(), 2, "accepted"));
            qAcc = f.quotations.issueQuote(SELLER, f.key(),
                    new QuoteIssueRequestDTO(qAcc.id(), 80000, f.time.instant().plusSeconds(86400)));
            qAcc = f.quotations.acceptQuote(BUYER, f.key(), new QuoteIdRequestDTO(qAcc.id()));

            assertEquals(1L, f.query.dashboard(SELLER, "merchant", lot.merchantId(), "7d").get("pendingQuotes"));

            var api = MockMvcApiDriver.of(f);

            // Suspend lot without revising yet -> LOT_UNAVAILABLE
            f.listings.suspendListing(SELLER, f.key(), new ListingSuspendRequestDTO(lot.id(), "adjust"));
            for (var actor : List.of(BUYER, SELLER)) {
                var rows = queryEnrichedById(f, api, actor, "quotes",
                        actor.equals(BUYER) ? "buyer" : "merchant", lot.merchantId());
                assertEquals("INVALIDATED", rows.get(qReq.id()).get("_effectiveState"));
                assertEquals("LOT_UNAVAILABLE", rows.get(qReq.id()).get("_invalidReason"));
                assertEquals(false, rows.get(qReq.id()).get("_actionable"));
                assertEquals("INVALIDATED", rows.get(qAcc.id()).get("_effectiveState"));
                assertEquals("LOT_UNAVAILABLE", rows.get(qAcc.id()).get("_invalidReason"));
                assertEquals(false, rows.get(qAcc.id()).get("_actionable"));
            }
            assertEquals(0L, f.query.dashboard(SELLER, "merchant", lot.merchantId(), "7d").get("pendingQuotes"));

            // Revise lot (version 0 -> 1) and re-approve -> LOT_REVISED
            var suspendedLot = f.get(ClearanceLot.class, lot.id());
            var revised = f.listings.reviseClearance(SELLER, f.key(), new Commands.ClearanceRevise(
                    lot.id(), suspendedLot.version(), lot.title() + " v2", lot.unitOrLotPriceCents() + 5000,
                    lot.negotiable(), lot.disclosure(), lot.deliveryMethods(), lot.deliveryFeeCents(),
                    f.time.instant().plusSeconds(14 * 86400)));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(lot.id(), revised.version(), true, "re-approved"));

            for (var actor : List.of(BUYER, SELLER)) {
                var rows = queryEnrichedById(f, api, actor, "quotes",
                        actor.equals(BUYER) ? "buyer" : "merchant", lot.merchantId());
                assertEquals("INVALIDATED", rows.get(qReq.id()).get("_effectiveState"));
                assertEquals(false, rows.get(qReq.id()).get("_expired"));
                assertEquals("LOT_REVISED", rows.get(qReq.id()).get("_invalidReason"));
                assertEquals(false, rows.get(qReq.id()).get("_actionable"));

                assertEquals("ACCEPTED", rows.get(qAcc.id()).get("state"));
                assertEquals("INVALIDATED", rows.get(qAcc.id()).get("_effectiveState"));
                assertEquals(false, rows.get(qAcc.id()).get("_expired"));
                assertEquals("LOT_REVISED", rows.get(qAcc.id()).get("_invalidReason"));
                assertEquals(false, rows.get(qAcc.id()).get("_actionable"));
            }
            assertEquals(0L, f.query.dashboard(SELLER, "merchant", lot.merchantId(), "7d").get("pendingQuotes"));
        }
    }

    @Test
    void expiredClearanceLotExposesExpiredStateAndExcludesFromPublishedDashboardMetrics() {
        try (var f = new MarketTestWorld()) {
            var photo = f.proof(SELLER, "PRODUCT");
            var lot = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                    f.merchant.id(), "短效清仓批次", "EQUIPMENT", "PIECE",
                    List.of(new ClearanceLot.AssetLine("short-1", "设备", 5, "台")),
                    20000, true,
                    new Disclosure("USED_EQUIPMENT", "微瑕", 2024, "本地仓", List.of(photo.id()),
                            "现场点交", "现状交接", "v1"),
                    Set.of(DeliveryMethod.SHIP), 0, f.time.instant().plusSeconds(7)));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(lot.id(), lot.version(), true, "ok"));
            var qReq = f.quotations.requestQuote(BUYER, f.key(),
                    new QuoteRequestDTO(lot.id(), 1, "before lot expires"));

            var api = MockMvcApiDriver.of(f);

            var beforeListings = queryEnrichedById(f, api, SELLER, "listings", "merchant", lot.merchantId());
            assertEquals("PUBLISHED", beforeListings.get(lot.id()).get("state"));
            assertEquals("PUBLISHED", beforeListings.get(lot.id()).get("_effectiveState"));
            assertEquals(false, beforeListings.get(lot.id()).get("_expired"));
            assertEquals(1L, f.query.dashboard(SELLER, "merchant", lot.merchantId(), "7d").get("publishedListings"));
            assertEquals(1L, f.query.dashboard(REVIEWER, "platform", null, "7d").get("publishedClearanceListings"));
            assertEquals(1L, f.query.dashboard(SELLER, "merchant", lot.merchantId(), "7d").get("pendingQuotes"));

            // Advance past lot expiry
            f.time.add(8);

            var afterListings = queryEnrichedById(f, api, SELLER, "listings", "merchant", lot.merchantId());
            assertEquals("PUBLISHED", afterListings.get(lot.id()).get("state"));
            assertEquals("EXPIRED", afterListings.get(lot.id()).get("_effectiveState"));
            assertEquals(true, afterListings.get(lot.id()).get("_expired"));
            assertEquals(0L, f.query.dashboard(SELLER, "merchant", lot.merchantId(), "7d").get("publishedListings"));
            assertEquals(0L, f.query.dashboard(REVIEWER, "platform", null, "7d").get("publishedClearanceListings"));

            var afterQuotes = queryEnrichedById(f, api, BUYER, "quotes", "buyer", lot.merchantId());
            assertEquals("EXPIRED", afterQuotes.get(qReq.id()).get("_effectiveState"));
            assertEquals(true, afterQuotes.get(qReq.id()).get("_expired"));
            assertEquals("LOT_EXPIRED", afterQuotes.get(qReq.id()).get("_invalidReason"));
            assertEquals(false, afterQuotes.get(qReq.id()).get("_actionable"));
            assertEquals(0L, f.query.dashboard(SELLER, "merchant", lot.merchantId(), "7d").get("pendingQuotes"));
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Map<String, Object>> queryEnrichedById(MarketTestWorld f, MockMvcApiDriver api,
            Actor actor, String view, String scope, String merchantId) {
        String token = f.s.security.token();
        f.db.transact(tx -> {
            f.s.userSessionStore().insert(
                    new Session(f.s.security.hash(token), 0, actor.userId(), f.time.instant().plusSeconds(3600),
                            false));
            return null;
        });
        var query = new LinkedHashMap<String, String>();
        query.put("view", view);
        query.put("enrich", "true");
        query.put("scope", scope);
        if ("merchant".equals(scope)) {
            query.put("merchantId", merchantId);
        }
        var response = api.get("/api/query", query, token);
        assertEquals(200, response.status(), response::bodyText);
        var page = response.dataMap(f.json);
        var byId = new LinkedHashMap<String, Map<String, Object>>();
        for (var item : (List<Object>) page.get("items")) {
            var row = (Map<String, Object>) item;
            byId.put((String) row.get("id"), row);
        }
        return byId;
    }
}
