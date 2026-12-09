package com.yifulu.market.verification;

import com.yifulu.market.api.Transport.*;
import com.yifulu.market.api.dto.DedicatedRequests;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.*;
import com.yifulu.market.domain.operations.model.aggregate.*;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.trigger.ApiRouter;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import org.junit.jupiter.api.*;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * PR-TX-02 只读命令回执查询契约测试（GET /api/command-receipts）。
 * 验证只读恢复、跨账号/跨商户隔离、撤权零存在性预言机与结算单状态证明。
 */
class CommandReceiptQueryContractTest {
    private static final String PASSWORD = "ReceiptPass#1234";
    private MarketTestWorld f;
    private ApiRouter router;

    @BeforeEach
    void setUp() {
        f = new MarketTestWorld();
        router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs, f.commands);
    }

    @AfterEach
    void tearDown() {
        if (f != null) {
            f.close();
        }
    }

    private record User(Actor actor, String token) {}

    private User register(String login) {
        var r = f.identity.register(login, PASSWORD);
        return new User(new Actor(r.userId()), r.token());
    }

    private User login(String login) {
        var r = f.identity.login(login, PASSWORD);
        return new User(new Actor(r.userId()), r.token());
    }

    private Map<?, ?> json(Response r) {
        return (Map<?, ?>) f.json.parse(new String(r.body(), StandardCharsets.UTF_8));
    }

    private Response postCommand(String command, String key, User user, Object body) {
        var headers = new LinkedHashMap<String, String>();
        if (user != null) {
            headers.put("authorization", "Bearer " + user.token());
        }
        if (key != null) {
            headers.put("idempotency-key", key);
        }
        return router.handle(new Request("POST", "/api/commands/" + command, Map.of(), headers,
                f.json.encode(body), "local"));
    }

    private Response queryReceipt(User user, String command, String key, String quoteId) {
        var params = new LinkedHashMap<String, String>();
        if (command != null) {
            params.put("command", command);
        }
        if (key != null) {
            params.put("key", key);
        }
        if (quoteId != null) {
            params.put("quoteId", quoteId);
        }
        var headers = user == null
                ? Map.<String, String>of()
                : Map.of("authorization", "Bearer " + user.token());
        return router.handle(new Request("GET", "/api/command-receipts", params, headers, "", "local"));
    }

    private String openShop(User owner) {
        var merchant = f.merchantCases.apply(owner.actor(), f.key(), new ScalarRequests.MerchantApply(
                "Receipt Other Shop", f.proof(owner.actor(), "QUALIFICATION").id(), Set.of("GENERAL")));
        f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                new Commands.MerchantReview(merchant.id(), true, "ok", "other-payee"));
        return merchant.id();
    }

    @Test
    void receipt01_committedOrderRecoveredReadOnlyAfterReloginSceneDisableAndQuoteExpiry() {
        var buyer = register("rcpt_buyer_01");
        var offer = f.offer(1, 1, 10);
        var quote = f.checkout.preview(buyer.actor(), f.key(),
                new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")), delivery("SHIP")));

        String placeKey = "k-rcpt-place-01";
        var placedResp = postCommand("order.place", placeKey, buyer, new ScalarRequests.PlaceOrder(quote.id()));
        assertEquals(200, placedResp.status());
        String orderId = String.valueOf(((Map<?, ?>) json(placedResp).get("data")).get("id"));

        int auditsBefore = f.db
                .readOnly(tx -> tx.query(AuditEntry.class, new Repository.Query(null, null, null, null, 500))).size();
        int ordersBefore = f.db
                .readOnly(tx -> tx.query(TradeOrder.class, new Repository.Query(null, null, null, null, 100))).size();

        // Logout old session, re-login with fresh token, expire quote, and disable WHOLESALE scene
        var logoutResp = router.handle(new Request("POST", "/api/auth/logout", Map.of(),
                Map.of("authorization", "Bearer " + buyer.token()), "", "local"));
        assertEquals(200, logoutResp.status());
        assertEquals(401, queryReceipt(buyer, "order.place", placeKey, quote.id()).status());

        var relogged = login("rcpt_buyer_01");
        f.time.add(2_000);
        var disabledSceneSettings = new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true,
                "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY", Duration.ofMinutes(30), Duration.ofMinutes(5),
                Duration.ofDays(7), Duration.ofHours(72),
                Set.of(MarketScene.CLEARANCE), Set.of(SellerType.SELF_OPERATED), true);
        var disabledFixture = new MarketTestWorld(f.db, disabledSceneSettings);
        var disabledRouter = new ApiRouter(disabledFixture.s, disabledFixture.identity, disabledFixture.fulfill,
                disabledFixture.suppliers, disabledFixture.evidenceCases, disabledFixture.query,
                disabledFixture.jobs, disabledFixture.commands);

        var receiptResp = disabledRouter.handle(new Request("GET", "/api/command-receipts",
                Map.of("command", "order.place", "key", placeKey, "quoteId", quote.id()),
                Map.of("authorization", "Bearer " + relogged.token()), "", "local"));
        assertEquals(200, receiptResp.status(), () -> new String(receiptResp.body(), StandardCharsets.UTF_8));
        var env = json(receiptResp);
        assertEquals(Set.of("requestId", "data"), env.keySet());
        var data = (Map<?, ?>) env.get("data");
        assertEquals("COMMITTED", data.get("status"));
        assertEquals("order.place", data.get("command"));
        assertEquals(placeKey, data.get("idempotencyKey"));
        assertEquals(orderId, data.get("resultId"));
        assertEquals("TradeOrder", data.get("resultType"));
        assertEquals("PENDING_PAYMENT", data.get("resultState"));
        assertNotNull(data.get("committedAt"));
        assertNotNull(data.get("serverNow"));

        // Strictly read-only: zero new orders, zero new audit entries
        int auditsAfter = f.db
                .readOnly(tx -> tx.query(AuditEntry.class, new Repository.Query(null, null, null, null, 500))).size();
        int ordersAfter = f.db
                .readOnly(tx -> tx.query(TradeOrder.class, new Repository.Query(null, null, null, null, 100))).size();
        assertEquals(auditsBefore, auditsAfter);
        assertEquals(ordersBefore, ordersAfter);

        // Authorized detail fetch works immediately with resultId
        var orderDetail = disabledRouter.handle(new Request("GET", "/api/resources/orders/" + orderId,
                Map.of(), Map.of("authorization", "Bearer " + relogged.token()), "", "local"));
        assertEquals(200, orderDetail.status());
        assertEquals(orderId, ((Map<?, ?>) json(orderDetail).get("data")).get("id"));
    }

    @Test
    void receipt02_crossAccountAndCrossMerchantCannotSeeForeignReceipt() {
        var buyerA = register("rcpt_buyer_a");
        var buyerB = register("rcpt_buyer_b");
        var offer = f.offer(1, 1, 10);
        var quote = f.checkout.preview(buyerA.actor(), f.key(),
                new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")), delivery("SHIP")));

        String placeKey = "k-cross-buyer";
        var placedResp = postCommand("order.place", placeKey, buyerA, new ScalarRequests.PlaceOrder(quote.id()));
        assertEquals(200, placedResp.status());
        String orderId = String.valueOf(((Map<?, ?>) json(placedResp).get("data")).get("id"));
        var order = f.db.readOnly(tx -> tx.get(TradeOrder.class, orderId));
        f.paid(order);

        // Buyer B cannot see Buyer A's receipt OR Buyer A's quote status
        var foreignBuyerResp = queryReceipt(buyerB, "order.place", placeKey, quote.id());
        assertEquals(200, foreignBuyerResp.status());
        var foreignBuyerData = (Map<?, ?>) json(foreignBuyerResp).get("data");
        assertEquals("NOT_FOUND", foreignBuyerData.get("status"));
        assertNull(foreignBuyerData.get("resultId"));
        assertEquals("UNKNOWN", foreignBuyerData.get("quoteStatus"));

        // Merchant A staff creates shipment
        var staffA = register("rcpt_staff_a");
        f.merchantCases.member(SELLER, f.key(),
                new ScalarRequests.MemberChange(f.merchant.id(), staffA.actor().userId(), Set.of("FULFILLMENT")));
        String shipKey = "k-ship-merchant-a";
        var shipResp = postCommand("shipment.create", shipKey, staffA, new ScalarRequests.Ship(
                order.id(), Map.of(order.lines().get(0).lineId(), 1), "SF", "SF1234567890", "", null, "SF"));
        assertEquals(200, shipResp.status());

        // Foreign merchant B owner has merchant.order.ship in Shop B only -> cannot see staffA's receipt
        var otherMerchantOwner = register("rcpt_other_merchant");
        openShop(otherMerchantOwner);
        var foreignMerchantResp = queryReceipt(otherMerchantOwner, "shipment.create", shipKey, null);
        assertEquals(200, foreignMerchantResp.status());
        assertEquals("NOT_FOUND", ((Map<?, ?>) json(foreignMerchantResp).get("data")).get("status"));

        // Ordinary buyer without any merchant.order.ship permission -> 403 FORBIDDEN (no existence oracle)
        var unprivilegedResp = queryReceipt(buyerB, "shipment.create", shipKey, null);
        assertEquals(403, unprivilegedResp.status());
        assertEquals("FORBIDDEN", json(unprivilegedResp).get("code"));
    }

    @Test
    void receipt03_revokedFinanceAndMerchantStaffDeniedWithZeroExistenceOracle() {
        var buyer = register("rcpt_buyer_03");
        var offer = f.offer(1, 1, 10);
        var quote = f.checkout.preview(buyer.actor(), f.key(),
                new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")), delivery("SHIP")));
        var order = f.checkout.place(buyer.actor(), f.key(), new ScalarRequests.PlaceOrder(quote.id()));
        var payment = f.pay.create(buyer.actor(), f.key(),
                new ScalarRequests.PaymentCreate(order.id(), "TEST"));

        // Grant FINANCE to a dedicated operator
        var finStaff = register("rcpt_fin_staff");
        f.identity.grant(ADMIN, f.key(),
                new ScalarRequests.RoleChange(finStaff.actor().userId(), Set.of("FINANCE")));

        String confirmKey = "k-fin-confirm-03";
        var confirmResp = postCommand("payment.testConfirm", confirmKey, finStaff,
                new ScalarRequests.TestPayment(payment.id(), payment.amountCents(), payment.payeeRef(), "TP-03"));
        assertEquals(200, confirmResp.status());

        // Before revocation: committed key -> COMMITTED; missing key -> NOT_FOUND
        var beforeExisting = queryReceipt(finStaff, "payment.testConfirm", confirmKey, null);
        assertEquals(200, beforeExisting.status());
        assertEquals("COMMITTED", ((Map<?, ?>) json(beforeExisting).get("data")).get("status"));
        assertEquals(payment.id(), ((Map<?, ?>) json(beforeExisting).get("data")).get("resultId"));

        var beforeMissing = queryReceipt(finStaff, "payment.testConfirm", "k-never-existed", null);
        assertEquals(200, beforeMissing.status());
        assertEquals("NOT_FOUND", ((Map<?, ?>) json(beforeMissing).get("data")).get("status"));

        // Revoke FINANCE role -> BOTH existing and missing keys return 403 FORBIDDEN (zero existence oracle)
        f.identity.grant(ADMIN, f.key(),
                new ScalarRequests.RoleChange(finStaff.actor().userId(), Set.of()));
        var afterExisting = queryReceipt(finStaff, "payment.testConfirm", confirmKey, null);
        var afterMissing = queryReceipt(finStaff, "payment.testConfirm", "k-never-existed", null);
        assertEquals(403, afterExisting.status());
        assertEquals("FORBIDDEN", json(afterExisting).get("code"));
        assertEquals(403, afterMissing.status());
        assertEquals("FORBIDDEN", json(afterMissing).get("code"));

        // Merchant staff who holds FULFILLMENT in Shop A AND Shop B commits shipment in Shop A,
        // then loses Shop A membership while retaining Shop B membership -> target-merchant check denies 403!
        var dualStaff = register("rcpt_dual_staff");
        var shopBOwner = register("rcpt_shop_b_owner");
        String shopB = openShop(shopBOwner);
        f.merchantCases.member(SELLER, f.key(),
                new ScalarRequests.MemberChange(f.merchant.id(), dualStaff.actor().userId(), Set.of("FULFILLMENT")));
        f.merchantCases.member(shopBOwner.actor(), f.key(),
                new ScalarRequests.MemberChange(shopB, dualStaff.actor().userId(), Set.of("FULFILLMENT")));

        String shipKey = "k-dual-staff-ship";
        var shipResp = postCommand("shipment.create", shipKey, dualStaff, new ScalarRequests.Ship(
                order.id(), Map.of(order.lines().get(0).lineId(), 1), "SF", "SF987654321", "", null, "SF"));
        assertEquals(200, shipResp.status());
        assertEquals("COMMITTED",
                ((Map<?, ?>) json(queryReceipt(dualStaff, "shipment.create", shipKey, null)).get("data"))
                        .get("status"));

        // Revoke Shop A membership only (still active staff in Shop B)
        f.merchantCases.member(SELLER, f.key(),
                new ScalarRequests.MemberChange(f.merchant.id(), dualStaff.actor().userId(), Set.of()));
        var revokedTargetMerchant = queryReceipt(dualStaff, "shipment.create", shipKey, null);
        assertEquals(403, revokedTargetMerchant.status());
        assertEquals("FORBIDDEN", json(revokedTargetMerchant).get("code"));

        // Disabled account returns 403 ACCOUNT_DISABLED
        f.identity.changeStatus(ADMIN, f.key(),
                new ScalarRequests.UserStatusChange(buyer.actor().userId(), false, "disabled"));
        var disabledResp = queryReceipt(buyer, "order.place", "k-any", null);
        assertEquals(403, disabledResp.status());
        assertEquals("ACCOUNT_DISABLED", json(disabledResp).get("code"));
    }

    @Test
    void receipt04_notFoundReportsQuoteStatusActiveVsExpiredUnclaimedVsClaimed() {
        var buyer = register("rcpt_buyer_04");
        var offer = f.offer(1, 1, 10);
        var activeQuote = f.checkout.preview(buyer.actor(), f.key(),
                new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")), delivery("SHIP")));

        // Before expiry and unclaimed -> ACTIVE
        var activeResp = queryReceipt(buyer, "order.place", "k-never-committed", activeQuote.id());
        assertEquals(200, activeResp.status());
        var activeData = (Map<?, ?>) json(activeResp).get("data");
        assertEquals("NOT_FOUND", activeData.get("status"));
        assertEquals("ACTIVE", activeData.get("quoteStatus"));
        assertNull(activeData.get("resultId"));
        assertNull(activeData.get("committedAt"));

        // Advance time past quote expiry -> EXPIRED_UNCLAIMED
        f.time.add(2_000);
        var expiredResp = queryReceipt(buyer, "order.place", "k-never-committed", activeQuote.id());
        assertEquals(200, expiredResp.status());
        var expiredData = (Map<?, ?>) json(expiredResp).get("data");
        assertEquals("NOT_FOUND", expiredData.get("status"));
        assertEquals("EXPIRED_UNCLAIMED", expiredData.get("quoteStatus"));

        // Claimed by a different key -> CLAIMED
        var claimedQuote = f.checkout.preview(buyer.actor(), f.key(),
                new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")), delivery("SHIP")));
        f.checkout.place(buyer.actor(), "k-real-key", new ScalarRequests.PlaceOrder(claimedQuote.id()));
        var claimedResp = queryReceipt(buyer, "order.place", "k-different-key", claimedQuote.id());
        assertEquals(200, claimedResp.status());
        var claimedData = (Map<?, ?>) json(claimedResp).get("data");
        assertEquals("NOT_FOUND", claimedData.get("status"));
        assertEquals("CLAIMED", claimedData.get("quoteStatus"));

        // Validation errors: unknown command / blank key -> 422
        assertEquals(422, queryReceipt(buyer, "phantom.command", "k-1", null).status());
        assertEquals(422, queryReceipt(buyer, "order.place", "", null).status());
        assertEquals(401, queryReceipt(null, "order.place", "k-1", null).status());
    }

    @Test
    void receipt05_evidenceUploadPurposePermissionRecheckedOnReceiptQuery() {
        var finUser = register("rcpt_ev_fin");
        f.identity.grant(ADMIN, f.key(),
                new ScalarRequests.RoleChange(finUser.actor().userId(), Set.of("FINANCE")));

        String invKey = "k-ev-invoice";
        var invResp = postCommand("evidence.upload", invKey, finUser,
                new ScalarRequests.EvidenceUpload("application/pdf", PDF, "INVOICE"));
        assertEquals(200, invResp.status());

        String payKey = "k-ev-payment";
        var payResp = postCommand("evidence.upload", payKey, finUser,
                new ScalarRequests.EvidenceUpload("image/png", PNG, "PAYMENT"));
        assertEquals(200, payResp.status());

        assertEquals("COMMITTED",
                ((Map<?, ?>) json(queryReceipt(finUser, "evidence.upload", invKey, null)).get("data")).get("status"));
        assertEquals("COMMITTED",
                ((Map<?, ?>) json(queryReceipt(finUser, "evidence.upload", payKey, null)).get("data")).get("status"));

        // Revoke FINANCE role -> INVOICE receipt is denied 403, ordinary PAYMENT receipt remains visible
        f.identity.grant(ADMIN, f.key(),
                new ScalarRequests.RoleChange(finUser.actor().userId(), Set.of()));
        var revokedInv = queryReceipt(finUser, "evidence.upload", invKey, null);
        assertEquals(403, revokedInv.status());
        assertEquals("FORBIDDEN", json(revokedInv).get("code"));

        var stillAllowedPay = queryReceipt(finUser, "evidence.upload", payKey, null);
        assertEquals(200, stillAllowedPay.status());
        assertEquals("COMMITTED", ((Map<?, ?>) json(stillAllowedPay).get("data")).get("status"));
    }
}
