package com.yifulu.market.verification;

import com.yifulu.market.api.dto.cart.CartBatchChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartItemMutationRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantStatusReasonRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentReplyRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.time.Duration;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class TxOutcomeAndReplayContractTest {

    private static MockMvcApiDriver driverOf(MarketTestWorld f) {
        return MockMvcApiDriver.of(f);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> postCommand(MarketTestWorld f, MockMvcApiDriver api, String token,
            String command, String idempotencyKey, Object payload, int expectedStatus) {
        var headers = new LinkedHashMap<String, String>();
        if (token != null) {
            headers.put("authorization", "Bearer " + token);
        }
        if (idempotencyKey != null) {
            headers.put("idempotency-key", idempotencyKey);
        }
        String rawBody = payload instanceof String s ? s : f.json.encode(payload);
        var res = api.send("POST", "/api/commands/" + command, Map.of(), headers, rawBody, "127.0.0.1");
        assertEquals(expectedStatus, res.status(),
                () -> "POST /api/commands/" + command + " unexpected body: " + res.bodyText());
        return (Map<String, Object>) f.json.parse(res.bodyText());
    }

    @Test
    void tx01_committedOrderReplaySucceedsAfterSceneDisabledAndSellerTypeRestricted() {
        try (var f = new MarketTestWorld()) {
            var buyer = f.identity.register("tx01_buyer", "TxContractPass#1234");
            var lot = f.lot("PIECE", 10);
            var router = driverOf(f);

            var preview1 = new Commands.Preview(List.of(new Commands.Selection(lot.id(), 2, "")),
                    MarketTestWorld.delivery("SHIP"));
            var previewEnv = postCommand(f, router, buyer.token(), "checkout.preview", f.key(), preview1, 200);
            assertEquals("COMMITTED", previewEnv.get("txOutcome"));
            assertEquals(Boolean.FALSE, previewEnv.get("replayed"));
            @SuppressWarnings("unchecked")
            long total1 = ((Number) ((Map<String, Object>) previewEnv.get("data")).get("totalCents")).longValue();
            var place1 = new Commands.PlaceOrder(preview1.selections(), preview1.delivery(),
                    preview1.pickupPointId(), preview1.fromCart(), total1, null, null, true);

            String placeKey = f.key();
            var placeEnv = postCommand(f, router, buyer.token(), "order.place", placeKey, place1, 200);
            assertEquals("COMMITTED", placeEnv.get("txOutcome"));
            assertEquals(Boolean.FALSE, placeEnv.get("replayed"));
            @SuppressWarnings("unchecked")
            String orderId = (String) ((Map<String, Object>) placeEnv.get("data")).get("id");

            // Prepare a second valid preview BEFORE admin disables CLEARANCE & restricts sellerType
            var preview2 = new Commands.Preview(List.of(new Commands.Selection(lot.id(), 1, "")),
                    MarketTestWorld.delivery("SHIP"));
            var previewEnv2 = postCommand(f, router, buyer.token(), "checkout.preview", f.key(), preview2, 200);
            @SuppressWarnings("unchecked")
            long total2 = ((Number) ((Map<String, Object>) previewEnv2.get("data")).get("totalCents")).longValue();
            var place2 = new Commands.PlaceOrder(preview2.selections(), preview2.delivery(),
                    preview2.pickupPointId(), preview2.fromCart(), total2, null, null, true);

            // Admin disables CLEARANCE and restricts allowedSellerTypes to SELF_OPERATED only
            var restrictedSettings = new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true,
                    "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY", Duration.ofMinutes(30), Duration.ofMinutes(5),
                    Duration.ofDays(7), Duration.ofHours(72),
                    Set.of(MarketScene.WHOLESALE), Set.of(SellerType.SELF_OPERATED), true);
            var restrictedFixture = new MarketTestWorld(f.db, restrictedSettings);
            var restrictedRouter = driverOf(restrictedFixture);

            // 1. Historical COMMITTED receipt replay MUST SUCCEED even after scene disabled!
            var replayed = postCommand(restrictedFixture, restrictedRouter, buyer.token(), "order.place", placeKey,
                    place1, 200);
            assertEquals("COMMITTED", replayed.get("txOutcome"));
            assertEquals(Boolean.TRUE, replayed.get("replayed"));
            @SuppressWarnings("unchecked")
            String replayedOrderId = (String) ((Map<String, Object>) replayed.get("data")).get("id");
            assertEquals(orderId, replayedOrderId);
            assertEquals(1, f.count(TradeOrder.class));

            // 2. Brand-new order.place with NO prior receipt MUST be rejected as REJECTED!
            var rejectedNew = postCommand(restrictedFixture, restrictedRouter, buyer.token(), "order.place", f.key(),
                    place2, 422);
            assertEquals("SCENE_NOT_ENABLED", rejectedNew.get("code"));
            assertEquals("REJECTED", rejectedNew.get("txOutcome"));
            assertEquals(1, f.count(TradeOrder.class));
        }
    }

    @Test
    void tx02_revokedStaffCannotReplayCommittedReceiptAndSeesUnknownTxOutcome() {
        try (var f = new MarketTestWorld()) {
            var account = f.identity.register("tx02_finance", "TxContractPass#1234");
            f.identity.grant(MarketTestWorld.ADMIN, f.key(),
                    new RoleChangeRequestDTO(account.userId(), Set.of("FINANCE")));
            var router = driverOf(f);
            String key = f.key();
            var payload = new EvidenceUploadRequestDTO("application/pdf", MarketTestWorld.PDF, "INVOICE");

            var first = postCommand(f, router, account.token(), "evidence.upload", key, payload, 200);
            assertEquals("COMMITTED", first.get("txOutcome"));

            // Admin revokes FINANCE role
            f.identity.grant(MarketTestWorld.ADMIN, f.key(),
                    new RoleChangeRequestDTO(account.userId(), Set.of()));

            // Revoked staff MUST still receive 403 FORBIDDEN with txOutcome=UNKNOWN (zero privilege bypass & zero oracle)
            var denied = postCommand(f, router, account.token(), "evidence.upload", key, payload, 403);
            assertEquals("FORBIDDEN", denied.get("code"));
            assertEquals("UNKNOWN", denied.get("txOutcome"));
            assertFalse(denied.containsKey("data"));
        }
    }

    @Test
    void tx03_dualQuoteFromCartCannotDoubleOrderSameCartQuantity() {
        try (var f = new MarketTestWorld()) {
            var buyer = f.identity.register("tx03_cart_buyer", "TxContractPass#1234");
            var buyerActor = new Actor(buyer.userId());
            var offer = f.offer(1, 1, 20);
            var router = driverOf(f);

            // Seed cart with 3 units
            f.cart.batchCart(buyerActor, f.key(), new CartBatchChangeRequestDTO(
                    List.of(new CartItemMutationRequestDTO(offer.id(), 3, null, true)), null));

            // Simulate dual-tab repreview producing deterministic stateless previews for the exact same 3 cart units
            var cartPreview = new Commands.Preview(List.of(new Commands.Selection(offer.id(), 3, "")),
                    MarketTestWorld.delivery("SHIP"), null, true);
            var q1Env = postCommand(f, router, buyer.token(), "checkout.preview", f.key(), cartPreview, 200);
            var q2Env = postCommand(f, router, buyer.token(), "checkout.preview", f.key(), cartPreview, 200);
            @SuppressWarnings("unchecked")
            Map<String, Object> q1Data = (Map<String, Object>) q1Env.get("data");
            @SuppressWarnings("unchecked")
            Map<String, Object> q2Data = (Map<String, Object>) q2Env.get("data");
            assertEquals(q1Data.get("id"), q2Data.get("id"));
            var placeFromCart = new Commands.PlaceOrder(cartPreview.selections(), cartPreview.delivery(),
                    cartPreview.pickupPointId(), cartPreview.fromCart(),
                    ((Number) q1Data.get("totalCents")).longValue());

            // Tab 1 succeeds and deducts 3 from cart -> cart now has 0
            var first = postCommand(f, router, buyer.token(), "order.place", f.key(), placeFromCart, 200);
            assertEquals("COMMITTED", first.get("txOutcome"));

            // Tab 2 tries to submit again with a new key (fromCart=true) -> MUST be rejected at DB tx level!
            var second = postCommand(f, router, buyer.token(), "order.place", f.key(), placeFromCart, 409);
            assertEquals("CART_CHANGED_REPREVIEW", second.get("code"));
            assertEquals("REJECTED", second.get("txOutcome"));
            assertEquals(1, f.count(TradeOrder.class));
        }
    }

    @Test
    void tx04_envelopeDistinguishesCommittedRejectedAndUnknownAcrossAllFailureStages() {
        try (var f = new MarketTestWorld()) {
            var buyer = f.identity.register("tx04_buyer", "TxContractPass#1234");
            var offer = f.offer(1, 1, 5);
            var router = driverOf(f);
            var probePlace = new Commands.PlaceOrder(List.of(new Commands.Selection(offer.id(), 2, "")),
                    MarketTestWorld.delivery("SHIP"), 2300L);

            // Pre-transaction auth / bad JSON / missing-key rejections occur before any DB transaction -> REJECTED;
            // 404 unknown command MUST remain txOutcome=UNKNOWN.
            var unauth = postCommand(f, router, null, "order.place", f.key(), probePlace, 401);
            assertEquals("REJECTED", unauth.get("txOutcome"));

            var badJson = postCommand(f, router, buyer.token(), "order.place", f.key(),
                    "{broken json", 422);
            assertEquals("INVALID_JSON", badJson.get("code"));
            assertEquals("REJECTED", badJson.get("txOutcome"));

            var missingKey = postCommand(f, router, buyer.token(), "order.place", null, probePlace, 422);
            assertEquals("REJECTED", missingKey.get("txOutcome"));

            var unknownCmd = postCommand(f, router, buyer.token(), "nonexistent.command", f.key(),
                    "{}", 404);
            assertEquals("UNKNOWN", unknownCmd.get("txOutcome"));

            // Preview two distinct payloads
            var preview1 = new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")),
                    MarketTestWorld.delivery("SHIP"));
            var preview2 = new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")),
                    MarketTestWorld.delivery("SHIP"));
            var qCommittedEnv = postCommand(f, router, buyer.token(), "checkout.preview", f.key(), preview1, 200);
            var qOtherEnv = postCommand(f, router, buyer.token(), "checkout.preview", f.key(), preview2, 200);
            @SuppressWarnings("unchecked")
            long total1 = ((Number) ((Map<String, Object>) qCommittedEnv.get("data")).get("totalCents")).longValue();
            @SuppressWarnings("unchecked")
            long total2 = ((Number) ((Map<String, Object>) qOtherEnv.get("data")).get("totalCents")).longValue();
            var place1 = new Commands.PlaceOrder(preview1.selections(), preview1.delivery(),
                    preview1.pickupPointId(), preview1.fromCart(), total1);
            var place2 = new Commands.PlaceOrder(preview2.selections(), preview2.delivery(),
                    preview2.pickupPointId(), preview2.fromCart(), total2);

            String committedKey = f.key();
            var ok1 = postCommand(f, router, buyer.token(), "order.place", committedKey, place1, 200);
            assertEquals("COMMITTED", ok1.get("txOutcome"));
            assertEquals(Boolean.FALSE, ok1.get("replayed"));

            // Same key, different payload -> 409 IDEMPOTENCY_CONFLICT -> txOutcome=UNKNOWN!
            var conflict = postCommand(f, router, buyer.token(), "order.place", committedKey, place2, 409);
            assertEquals("IDEMPOTENCY_CONFLICT", conflict.get("code"));
            assertEquals("UNKNOWN", conflict.get("txOutcome"));

            // Advance clock past 5 minutes
            f.time.add(600);

            // 1. Committed order replay AFTER 5 minutes MUST return COMMITTED + replayed=true
            var replayedAfterExpiry = postCommand(f, router, buyer.token(), "order.place", committedKey, place1, 200);
            assertEquals("COMMITTED", replayedAfterExpiry.get("txOutcome"));
            assertEquals(Boolean.TRUE, replayedAfterExpiry.get("replayed"));

            // 2. Never-committed order with stale expectedTotalCents -> 409 PRICE_CHANGED -> txOutcome=REJECTED!
            var stalePricePlace = new Commands.PlaceOrder(preview2.selections(), preview2.delivery(),
                    preview2.pickupPointId(), preview2.fromCart(), total2 + 100L);
            var rejectedPrice = postCommand(f, router, buyer.token(), "order.place", f.key(), stalePricePlace, 409);
            assertEquals("PRICE_CHANGED", rejectedPrice.get("code"));
            assertEquals("REJECTED", rejectedPrice.get("txOutcome"));
        }
    }

    @Test
    void tx05_quotationAndAppointmentReplaySurviveSceneDisableAndMerchantSuspend() {
        try (var f = new MarketTestWorld()) {
            var buyer = f.identity.register("tx05_buyer", "TxContractPass#1234");
            var sellerStaff = f.identity.register("tx05_seller_staff", "TxContractPass#1234");
            f.merchantCases.member(MarketTestWorld.SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), sellerStaff.userId(),
                            Set.of("CATALOG")));
            var lot = f.lot("PIECE", 10);
            var router = driverOf(f);

            String qReqKey = f.key();
            var qReqPayload = new QuoteRequestDTO(lot.id(), 2, "议价测试");
            var q1 = postCommand(f, router, buyer.token(), "quotation.request", qReqKey, qReqPayload, 200);
            assertEquals("COMMITTED", q1.get("txOutcome"));

            String aptKey = f.key();
            var aptPayload = new AppointmentCreateRequestDTO(lot.id(), f.time.instant().plus(Duration.ofHours(4)),
                    "约看测试");
            var a1 = postCommand(f, router, buyer.token(), "appointment.request", aptKey, aptPayload, 200);
            @SuppressWarnings("unchecked")
            String aptId = (String) ((Map<String, Object>) a1.get("data")).get("id");

            String replyKey = f.key();
            var replyPayload = new AppointmentReplyRequestDTO(aptId, "欢迎来看货", true);
            var r1 = postCommand(f, router, sellerStaff.token(), "appointment.reply", replyKey, replyPayload, 200);
            assertEquals("COMMITTED", r1.get("txOutcome"));

            // Suspend merchant AND disable CLEARANCE scene
            f.merchantCases.suspendMerchant(MarketTestWorld.REVIEWER, f.key(),
                    new MerchantStatusReasonRequestDTO(f.merchant.id(), "抽检暂停"));
            var modeASettings = new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true,
                    "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY", Duration.ofMinutes(30), Duration.ofMinutes(5),
                    Duration.ofDays(7), Duration.ofHours(72),
                    Set.of(MarketScene.WHOLESALE), Set.of(SellerType.SELF_OPERATED), true);
            var modeAFixture = new MarketTestWorld(f.db, modeASettings);
            var modeARouter = driverOf(modeAFixture);

            // All 3 committed receipts MUST replay cleanly as COMMITTED + replayed=true!
            var qReplay = postCommand(modeAFixture, modeARouter, buyer.token(), "quotation.request", qReqKey,
                    qReqPayload, 200);
            assertEquals("COMMITTED", qReplay.get("txOutcome"));
            assertEquals(Boolean.TRUE, qReplay.get("replayed"));

            var aReplay = postCommand(modeAFixture, modeARouter, buyer.token(), "appointment.request", aptKey,
                    aptPayload, 200);
            assertEquals("COMMITTED", aReplay.get("txOutcome"));
            assertEquals(Boolean.TRUE, aReplay.get("replayed"));

            var rReplay = postCommand(modeAFixture, modeARouter, sellerStaff.token(), "appointment.reply", replyKey,
                    replyPayload, 200);
            assertEquals("COMMITTED", rReplay.get("txOutcome"));
            assertEquals(Boolean.TRUE, rReplay.get("replayed"));

            // Revoke merchant staff -> replay MUST immediately return 403 FORBIDDEN + txOutcome=UNKNOWN!
            f.merchantCases.member(MarketTestWorld.SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), sellerStaff.userId(), Set.of()));
            var rRevoked = postCommand(modeAFixture, modeARouter, sellerStaff.token(), "appointment.reply", replyKey,
                    replyPayload, 403);
            assertEquals("FORBIDDEN", rRevoked.get("code"));
            assertEquals("UNKNOWN", rRevoked.get("txOutcome"));
        }
    }

    @Test
    void tx06_dbLockTimeoutAndCommitOutcomeUnknownEmitUnknownTxOutcome() {
        try (var f = new MarketTestWorld()) {
            var buyer = f.identity.register("tx06_buyer", "TxContractPass#1234");
            var offer = f.offer(1, 1, 10);
            var router = driverOf(f);
            var previewReq = new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")),
                    MarketTestWorld.delivery("SHIP"));
            var preview = postCommand(f, router, buyer.token(), "checkout.preview", f.key(), previewReq, 200);
            @SuppressWarnings("unchecked")
            long expectedTotal = ((Number) ((Map<String, Object>) preview.get("data")).get("totalCents")).longValue();
            var placeReq = new Commands.PlaceOrder(previewReq.selections(), previewReq.delivery(),
                    previewReq.pickupPointId(), previewReq.fromCart(), expectedTotal);

            var mode = new String[]{"NORMAL"};
            com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork faultDb = new com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork.DelegatingUnitOfWork(
                    f.db) {
                @Override
                public <T> T transact(java.util.function.Function<com.yifulu.market.domain.shared.Repository, T> work) {
                    if ("LOCK_TIMEOUT".equals(mode[0])) {
                        throw new com.yifulu.market.types.DatabaseRetryableConflict(
                                new java.sql.SQLException("Lock wait timeout exceeded", "41000", 1205));
                    }
                    if ("COMMIT_LOST".equals(mode[0])) {
                        // Simulate REAL commit succeeded in DB, then commit ACK lost!
                        f.db.transact(work);
                        throw new IllegalStateException("Database commit outcome unknown");
                    }
                    return f.db.transact(work);
                }
                @Override
                public boolean healthy() {
                    return true;
                }
                @Override
                public void close() {
                }
            };
            var faultFixture = new MarketTestWorld(faultDb, Settings.local());
            var faultRouter = driverOf(faultFixture);

            // 1. MySQL 1205 lock timeout -> 409 DATABASE_RETRYABLE_CONFLICT, txOutcome=UNKNOWN!
            mode[0] = "LOCK_TIMEOUT";
            var lockErr = postCommand(faultFixture, faultRouter, buyer.token(), "order.place", f.key(),
                    placeReq, 409);
            assertEquals("DATABASE_RETRYABLE_CONFLICT", lockErr.get("code"));
            assertEquals("UNKNOWN", lockErr.get("txOutcome"));

            // 2. Commit succeeds in DB, then commit ACK lost -> 500 INTERNAL_ERROR, txOutcome=UNKNOWN!
            mode[0] = "COMMIT_LOST";
            String commitLostKey = f.key();
            var commitLostErr = postCommand(faultFixture, faultRouter, buyer.token(), "order.place", commitLostKey,
                    placeReq, 500);
            assertEquals("INTERNAL_ERROR", commitLostErr.get("code"));
            assertEquals("UNKNOWN", commitLostErr.get("txOutcome"));
            assertEquals(1, f.count(TradeOrder.class));

            // 3. Recovery replay on healthy router with exact same key returns COMMITTED + replayed=true!
            mode[0] = "NORMAL";
            var recovered = postCommand(f, router, buyer.token(), "order.place", commitLostKey,
                    placeReq, 200);
            assertEquals("COMMITTED", recovered.get("txOutcome"));
            assertEquals(Boolean.TRUE, recovered.get("replayed"));
            assertEquals(1, f.count(TradeOrder.class));
        }
    }
}
