package com.yifulu.market.verification;

import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.identity.UserStatusChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.cases.*;
import com.yifulu.market.domain.operations.model.aggregate.*;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.verification.MockMvcApiDriver.ApiResponse;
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
    private MockMvcApiDriver api;

    @BeforeEach
    void setUp() {
        f = new MarketTestWorld();
        api = MockMvcApiDriver.of(f);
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

    private Map<?, ?> json(ApiResponse r) {
        return (Map<?, ?>) f.json.parse(r.bodyText());
    }

    private ApiResponse postCommand(String command, String key, User user, Object body) {
        var headers = new LinkedHashMap<String, String>();
        if (user != null) {
            headers.put("authorization", "Bearer " + user.token());
        }
        if (key != null) {
            headers.put("idempotency-key", key);
        }
        return api.send("POST", "/api/commands/" + command, Map.of(), headers,
                f.json.encode(body), "local");
    }

    private ApiResponse queryReceipt(User user, String command, String key, String quoteId) {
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
        return api.send("GET", "/api/command-receipts", params, headers, "", "local");
    }

    private String openShop(User owner) {
        var merchant = f.merchantCases.apply(owner.actor(), f.key(), new MerchantApplyRequestDTO(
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
        var placedResp = postCommand("order.place", placeKey, buyer, Commands.PlaceOrder.fromQuote(quote));
        assertEquals(200, placedResp.status());
        String orderId = String.valueOf(((Map<?, ?>) json(placedResp).get("data")).get("id"));

        int auditsBefore = f.db
                .readOnly(tx -> f.s.auditLogStore().listKeyset(null, null, 200).items().size());
        int ordersBefore = f.db
                .readOnly(tx -> tx.query(TradeOrder.class, new Repository.Query(null, null, null, null, 100))).size();

        // Logout old session, re-login with fresh token, expire quote, and disable WHOLESALE scene
        var logoutResp = api.post("/api/auth/logout", buyer.token(), "");
        assertEquals(200, logoutResp.status());
        assertEquals(401, queryReceipt(buyer, "order.place", placeKey, quote.id()).status());

        var relogged = login("rcpt_buyer_01");
        f.time.add(2_000);
        var disabledSceneSettings = new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true,
                "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY", Duration.ofMinutes(30), Duration.ofMinutes(5),
                Duration.ofDays(7), Duration.ofHours(72),
                Set.of(MarketScene.CLEARANCE), Set.of(SellerType.SELF_OPERATED), true);
        var disabledFixture = new MarketTestWorld(f.db, disabledSceneSettings);
        var disabledApi = MockMvcApiDriver.of(disabledFixture);

        var receiptResp = disabledApi.get("/api/command-receipts",
                Map.of("command", "order.place", "key", placeKey, "quoteId", quote.id()),
                relogged.token());
        assertEquals(200, receiptResp.status(), receiptResp::bodyText);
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
                .readOnly(tx -> f.s.auditLogStore().listKeyset(null, null, 200).items().size());
        int ordersAfter = f.db
                .readOnly(tx -> tx.query(TradeOrder.class, new Repository.Query(null, null, null, null, 100))).size();
        assertEquals(auditsBefore, auditsAfter);
        assertEquals(ordersBefore, ordersAfter);

        // Authorized detail fetch works immediately with resultId
        var orderDetail = disabledApi.get("/api/resources/orders/" + orderId, relogged.token());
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
        var placedResp = postCommand("order.place", placeKey, buyerA, Commands.PlaceOrder.fromQuote(quote));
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
                new MemberChangeRequestDTO(f.merchant.id(), staffA.actor().userId(), Set.of("FULFILLMENT")));
        String shipKey = "k-ship-merchant-a";
        var shipResp = postCommand("shipment.create", shipKey, staffA, new ShipRequestDTO(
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
        var order = f.checkout.place(buyer.actor(), f.key(), Commands.PlaceOrder.fromQuote(quote));
        var payment = f.pay.create(buyer.actor(), f.key(),
                new PaymentCreateRequestDTO(order.id(), "TEST"));

        // Grant FINANCE to a dedicated operator
        var finStaff = register("rcpt_fin_staff");
        f.identity.grant(ADMIN, f.key(),
                new RoleChangeRequestDTO(finStaff.actor().userId(), Set.of("FINANCE")));

        String confirmKey = "k-fin-confirm-03";
        var confirmResp = postCommand("payment.testConfirm", confirmKey, finStaff,
                new TestPaymentRequestDTO(payment.id(), payment.amountCents(), payment.payeeRef(), "TP-03"));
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
                new RoleChangeRequestDTO(finStaff.actor().userId(), Set.of()));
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
                new MemberChangeRequestDTO(f.merchant.id(), dualStaff.actor().userId(), Set.of("FULFILLMENT")));
        f.merchantCases.member(shopBOwner.actor(), f.key(),
                new MemberChangeRequestDTO(shopB, dualStaff.actor().userId(), Set.of("FULFILLMENT")));

        String shipKey = "k-dual-staff-ship";
        var shipResp = postCommand("shipment.create", shipKey, dualStaff, new ShipRequestDTO(
                order.id(), Map.of(order.lines().get(0).lineId(), 1), "SF", "SF987654321", "", null, "SF"));
        assertEquals(200, shipResp.status());
        assertEquals("COMMITTED",
                ((Map<?, ?>) json(queryReceipt(dualStaff, "shipment.create", shipKey, null)).get("data"))
                        .get("status"));

        // Revoke Shop A membership only (still active staff in Shop B)
        f.merchantCases.member(SELLER, f.key(),
                new MemberChangeRequestDTO(f.merchant.id(), dualStaff.actor().userId(), Set.of()));
        var revokedTargetMerchant = queryReceipt(dualStaff, "shipment.create", shipKey, null);
        assertEquals(403, revokedTargetMerchant.status());
        assertEquals("FORBIDDEN", json(revokedTargetMerchant).get("code"));

        // Disabled account returns 403 ACCOUNT_DISABLED
        f.identity.changeStatus(ADMIN, f.key(),
                new UserStatusChangeRequestDTO(buyer.actor().userId(), false, "disabled"));
        var disabledResp = queryReceipt(buyer, "order.place", "k-any", null);
        assertEquals(403, disabledResp.status());
        assertEquals("ACCOUNT_DISABLED", json(disabledResp).get("code"));
    }

    @Test
    void receipt04_notFoundReportsStatelessPreviewUnknownAndLegacyQuoteStatusActiveVsExpiredUnclaimedVsClaimed() {
        var buyer = register("rcpt_buyer_04");
        var offer = f.offer(1, 1, 10);
        var statelessQuote = f.checkout.preview(buyer.actor(), f.key(),
                new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")), delivery("SHIP")));

        // Stateless preview writes 0 CheckoutQuote rows -> receipt query reports UNKNOWN quoteStatus
        assertEquals(0, f.count(CheckoutQuote.class));
        var statelessResp = queryReceipt(buyer, "order.place", "k-never-committed", statelessQuote.id());
        assertEquals(200, statelessResp.status());
        var statelessData = (Map<?, ?>) json(statelessResp).get("data");
        assertEquals("NOT_FOUND", statelessData.get("status"));
        assertEquals("UNKNOWN", statelessData.get("quoteStatus"));
        assertNull(statelessData.get("resultId"));
        assertNull(statelessData.get("committedAt"));

        // Transitional compatibility: legacy persisted CheckoutQuote rows still report ACTIVE / EXPIRED_UNCLAIMED / CLAIMED
        var legacyActive = new CheckoutQuote(
                "qt_legacy_active", 0, buyer.actor().userId(), offer.merchantId(), "WHOLESALE",
                statelessQuote.lines(), statelessQuote.pricingBreakdown(), statelessQuote.delivery(),
                statelessQuote.goodsCents(), statelessQuote.freightCents(), statelessQuote.totalCents(),
                statelessQuote.boundVersions(), statelessQuote.payeeRef(), statelessQuote.expiresAt(), false,
                statelessQuote.sellerType());
        var legacyClaimed = new CheckoutQuote(
                "qt_legacy_claimed", 0, buyer.actor().userId(), offer.merchantId(), "WHOLESALE",
                statelessQuote.lines(), statelessQuote.pricingBreakdown(), statelessQuote.delivery(),
                statelessQuote.goodsCents(), statelessQuote.freightCents(), statelessQuote.totalCents(),
                statelessQuote.boundVersions(), statelessQuote.payeeRef(), statelessQuote.expiresAt(), false,
                statelessQuote.sellerType());
        f.db.transact(tx -> {
            tx.save(legacyActive, -1);
            tx.save(legacyClaimed, -1);
            tx.claim("checkoutQuote", legacyClaimed.id(), "ord_legacy_1");
            return null;
        });

        var activeResp = queryReceipt(buyer, "order.place", "k-never-committed", legacyActive.id());
        assertEquals(200, activeResp.status());
        assertEquals("ACTIVE", ((Map<?, ?>) json(activeResp).get("data")).get("quoteStatus"));

        var claimedResp = queryReceipt(buyer, "order.place", "k-different-key", legacyClaimed.id());
        assertEquals(200, claimedResp.status());
        assertEquals("CLAIMED", ((Map<?, ?>) json(claimedResp).get("data")).get("quoteStatus"));

        // Advance time past quote expiry -> EXPIRED_UNCLAIMED
        f.time.add(2_000);
        var expiredResp = queryReceipt(buyer, "order.place", "k-never-committed", legacyActive.id());
        assertEquals(200, expiredResp.status());
        assertEquals("EXPIRED_UNCLAIMED", ((Map<?, ?>) json(expiredResp).get("data")).get("quoteStatus"));

        // Validation errors: unknown command / blank key -> 422
        assertEquals(422, queryReceipt(buyer, "phantom.command", "k-1", null).status());
        assertEquals(422, queryReceipt(buyer, "order.place", "", null).status());
        assertEquals(401, queryReceipt(null, "order.place", "k-1", null).status());
    }

    @Test
    void receipt05_evidenceUploadPurposePermissionRecheckedOnReceiptQuery() {
        var finUser = register("rcpt_ev_fin");
        f.identity.grant(ADMIN, f.key(),
                new RoleChangeRequestDTO(finUser.actor().userId(), Set.of("FINANCE")));

        String invKey = "k-ev-invoice";
        var invResp = postCommand("evidence.upload", invKey, finUser,
                new EvidenceUploadRequestDTO("application/pdf", PDF, "INVOICE"));
        assertEquals(200, invResp.status());

        String payKey = "k-ev-payment";
        var payResp = postCommand("evidence.upload", payKey, finUser,
                new EvidenceUploadRequestDTO("image/png", PNG, "PAYMENT"));
        assertEquals(200, payResp.status());

        assertEquals("COMMITTED",
                ((Map<?, ?>) json(queryReceipt(finUser, "evidence.upload", invKey, null)).get("data")).get("status"));
        assertEquals("COMMITTED",
                ((Map<?, ?>) json(queryReceipt(finUser, "evidence.upload", payKey, null)).get("data")).get("status"));

        // Revoke FINANCE role -> INVOICE receipt is denied 403, ordinary PAYMENT receipt remains visible
        f.identity.grant(ADMIN, f.key(),
                new RoleChangeRequestDTO(finUser.actor().userId(), Set.of()));
        var revokedInv = queryReceipt(finUser, "evidence.upload", invKey, null);
        assertEquals(403, revokedInv.status());
        assertEquals("FORBIDDEN", json(revokedInv).get("code"));

        var stillAllowedPay = queryReceipt(finUser, "evidence.upload", payKey, null);
        assertEquals(200, stillAllowedPay.status());
        assertEquals("COMMITTED", ((Map<?, ?>) json(stillAllowedPay).get("data")).get("status"));
    }
}
