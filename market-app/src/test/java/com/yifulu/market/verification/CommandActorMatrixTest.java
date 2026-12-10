package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesDisputeRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.aftersales.AttributeRefundSourceRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnGoodsRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnInspectRequestDTO;
import com.yifulu.market.api.dto.cart.CartBatchChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartItemMutationRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingResubmitRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.api.dto.fulfillment.AttributeHistoricalRefundRequestDTO;
import com.yifulu.market.api.dto.fulfillment.CorrectTrackingRequestDTO;
import com.yifulu.market.api.dto.fulfillment.DispatchShipRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ExtendPickupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.PickupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.fulfillment.WechatShippingRetryRequestDTO;
import com.yifulu.market.api.dto.identity.AccountDeleteRequestDTO;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleCreateRequestDTO;
import com.yifulu.market.api.dto.identity.RoleUpdateRequestDTO;
import com.yifulu.market.api.dto.identity.UserStatusChangeRequestDTO;
import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantResubmitRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantStatusReasonRequestDTO;
import com.yifulu.market.api.dto.merchant.PickupPointCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.PickupPointUpdateRequestDTO;
import com.yifulu.market.api.dto.merchant.StorefrontSaveRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierIdRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierMembersSetRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierStateChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierUpdateRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.payment.BankClaimRequestDTO;
import com.yifulu.market.api.dto.payment.BankVerifyRequestDTO;
import com.yifulu.market.api.dto.payment.CloseUnpaidRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceIssueRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceMarkRedFlushedRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileDeleteRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileSaveRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRejectRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.LatePaymentRefundRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.api.dto.payment.RefundCancelRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.api.dto.payment.StatementRowRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.api.dto.payment.VoucherSubmitRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentIdRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentReplyRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIssueRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import com.yifulu.market.cases.Commands.*;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import java.math.BigDecimal;
import java.util.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class CommandActorMatrixTest {

    private record ApiCall(
            String method, String path, Map<String, String> query, Map<String, String> headers, String body) {}

    private static final class Scenario implements AutoCloseable {
        final MarketTestWorld f = new MarketTestWorld();
        MockMvcApiDriver api = MockMvcApiDriver.of(f);
        final String shop = f.merchant.id();
        final Actor staff;
        final Actor reader;
        Actor delegatedAdmin;
        Actor supplierMember;
        String adminRole;
        final Map<Actor, String> tokens = new HashMap<>();
        final Map<ApiCall, Map<?, ?>> firstResults = new LinkedHashMap<>();
        final Map<ApiCall, String> variants = new HashMap<>();
        final Map<Actor, List<ApiCall>> completed = new LinkedHashMap<>();

        Scenario() {
            var member = f.identity.register("matrix-staff", "ContractPass#1234");
            staff = new Actor(member.userId());
            tokens.put(staff, member.token());
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChangeRequestDTO(shop, staff.userId(), Set.of("CATALOG", "FULFILLMENT", "AFTERSALES")));
            var low = f.identity.register("matrix_reader", "ContractPass#1234");
            reader = new Actor(low.userId());
            tokens.put(reader, low.token());
            var role = f.authorization.create(SELLER, f.key(),
                    new RoleCreateRequestDTO("MERCHANT", shop, "READ_ONLY", "Read inventory",
                            Set.of("merchant.inventory.read")));
            f.authorization.bind(SELLER, f.key(),
                    new RoleBindingChangeRequestDTO(low.userId(), role.id(), "MERCHANT", shop, true));
            var second = f.merchantCases.apply(OTHER, f.key(), new MerchantApplyRequestDTO("Second merchant",
                    f.proof(OTHER, "QUALIFICATION").id(), Set.of("GENERAL")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new MerchantReview(second.id(), true, "verified", "second-payee"));
            for (var actor : List.of(BUYER, OTHER, SELLER, REVIEWER, FINANCE, FINANCE_CHECKER, SUPPORT, ADMIN)) {
                String token = f.s.security.token();
                f.db.transact(tx -> {
                    f.s.userSessionStore().insert(new Session(f.s.security.hash(token), 0, actor.userId(),
                            f.time.instant().plusSeconds(86400), false));
                    return null;
                });
                tokens.put(actor, token);
            }
        }

        MockMvcApiDriver.ApiResponse send(ApiCall req) {
            return api.send(req.method(), req.path(), req.query(), req.headers(), req.body(), "local");
        }

        Map<?, ?> data(ApiCall req) {
            var response = send(req);
            var body = (Map<?, ?>) f.json.parse(response.bodyText());
            assertEquals(200, response.status(), () -> req.path() + " " + body.get("code"));
            var data = (Map<?, ?>) body.get("data");
            PublishedCommandFields.check(req.path(), data);
            return data;
        }

        void denied(ApiCall req, String code) {
            var response = send(req);
            int status = switch (code) {
                case "UNAUTHORIZED" -> 401;
                case "NOT_FOUND" -> 404;
                default -> 403;
            };
            assertEquals(status, response.status(), req.path());
            var body = (Map<?, ?>) f.json.parse(response.bodyText());
            assertEquals(code, body.get("code"), req.path());
            assertFalse(body.containsKey("data"), req.path());
        }

        ApiCall as(ApiCall req, Actor who) {
            var headers = new HashMap<>(req.headers());
            headers.put("authorization", "Bearer " + tokens.get(who));
            return new ApiCall(req.method(), req.path(), req.query(), Map.copyOf(headers), req.body());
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

        void witness(ApiCall req, Actor who, String phase, String outcome, String fields) {
            String name = req.path().substring("/api/commands/".length());
            System.out.println("COMMAND_HTTP " + f.json.encode(List.of(name, variants.getOrDefault(req, "default"),
                    subject(who), phase, outcome, fields)));
        }

        Map<?, ?> write(Actor who, String name, Object payload, Map<String, ?> expected, String outsiderCode) {
            var req = as(new ApiCall("POST", "/api/commands/" + name, Map.of(), Map.of("idempotency-key", f.key()),
                    f.json.encode(payload)), who);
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
                denied(new ApiCall(req.method(), req.path(), req.query(),
                        Map.of("idempotency-key", req.headers().get("idempotency-key")), req.body()),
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
            boolean stateless = "checkout.preview".equals(name);
            assertEquals(stateless ? before : before + 1, receipts, name);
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

        /** 对已退役命令执行真实 HTTP 越权拒绝与独立仲裁 422 闭环拒绝断言，确认零命令回执落库。 */
        ApiCall writeRetired(Actor who, String name, Object payload, String retiredCode) {
            var req = as(new ApiCall("POST", "/api/commands/" + name, Map.of(), Map.of("idempotency-key", f.key()),
                    f.json.encode(payload)), who);
            variants.put(req, subject(who) + "/retired");
            long before = f.count(CommandReceipt.class);
            denied(as(req, reader), "FORBIDDEN");
            denied(as(req, OTHER), "FORBIDDEN");
            witness(req, reader, "different-role-first", "FORBIDDEN", "error-only");
            witness(req, OTHER, "other-merchant-first", "FORBIDDEN", "error-only");
            assertEquals(before, f.count(CommandReceipt.class), name);
            var response = send(req);
            assertEquals(422, response.status(), req.path());
            var body = (Map<?, ?>) f.json.parse(response.bodyText());
            assertEquals(retiredCode, body.get("code"), req.path());
            assertFalse(body.containsKey("data"), req.path());
            assertEquals(before, f.count(CommandReceipt.class), name);
            witness(req, who, "first", retiredCode, "retired-fail-closed");
            denied(as(req, OTHER), "FORBIDDEN");
            denied(as(req, reader), "FORBIDDEN");
            witness(req, OTHER, "other-merchant", "FORBIDDEN", "error-only");
            witness(req, reader, "different-role", "FORBIDDEN", "error-only");
            assertEquals(before, f.count(CommandReceipt.class), name);
            return req;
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
                            new RoleBindingChangeRequestDTO(who.userId(), adminRole, "PLATFORM", "", false));
                    code = "FORBIDDEN";
                } else if (who.equals(staff)) {
                    f.merchantCases.member(SELLER, f.key(), new MemberChangeRequestDTO(shop, staff.userId(), Set.of()));
                    code = "FORBIDDEN";
                } else if (List.of(REVIEWER, FINANCE, FINANCE_CHECKER, SUPPORT).contains(who)) {
                    f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(who.userId(), Set.of()));
                    code = "FORBIDDEN";
                } else {
                    f.identity.changeStatus(ADMIN, f.key(),
                            new UserStatusChangeRequestDTO(who.userId(), false, "account closed"));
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
            s.write(REVIEWER, "listing.review", new ListingReviewRequestDTO(id, 0, true, "checked"),
                    Map.of("targetId", id, "state", "PUBLISHED"), "FORBIDDEN");
            s.write(s.staff, "listing.suspend", new ListingSuspendRequestDTO(id, "edit"),
                    Map.of("state", "SUSPENDED", "targetId", id), "FORBIDDEN");
            s.write(s.staff, "listing.resubmit", new ListingResubmitRequestDTO(id),
                    Map.of("state", "PENDING_REVIEW", "targetId", id), "FORBIDDEN");
            s.write(s.staff, "wholesale.revise",
                    new WholesaleRevise(id, 3, "Updated offer", "edited", images, delivery, 10, specs),
                    Map.of("title", "Updated offer", "specs", specs), "FORBIDDEN");
            var priced = s.write(s.staff, "wholesale.reprice", new Reprice(id, 4, 2, 1, tiers),
                    Map.of("id", id, "minOrderQty", 2L), "FORBIDDEN");
            assertEquals(f.json.parse("[{\"threshold\":1,\"unitPriceCents\":1200}]"), priced.get("tiers"));
            s.fields(s.staff, "wholesale.reprice", "tiers[].threshold|tiers[].unitPriceCents");
            s.write(s.staff, "inventory.adjust", new StockAdjustRequestDTO(id, 0, 3, "recount"),
                    Map.of("merchantId", shop, "onHand", 12L), "FORBIDDEN");
            s.write(s.staff, "wholesale.mixed", new MixedCreateRequestDTO(shop, "QUANTITY", 4, true, "box"),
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
                    new StorefrontSaveRequestDTO(shop, "Matrix shop", "", "description", "12345", "warehouse"),
                    Map.of("shopName", "Matrix shop", "pickupAddress", "warehouse"), "FORBIDDEN");
            var pickup = s.write(s.staff, "merchant.pickupPointCreate",
                    new PickupPointCreateRequestDTO(shop, "Dock", "Warehouse road", "12345", "9-17"),
                    Map.of("merchantId", shop, "contactPhone", "12345"), "FORBIDDEN");
            s.write(s.staff, "merchant.pickupPointUpdate",
                    new PickupPointUpdateRequestDTO((String) pickup.get("id"), "Dock B",
                            "Warehouse road", "12345", "10-18", false),
                    Map.of("enabled", false, "businessHours", "10-18"),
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
            var apt = s.write(BUYER, "appointment.request",
                    new AppointmentCreateRequestDTO(lot.id(), time, "inspect lot"),
                    Map.of("ownerId", BUYER.userId(), "message", "inspect lot", "lotId", lot.id()), null);
            String aptId = (String) apt.get("id");
            s.write(s.staff, "appointment.reply", new AppointmentReplyRequestDTO(aptId, "dock B", true),
                    Map.of("state", "ACCEPTED", "reply", "dock B"), "FORBIDDEN");
            s.write(BUYER, "appointment.cancel", new AppointmentIdRequestDTO(aptId),
                    Map.of("state", "CANCELLED", "ownerId", BUYER.userId()), "FORBIDDEN");
            var quote = s.write(BUYER, "quotation.request", new QuoteRequestDTO(lot.id(), 1, "one unit"),
                    Map.of("ownerId", BUYER.userId(), "lotId", lot.id(), "message", "one unit"), null);
            String quoteId = (String) quote.get("id");
            s.write(s.staff, "quotation.issue", new QuoteIssueRequestDTO(quoteId, 550, time),
                    Map.of("state", "ISSUED", "goodsTotalCents", 550L), "FORBIDDEN");
            s.write(BUYER, "quotation.accept", new QuoteIdRequestDTO(quoteId),
                    Map.of("state", "ACCEPTED", "id", quoteId),
                    "NOT_FOUND");
            s.write(BUYER, "quotation.withdraw", new QuoteIdRequestDTO(quoteId),
                    Map.of("state", "WITHDRAWN", "id", quoteId),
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
            s.write(BUYER, "cart.change", new CartChangeRequestDTO(offer.id(), 1, -1),
                    Map.of("ownerId", BUYER.userId()), null);
            var batch = s.write(BUYER, "cart.batchChange",
                    new CartBatchChangeRequestDTO(List.of(new CartItemMutationRequestDTO(offer.id(), 2, null))),
                    Map.of("ownerId", BUYER.userId()), null);
            var cartLine = (Map<?, ?>) ((List<?>) batch.get("items")).get(0);
            assertEquals(offer.id(), cartLine.get("listingId"));
            assertEquals("2", cartLine.get("quantity").toString());
            s.fields(BUYER, "cart.batchChange", "items[].listingId|items[].quantity");
            var previewPayload = new Preview(List.of(new Selection(offer.id(), 2, "")), delivery("SHIP"));
            var q = s.write(BUYER, "checkout.preview", previewPayload,
                    Map.of("totalCents", 2300, "merchantId", s.shop), null);
            var o = s.write(BUYER, "order.place",
                    new PlaceOrder(previewPayload.selections(), previewPayload.delivery(),
                            ((Number) q.get("totalCents")).longValue()),
                    Map.of("ownerId", BUYER.userId(), "totalCents", 2300), null);
            String order = (String) o.get("id");
            var line = (Map<?, ?>) ((List<?>) o.get("lines")).get(0);
            assertEquals(offer.id(), line.get("listingId"));
            var quantities = Map.of((String) line.get("lineId"), 2);
            var pay = s.write(BUYER, "payment.create", new PaymentCreateRequestDTO(order, "TEST"),
                    Map.of("channel", "TEST", "orderId", order, "amountCents", 2300), "NOT_FOUND");
            String payment = (String) pay.get("id");
            s.write(FINANCE, "payment.testConfirm",
                    new TestPaymentRequestDTO(payment, 2300, (String) pay.get("payeeRef"), "matrix-paid"),
                    Map.of("providerTradeNo", "matrix-paid", "state", "SUCCEEDED"), "FORBIDDEN");
            var invoice = s.write(
                    BUYER, "invoice.request", new InvoiceRequestCreateRequestDTO(order, null, "NORMAL", "PERSONAL",
                            "Fixture buyer", "", "", "", "", "", ""),
                    Map.of("orderId", order, "title", "Fixture buyer", "amountCents", 2300), "NOT_FOUND");
            String inv = (String) invoice.get("id");
            var pdf = f.invoicePdf(FINANCE);
            s.write(FINANCE, "invoice.issue", new InvoiceIssueRequestDTO(inv, "MATRIX-BLUE", pdf.id()),
                    Map.of("evidenceId", pdf.id(), "issuedBy", FINANCE.userId(), "state", "ISSUED"), "FORBIDDEN");
            var ship = s.write(s.staff, "shipment.create",
                    new ShipRequestDTO(order, quantities, "SF", "track-first", "", null, "SF"),
                    Map.of("orderId", order, "quantities", quantities, "trackingNo", "track-first"), "FORBIDDEN");
            String shipment = (String) ship.get("id");
            s.write(s.staff, "shipment.correctTracking",
                    new CorrectTrackingRequestDTO(shipment, "SF", "SF", "track-final", "corrected"),
                    Map.of("previousTrackingNo", "track-first", "trackingNo", "track-final"), "FORBIDDEN");
            s.write(BUYER, "shipment.receive", new ReceiveRequestDTO(shipment, quantities),
                    Map.of("received", quantities, "ownerId", BUYER.userId()), "NOT_FOUND");
            var evidence = List.of(f.proof(BUYER, "AFTERSALES").id());
            var after = s.write(BUYER, "aftersales.open",
                    new AfterSalesOpenRequestDTO(order, "RETURN_REFUND", quantities, false, "wrong item", evidence),
                    Map.of("state", "APPLIED", "evidenceIds", evidence), "NOT_FOUND");
            String afterId = (String) after.get("id");
            var approved = s.write(s.staff, "aftersales.review",
                    new AfterSalesReviewRequestDTO(afterId, true, "accepted"),
                    Map.of("state", "RETURN_REQUIRED", "decisionReason", "accepted"), "FORBIDDEN");
            var timeline = (List<?>) approved.get("timeline");
            assertEquals(s.staff.userId(), ((Map<?, ?>) timeline.get(timeline.size() - 1)).get("actorId"));
            s.fields(s.staff, "aftersales.review", "timeline[].actorId");
            s.write(BUYER, "aftersales.return", new ReturnGoodsRequestDTO(afterId, "SF", "return-123"),
                    Map.of("state", "RETURN_IN_TRANSIT", "returnTracking", "return-123"), "NOT_FOUND");
            s.write(s.staff, "aftersales.inspect", new ReturnInspectRequestDTO(afterId, true, "received"),
                    Map.of("state", "APPROVED", "returnTracking", "return-123"), "FORBIDDEN");
            var refund = s.write(s.staff, "refund.request", new AfterSalesIdRequestDTO(afterId),
                    Map.of("afterSalesId", afterId, "requestedBy", s.staff.userId(), "amountCents", 2000), "FORBIDDEN");
            s.write(FINANCE, "refund.confirm",
                    new RefundConfirmRequestDTO((String) refund.get("id"), "MATRIX-REFUND", 2000),
                    Map.of("state", "SUCCEEDED", "providerRefundNo", "MATRIX-REFUND"), "FORBIDDEN");
            var red = f.invoicePdf(FINANCE);
            s.write(FINANCE, "invoice.markRedFlushed", new InvoiceMarkRedFlushedRequestDTO(inv, "MATRIX-RED", red.id()),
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
            var pay = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(o.id(), "BANK"));
            var evidence = List.of(f.proof(BUYER, "PAYMENT").id());
            var v = s.write(BUYER, "payment.voucher", new VoucherSubmitRequestDTO(pay.id(), evidence, "bank receipt"),
                    Map.of("evidenceIds", evidence, "payerNote", "bank receipt"), "NOT_FOUND");
            s.write(FINANCE, "payment.verifyBank",
                    new BankVerifyRequestDTO((String) v.get("id"), true, "bank-first", o.totalCents(), o.payeeRef(),
                            f.time.instant()),
                    Map.of("bankReference", "bank-first", "reviewedBy", FINANCE.userId()), "FORBIDDEN");
            var other = f.order(offer.id(), 1);
            f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(other.id(), "BANK"));
            s.write(FINANCE, "payment.claimBank",
                    new BankClaimRequestDTO(other.id(), "BANK-CLAIM", other.totalCents(), other.payeeRef(),
                            f.time.instant()),
                    Map.of("orderId", other.id(), "state", "SUCCEEDED"), "FORBIDDEN");
            var closing = f.order(offer.id(), 1);
            var pending = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(closing.id(), "BANK"));
            s.write(BUYER, "order.cancel", new OrderIdRequestDTO(closing.id()),
                    Map.of("state", "CLOSING", "merchantId", s.shop),
                    "NOT_FOUND");
            var closed = s.write(FINANCE, "payment.closeUnpaid",
                    new CloseUnpaidRequestDTO(closing.id(), pending.id(), "confirmed unpaid"),
                    Map.of("state", "CANCELLED", "id", closing.id()), "FORBIDDEN");
            var line = (Map<?, ?>) ((List<?>) closed.get("lines")).get(0);
            assertTrue(line.keySet().containsAll(Set.of("supplierId", "supplierSkuCode", "supplierCostCents")));
            var reconciliation = s.write(FINANCE, "finance.reconcile",
                    new ReconcileRequestDTO(s.shop, "matrix statement",
                            List.of(new StatementRowRequestDTO("bank-first", o.totalCents(), 0))),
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
                    new MerchantApplyRequestDTO("Matrix applicant", proof.id(), Set.of("GENERAL")),
                    Map.of("qualificationRef", proof.id(), "ownerId", BUYER.userId()), "NOT_FOUND");
            String id = (String) applied.get("id");
            s.write(REVIEWER, "merchant.review", new MerchantReview(id, false, "more evidence", ""),
                    Map.of("state", "REJECTED", "reason", "more evidence"), "FORBIDDEN");
            s.write(BUYER, "merchant.resubmit", new MerchantResubmitRequestDTO(id, proof.id(), Set.of("GENERAL")),
                    Map.of("state", "APPLIED", "qualificationRef", proof.id()), "NOT_FOUND");
            s.write(REVIEWER, "merchant.review", new MerchantReview(id, true, "checked", "local-payee"),
                    Map.of("state", "ACTIVE", "payeeRef", "local-payee"), "FORBIDDEN");
            s.write(REVIEWER, "merchant.sellerType", new MerchantSellerTypeChange(id, "SELF_OPERATED", "new ownership"),
                    Map.of("selfOperated", true, "sellerType", "SELF_OPERATED"), "FORBIDDEN");
            s.write(REVIEWER, "merchant.suspend", new MerchantStatusReasonRequestDTO(id, "paused"),
                    Map.of("state", "SUSPENDED", "id", id), "FORBIDDEN");
            s.write(REVIEWER, "merchant.restore", new MerchantStatusReasonRequestDTO(id, "resumed"),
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
                    new RoleBindingChangeRequestDTO(operator.userId(), s.adminRole, "PLATFORM", "", true));
            var member = f.identity.register("matrix_target", "ContractPass#1234");
            s.write(operator, "platform.roles", new RoleChangeRequestDTO(member.userId(), Set.of("SUPPORT")),
                    Map.of("login", "matrix_target", "enabled", true), "FORBIDDEN");
            s.write(operator, "platform.userStatus", new UserStatusChangeRequestDTO(member.userId(), true, "verified"),
                    Map.of("id", member.userId(), "enabled", true), "FORBIDDEN");
            for (var scope : List.of("PLATFORM", "MERCHANT")) {
                var admin = scope.equals("PLATFORM") ? operator : SELLER;
                String target = scope.equals("PLATFORM") ? "" : s.shop;
                var perms = Set.of(scope.equals("PLATFORM") ? "platform.audit.read" : "merchant.order.read");
                var role = s.write(admin, "role.create",
                        new RoleCreateRequestDTO(scope, target, "LOCAL_AUDIT", "Local audit", perms),
                        Map.of("scopeType", scope, "scopeId", target, "permissions", List.copyOf(perms)), "FORBIDDEN");
                String id = (String) role.get("id");
                s.write(admin, "role.update", new RoleUpdateRequestDTO(id, "Updated role", perms, true),
                        Map.of("name", "Updated role", "permissions", List.copyOf(perms)), "FORBIDDEN");
                s.write(admin, "role.binding",
                        new RoleBindingChangeRequestDTO(member.userId(), id, scope, target, true),
                        Map.of("roleId", id, "ownerId", member.userId(), "scopeId", target), "FORBIDDEN");
            }
            s.write(SELLER, "merchant.member", new MemberChangeRequestDTO(s.shop, member.userId(), Set.of("CATALOG")),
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
                    new InvoiceRequestCreateRequestDTO(o.id(), null, "NORMAL", "PERSONAL", "Fixture", "", "", "", "",
                            "", ""));
            s.write(FINANCE, "invoice.reject", new InvoiceRejectRequestDTO(req.id(), "incorrect title"),
                    Map.of("state", "REJECTED", "rejectReason", "incorrect title"), "FORBIDDEN");
            var after = f.refund(o, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(after.id(), false, "declined"));
            s.write(BUYER, "aftersales.dispute", new AfterSalesDisputeRequestDTO(after.id(), "please review"),
                    Map.of("state", "DISPUTED", "orderId", o.id()), "NOT_FOUND");
            s.write(BUYER, "aftersales.withdraw", new AfterSalesIdRequestDTO(after.id()),
                    Map.of("state", "CLOSED", "orderId", o.id()), "NOT_FOUND");
            var late = f.order(offer.id(), 1);
            var payment = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(late.id(), "TEST"));
            f.time.add(1801);
            f.jobs.expire();
            f.pay.testConfirm(FINANCE, f.key(),
                    new TestPaymentRequestDTO(payment.id(), payment.amountCents(), payment.payeeRef(), "matrix-late"));
            var lateRef = s.write(FINANCE_CHECKER, "payment.reverseLate",
                    new LatePaymentRefundRequestDTO(late.id(), "late receipt"),
                    Map.of("orderId", late.id(), "amountCents", payment.amountCents()), "FORBIDDEN");
            s.write(FINANCE, "refund.cancel",
                    new RefundCancelRequestDTO((String) lateRef.get("id"), "cancel unremitted late refund"),
                    Map.of("id", lateRef.get("id"), "state", "CANCELLED"), "FORBIDDEN");
            s.revokeAndCheck();
        }
    }

    @Test
    void pickupAndSupplierDispatch() {
        try (var s = new Scenario()) {
            var f = s.f;
            var offer = f.offer(1, 1, 10);
            var order = f.checkout.place(BUYER, f.key(), PlaceOrder.fromQuote(f.previewPickup(offer.id(), 1)));
            f.paid(order);
            var shipment = f.ship(order, 1);
            String code = f.fulfill.pickupCode(BUYER, shipment.id());
            var extendedExpiry = shipment.pickupExpiresAt().plusSeconds(3600);
            s.write(s.staff, "shipment.extendPickup",
                    new ExtendPickupRequestDTO(shipment.id(), extendedExpiry, "买家预约延期"),
                    Map.of("orderId", order.id(), "pickupExpiresAt", extendedExpiry.toString()), "FORBIDDEN");
            s.write(s.staff, "shipment.pickup", new PickupRequestDTO(shipment.id(), code),
                    Map.of("orderId", order.id(), "received", shipment.quantities()), "FORBIDDEN");
            var supplier = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreateRequestDTO(s.shop, "Local factory", "", "", ""));
            var dispatchUser = f.identity.register("matrix_dispatcher", "ContractPass#1234");
            var member = new Actor(dispatchUser.userId());
            s.supplierMember = member;
            s.tokens.put(member, dispatchUser.token());
            f.suppliers.setMembers(SELLER, f.key(),
                    new SupplierMembersSetRequestDTO(supplier.id(), Set.of(member.userId())));
            var drop = f.listings.wholesale(SELLER, f.key(),
                    new WholesaleCreate(s.shop, "matrix-drop", "matrix-drop-sku", "Drop", "GENERAL", "box", 1, 1,
                            offer.tiers(), "", Set.of(DeliveryMethod.SHIP), 0, "Fixture", offer.images(), 10, Map.of(),
                            "SUPPLIER_DROPSHIP", supplier.id(), "factory-sku", 300L));
            f.listings.reviewListing(REVIEWER, f.key(), new ListingReviewRequestDTO(drop.id(), 0, true, "checked"));
            f.makeSelfOperated();
            var closing = f.order(drop.id(), 1);
            var bank = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(closing.id(), "BANK"));
            var cancelled = s.write(BUYER, "order.cancel", new OrderIdRequestDTO(closing.id()),
                    Map.of("state", "CLOSING", "id", closing.id()), "NOT_FOUND");
            var buyerLine = (Map<?, ?>) ((List<?>) cancelled.get("lines")).get(0);
            assertEquals(Set.of("lineId", "listingId", "stockId", "contentVersion", "title", "quantity", "goodsCents",
                    "priceBasis", "disclosureSnapshot", "quotationId", "fulfillmentMode"), buyerLine.keySet());
            var publishedDrop = f.get(WholesaleOffer.class, drop.id());
            assertEquals(f.json.encode(publishedDrop.publicDisclosureMap()), buyerLine.get("disclosureSnapshot"));
            s.fields(BUYER, "order.cancel", "lines[].exact-buyer-fields|lines[].disclosureSnapshot.public-wholesale");
            var finance = s.write(FINANCE, "payment.closeUnpaid",
                    new CloseUnpaidRequestDTO(closing.id(), bank.id(), "unpaid"),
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
                    new DispatchShipRequestDTO(dispatch.id(), quantities, "SF", "SF", "matrix-dispatch"),
                    Map.of("dispatchId", dispatch.id(), "supplierId", supplier.id(), "quantities", quantities),
                    "FORBIDDEN");
            s.write(member, "shipment.correctTracking",
                    new CorrectTrackingRequestDTO((String) dispatched.get("id"), "SF", "SF", "factory-track",
                            "factory correction"),
                    Map.of("supplierId", supplier.id(), "trackingNo", "factory-track", "previousTrackingNo",
                            "matrix-dispatch"),
                    "FORBIDDEN");
            s.replayLater();
            f.suppliers.setMembers(SELLER, f.key(), new SupplierMembersSetRequestDTO(supplier.id(), Set.of()));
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
            s.api = MockMvcApiDriver.builder(f).withWechatShipping(sync).build();
            var result = s
                    .write(FINANCE, "wechatShipping.retry", new WechatShippingRetryRequestDTO(failed.id()),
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
            var req = s.as(new ApiCall("POST", "/api/commands/identity.deleteAccount", Map.of(),
                    Map.of("idempotency-key", f.key()),
                    f.json.encode(new AccountDeleteRequestDTO("DELETE"))), BUYER);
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
            var replay = s.send(req);
            assertEquals(401, replay.status());
            var body = (Map<?, ?>) f.json.parse(replay.bodyText());
            assertEquals("UNAUTHORIZED", body.get("code"));
            assertFalse(body.containsKey("data"));
            assertEquals(count, f.count(CommandReceipt.class));
            s.witness(req, BUYER, "replay", "UNAUTHORIZED", "error-only");
            s.witness(req, BUYER, "revoked", "UNAUTHORIZED", "session-revoked-by-deletion");
            var other = s.send(s.as(req, OTHER));
            assertEquals(409, other.status());
            var conflict = (Map<?, ?>) f.json.parse(other.bodyText());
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
                    new SupplierCreateRequestDTO(s.shop, "Fixture factory", "Contact", "12345", "local"),
                    Map.of("merchantId", s.shop, "contactPhone", "12345"), "FORBIDDEN");
            String id = (String) supplier.get("id");
            var issuedKey = f.suppliers.rotateApiKey(SELLER, id);
            var updated = s.write(SELLER, "supplier.update",
                    new SupplierUpdateRequestDTO(id, "Factory B", "Dock", "67890", "updated"),
                    Map.of("name", "Factory B", "apiKeyPrefix", issuedKey.apiKeyPrefix()), "FORBIDDEN");
            assertEquals(Set.of("id", "version", "merchantId", "name", "contactName", "contactPhone", "state",
                    "memberUserIds", "apiKeyPrefix", "note"), updated.keySet());
            s.fields(SELLER, "supplier.update", "exact-supplier-fields-with-issued-prefix");
            s.write(SELLER, "supplier.setMembers", new SupplierMembersSetRequestDTO(id, Set.of(BUYER.userId())),
                    Map.of("memberUserIds", List.of(BUYER.userId()), "merchantId", s.shop), "FORBIDDEN");
            s.write(SELLER, "supplier.revokeApiKey", new SupplierIdRequestDTO(id), Map.of("apiKeyPrefix", "", "id", id),
                    "FORBIDDEN");
            s.write(SELLER, "supplier.setState", new SupplierStateChangeRequestDTO(id, "DISABLED", "paused"),
                    Map.of("state", "DISABLED", "id", id), "FORBIDDEN");
            var profile = f.invoices.saveProfile(BUYER, f.key(),
                    new InvoiceProfileSaveRequestDTO(null, "NORMAL", "ENTERPRISE",
                            "Fixture Co", "91330100MA27X66666", "a@example.test", "", "", "", ""));
            var edit = new InvoiceProfileSaveRequestDTO(profile.id(), "SPECIAL", "ENTERPRISE", "Edited Co",
                    profile.taxId(),
                    "b@example.test", "Fixture Bank", "fixture-account", "Fixture address", "12345");
            s.write(BUYER, "invoice.profileSave", edit, Map.of("title", "Edited Co", "taxId", profile.taxId(), "email",
                    "b@example.test", "ownerId", BUYER.userId(), "bankName", edit.bankName(), "bankAccount",
                    edit.bankAccount(), "registerAddress", edit.registerAddress(), "registerPhone",
                    edit.registerPhone()), "NOT_FOUND");
            s.write(BUYER, "invoice.profileDelete", new InvoiceProfileDeleteRequestDTO(profile.id()),
                    Map.of("state", "DELETED", "id", profile.id()), "NOT_FOUND");
            var meta = s.write(FINANCE, "evidence.upload",
                    new EvidenceUploadRequestDTO("application/pdf", PDF, "INVOICE"),
                    Map.of("mediaType", "application/pdf", "purpose", "INVOICE", "ownerId", FINANCE.userId()),
                    "FORBIDDEN");
            assertEquals(
                    Set.of("id", "version", "ownerId", "mediaType", "purpose", "sizeBytes", "sha256", "createdAt",
                            "publicUrl"),
                    meta.keySet());
            assertNull(meta.get("publicUrl"));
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
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(after.id(), false, "declined"));
            f.after.dispute(BUYER, f.key(), new AfterSalesDisputeRequestDTO(after.id(), "review evidence"));
            var req = s.as(new ApiCall("POST", "/api/commands/aftersales.review", Map.of(),
                    Map.of("idempotency-key", f.key()),
                    f.json.encode(new AfterSalesReviewRequestDTO(after.id(), true, "evidence accepted"))), SUPPORT);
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
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(SUPPORT.userId(), Set.of()));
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
            var quote = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(lot.id(), 1, "buyer request"));
            var apt = f.appointments.appointment(BUYER, f.key(),
                    new AppointmentCreateRequestDTO(lot.id(), f.time.instant().plusSeconds(500), "buyer viewing"));
            s.write(s.staff, "appointment.cancel", new AppointmentIdRequestDTO(apt.id()),
                    Map.of("state", "CANCELLED", "ownerId", BUYER.userId()), "FORBIDDEN");
            s.write(s.staff, "quotation.withdraw", new QuoteIdRequestDTO(quote.id()),
                    Map.of("state", "WITHDRAWN", "ownerId", BUYER.userId()), "FORBIDDEN");
            s.write(REVIEWER, "listing.suspend", new ListingSuspendRequestDTO(lot.id(), "catalog review"),
                    Map.of("state", "SUSPENDED", "targetId", lot.id()), "FORBIDDEN");
            var o = f.order(f.offer(1, 1, 2).id(), 1);
            f.paid(o);
            var after = f.refund(o, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(after.id(), true, "accepted"));
            var refund = s.write(FINANCE, "refund.request", new AfterSalesIdRequestDTO(after.id()),
                    Map.of("requestedBy", FINANCE.userId(), "afterSalesId", after.id()), "FORBIDDEN");
            var confirm = new RefundConfirmRequestDTO((String) refund.get("id"), "matrix-independent",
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
                    new InvoiceProfileSaveRequestDTO(null, "NORMAL", "PERSONAL", "Local buyer", "",
                            "person@example.test", "", "",
                            "", ""),
                    Map.of("ownerId", BUYER.userId(), "email", "person@example.test", "title", "Local buyer"), null);
            var meta = s.write(BUYER, "evidence.upload", new EvidenceUploadRequestDTO("image/png", PNG, "AFTERSALES"),
                    Map.of("ownerId", BUYER.userId(), "purpose", "AFTERSALES", "mediaType", "image/png"), null);
            assertEquals(s.f.s.security.hashBytes(Base64.getDecoder().decode(PNG)), meta.get("sha256"));
            s.fields(BUYER, "evidence.upload", "sha256");
            s.revokeAndCheck();
        }
    }

    /** 独立验证非 Legacy 场景下 WAREHOUSE_RECEIPT 凭证上传与下载 ACL（含撤权后失效）。 */
    @Test
    void warehouseReceiptEvidenceUploadDownloadAcl() {
        try (var s = new Scenario()) {
            var receipt = s.write(SUPPORT, "evidence.upload",
                    new EvidenceUploadRequestDTO("application/pdf", PDF, "WAREHOUSE_RECEIPT"),
                    Map.of("ownerId", SUPPORT.userId(), "purpose", "WAREHOUSE_RECEIPT", "mediaType",
                            "application/pdf"),
                    "FORBIDDEN");
            String documentId = (String) receipt.get("id");
            var download = new ApiCall("GET", "/api/evidence/" + documentId, Map.of(), Map.of(), "");
            for (var actor : List.of(SUPPORT, REVIEWER)) {
                var response = s.send(s.as(download, actor));
                assertEquals(200, response.status());
                assertArrayEquals(Base64.getDecoder().decode(PDF), response.body());
            }
            for (var actor : List.of(BUYER, SELLER, OTHER)) {
                s.denied(s.as(download, actor), "NOT_FOUND");
            }
            s.revokeAndCheck();
            s.denied(s.as(download, SUPPORT), "NOT_FOUND");
        }
    }

    /** 验证剩余 2 条退役历史命令在原生 MockMvcApiDriver 下保持独立鉴权拒绝、422 业务闭环拒绝与撤权后 403，且零回执零变更。 */
    @Test
    void retiredLegacyCommandsMatrix() {
        try (var s = new Scenario()) {
            var f = s.f;
            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 2);
            f.paid(order);
            String lineId = order.lines().get(0).lineId();
            var shipment = f.ship(order, 1);
            String buyerProof = f.proof(BUYER, "AFTERSALES").id();
            var afterSales = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    order.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "部分仅退款", List.of(buyerProof),
                    "PRE_RECEIPT", null));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(afterSales.id(), true, "同意"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(afterSales.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(refund.id(), "REF-MATRIX-RETIRE-1", refund.amountCents()));
            InventoryItem stockBefore = f.get(InventoryItem.class, offer.id());

            var retiredRequests = List.of(
                    s.writeRetired(SUPPORT, "aftersales.attributeRefundSource",
                            new AttributeRefundSourceRequestDTO(afterSales.id(), lineId, "UNSHIPPED", 1, buyerProof,
                                    "退役矩阵验证"),
                            "HISTORICAL_REFUND_QUANTITY_EXCEEDED"),
                    s.writeRetired(SUPPORT, "shipment.attributeHistoricalRefund",
                            new AttributeHistoricalRefundRequestDTO(shipment.id(), lineId, 1, "退役矩阵验证"),
                            "HISTORICAL_REFUND_QUANTITY_EXCEEDED"));
            assertEquals(stockBefore, f.get(InventoryItem.class, offer.id()));

            // 撤销独立仲裁平台角色后，2 条退役命令必须一律返回 403 且不生成命令回执
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(SUPPORT.userId(), Set.of()));
            long receiptsAfterRevoke = f.count(CommandReceipt.class);
            for (var req : retiredRequests) {
                s.denied(req, "FORBIDDEN");
                s.witness(req, SUPPORT, "revoked", "FORBIDDEN", "error-only");
            }
            assertEquals(receiptsAfterRevoke, f.count(CommandReceipt.class));
        }
    }
}
