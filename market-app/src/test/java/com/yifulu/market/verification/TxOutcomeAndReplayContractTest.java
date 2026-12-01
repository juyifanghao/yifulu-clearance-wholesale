package com.yifulu.market.verification;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.cases.Settings;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class TxOutcomeAndReplayContractTest {

    private static ApiRouter routerOf(CoreVerification.Fixture f) {
        return new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs, f.commands);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> postCommand(CoreVerification.Fixture f, ApiRouter router, String token,
            String command, String idempotencyKey, Object payload, int expectedStatus) {
        var headers = new LinkedHashMap<String, String>();
        if (token != null) {
            headers.put("authorization", "Bearer " + token);
        }
        if (idempotencyKey != null) {
            headers.put("idempotency-key", idempotencyKey);
        }
        String rawBody = payload instanceof String s ? s : f.json.encode(payload);
        var res = router.handle(new Request("POST", "/api/commands/" + command, Map.of(), headers, rawBody, "127.0.0.1"));
        assertEquals(expectedStatus, res.status(),
                () -> "POST /api/commands/" + command + " unexpected body: " + new String(res.body(), StandardCharsets.UTF_8));
        return (Map<String, Object>) f.json.parse(new String(res.body(), StandardCharsets.UTF_8));
    }

    @Test
    void tx01_committedOrderReplaySucceedsAfterSceneDisabledAndSellerTypeRestricted() {
        try (var f = new CoreVerification.Fixture()) {
            var buyer = f.identity.register("tx01_buyer", "TxContractPass#1234");
            var lot = f.lot("PIECE", 10);
            var router = routerOf(f);

            var previewEnv = postCommand(f, router, buyer.token(), "checkout.preview", f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(lot.id(), 2, "")),
                            CoreVerification.delivery("SHIP")),
                    200);
            assertEquals("COMMITTED", previewEnv.get("txOutcome"));
            assertEquals(Boolean.FALSE, previewEnv.get("replayed"));
            @SuppressWarnings("unchecked")
            String quoteId = (String) ((Map<String, Object>) previewEnv.get("data")).get("id");

            String placeKey = f.key();
            var placeEnv = postCommand(f, router, buyer.token(), "order.place", placeKey,
                    new ScalarRequests.PlaceOrder(quoteId), 200);
            assertEquals("COMMITTED", placeEnv.get("txOutcome"));
            assertEquals(Boolean.FALSE, placeEnv.get("replayed"));
            @SuppressWarnings("unchecked")
            String orderId = (String) ((Map<String, Object>) placeEnv.get("data")).get("id");

            // Prepare a second valid quote BEFORE admin disables CLEARANCE & restricts sellerType
            var previewEnv2 = postCommand(f, router, buyer.token(), "checkout.preview", f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(lot.id(), 1, "")),
                            CoreVerification.delivery("SHIP")),
                    200);
            @SuppressWarnings("unchecked")
            String quoteId2 = (String) ((Map<String, Object>) previewEnv2.get("data")).get("id");

            // Admin disables CLEARANCE and restricts allowedSellerTypes to SELF_OPERATED only
            var restrictedSettings = new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true,
                    "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY", Duration.ofMinutes(30), Duration.ofMinutes(5),
                    Duration.ofDays(7), Duration.ofHours(72),
                    Set.of(MarketScene.WHOLESALE), Set.of(SellerType.SELF_OPERATED), true);
            var restrictedFixture = new CoreVerification.Fixture(f.db, restrictedSettings);
            var restrictedRouter = routerOf(restrictedFixture);

            // 1. Historical COMMITTED receipt replay MUST SUCCEED even after scene disabled!
            var replayed = postCommand(restrictedFixture, restrictedRouter, buyer.token(), "order.place", placeKey,
                    new ScalarRequests.PlaceOrder(quoteId), 200);
            assertEquals("COMMITTED", replayed.get("txOutcome"));
            assertEquals(Boolean.TRUE, replayed.get("replayed"));
            @SuppressWarnings("unchecked")
            String replayedOrderId = (String) ((Map<String, Object>) replayed.get("data")).get("id");
            assertEquals(orderId, replayedOrderId);
            assertEquals(1, f.count(TradeOrder.class));

            // 2. Brand-new order.place with NO prior receipt MUST be rejected as REJECTED!
            var rejectedNew = postCommand(restrictedFixture, restrictedRouter, buyer.token(), "order.place", f.key(),
                    new ScalarRequests.PlaceOrder(quoteId2), 422);
            assertEquals("SCENE_NOT_ENABLED", rejectedNew.get("code"));
            assertEquals("REJECTED", rejectedNew.get("txOutcome"));
            assertEquals(1, f.count(TradeOrder.class));
        }
    }

    @Test
    void tx02_revokedStaffCannotReplayCommittedReceiptAndSeesUnknownTxOutcome() {
        try (var f = new CoreVerification.Fixture()) {
            var account = f.identity.register("tx02_finance", "TxContractPass#1234");
            f.identity.grant(CoreVerification.ADMIN, f.key(),
                    new ScalarRequests.RoleChange(account.userId(), Set.of("FINANCE")));
            var router = routerOf(f);
            String key = f.key();
            var payload = new ScalarRequests.EvidenceUpload("application/pdf", CoreVerification.PDF, "INVOICE");

            var first = postCommand(f, router, account.token(), "evidence.upload", key, payload, 200);
            assertEquals("COMMITTED", first.get("txOutcome"));

            // Admin revokes FINANCE role
            f.identity.grant(CoreVerification.ADMIN, f.key(),
                    new ScalarRequests.RoleChange(account.userId(), Set.of()));

            // Revoked staff MUST still receive 403 FORBIDDEN with txOutcome=UNKNOWN (zero privilege bypass & zero oracle)
            var denied = postCommand(f, router, account.token(), "evidence.upload", key, payload, 403);
            assertEquals("FORBIDDEN", denied.get("code"));
            assertEquals("UNKNOWN", denied.get("txOutcome"));
            assertFalse(denied.containsKey("data"));
        }
    }

    @Test
    void tx03_dualQuoteFromCartCannotDoubleOrderSameCartQuantity() {
        try (var f = new CoreVerification.Fixture()) {
            var buyer = f.identity.register("tx03_cart_buyer", "TxContractPass#1234");
            var buyerActor = new Actor(buyer.userId());
            var offer = f.offer(1, 1, 20);
            var router = routerOf(f);

            // Seed cart with 3 units
            f.cart.batchCart(buyerActor, f.key(), new ScalarRequests.CartBatchChange(
                    List.of(new ScalarRequests.CartItemMutation(offer.id(), 3, null, true)), null));

            // Simulate dual-tab repreview producing TWO distinct quotes for the exact same 3 cart units
            var q1Env = postCommand(f, router, buyer.token(), "checkout.preview", f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 3, "")),
                            CoreVerification.delivery("SHIP"), null, true),
                    200);
            var q2Env = postCommand(f, router, buyer.token(), "checkout.preview", f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 3, "")),
                            CoreVerification.delivery("SHIP"), null, true),
                    200);
            @SuppressWarnings("unchecked")
            String q1 = (String) ((Map<String, Object>) q1Env.get("data")).get("id");
            @SuppressWarnings("unchecked")
            String q2 = (String) ((Map<String, Object>) q2Env.get("data")).get("id");
            assertNotEquals(q1, q2);

            // Tab 1 succeeds and deducts 3 from cart -> cart now has 0
            var first = postCommand(f, router, buyer.token(), "order.place", f.key(),
                    new ScalarRequests.PlaceOrder(q1), 200);
            assertEquals("COMMITTED", first.get("txOutcome"));

            // Tab 2 tries to submit q2 (fromCart=true) -> MUST be rejected at DB tx level!
            var second = postCommand(f, router, buyer.token(), "order.place", f.key(),
                    new ScalarRequests.PlaceOrder(q2), 409);
            assertEquals("CHECKOUT_CHANGED_REPREVIEW", second.get("code"));
            assertEquals("REJECTED", second.get("txOutcome"));
            assertEquals(1, f.count(TradeOrder.class));
        }
    }

    @Test
    void tx04_envelopeDistinguishesCommittedRejectedAndUnknownAcrossAllFailureStages() {
        try (var f = new CoreVerification.Fixture()) {
            var buyer = f.identity.register("tx04_buyer", "TxContractPass#1234");
            var offer = f.offer(1, 1, 5);
            var router = routerOf(f);

            // Stage-0 failures MUST report txOutcome=UNKNOWN
            var unauth = postCommand(f, router, null, "order.place", f.key(),
                    new ScalarRequests.PlaceOrder("q_missing"), 401);
            assertEquals("UNKNOWN", unauth.get("txOutcome"));

            var badJson = postCommand(f, router, buyer.token(), "order.place", f.key(),
                    "{broken json", 422);
            assertEquals("INVALID_JSON", badJson.get("code"));
            assertEquals("UNKNOWN", badJson.get("txOutcome"));

            var missingKey = postCommand(f, router, buyer.token(), "order.place", null,
                    new ScalarRequests.PlaceOrder("q_missing"), 422);
            assertEquals("UNKNOWN", missingKey.get("txOutcome"));

            var unknownCmd = postCommand(f, router, buyer.token(), "nonexistent.command", f.key(),
                    "{}", 404);
            assertEquals("UNKNOWN", unknownCmd.get("txOutcome"));

            // Create two quotes
            var qCommittedEnv = postCommand(f, router, buyer.token(), "checkout.preview", f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")),
                            CoreVerification.delivery("SHIP")),
                    200);
            var qExpiredEnv = postCommand(f, router, buyer.token(), "checkout.preview", f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")),
                            CoreVerification.delivery("SHIP")),
                    200);
            @SuppressWarnings("unchecked")
            String qCommitted = (String) ((Map<String, Object>) qCommittedEnv.get("data")).get("id");
            @SuppressWarnings("unchecked")
            String qExpired = (String) ((Map<String, Object>) qExpiredEnv.get("data")).get("id");

            String committedKey = f.key();
            var ok1 = postCommand(f, router, buyer.token(), "order.place", committedKey,
                    new ScalarRequests.PlaceOrder(qCommitted), 200);
            assertEquals("COMMITTED", ok1.get("txOutcome"));
            assertEquals(Boolean.FALSE, ok1.get("replayed"));

            // Same key, different payload -> 409 IDEMPOTENCY_CONFLICT -> txOutcome=UNKNOWN!
            var conflict = postCommand(f, router, buyer.token(), "order.place", committedKey,
                    new ScalarRequests.PlaceOrder(qExpired), 409);
            assertEquals("IDEMPOTENCY_CONFLICT", conflict.get("code"));
            assertEquals("UNKNOWN", conflict.get("txOutcome"));

            // Advance clock past 5-minute quote expiry
            f.time.add(600);

            // 1. Committed order replay AFTER quote expiry MUST return COMMITTED + replayed=true
            var replayedAfterExpiry = postCommand(f, router, buyer.token(), "order.place", committedKey,
                    new ScalarRequests.PlaceOrder(qCommitted), 200);
            assertEquals("COMMITTED", replayedAfterExpiry.get("txOutcome"));
            assertEquals(Boolean.TRUE, replayedAfterExpiry.get("replayed"));

            // 2. Never-committed expired quote -> 422 CHECKOUT_QUOTE_EXPIRED -> txOutcome=REJECTED!
            var rejectedExpired = postCommand(f, router, buyer.token(), "order.place", f.key(),
                    new ScalarRequests.PlaceOrder(qExpired), 422);
            assertEquals("CHECKOUT_QUOTE_EXPIRED", rejectedExpired.get("code"));
            assertEquals("REJECTED", rejectedExpired.get("txOutcome"));
        }
    }

    @Test
    void tx05_quotationAndAppointmentReplaySurviveSceneDisableAndMerchantSuspend() {
        try (var f = new CoreVerification.Fixture()) {
            var buyer = f.identity.register("tx05_buyer", "TxContractPass#1234");
            var sellerStaff = f.identity.register("tx05_seller_staff", "TxContractPass#1234");
            f.merchantCases.member(CoreVerification.SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), sellerStaff.userId(),
                            Set.of("CATALOG")));
            var lot = f.lot("PIECE", 10);
            var router = routerOf(f);

            String qReqKey = f.key();
            var qReqPayload = new ScalarRequests.QuoteRequest(lot.id(), 2, "议价测试");
            var q1 = postCommand(f, router, buyer.token(), "quotation.request", qReqKey, qReqPayload, 200);
            assertEquals("COMMITTED", q1.get("txOutcome"));

            String aptKey = f.key();
            var aptPayload = new ScalarRequests.AppointmentCreate(lot.id(), f.time.instant().plus(Duration.ofHours(4)),
                    "约看测试");
            var a1 = postCommand(f, router, buyer.token(), "appointment.request", aptKey, aptPayload, 200);
            @SuppressWarnings("unchecked")
            String aptId = (String) ((Map<String, Object>) a1.get("data")).get("id");

            String replyKey = f.key();
            var replyPayload = new ScalarRequests.AppointmentReply(aptId, "欢迎来看货", true);
            var r1 = postCommand(f, router, sellerStaff.token(), "appointment.reply", replyKey, replyPayload, 200);
            assertEquals("COMMITTED", r1.get("txOutcome"));

            // Suspend merchant AND disable CLEARANCE scene
            f.merchantCases.suspendMerchant(CoreVerification.REVIEWER, f.key(),
                    new ScalarRequests.MerchantStatusReason(f.merchant.id(), "抽检暂停"));
            var modeASettings = new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true,
                    "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY", Duration.ofMinutes(30), Duration.ofMinutes(5),
                    Duration.ofDays(7), Duration.ofHours(72),
                    Set.of(MarketScene.WHOLESALE), Set.of(SellerType.SELF_OPERATED), true);
            var modeAFixture = new CoreVerification.Fixture(f.db, modeASettings);
            var modeARouter = routerOf(modeAFixture);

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
            f.merchantCases.member(CoreVerification.SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), sellerStaff.userId(), Set.of()));
            var rRevoked = postCommand(modeAFixture, modeARouter, sellerStaff.token(), "appointment.reply", replyKey,
                    replyPayload, 403);
            assertEquals("FORBIDDEN", rRevoked.get("code"));
            assertEquals("UNKNOWN", rRevoked.get("txOutcome"));
        }
    }

    @Test
    void tx06_dbLockTimeoutAndCommitOutcomeUnknownEmitUnknownTxOutcome() {
        try (var f = new CoreVerification.Fixture()) {
            var buyer = f.identity.register("tx06_buyer", "TxContractPass#1234");
            var offer = f.offer(1, 1, 10);
            var router = routerOf(f);
            var preview = postCommand(f, router, buyer.token(), "checkout.preview", f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")),
                            CoreVerification.delivery("SHIP")),
                    200);
            @SuppressWarnings("unchecked")
            String quoteId = (String) ((Map<String, Object>) preview.get("data")).get("id");

            var mode = new String[] { "NORMAL" };
            com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork faultDb =
                    new com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork() {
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
                        public <T> T readOnly(java.util.function.Function<com.yifulu.market.domain.shared.ReadRepository, T> work) {
                            return f.db.readOnly(work);
                        }
                        @Override
                        public <T> T readCatalog(java.util.function.Function<com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository, T> work) {
                            return f.db.readCatalog(work);
                        }
                        @Override
                        public boolean healthy() {
                            return true;
                        }
                        @Override
                        public void close() {
                        }
                    };
            var faultFixture = new CoreVerification.Fixture(faultDb, Settings.local());
            var faultRouter = routerOf(faultFixture);

            // 1. MySQL 1205 lock timeout -> 409 DATABASE_RETRYABLE_CONFLICT, txOutcome=UNKNOWN!
            mode[0] = "LOCK_TIMEOUT";
            var lockErr = postCommand(faultFixture, faultRouter, buyer.token(), "order.place", f.key(),
                    new ScalarRequests.PlaceOrder(quoteId), 409);
            assertEquals("DATABASE_RETRYABLE_CONFLICT", lockErr.get("code"));
            assertEquals("UNKNOWN", lockErr.get("txOutcome"));

            // 2. Commit succeeds in DB, then commit ACK lost -> 500 INTERNAL_ERROR, txOutcome=UNKNOWN!
            mode[0] = "COMMIT_LOST";
            String commitLostKey = f.key();
            var commitLostErr = postCommand(faultFixture, faultRouter, buyer.token(), "order.place", commitLostKey,
                    new ScalarRequests.PlaceOrder(quoteId), 500);
            assertEquals("INTERNAL_ERROR", commitLostErr.get("code"));
            assertEquals("UNKNOWN", commitLostErr.get("txOutcome"));
            assertEquals(1, f.count(TradeOrder.class));

            // 3. Recovery replay on healthy router with exact same key returns COMMITTED + replayed=true!
            mode[0] = "NORMAL";
            var recovered = postCommand(f, router, buyer.token(), "order.place", commitLostKey,
                    new ScalarRequests.PlaceOrder(quoteId), 200);
            assertEquals("COMMITTED", recovered.get("txOutcome"));
            assertEquals(Boolean.TRUE, recovered.get("replayed"));
            assertEquals(1, f.count(TradeOrder.class));
        }
    }
}
