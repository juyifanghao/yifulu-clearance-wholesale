package com.yifulu.market.verification;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.dto.RecordLegacyStocktake;
import com.yifulu.market.api.dto.VerifyLegacyFulfillment;
import com.yifulu.market.cases.Commands.*;
import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.operations.model.aggregate.Records.CommandReceipt;
import com.yifulu.market.trigger.ApiRouter;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class CommandActorMatrixTest {

    private static final class Scenario implements AutoCloseable {
        final Fixture f = new Fixture();
        ApiRouter router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                f.commands);
        final String shop = f.merchant.id();
        final Actor staff;
        final Actor reader;
        Actor delegatedAdmin;
        Actor supplierMember;
        String adminRole;
        final Map<Actor, String> tokens = new HashMap<>();
        final Map<Request, Map<?, ?>> firstResults = new LinkedHashMap<>();
        final Map<Request, String> variants = new HashMap<>();
        final Map<Actor, List<Request>> completed = new LinkedHashMap<>();

        Scenario() {
            var member = f.identity.register("matrix-staff", "ContractPass#1234");
            staff = new Actor(member.userId());
            tokens.put(staff, member.token());
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChange(shop, staff.userId(), Set.of("CATALOG", "FULFILLMENT", "AFTERSALES")));
            var low = f.identity.register("matrix_reader", "ContractPass#1234");
            reader = new Actor(low.userId());
            tokens.put(reader, low.token());
            var role = f.authorization.create(SELLER, f.key(),
                    new RoleCreate("MERCHANT", shop, "READ_ONLY", "Read inventory", Set.of("merchant.inventory.read")));
            f.authorization.bind(SELLER, f.key(),
                    new RoleBindingChange(low.userId(), role.id(), "MERCHANT", shop, true));
            var second = f.merchantCases.apply(OTHER, f.key(), new MerchantApply("Second merchant",
                    f.proof(OTHER, "QUALIFICATION").id(), Set.of("GENERAL")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new MerchantReview(second.id(), true, "verified", "second-payee"));
            for (var actor : List.of(BUYER, OTHER, SELLER, REVIEWER, FINANCE, FINANCE_CHECKER, SUPPORT, ADMIN)) {
                String token = f.s.security.token();
                f.db.transact(tx -> {
                    tx.save(new Session(f.s.security.hash(token), 0, actor.userId(),
                            f.time.instant().plusSeconds(86400), false), -1);
                    return null;
                });
                tokens.put(actor, token);
            }
        }

        Map<?, ?> data(Request req) {
            var response = router.handle(req);
            var body = (Map<?, ?>) f.json.parse(new String(response.body(), StandardCharsets.UTF_8));
            assertEquals(200, response.status(), () -> req.path() + " " + body.get("code"));
            var data = (Map<?, ?>) body.get("data");
            PublishedCommandFields.check(req.path(), data);
            return data;
        }

        void denied(Request req, String code) {
            var response = router.handle(req);
            int status = switch (code) {
                case "UNAUTHORIZED" -> 401;
                case "NOT_FOUND" -> 404;
                default -> 403;
            };
            assertEquals(status, response.status(), req.path());
            var body = (Map<?, ?>) f.json.parse(new String(response.body(), StandardCharsets.UTF_8));
            assertEquals(code, body.get("code"), req.path());
            assertFalse(body.containsKey("data"), req.path());
        }

        Request as(Request req, Actor who) {
            var headers = new HashMap<>(req.headers());
            headers.put("authorization", "Bearer " + tokens.get(who));
            return new Request(req.method(), req.path(), req.query(), headers, req.body(), "local");
        }

        String subject(Actor who) {
            if (who.equals(supplierMember))
                return "assigned-supplier-member";
            if (who.equals(reader))
                return "target-merchant-inventory-reader";
            if (who.equals(staff))
                return "target-merchant-staff";
            if (who.equals(delegatedAdmin))
                return "delegated-platform-admin";
            if (who.equals(OTHER))
                return "other-active-merchant-owner";
            if (who.equals(SELLER))
                return "target-merchant-owner";
            return who.userId();
        }

        void witness(Request req, Actor who, String phase, String outcome, String fields) {
            String name = req.path().substring("/api/commands/".length());
            System.out.println("COMMAND_HTTP " + f.json.encode(List.of(name, variants.getOrDefault(req, "default"),
                    subject(who), phase, outcome, fields)));
        }

        Map<?, ?> write(Actor who, String name, Object payload, Map<String, ?> expected, String outsiderCode) {
            var req = as(new Request("POST", "/api/commands/" + name, Map.of(), Map.of("idempotency-key", f.key()),
                    f.json.encode(payload), "local"), who);
            String variant = subject(who) + (expected.containsKey("state") ? "/" + expected.get("state") : "");
            if (expected.containsKey("scopeId"))
                variant += ((String) expected.get("scopeId")).isEmpty() ? "/platform" : "/merchant";
            variants.put(req, variant);
            long before = f.count(CommandReceipt.class);
            if (outsiderCode != null) {
                denied(as(req, reader), outsiderCode);
                denied(as(req, OTHER), outsiderCode);
                witness(req, reader, "different-role-first", outsiderCode, "error-only");
                witness(req, OTHER, "other-merchant-first", outsiderCode, "error-only");
            } else {
                denied(new Request(req.method(), req.path(), req.query(),
                        Map.of("idempotency-key", req.headers().get("idempotency-key")), req.body(), "local"),
                        "UNAUTHORIZED");
                System.out.println("COMMAND_HTTP " + f.json
                        .encode(List.of(name, variant, "anonymous", "no-session-first", "UNAUTHORIZED", "error-only")));
            }
            assertEquals(before, f.count(CommandReceipt.class), name);
            var result = data(req);
            firstResults.put(req, result);
            assertFalse(expected.isEmpty());
            assertTrue(result.keySet().containsAll(expected.keySet()), name);
            expected.forEach((k, v) -> assertEquals(f.json.parse(f.json.encode(v)), result.get(k), name + "." + k));
            assertNotNull(result.get("id"), name);
            witness(req, who, "first", "200", String.join("|", new TreeSet<>(expected.keySet())));
            long receipts = f.count(CommandReceipt.class);
            assertEquals(before + 1, receipts, name);
            assertEquals(result, data(req), name);
            witness(req, who, "replay", "200", "same-data");
            if (outsiderCode != null) {
                denied(as(req, OTHER), outsiderCode);
                denied(as(req, reader), outsiderCode);
                witness(req, OTHER, "other-merchant", outsiderCode, "error-only");
                witness(req, reader, "different-role", outsiderCode, "error-only");
            }
            assertEquals(receipts, f.count(CommandReceipt.class), name);
            if (outsiderCode == null) {
                for (var other : List.of(reader, OTHER)) {
                    var separate = data(as(req, other));
                    assertEquals(other.userId(), separate.get("ownerId"), name);
                    assertNotEquals(result.get("id"), separate.get("id"), name);
                    witness(req, other, other.equals(OTHER) ? "other-merchant" : "different-role", "200",
                            "distinct-id|own-ownerId");
                }
            }
            completed.computeIfAbsent(who, ignored -> new ArrayList<>()).add(req);
            return result;
        }

        void fields(Actor actor, String command, String fields) {
            var requests = completed.get(actor);
            var req = requests.get(requests.size() - 1);
            assertEquals("/api/commands/" + command, req.path());
            witness(req, actor, "business-fields", "200", fields);
        }

        void replayLater() {
            long receipts = f.count(CommandReceipt.class);
            completed.forEach((who, requests) -> {
                for (var req : requests) {
                    assertEquals(firstResults.get(req), data(req), req.path());
                    witness(req, who, "replay-after-workflow", "200", "same-data");
                }
            });
            assertEquals(receipts, f.count(CommandReceipt.class));
        }

        void revokeAndCheck() {
            replayLater();
            for (var who : completed.keySet()) {
                String code;
                if (who.equals(delegatedAdmin)) {
                    f.authorization.bind(ADMIN, f.key(),
                            new RoleBindingChange(who.userId(), adminRole, "PLATFORM", "", false));
                    code = "FORBIDDEN";
                } else if (who.equals(staff)) {
                    f.merchantCases.member(SELLER, f.key(), new MemberChange(shop, staff.userId(), Set.of()));
                    code = "FORBIDDEN";
                } else if (List.of(REVIEWER, FINANCE, FINANCE_CHECKER, SUPPORT).contains(who)) {
                    f.identity.grant(ADMIN, f.key(), new RoleChange(who.userId(), Set.of()));
                    code = "FORBIDDEN";
                } else {
                    f.identity.changeStatus(ADMIN, f.key(),
                            new UserStatusChange(who.userId(), false, "account closed"));
                    code = "ACCOUNT_DISABLED";
                }
                long receipts = f.count(CommandReceipt.class);
                for (var req : completed.get(who)) {
                    denied(req, code);
                    witness(req, who, "revoked", code, "error-only");
                }
                assertEquals(receipts, f.count(CommandReceipt.class));
            }
        }
        public void close() {
            f.close();
        }
    }

    @Test
    void catalogPublicationInventoryAndMerchantOperations() {
        try (var s = new Scenario()) {
            var f = s.f;
            String shop = s.shop;
            var tiers = List.of(new WholesaleOffer.Tier(1, 1200));
            var images = List.of(f.proof(s.staff, "PRODUCT").id());
            var delivery = Set.of(DeliveryMethod.SHIP);
            var specs = Map.of("Length mm", "20");
            var offer = s.write(s.staff, "wholesale.create",
                    new WholesaleCreate(shop, "matrix-spu", "matrix-sku", "First offer", "GENERAL", "box", 1, 1, tiers,
                            "", delivery, 10, "original", images, 9, specs),
                    Map.of("merchantId", shop, "skuCode", "matrix-sku", "specs", specs, "images", images), "FORBIDDEN");
            String id = (String) offer.get("id");
            s.write(REVIEWER, "listing.review", new ListingReview(id, 0, true, "checked"),
                    Map.of("targetId", id, "state", "PUBLISHED"), "FORBIDDEN");
            s.write(s.staff, "listing.suspend", new ListingSuspend(id, "edit"),
                    Map.of("state", "SUSPENDED", "targetId", id), "FORBIDDEN");
            s.write(s.staff, "listing.resubmit", new ListingResubmit(id),
                    Map.of("state", "PENDING_REVIEW", "targetId", id), "FORBIDDEN");
            s.write(s.staff, "wholesale.revise",
                    new WholesaleRevise(id, 0, "Updated offer", "edited", images, delivery, 10, specs),
                    Map.of("title", "Updated offer", "specs", specs), "FORBIDDEN");
            var priced = s.write(s.staff, "wholesale.reprice", new Reprice(id, 1, 2, 1, tiers),
                    Map.of("id", id, "minOrderQty", 2L), "FORBIDDEN");
            assertEquals(f.json.parse("[{\"threshold\":1,\"unitPriceCents\":1200}]"), priced.get("tiers"));
            s.fields(s.staff, "wholesale.reprice", "tiers[].threshold|tiers[].unitPriceCents");
            s.write(s.staff, "inventory.adjust", new StockAdjust(id, 0, 3, "recount"),
                    Map.of("merchantId", shop, "onHand", 12L), "FORBIDDEN");
            s.write(s.staff, "wholesale.mixed", new MixedCreate(shop, "QUANTITY", 4, true, "box"),
                    Map.of("quantityUnit", "box", "minimum", 4L), "FORBIDDEN");
            var template = f.lot("PIECE", 3);
            var disclosure = template.disclosure();
            var lot = s.write(SELLER, "clearance.create",
                    new ClearanceCreate(shop, "Equipment", "EQUIPMENT", "PIECE",
                            List.of(new ClearanceLot.AssetLine(f.key(), "Unit", 3, "box")), 350, true, disclosure,
                            delivery, 20, template.expiresAt()),
                    Map.of("merchantId", shop, "title", "Equipment"), "FORBIDDEN");
            assertEquals(disclosure.images(), ((Map<?, ?>) lot.get("disclosure")).get("images"));
            s.fields(SELLER, "clearance.create", "disclosure.images");
            s.write(SELLER, "clearance.revise",
                    new ClearanceRevise((String) lot.get("id"), 0, "Equipment V2", 330, true, disclosure, delivery, 20,
                            template.expiresAt()),
                    Map.of("title", "Equipment V2", "unitOrLotPriceCents", 330L), "FORBIDDEN");
            s.write(s.staff, "merchant.storefront",
                    new StorefrontSave(shop, "Matrix shop", "", "description", "12345", "warehouse"),
                    Map.of("shopName", "Matrix shop", "pickupAddress", "warehouse"), "FORBIDDEN");
            var pickup = s.write(s.staff, "merchant.pickupPointCreate",
                    new PickupPointCreate(shop, "Dock", "Warehouse road", "12345", "9-17"),
                    Map.of("merchantId", shop, "contactPhone", "12345"), "FORBIDDEN");
            s.write(s.staff, "merchant.pickupPointUpdate", new PickupPointUpdate((String) pickup.get("id"), "Dock B",
                    "Warehouse road", "12345", "10-18", false), Map.of("enabled", false, "businessHours", "10-18"),
                    "FORBIDDEN");
            s.write(REVIEWER, "category.save",
                    new CategorySave("MATRIX", "Matrix goods", "", Set.of(MarketScene.WHOLESALE), 1, true),
                    Map.of("code", "MATRIX", "scenes", List.of("WHOLESALE")), "FORBIDDEN");
            s.revokeAndCheck();
        }
    }

    @Test
    void appointmentAndQuotationFollowOwnerAndMerchant() {
        try (var s = new Scenario()) {
            var f = s.f;
            var lot = f.lot("PIECE", 3);
            var time = f.time.instant().plusSeconds(300);
            var apt = s.write(BUYER, "appointment.request", new AppointmentCreate(lot.id(), time, "inspect lot"),
                    Map.of("ownerId", BUYER.userId(), "message", "inspect lot", "lotId", lot.id()), null);
            String aptId = (String) apt.get("id");
            s.write(s.staff, "appointment.reply", new AppointmentReply(aptId, "dock B", true),
                    Map.of("state", "ACCEPTED", "reply", "dock B"), "FORBIDDEN");
            s.write(BUYER, "appointment.cancel", new AppointmentId(aptId),
                    Map.of("state", "CANCELLED", "ownerId", BUYER.userId()), "FORBIDDEN");
            var quote = s.write(BUYER, "quotation.request", new QuoteRequest(lot.id(), 1, "one unit"),
                    Map.of("ownerId", BUYER.userId(), "lotId", lot.id(), "message", "one unit"), null);
            String quoteId = (String) quote.get("id");
            s.write(s.staff, "quotation.issue", new QuoteIssue(quoteId, 550, time),
                    Map.of("state", "ISSUED", "goodsTotalCents", 550L), "FORBIDDEN");
            s.write(BUYER, "quotation.accept", new QuoteId(quoteId), Map.of("state", "ACCEPTED", "id", quoteId),
                    "NOT_FOUND");
            s.write(BUYER, "quotation.withdraw", new QuoteId(quoteId), Map.of("state", "WITHDRAWN", "id", quoteId),
                    "FORBIDDEN");
            s.revokeAndCheck();
        }
    }

    @Test
    void paidOrderShipmentReturnAndInvoice() {
        try (var s = new Scenario()) {
            var f = s.f;
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 20);
            s.write(BUYER, "cart.change", new CartChange(offer.id(), 1, -1), Map.of("ownerId", BUYER.userId()), null);
            var batch = s.write(BUYER, "cart.batchChange",
                    new CartBatchChange(List.of(new CartItemMutation(offer.id(), 2, null))),
                    Map.of("ownerId", BUYER.userId()), null);
            var cartLine = (Map<?, ?>) ((List<?>) batch.get("items")).get(0);
            assertEquals(offer.id(), cartLine.get("listingId"));
            assertEquals("2", cartLine.get("quantity").toString());
            s.fields(BUYER, "cart.batchChange", "items[].listingId|items[].quantity");
            var q = s.write(BUYER, "checkout.preview",
                    new Preview(List.of(new Selection(offer.id(), 2, "")), delivery("SHIP")),
                    Map.of("totalCents", 2300, "merchantId", s.shop), null);
            var o = s.write(BUYER, "order.place", new PlaceOrder((String) q.get("id")),
                    Map.of("ownerId", BUYER.userId(), "totalCents", 2300), "NOT_FOUND");
            String order = (String) o.get("id");
            var line = (Map<?, ?>) ((List<?>) o.get("lines")).get(0);
            assertEquals(offer.id(), line.get("listingId"));
            var quantities = Map.of((String) line.get("lineId"), 2);
            var pay = s.write(BUYER, "payment.create", new PaymentCreate(order, "TEST"),
                    Map.of("channel", "TEST", "orderId", order, "amountCents", 2300), "NOT_FOUND");
            String payment = (String) pay.get("id");
            s.write(FINANCE, "payment.testConfirm",
                    new TestPayment(payment, 2300, (String) pay.get("payeeRef"), "matrix-paid"),
                    Map.of("providerTradeNo", "matrix-paid", "state", "SUCCEEDED"), "FORBIDDEN");
            var invoice = s.write(
                    BUYER, "invoice.request", new InvoiceRequestCreate(order, null, "NORMAL", "PERSONAL",
                            "Fixture buyer", "", "", "", "", "", ""),
                    Map.of("orderId", order, "title", "Fixture buyer", "amountCents", 2300), "NOT_FOUND");
            String inv = (String) invoice.get("id");
            var pdf = f.invoicePdf(FINANCE);
            s.write(FINANCE, "invoice.issue", new InvoiceIssue(inv, "MATRIX-BLUE", pdf.id()),
                    Map.of("evidenceId", pdf.id(), "issuedBy", FINANCE.userId(), "state", "ISSUED"), "FORBIDDEN");
            var ship = s.write(s.staff, "shipment.create",
                    new Ship(order, quantities, "SF", "track-first", "", null, "SF"),
                    Map.of("orderId", order, "quantities", quantities, "trackingNo", "track-first"), "FORBIDDEN");
            String shipment = (String) ship.get("id");
            s.write(s.staff, "shipment.correctTracking",
                    new CorrectTracking(shipment, "SF", "SF", "track-final", "corrected"),
                    Map.of("previousTrackingNo", "track-first", "trackingNo", "track-final"), "FORBIDDEN");
            s.write(BUYER, "shipment.receive", new Receive(shipment, quantities),
                    Map.of("received", quantities, "ownerId", BUYER.userId()), "NOT_FOUND");
            var evidence = List.of(f.proof(BUYER, "AFTERSALES").id());
            var after = s.write(BUYER, "aftersales.open",
                    new AfterSalesOpen(order, "RETURN_REFUND", quantities, false, "wrong item", evidence),
                    Map.of("state", "APPLIED", "evidenceIds", evidence), "NOT_FOUND");
            String afterId = (String) after.get("id");
            var approved = s.write(s.staff, "aftersales.review", new AfterSalesReview(afterId, true, "accepted"),
                    Map.of("state", "RETURN_REQUIRED", "decisionReason", "accepted"), "FORBIDDEN");
            var timeline = (List<?>) approved.get("timeline");
            assertEquals(s.staff.userId(), ((Map<?, ?>) timeline.get(timeline.size() - 1)).get("actorId"));
            s.fields(s.staff, "aftersales.review", "timeline[].actorId");
            s.write(BUYER, "aftersales.return", new ReturnGoods(afterId, "SF", "return-123"),
                    Map.of("state", "RETURN_IN_TRANSIT", "returnTracking", "return-123"), "NOT_FOUND");
            s.write(s.staff, "aftersales.inspect", new ReturnInspect(afterId, true, "received"),
                    Map.of("state", "APPROVED", "returnTracking", "return-123"), "FORBIDDEN");
            var refund = s.write(s.staff, "refund.request", new AfterSalesId(afterId),
                    Map.of("afterSalesId", afterId, "requestedBy", s.staff.userId(), "amountCents", 2000), "FORBIDDEN");
            s.write(FINANCE, "refund.confirm", new RefundConfirm((String) refund.get("id"), "MATRIX-REFUND", 2000),
                    Map.of("state", "SUCCEEDED", "providerRefundNo", "MATRIX-REFUND"), "FORBIDDEN");
            var red = f.invoicePdf(FINANCE);
            s.write(FINANCE, "invoice.markRedFlushed", new InvoiceMarkRedFlushed(inv, "MATRIX-RED", red.id()),
                    Map.of("redFlushEvidenceId", red.id(), "redFlushInvoiceNo", "MATRIX-RED"), "FORBIDDEN");
            s.revokeAndCheck();
        }
    }

    @Test
    void bankPaymentFinanceAndOwnerBranches() {
        try (var s = new Scenario()) {
            var f = s.f;
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 20);
            var o = f.order(offer.id(), 1);
            var pay = f.pay.create(BUYER, f.key(), new PaymentCreate(o.id(), "BANK"));
            var evidence = List.of(f.proof(BUYER, "PAYMENT").id());
            var v = s.write(BUYER, "payment.voucher", new VoucherSubmit(pay.id(), evidence, "bank receipt"),
                    Map.of("evidenceIds", evidence, "payerNote", "bank receipt"), "NOT_FOUND");
            s.write(FINANCE, "payment.verifyBank",
                    new BankVerify((String) v.get("id"), true, "bank-first", o.totalCents(), o.payeeRef(),
                            f.time.instant()),
                    Map.of("bankReference", "bank-first", "reviewedBy", FINANCE.userId()), "FORBIDDEN");
            var other = f.order(offer.id(), 1);
            f.pay.create(BUYER, f.key(), new PaymentCreate(other.id(), "BANK"));
            s.write(FINANCE, "payment.claimBank",
                    new BankClaim(other.id(), "BANK-CLAIM", other.totalCents(), other.payeeRef(), f.time.instant()),
                    Map.of("orderId", other.id(), "state", "SUCCEEDED"), "FORBIDDEN");
            var closing = f.order(offer.id(), 1);
            var pending = f.pay.create(BUYER, f.key(), new PaymentCreate(closing.id(), "BANK"));
            s.write(BUYER, "order.cancel", new OrderId(closing.id()), Map.of("state", "CLOSING", "merchantId", s.shop),
                    "NOT_FOUND");
            var closed = s.write(FINANCE, "payment.closeUnpaid",
                    new CloseUnpaid(closing.id(), pending.id(), "confirmed unpaid"),
                    Map.of("state", "CANCELLED", "id", closing.id()), "FORBIDDEN");
            var line = (Map<?, ?>) ((List<?>) closed.get("lines")).get(0);
            assertTrue(line.keySet().containsAll(Set.of("supplierId", "supplierSkuCode", "supplierCostCents")));
            var reconciliation = s.write(FINANCE, "finance.reconcile",
                    new Reconcile(s.shop, "matrix statement",
                            List.of(new StatementRow("bank-first", o.totalCents(), 0))),
                    Map.of("sourceReference", "matrix statement", "merchantId", s.shop), "FORBIDDEN");
            assertTrue(reconciliation.keySet().containsAll(Set.of("channel", "payeeRef")));
            assertNull(reconciliation.get("channel"));
            assertNull(reconciliation.get("payeeRef"));
            s.fields(FINANCE, "finance.reconcile", "unfiltered.channel=null|unfiltered.payeeRef=null");
            s.revokeAndCheck();
        }
    }

    @Test
    void merchantApplicationReviewSuspensionAndRestoration() {
        try (var s = new Scenario()) {
            var f = s.f;
            var proof = f.proof(BUYER, "QUALIFICATION");
            var applied = s.write(BUYER, "merchant.apply",
                    new MerchantApply("Matrix applicant", proof.id(), Set.of("GENERAL")),
                    Map.of("qualificationRef", proof.id(), "ownerId", BUYER.userId()), "NOT_FOUND");
            String id = (String) applied.get("id");
            s.write(REVIEWER, "merchant.review", new MerchantReview(id, false, "more evidence", ""),
                    Map.of("state", "REJECTED", "reason", "more evidence"), "FORBIDDEN");
            s.write(BUYER, "merchant.resubmit", new MerchantResubmit(id, proof.id(), Set.of("GENERAL")),
                    Map.of("state", "APPLIED", "qualificationRef", proof.id()), "NOT_FOUND");
            s.write(REVIEWER, "merchant.review", new MerchantReview(id, true, "checked", "local-payee"),
                    Map.of("state", "ACTIVE", "payeeRef", "local-payee"), "FORBIDDEN");
            s.write(REVIEWER, "merchant.sellerType", new MerchantSellerTypeChange(id, "SELF_OPERATED", "new ownership"),
                    Map.of("selfOperated", true, "sellerType", "SELF_OPERATED"), "FORBIDDEN");
            s.write(REVIEWER, "merchant.suspend", new MerchantStatusReason(id, "paused"),
                    Map.of("state", "SUSPENDED", "id", id), "FORBIDDEN");
            s.write(REVIEWER, "merchant.restore", new MerchantStatusReason(id, "resumed"),
                    Map.of("state", "ACTIVE", "id", id), "FORBIDDEN");
            s.revokeAndCheck();
        }
    }

    @Test
    void accountAndScopedRoleAdministration() {
        try (var s = new Scenario()) {
            var f = s.f;
            var account = f.identity.register("matrix_operator", "ContractPass#1234");
            var operator = new Actor(account.userId());
            s.tokens.put(operator, account.token());
            s.delegatedAdmin = operator;
            s.adminRole = f.query.list(ADMIN, "roles", "platform", null, null, null).items().stream()
                    .map(com.yifulu.market.domain.identity.model.aggregate.RoleDefinition.class::cast)
                    .filter(role -> role.code().equals("ADMIN")).findFirst().orElseThrow().id();
            f.authorization.bind(ADMIN, f.key(),
                    new RoleBindingChange(operator.userId(), s.adminRole, "PLATFORM", "", true));
            var member = f.identity.register("matrix_target", "ContractPass#1234");
            s.write(operator, "platform.roles", new RoleChange(member.userId(), Set.of("SUPPORT")),
                    Map.of("login", "matrix_target", "enabled", true), "FORBIDDEN");
            s.write(operator, "platform.userStatus", new UserStatusChange(member.userId(), true, "verified"),
                    Map.of("id", member.userId(), "enabled", true), "FORBIDDEN");
            for (var scope : List.of("PLATFORM", "MERCHANT")) {
                var admin = scope.equals("PLATFORM") ? operator : SELLER;
                String target = scope.equals("PLATFORM") ? "" : s.shop;
                var perms = Set.of(scope.equals("PLATFORM") ? "platform.audit.read" : "merchant.order.read");
                var role = s.write(admin, "role.create",
                        new RoleCreate(scope, target, "LOCAL_AUDIT", "Local audit", perms),
                        Map.of("scopeType", scope, "scopeId", target, "permissions", List.copyOf(perms)), "FORBIDDEN");
                String id = (String) role.get("id");
                s.write(admin, "role.update", new RoleUpdate(id, "Updated role", perms, true),
                        Map.of("name", "Updated role", "permissions", List.copyOf(perms)), "FORBIDDEN");
                s.write(admin, "role.binding", new RoleBindingChange(member.userId(), id, scope, target, true),
                        Map.of("roleId", id, "ownerId", member.userId(), "scopeId", target), "FORBIDDEN");
            }
            s.write(SELLER, "merchant.member", new MemberChange(s.shop, member.userId(), Set.of("CATALOG")),
                    Map.of("id", s.shop, "ownerId", SELLER.userId()), "FORBIDDEN");
            s.revokeAndCheck();
        }
    }

    @Test
    void appealWithdrawalLateReversalAndRejectedInvoice() {
        try (var s = new Scenario()) {
            var f = s.f;
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 10);
            var o = f.order(offer.id(), 2);
            f.paid(o);
            var req = f.invoices.request(BUYER, f.key(),
                    new InvoiceRequestCreate(o.id(), null, "NORMAL", "PERSONAL", "Fixture", "", "", "", "", "", ""));
            s.write(FINANCE, "invoice.reject", new InvoiceReject(req.id(), "incorrect title"),
                    Map.of("state", "REJECTED", "rejectReason", "incorrect title"), "FORBIDDEN");
            var after = f.refund(o, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), false, "declined"));
            s.write(BUYER, "aftersales.dispute", new AfterSalesDispute(after.id(), "please review"),
                    Map.of("state", "DISPUTED", "orderId", o.id()), "NOT_FOUND");
            s.write(BUYER, "aftersales.withdraw", new AfterSalesId(after.id()),
                    Map.of("state", "CLOSED", "orderId", o.id()), "NOT_FOUND");
            var late = f.order(offer.id(), 1);
            var payment = f.pay.create(BUYER, f.key(), new PaymentCreate(late.id(), "TEST"));
            f.time.add(1801);
            f.jobs.expire();
            f.pay.testConfirm(FINANCE, f.key(),
                    new TestPayment(payment.id(), payment.amountCents(), payment.payeeRef(), "matrix-late"));
            var lateRef = s.write(FINANCE_CHECKER, "payment.reverseLate",
                    new LatePaymentRefund(late.id(), "late receipt"),
                    Map.of("orderId", late.id(), "amountCents", payment.amountCents()), "FORBIDDEN");
            s.write(FINANCE, "refund.cancel",
                    new RefundCancel((String) lateRef.get("id"), "cancel unremitted late refund"),
                    Map.of("id", lateRef.get("id"), "state", "CANCELLED"), "FORBIDDEN");
            s.revokeAndCheck();
        }
    }

    @Test
    void warehouseReceiptAndRecoveredUnit() {
        try (var s = new Scenario()) {
            var history = LegacyConsumedRestockTest.prepare(s.f, "SHELF");
            var stock = s.f.get(InventoryItem.class, history.stockId());
            var lot = s.f.get(ClearanceLot.class, history.stockId());
            String photo = LegacyClearanceRestockTest.photo(s.f, 93);
            var shortage = s.f.inventory.recordLegacyStocktake(SUPPORT, s.f.key(),
                    new RecordLegacyStocktake(stock.id(), stock.version(), 0, photo, "原批次盘亏"));
            var receipt = s.write(SUPPORT, "evidence.upload",
                    new EvidenceUpload("application/pdf", PDF, "WAREHOUSE_RECEIPT"),
                    Map.of("ownerId", SUPPORT.userId(), "purpose", "WAREHOUSE_RECEIPT", "mediaType", "application/pdf"),
                    "FORBIDDEN");
            String documentId = (String) receipt.get("id");
            var download = new Request("GET", "/api/evidence/" + documentId, Map.of(), Map.of(), "", "local");
            for (var actor : List.of(SUPPORT, REVIEWER)) {
                var response = s.router.handle(s.as(download, actor));
                assertEquals(200, response.status());
                assertArrayEquals(Base64.getDecoder().decode(PDF), response.body());
            }
            for (var actor : List.of(BUYER, SELLER, OTHER))
                s.denied(s.as(download, actor), "NOT_FOUND");
            var unit = new RecordLegacyStocktake.OriginalUnit(lot.assets().get(0).assetRef(), 1, "FOUND-93",
                    documentId, "SOURCE_UNRESOLVED", true);
            var count = new RecordLegacyStocktake(stock.id(), shortage.version(), 1, photo, "已核对入库单，单件来源未明",
                    List.of(), List.of(unit));
            var result = s.write(SUPPORT, "inventory.recordLegacyStocktake", count, Map.of("id", stock.id(),
                    "onHand", 1, "refundRestockQuota", shortage.refundRestockQuota()), "FORBIDDEN");
            assertFalse(result.containsKey("originalUnits"));
            assertFalse(s.f.json.encode(result).contains(documentId));
            assertTrue(s.f.get(InventoryItem.class, stock.id()).conditionReviewPending());
            for (var subject : Map.of("platform", REVIEWER, "merchant", SELLER).entrySet()) {
                var query = Map.of("scope", subject.getKey(), "view", "listings", "merchantId", stock.merchantId(),
                        "state", "SUSPENDED", "enrich", "true");
                var response = s.router.handle(s.as(new Request("GET", "/api/query", query, Map.of(), "", "local"),
                        subject.getValue()));
                assertEquals(200, response.status());
                var rows = new com.fasterxml.jackson.databind.ObjectMapper()
                        .valueToTree(s.f.json.parse(new String(response.body(), StandardCharsets.UTF_8)))
                        .required("data").required("items");
                var listing = rows.required(0);
                assertEquals(stock.id(), listing.required("id").textValue());
                if (subject.getKey().equals("platform")) {
                    assertTrue(listing.required("_conditionReviewRequired").booleanValue());
                    assertTrue(listing.required("_inventory").isNull());
                } else {
                    assertFalse(listing.has("_conditionReviewRequired"));
                }
            }
            s.revokeAndCheck();
            s.denied(s.as(download, SUPPORT), "NOT_FOUND");
        }
    }

    @Test
    void legacyWarehouseCountAndOrderVerification() {
        try (var s = new Scenario()) {
            var history = LegacyClearanceRestockTest.prepare(s.f);
            var outstanding = s.f.order(history.stock(), 1);
            var suspect = s.f.db.transact(tx -> {
                var prior = tx.getForUpdate(InventoryItem.class, history.stock());
                // The old writer already moved one of its two blanket credits to stock.
                var next = new InventoryItem(prior.id(), prior.version() + 1, prior.merchantId(),
                        prior.onHand() + 1, prior.reserved(), prior.sold() - 1, false, 0, 1);
                tx.save(next, prior.version());
                return next;
            });
            String evidence = LegacyClearanceRestockTest.photo(s.f, 7);
            reject("INVALID_RESTOCK_EVIDENCE", () -> s.f.inventory.recordLegacyStocktake(SUPPORT, s.f.key(),
                    new RecordLegacyStocktake(suspect.id(), suspect.version(), 1, evidence, "核对预占实物与原单",
                            List.of(new RecordLegacyStocktake.Unit(history.source(), history.line(), 1, "WAREHOUSE-1",
                                    "PREVIOUSLY_BOOKED")))));
            assertEquals(suspect, s.f.get(InventoryItem.class, suspect.id()));
            s.write(SUPPORT, "inventory.recordLegacyStocktake",
                    new RecordLegacyStocktake(suspect.id(), suspect.version(), 1, evidence, "实盘预占订单占用的一件实物"),
                    Map.of("id", suspect.id(), "onHand", 1, "reserved", 1, "frozenLegacyRestockQuota", 1), "FORBIDDEN");
            var request = new Request("GET", "/api/query", Map.of("scope", "platform", "view", "aftersales",
                    "orderId", history.order(), "enrich", "true"), Map.of(), "", "local");
            var visible = s.router.handle(s.as(request, SUPPORT));
            assertEquals(200, visible.status());
            var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
            var rows = mapper.valueToTree(s.f.json.parse(new String(visible.body(), StandardCharsets.UTF_8)))
                    .path("data").path("items");
            var review = rows.required(0).required("_legacyStockReviews").required(history.line());
            assertEquals("PIECE", review.required("saleMode").textValue());
            assertEquals(0, review.required("releaseLimit").intValue());
            assertEquals(outstanding.id(), review.required("pendingOrders").required(0).textValue());
            for (var entry : Map.of("buyer", BUYER, "merchant", SELLER).entrySet()) {
                var scope = Map.of("scope", entry.getKey(), "view", "aftersales", "merchantId", suspect.merchantId(),
                        "orderId", history.order(), "enrich", "true");
                var response = s.router
                        .handle(s.as(new Request("GET", "/api/query", scope, Map.of(), "", "local"), entry.getValue()));
                assertEquals(200, response.status());
                var cases = mapper.valueToTree(s.f.json.parse(new String(response.body(), StandardCharsets.UTF_8)))
                        .path("data").path("items");
                assertEquals(history.source(), cases.required(0).required("id").textValue());
                assertFalse(cases.required(0).has("_legacyStockReviews"));
            }
            s.write(SUPPORT, "inventory.verifyLegacyFulfillment",
                    new VerifyLegacyFulfillment(suspect.id(), review.required("version").longValue(), outstanding.id(),
                            evidence, "逐件核实预占订单对应的实物"),
                    Map.of("id", suspect.id(), "onHand", 1, "reserved", 1, "refundRestockQuota", 0), "FORBIDDEN");
            assertTrue(s.f.get(InventoryItem.class, suspect.id()).legacyStocktake().pendingOrders().isEmpty());
            s.revokeAndCheck();
        }
    }

    @Test
    void legacyRestockVerification() {
        try (var s = new Scenario()) {
            var history = LegacyClearanceRestockTest.prepare(s.f);
            var request = new Request("GET", "/api/query", Map.of("scope", "platform", "view", "aftersales",
                    "orderId", history.order(), "enrich", "true"), Map.of(), "", "local");
            var response = s.router.handle(s.as(request, SUPPORT));
            assertEquals(200, response.status());
            var body = (Map<?, ?>) s.f.json.parse(new String(response.body(), StandardCharsets.UTF_8));
            var data = (Map<?, ?>) body.get("data");
            var rows = (List<?>) data.get("items");
            assertEquals(1, rows.size());
            var source = (Map<?, ?>) rows.get(0);
            assertEquals(history.source(), source.get("id"));
            assertEquals(Boolean.TRUE, source.get("legacyRestockSource"));
            assertEquals("CLEARANCE", ((Map<?, ?>) source.get("_order")).get("scene"));
            s.write(SUPPORT, "inventory.verifyLegacyRestockUnit",
                    history.unit(1, "TAG-A", LegacyClearanceRestockTest.photo(s.f, 1)),
                    Map.of("id", history.stock(), "refundRestockQuota", 1, "frozenLegacyRestockQuota", 1), "FORBIDDEN");
            s.revokeAndCheck();
        }
    }

    @Test
    void historicalRefundSourceAttribution() {
        try (var s = new Scenario()) {
            var history = HistoricalRefundSourceTest.prepare(s.f, 2, 1);
            var command = history.command(0, "UNSHIPPED");
            var detail = new Request("GET", "/api/resources/orders/" + history.order().id(), Map.of(), Map.of(), "",
                    "local");
            var buyerDetail = s.router.handle(s.as(detail, BUYER));
            assertEquals(200, buyerDetail.status());
            var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
            var orderJson = mapper.valueToTree(s.f.json.parse(new String(buyerDetail.body(), StandardCharsets.UTF_8)));
            var budget = orderJson.path("data").path("refundBudget");
            assertFalse(budget.has("pendingAttribution"));
            assertEquals(1, budget.path("frozenUnshippedQty").required(history.line()).intValue());
            assertEquals(1,
                    budget.path("frozenByShipment").path(history.parcel().id()).required(history.line()).intValue());
            var review = new Request("GET", "/api/query", Map.of("view", "aftersales", "scope", "platform",
                    "enrich", "true", "orderId", history.order().id()), Map.of(), "", "local");
            var response = s.router.handle(s.as(review, SUPPORT));
            assertEquals(200, response.status());
            var rows = mapper.valueToTree(s.f.json.parse(new String(response.body(), StandardCharsets.UTF_8)))
                    .path("data").path("items");
            assertEquals(2, rows.size());
            for (var row : rows) {
                var options = row.required("_refundSourceOptions").required(history.line());
                assertEquals(1, options.required("UNSHIPPED").intValue());
                assertEquals(1, options.required(history.parcel().id()).intValue());
            }
            s.write(SUPPORT, "aftersales.attributeRefundSource", command,
                    Map.of("id", command.afterSalesId(), "state", "REFUNDED"), "FORBIDDEN");
            s.revokeAndCheck();
        }
    }

    @Test
    void historicalRefundAttribution() {
        try (var s = new Scenario()) {
            var history = HistoricalShipmentRefundTest.prepare(s.f, true);
            var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
            for (var entry : Map.of("platform", SUPPORT, "buyer", BUYER, "merchant", SELLER).entrySet()) {
                var query = Map.of("scope", entry.getKey(), "view", "aftersales", "merchantId",
                        history.order().merchantId(),
                        "orderId", history.order().id(), "enrich", "true");
                var response = s.router.handle(s.as(new Request("GET", "/api/query", query, Map.of(), "", "local"),
                        entry.getValue()));
                assertEquals(200, response.status());
                var row = mapper.valueToTree(s.f.json.parse(new String(response.body(), StandardCharsets.UTF_8)))
                        .required("data").required("items").required(0);
                assertEquals(history.afterId(), row.required("id").textValue());
                assertFalse(row.has("parcelRefundFact"));
                assertFalse(row.has("settledUnshippedByLine"));
                assertFalse(row.has("reviewedParcels"));
                if (entry.getValue().equals(SUPPORT)) {
                    assertEquals(1, row.required("_historicalShipmentOptions").required(history.line())
                            .required(history.second().id()).intValue());
                } else {
                    assertFalse(row.has("_historicalShipmentOptions"));
                    assertFalse(row.has("_historicalShipmentEvidenceOptions"));
                }
            }
            s.write(SUPPORT, "shipment.attributeHistoricalRefund",
                    new AttributeHistoricalRefund(history.second().id(), history.line(), 1, "核对原始单据"),
                    Map.of("orderId", history.order().id(), "inTransitRefunded", Map.of(history.line(), 1)),
                    "FORBIDDEN");
            s.revokeAndCheck();
        }
    }

    @Test
    void historicalRefundAttributionWithIndependentEvidence() {
        try (var s = new Scenario()) {
            var history = HistoricalShipmentRefundTest.prepare(s.f, true);
            HistoricalShipmentRefundTest.removeCaseFields(s.f, history, "refundTarget", "parcelRefundFact");
            String receipt = LegacyClearanceRestockTest.photo(s.f, 90);
            String waybill = LegacyClearanceRestockTest.photo(s.f, 91);
            var command = new AttributeHistoricalRefund(history.second().id(), history.line(), 1,
                    "逐项核对原退款回单与包裹运单", history.afterId(), receipt, waybill);
            s.write(SUPPORT, "shipment.attributeHistoricalRefund", command,
                    Map.of("orderId", history.order().id(), "inTransitRefunded", Map.of(history.line(), 1)),
                    "FORBIDDEN");
            s.revokeAndCheck();
        }
    }

    @Test
    void pickupAndSupplierDispatch() {
        try (var s = new Scenario()) {
            var f = s.f;
            var offer = f.offer(1, 1, 10);
            var order = f.checkout.place(BUYER, f.key(), new PlaceOrder(f.previewPickup(offer.id(), 1).id()));
            f.paid(order);
            var shipment = f.ship(order, 1);
            String code = f.fulfill.pickupCode(BUYER, shipment.id());
            var extendedExpiry = shipment.pickupExpiresAt().plusSeconds(3600);
            s.write(s.staff, "shipment.extendPickup", new ExtendPickup(shipment.id(), extendedExpiry, "买家预约延期"),
                    Map.of("orderId", order.id(), "pickupExpiresAt", extendedExpiry.toString()), "FORBIDDEN");
            s.write(s.staff, "shipment.pickup", new Pickup(shipment.id(), code),
                    Map.of("orderId", order.id(), "received", shipment.quantities()), "FORBIDDEN");
            var supplier = f.suppliers.create(SELLER, f.key(), new SupplierCreate(s.shop, "Local factory", "", "", ""));
            var dispatchUser = f.identity.register("matrix_dispatcher", "ContractPass#1234");
            var member = new Actor(dispatchUser.userId());
            s.supplierMember = member;
            s.tokens.put(member, dispatchUser.token());
            f.suppliers.setMembers(SELLER, f.key(), new SupplierMembersSet(supplier.id(), Set.of(member.userId())));
            var drop = f.listings.wholesale(SELLER, f.key(),
                    new WholesaleCreate(s.shop, "matrix-drop", "matrix-drop-sku", "Drop", "GENERAL", "box", 1, 1,
                            offer.tiers(), "", Set.of(DeliveryMethod.SHIP), 0, "Fixture", offer.images(), 10, Map.of(),
                            "SUPPLIER_DROPSHIP", supplier.id(), "factory-sku", 300L));
            f.listings.reviewListing(REVIEWER, f.key(), new ListingReview(drop.id(), 0, true, "checked"));
            f.makeSelfOperated();
            var closing = f.order(drop.id(), 1);
            var bank = f.pay.create(BUYER, f.key(), new PaymentCreate(closing.id(), "BANK"));
            var cancelled = s.write(BUYER, "order.cancel", new OrderId(closing.id()),
                    Map.of("state", "CLOSING", "id", closing.id()), "NOT_FOUND");
            var buyerLine = (Map<?, ?>) ((List<?>) cancelled.get("lines")).get(0);
            assertEquals(Set.of("lineId", "listingId", "stockId", "contentVersion", "title", "quantity", "goodsCents",
                    "priceBasis", "disclosureSnapshot", "quotationId", "fulfillmentMode"), buyerLine.keySet());
            assertEquals(f.json.encode(drop.publicDisclosureMap()), buyerLine.get("disclosureSnapshot"));
            s.fields(BUYER, "order.cancel", "lines[].exact-buyer-fields|lines[].disclosureSnapshot.public-wholesale");
            var finance = s.write(FINANCE, "payment.closeUnpaid", new CloseUnpaid(closing.id(), bank.id(), "unpaid"),
                    Map.of("state", "CANCELLED", "ownerId", BUYER.userId()), "FORBIDDEN");
            var cost = (Map<?, ?>) ((List<?>) finance.get("lines")).get(0);
            assertEquals(supplier.id(), cost.get("supplierId"));
            assertEquals("factory-sku", cost.get("supplierSkuCode"));
            assertEquals("300", cost.get("supplierCostCents").toString());
            s.fields(FINANCE, "payment.closeUnpaid",
                    "lines[].supplierId|lines[].supplierSkuCode|lines[].supplierCostCents");
            var trade = f.order(drop.id(), 1);
            f.paid(trade);
            var dispatch = (com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch) f.query
                    .list(member, "dispatches", "supplier", null, null, null).items().get(0);
            var quantities = Map.of(trade.lines().get(0).lineId(), 1);
            var dispatched = s.write(member, "dispatch.ship",
                    new DispatchShip(dispatch.id(), quantities, "SF", "SF", "matrix-dispatch"),
                    Map.of("dispatchId", dispatch.id(), "supplierId", supplier.id(), "quantities", quantities),
                    "FORBIDDEN");
            s.write(member, "shipment.correctTracking",
                    new CorrectTracking((String) dispatched.get("id"), "SF", "SF", "factory-track",
                            "factory correction"),
                    Map.of("supplierId", supplier.id(), "trackingNo", "factory-track", "previousTrackingNo",
                            "matrix-dispatch"),
                    "FORBIDDEN");
            s.replayLater();
            f.suppliers.setMembers(SELLER, f.key(), new SupplierMembersSet(supplier.id(), Set.of()));
            long receipts = f.count(CommandReceipt.class);
            for (var req : s.completed.remove(member)) {
                s.denied(req, "FORBIDDEN");
                s.witness(req, member, "revoked", "FORBIDDEN", "supplier-membership-removed");
                s.denied(s.as(req, BUYER), "FORBIDDEN");
                s.witness(req, BUYER, "different-role", "FORBIDDEN", "order-owner-only");
            }
            assertEquals(receipts, f.count(CommandReceipt.class));
            s.revokeAndCheck();
        }
    }

    @Test
    void queuedShippingRetryDoesNotRunTheAdapter() {
        try (var s = new Scenario()) {
            var f = s.f;
            var order = f.order(f.offer(1, 1, 3).id(), 1);
            f.paid(order);
            var shipment = f.ship(order, 1);
            var now = f.time.instant();
            var failed = new com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync(
                    "wxship_" + shipment.id(), 0,
                    BUYER.userId(), s.shop, order.id(), shipment.id(), "pay_" + order.id(), "simulated-txn", 1, "SF",
                    "local-tracking",
                    "FAILED", 3, "LOCAL_FAILURE", "", now, null, now, "private-fixture-openid");
            f.db.transact(tx -> {
                tx.save(failed, -1);
                return null;
            });
            var port = new com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort() {
                public boolean configured() {
                    return true;
                }
                public UploadResult upload(UploadCommand command) {
                    throw new AssertionError("Unexpected upload during retry");
                }
            };
            var sync = new com.yifulu.market.cases.WechatShippingSyncCases(f.s, port);
            var catalog = com.yifulu.market.trigger.CommandCatalog.standard(f.json, f.merchantCases, f.listings,
                    f.inventory,
                    f.cart, f.quotations, f.appointments, f.checkout, f.pay, f.fulfill, f.after, f.evidenceCases,
                    f.reconciliation,
                    f.identity, f.authorization, f.suppliers, f.invoices, sync);
            s.router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    catalog);
            var result = s
                    .write(FINANCE, "wechatShipping.retry", new WechatShippingRetry(failed.id()),
                            Map.of("state", "PENDING",
                                    "attempts", 0, "shipmentId", shipment.id(), "transactionId", "simulated-txn"),
                            "FORBIDDEN");
            assertEquals(Set.of("id", "version", "buyerUserId", "merchantId", "orderId", "shipmentId", "paymentId",
                    "transactionId",
                    "logisticsType", "expressCompany", "trackingNo", "state", "attempts", "lastError",
                    "providerTraceId", "nextAttemptAt", "syncedAt", "updatedAt"), result.keySet());
            s.fields(FINANCE, "wechatShipping.retry", "exact-sync-fields");
            s.revokeAndCheck();
        }
    }

    @Test
    void deletionRevokesTheSuccessfulCallersSession() {
        try (var s = new Scenario()) {
            var f = s.f;
            var req = s.as(new Request("POST", "/api/commands/identity.deleteAccount", Map.of(),
                    Map.of("idempotency-key", f.key()),
                    f.json.encode(new AccountDelete("DELETE")), "local"), BUYER);
            var before = f.get(UserAccount.class, BUYER.userId());
            var result = s.data(req);
            assertEquals(Set.of("id", "version", "login", "enabled", "platformRoles"), result.keySet());
            assertEquals(BUYER.userId(), result.get("id"));
            assertEquals(false, result.get("enabled"));
            assertEquals("deleted_" + BUYER.userId(), result.get("login"));
            assertEquals(List.of(), result.get("platformRoles"));
            assertEquals(BigDecimal.valueOf(before.version() + 1), result.get("version"));
            long count = f.count(CommandReceipt.class);
            s.witness(req, BUYER, "first", "200", "id|login|enabled|platformRoles|version");
            var replay = s.router.handle(req);
            assertEquals(401, replay.status());
            var body = (Map<?, ?>) f.json.parse(new String(replay.body(), StandardCharsets.UTF_8));
            assertEquals("UNAUTHORIZED", body.get("code"));
            assertFalse(body.containsKey("data"));
            assertEquals(count, f.count(CommandReceipt.class));
            s.witness(req, BUYER, "replay", "UNAUTHORIZED", "error-only");
            s.witness(req, BUYER, "revoked", "UNAUTHORIZED", "session-revoked-by-deletion");
            var other = s.router.handle(s.as(req, OTHER));
            assertEquals(409, other.status());
            var conflict = (Map<?, ?>) f.json.parse(new String(other.body(), StandardCharsets.UTF_8));
            assertEquals("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE", conflict.get("code"));
            assertFalse(conflict.containsKey("data"));
            s.witness(req, OTHER, "different-role", "MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE", "error-only");
            assertEquals(count, f.count(CommandReceipt.class));
        }
    }

    @Test
    void supplierManagementInvoiceProfilesAndEvidence() {
        try (var s = new Scenario()) {
            var f = s.f;
            var supplier = s.write(SELLER, "supplier.create",
                    new SupplierCreate(s.shop, "Fixture factory", "Contact", "12345", "local"),
                    Map.of("merchantId", s.shop, "contactPhone", "12345"), "FORBIDDEN");
            String id = (String) supplier.get("id");
            var issuedKey = f.suppliers.rotateApiKey(SELLER, id);
            var updated = s.write(SELLER, "supplier.update",
                    new SupplierUpdate(id, "Factory B", "Dock", "67890", "updated"),
                    Map.of("name", "Factory B", "apiKeyPrefix", issuedKey.get("apiKeyPrefix")), "FORBIDDEN");
            assertEquals(Set.of("id", "version", "merchantId", "name", "contactName", "contactPhone", "state",
                    "memberUserIds", "apiKeyPrefix", "note"), updated.keySet());
            s.fields(SELLER, "supplier.update", "exact-supplier-fields-with-issued-prefix");
            s.write(SELLER, "supplier.setMembers", new SupplierMembersSet(id, Set.of(BUYER.userId())),
                    Map.of("memberUserIds", List.of(BUYER.userId()), "merchantId", s.shop), "FORBIDDEN");
            s.write(SELLER, "supplier.revokeApiKey", new SupplierId(id), Map.of("apiKeyPrefix", "", "id", id),
                    "FORBIDDEN");
            s.write(SELLER, "supplier.setState", new SupplierStateChange(id, "DISABLED", "paused"),
                    Map.of("state", "DISABLED", "id", id), "FORBIDDEN");
            var profile = f.invoices.saveProfile(BUYER, f.key(), new InvoiceProfileSave(null, "NORMAL", "ENTERPRISE",
                    "Fixture Co", "91330100MA27X66666", "a@example.test", "", "", "", ""));
            var edit = new InvoiceProfileSave(profile.id(), "SPECIAL", "ENTERPRISE", "Edited Co", profile.taxId(),
                    "b@example.test", "Fixture Bank", "fixture-account", "Fixture address", "12345");
            s.write(BUYER, "invoice.profileSave", edit, Map.of("title", "Edited Co", "taxId", profile.taxId(), "email",
                    "b@example.test", "ownerId", BUYER.userId(), "bankName", edit.bankName(), "bankAccount",
                    edit.bankAccount(), "registerAddress", edit.registerAddress(), "registerPhone",
                    edit.registerPhone()), "NOT_FOUND");
            s.write(BUYER, "invoice.profileDelete", new InvoiceProfileDelete(profile.id()),
                    Map.of("state", "DELETED", "id", profile.id()), "NOT_FOUND");
            var meta = s.write(FINANCE, "evidence.upload", new EvidenceUpload("application/pdf", PDF, "INVOICE"),
                    Map.of("mediaType", "application/pdf", "purpose", "INVOICE", "ownerId", FINANCE.userId()),
                    "FORBIDDEN");
            assertEquals(Set.of("id", "version", "ownerId", "mediaType", "purpose", "sizeBytes", "sha256", "createdAt"),
                    meta.keySet());
            assertEquals(f.s.security.hashBytes(Base64.getDecoder().decode(PDF)), meta.get("sha256"));
            s.fields(FINANCE, "evidence.upload", "exact-file-metadata|sha256");
            s.revokeAndCheck();
        }
    }

    @Test
    void platformArbitrationReceiptAfterDisputeIsResolved() {
        try (var s = new Scenario()) {
            var f = s.f;
            var order = f.order(f.offer(1, 1, 10).id(), 1);
            f.paid(order);
            var after = f.refund(order, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), false, "declined"));
            f.after.dispute(BUYER, f.key(), new AfterSalesDispute(after.id(), "review evidence"));
            var req = s.as(new Request("POST", "/api/commands/aftersales.review", Map.of(),
                    Map.of("idempotency-key", f.key()),
                    f.json.encode(new AfterSalesReview(after.id(), true, "evidence accepted")), "local"), SUPPORT);
            s.variants.put(req, "disputed-platform-decision");
            s.denied(s.as(req, s.reader), "FORBIDDEN");
            s.witness(req, s.reader, "different-role", "FORBIDDEN", "error-only");
            var result = s.data(req);
            assertEquals("APPROVED", result.get("state"));
            var history = (List<?>) result.get("timeline");
            var entry = (Map<?, ?>) history.get(history.size() - 1);
            assertEquals("PLATFORM", entry.get("actorRole"));
            assertEquals(SUPPORT.userId(), entry.get("actorId"));
            s.witness(req, SUPPORT, "first", "200", "state|timeline.actorRole|timeline.actorId");
            long count = f.count(CommandReceipt.class);
            assertEquals(result, s.data(req), "same adjudicator must receive the original decision");
            assertEquals(count, f.count(CommandReceipt.class));
            s.witness(req, SUPPORT, "replay", "200", "same-data");
            f.identity.grant(ADMIN, f.key(), new RoleChange(SUPPORT.userId(), Set.of()));
            long afterRevocation = f.count(CommandReceipt.class);
            s.denied(req, "FORBIDDEN");
            assertEquals(afterRevocation, f.count(CommandReceipt.class));
            s.witness(req, SUPPORT, "revoked", "FORBIDDEN", "platform-role-removed");
        }
    }

    @Test
    void alternativeMerchantAndPlatformApprovals() {
        try (var s = new Scenario()) {
            var f = s.f;
            var lot = f.lot("PIECE", 4);
            var quote = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequest(lot.id(), 1, "buyer request"));
            var apt = f.appointments.appointment(BUYER, f.key(),
                    new AppointmentCreate(lot.id(), f.time.instant().plusSeconds(500), "buyer viewing"));
            s.write(s.staff, "appointment.cancel", new AppointmentId(apt.id()),
                    Map.of("state", "CANCELLED", "ownerId", BUYER.userId()), "FORBIDDEN");
            s.write(s.staff, "quotation.withdraw", new QuoteId(quote.id()),
                    Map.of("state", "WITHDRAWN", "ownerId", BUYER.userId()), "FORBIDDEN");
            s.write(REVIEWER, "listing.suspend", new ListingSuspend(lot.id(), "catalog review"),
                    Map.of("state", "SUSPENDED", "targetId", lot.id()), "FORBIDDEN");
            var o = f.order(f.offer(1, 1, 2).id(), 1);
            f.paid(o);
            var after = f.refund(o, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "accepted"));
            var refund = s.write(FINANCE, "refund.request", new AfterSalesId(after.id()),
                    Map.of("requestedBy", FINANCE.userId(), "afterSalesId", after.id()), "FORBIDDEN");
            var confirm = new RefundConfirm((String) refund.get("id"), "matrix-independent",
                    ((Number) refund.get("amountCents")).longValue());
            var approved = s.write(FINANCE_CHECKER, "refund.confirm", confirm,
                    Map.of("state", "SUCCEEDED", "authorizedBy", FINANCE_CHECKER.userId()), "FORBIDDEN");
            assertEquals(FINANCE.userId(), approved.get("requestedBy"));
            s.fields(FINANCE_CHECKER, "refund.confirm", "requestedBy|authorizedBy");
            var req = s.completed.get(FINANCE_CHECKER).get(0);
            long count = f.count(CommandReceipt.class);
            s.denied(s.as(req, FINANCE), "MAKER_CHECKER_REQUIRED");
            assertEquals(count, f.count(CommandReceipt.class));
            s.witness(req, FINANCE, "different-role", "MAKER_CHECKER_REQUIRED", "requester-cannot-confirm");
            s.revokeAndCheck();
        }
    }

    @Test
    void buyerCreatesOwnProfileAndOrdinaryEvidence() {
        try (var s = new Scenario()) {
            s.write(BUYER, "invoice.profileSave",
                    new InvoiceProfileSave(null, "NORMAL", "PERSONAL", "Local buyer", "", "person@example.test", "", "",
                            "", ""),
                    Map.of("ownerId", BUYER.userId(), "email", "person@example.test", "title", "Local buyer"), null);
            var meta = s.write(BUYER, "evidence.upload", new EvidenceUpload("image/png", PNG, "AFTERSALES"),
                    Map.of("ownerId", BUYER.userId(), "purpose", "AFTERSALES", "mediaType", "image/png"), null);
            assertEquals(s.f.s.security.hashBytes(Base64.getDecoder().decode(PNG)), meta.get("sha256"));
            s.fields(BUYER, "evidence.upload", "sha256");
            s.revokeAndCheck();
        }
    }
}
