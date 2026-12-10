package com.yifulu.market.verification;
import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.cart.CartChangeRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.fulfillment.DispatchShipRequestDTO;
import com.yifulu.market.api.dto.fulfillment.PickupLookupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.fulfillment.SupplierApiShipRequestDTO;
import com.yifulu.market.api.dto.fulfillment.WaybillIssueRequestDTO;
import com.yifulu.market.api.dto.identity.CredentialsRequestDTO;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleCreateRequestDTO;
import com.yifulu.market.api.dto.identity.UserStatusChangeRequestDTO;
import com.yifulu.market.api.dto.identity.WechatCodeRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierIdRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierMembersSetRequestDTO;
import com.yifulu.market.api.dto.payment.CloseUnpaidRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceIssueRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileSaveRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentReferenceRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.api.dto.payment.RefundReferenceRequestDTO;
import com.yifulu.market.api.dto.payment.SimulatedPaymentRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import com.yifulu.market.cases.*;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory;
import com.yifulu.market.verification.MockMvcApiDriver.ApiResponse;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.MediaType;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class SpecialRouteContractTest {
    private record ApiCall(
            String method, String path, Map<String, String> query, Map<String, String> headers, String body) {}

    private final MarketTestWorld f = new MarketTestWorld();
    private MockMvcApiDriver api = MockMvcApiDriver.of(f);
    private final String shop = f.merchant.id();
    private static final String PASSWORD = "ContractPass#1234";

    @TempDir
    Path directory;

    @AfterEach
    void close() {
        f.close();
    }

    private record User(Actor actor, String token) {}
    private User user(String login) {
        var account = f.identity.register(login, PASSWORD);
        return new User(new Actor(account.userId()), account.token());
    }
    private String openShop(User owner) {
        var merchant = f.merchantCases.apply(owner.actor(), f.key(), new MerchantApplyRequestDTO("Other shop",
                f.proof(owner.actor(), "QUALIFICATION").id(), Set.of("GENERAL")));
        f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                new Commands.MerchantReview(merchant.id(), true, "ok", "other-payee"));
        return merchant.id();
    }
    private void member(User staff, Set<String> roles) {
        f.merchantCases.member(SELLER, f.key(), new MemberChangeRequestDTO(shop, staff.actor().userId(), roles));
    }
    private void finance(User user, boolean grant) {
        f.identity.grant(ADMIN, f.key(),
                new RoleChangeRequestDTO(user.actor().userId(), grant ? Set.of("FINANCE") : Set.of()));
    }
    private TradeOrder order(User buyer, String listing, String method) {
        var quote = f.checkout.preview(buyer.actor(), f.key(),
                new Commands.Preview(List.of(new Commands.Selection(listing, 1, "")), delivery(method)));
        return f.checkout.place(buyer.actor(), f.key(), Commands.PlaceOrder.fromQuote(quote));
    }
    private ApiResponse send(ApiCall req) {
        return api.send(req.method(), req.path(), req.query(), req.headers(), req.body(), "local");
    }
    private ApiResponse call(String method, String path, Map<String, String> params, User user, Object body) {
        return api.send(method, path, params,
                user == null ? Map.of() : Map.of("authorization", "Bearer " + user.token()),
                body == null ? "" : f.json.encode(body), "local");
    }
    private ApiResponse get(String path, User user) {
        return call("GET", path, Map.of(), user, null);
    }
    private ApiResponse post(String path, User user, Object body) {
        return call("POST", path, Map.of(), user, body);
    }
    private Object data(ApiResponse r) {
        var envelope = (Map<?, ?>) f.json.parse(r.bodyText());
        assertEquals(200, r.status(), () -> String.valueOf(envelope.get("code")));
        if (envelope.containsKey("txOutcome")) {
            assertEquals(Set.of("requestId", "txOutcome", "replayed", "data"), envelope.keySet());
            assertEquals("COMMITTED", envelope.get("txOutcome"));
        } else {
            assertEquals(Set.of("requestId", "data"), envelope.keySet());
        }
        return envelope.get("data");
    }
    private Map<?, ?> fields(ApiResponse r) {
        return (Map<?, ?>) data(r);
    }
    private void denied(ApiResponse r, int status) {
        assertEquals(status, r.status(), r::bodyText);
        var error = (Map<?, ?>) f.json.parse(r.bodyText());
        assertTrue(error.containsKey("code"));
        assertFalse(error.containsKey("data"));
    }
    private void image(ApiResponse r, String cache) {
        assertEquals(200, r.status());
        assertEquals("image/png", r.contentType());
        assertEquals(cache, r.headers().get("Cache-Control"));
        assertEquals("nosniff", r.headers().get("X-Content-Type-Options"));
        assertArrayEquals(Base64.getDecoder().decode(PNG), r.body());
    }
    private User loginResult(Map<?, ?> result) {
        assertEquals(Set.of("userId", "token", "platformRoles"), result.keySet());
        var token = (String) result.get("token");
        var actor = f.identity.authenticate(token);
        assertEquals(actor.userId(), result.get("userId"));
        assertEquals(List.of(), result.get("platformRoles"));
        return new User(actor, token);
    }

    @Test
    void credentialsAndPersonalViewsFollowTheCurrentAccount() {
        var credentials = new CredentialsRequestDTO("contract_login", PASSWORD);
        var registered = loginResult(fields(post("/api/auth/register", null, credentials)));
        var logged = loginResult(fields(post("/api/auth/login", null, credentials)));
        assertEquals(registered.actor(), logged.actor());
        assertNotEquals(registered.token(), logged.token());
        var other = user("contract_other");
        String second = openShop(other);
        member(logged, Set.of("FULFILLMENT"));
        var myScopes = (List<?>) fields(get("/api/me", logged)).get("merchants");
        var otherScopes = (List<?>) fields(get("/api/me", other)).get("merchants");
        assertEquals(List.of(shop), myScopes.stream().map(m -> ((Map<?, ?>) m).get("id")).toList());
        assertEquals(List.of(second), otherScopes.stream().map(m -> ((Map<?, ?>) m).get("id")).toList());
        var memberScope = (Map<?, ?>) myScopes.get(0);
        assertEquals(false, memberScope.get("owner"));
        assertEquals(List.of("FULFILLMENT"), memberScope.get("roles"));
        assertEquals(true, ((Map<?, ?>) otherScopes.get(0)).get("owner"));
        var offer = f.offer(1, 1, 5);
        f.cart.cart(logged.actor(), f.key(), new CartChangeRequestDTO(offer.id(), 1, -1));
        assertEquals(logged.actor().userId(), fields(get("/api/me", logged)).get("id"));
        assertEquals(other.actor().userId(), fields(get("/api/me", other)).get("id"));
        var cart = fields(get("/api/cart", logged));
        assertEquals(logged.actor().userId(), cart.get("ownerId"));
        var groups = (List<?>) cart.get("merchantGroups");
        assertEquals(1, groups.size());
        var group = (Map<?, ?>) groups.get(0);
        assertEquals(shop, group.get("merchantId"));
        assertEquals(BigDecimal.ONE, group.get("selectedCount"));
        var lines = (List<?>) group.get("lines");
        assertEquals(1, lines.size());
        var line = (Map<?, ?>) lines.get(0);
        assertEquals(offer.id(), line.get("listingId"));
        assertEquals(BigDecimal.ONE, line.get("quantity"));
        assertEquals(BigDecimal.valueOf(offer.tierPrice(1)), line.get("unitPriceCents"));
        assertEquals(offer.specs(), line.get("specs"));
        assertEquals(List.of(), fields(get("/api/cart", other)).get("items"));
        assertEquals(Map.of("loggedOut", true), fields(post("/api/auth/logout", logged, null)));
        denied(post("/api/auth/logout", logged, null), 401);
        denied(get("/api/me", logged), 401);
        denied(get("/api/cart", logged), 401);
        assertEquals(other.actor().userId(), fields(get("/api/me", other)).get("id"));
        f.identity.changeStatus(ADMIN, f.key(),
                new UserStatusChangeRequestDTO(logged.actor().userId(), false, "disabled"));
        denied(post("/api/auth/login", null, credentials), 401);
    }

    @Test
    void wechatLoginRequiresAnEnabledLinkedAccount() {
        var service = new IdentityCases(f.s, code -> "fixture-openid", f.authorization);
        var loginApi = MockMvcApiDriver.builder(f).withIdentity(service).build();
        String body = f.json.encode(new WechatCodeRequestDTO("fixture-code"));
        var owner = loginResult(fields(loginApi.post("/api/auth/wechat", body)));
        f.identity.changeStatus(ADMIN, f.key(),
                new UserStatusChangeRequestDTO(owner.actor().userId(), false, "disabled"));
        denied(loginApi.post("/api/auth/wechat", body), 403);
    }

    @Test
    void publishedCatalogSeparatesShopsAndPublicImages() {
        var other = user("second_catalog_owner");
        var second = openShop(other);
        var item = f.offer(1, 1, 10);
        var secondImg = f.proof(other.actor(), "PRODUCT");
        var secondItem = f.listings.wholesale(other.actor(), f.key(), new Commands.WholesaleCreate(second,
                "second-spu", "second-sku", "Second offer", "GENERAL", "unit", 1, 1, item.tiers(), "",
                Set.of(DeliveryMethod.SHIP), 0, "spec", List.of(secondImg.id()), 2));
        f.listings.reviewListing(REVIEWER, f.key(),
                new ListingReviewRequestDTO(secondItem.id(), secondItem.version(), true, "ok"));
        for (var product : List.of(item, secondItem)) {
            var page = fields(call("GET", "/api/catalog", Map.of("merchantId", product.merchantId()), null, null));
            var entries = (List<?>) page.get("items");
            assertEquals(1, entries.size());
            var row = (Map<?, ?>) entries.get(0);
            assertEquals(product.id(), row.get("id"));
            assertEquals(product.merchantId(), row.get("merchantId"));
            assertFalse(row.containsKey("supplierCostCents"));
            assertEquals(product.merchantId(), fields(get("/api/catalog/" + product.id(), null)).get("merchantId"));
            assertEquals(product.merchantId(),
                    fields(get("/api/shops/" + product.merchantId(), null)).get("merchantId"));
        }
        var categories = (List<?>) data(get("/api/categories", null));
        assertTrue(categories.stream().anyMatch(v -> "GENERAL".equals(((Map<?, ?>) v).get("code"))));
        image(get("/api/media/" + item.id() + "/" + item.images().get(0), null), "no-store");
        denied(get("/api/media/" + item.id() + "/" + secondImg.id(), null), 404);
        f.listings.suspendListing(SELLER, f.key(), new ListingSuspendRequestDTO(item.id(), "withdrawn"));
        denied(get("/api/catalog/" + item.id(), null), 422);
        denied(get("/api/media/" + item.id() + "/" + item.images().get(0), null), 422);
        assertEquals(List.of(),
                fields(call("GET", "/api/catalog", Map.of("merchantId", shop), null, null)).get("items"));
    }

    @Test
    void privateFilesDistinguishOrderScopeAndPaymentEvidence() {
        f.makeSelfOperated();
        var buyer = user("image_owner");
        var visitor = user("image_visitor");
        var secondOwner = user("other_shop_images");
        openShop(secondOwner);
        var staff = user("image_staff");
        member(staff, Set.of("FULFILLMENT"));
        var item = f.offer(1, 1, 3);
        var order = order(buyer, item.id(), "SHIP");
        String path = "/api/order-media/" + order.id() + "/" + item.images().get(0);
        image(get(path, buyer), "private, no-store");
        image(get(path, staff), "private, no-store");
        denied(get(path, secondOwner), 404);
        denied(get(path, visitor), 404);
        denied(get("/api/order-media/" + order.id() + "/" + f.proof(buyer.actor(), "PAYMENT").id(), buyer), 404);
        member(staff, Set.of());
        denied(get(path, staff), 404);

        f.paid(order);
        var profile = f.invoices.saveProfile(buyer.actor(), f.key(), new InvoiceProfileSaveRequestDTO(null,
                "NORMAL", "ENTERPRISE", "Fixture company", "91330100MA27X66666", "owner@example.test", "", "", "", ""));
        var invoice = f.invoices.request(buyer.actor(), f.key(),
                InvoiceRequestCreateRequestDTO.fromProfile(order.id(), profile.id()));
        var pdf = f.invoicePdf(FINANCE);
        f.invoices.issue(FINANCE, f.key(), new InvoiceIssueRequestDTO(invoice.id(), "FIXTURE-001", pdf.id()));
        String pdfPath = "/api/evidence/" + pdf.id();
        var download = get(pdfPath, buyer);
        assertEquals(200, download.status());
        assertEquals("application/pdf", download.contentType());
        assertArrayEquals(Base64.getDecoder().decode(PDF), download.body());
        assertEquals("attachment; filename=\"" + pdf.id() + ".pdf\"", download.headers().get("Content-Disposition"));
        denied(get(pdfPath, secondOwner), 404);
        denied(get(pdfPath, visitor), 404);

        var voucher = f.proof(buyer.actor(), "PAYMENT");
        path = "/api/evidence/" + voucher.id();
        image(get(path, buyer), "no-store");
        denied(get(path, secondOwner), 404);
        denied(get(path, visitor), 404);
        finance(staff, true);
        image(get(path, staff), "no-store");
        finance(staff, false);
        denied(get(path, staff), 404);
    }

    @Test
    void pickupCodesRemainBoundToOwnerAndCurrentShopClerk() {
        var owner = user("pickup_owner");
        var clerk = user("pickup_clerk");
        var outsider = user("pickup_other");
        var secondOwner = user("pickup_shopowner");
        String second = openShop(secondOwner);
        var item = f.offer(1, 1, 4);
        var order = order(owner, item.id(), "PICKUP");
        f.paid(order);
        var shipment = f.ship(order, 1);
        String path = "/api/pickup-code/" + shipment.id();
        var result = fields(get(path, owner));
        assertEquals(Set.of("code"), result.keySet());
        String code = (String) result.get("code");
        assertEquals(f.fulfill.pickupCode(owner.actor(), shipment.id()), code);
        denied(get(path, outsider), 404);
        denied(get(path, secondOwner), 404);
        var lookup = new PickupLookupRequestDTO(shop, code);
        var role = f.authorization.create(SELLER, f.key(),
                new RoleCreateRequestDTO("MERCHANT", shop, "PICKUP_CONTRACT",
                        "Clerk", Set.of("merchant.pickup.verify")));
        var binding = new RoleBindingChangeRequestDTO(clerk.actor().userId(), role.id(), "MERCHANT", shop, true);
        f.authorization.bind(SELLER, f.key(), binding);
        var view = fields(post("/api/pickup-code/lookup", clerk, lookup));
        assertEquals(f.json.parse(f.json.encode(f.fulfill.lookupPickupByCode(clerk.actor(), shop, code))), view);
        assertEquals(order.delivery().phone(), view.get("phone"));
        denied(post("/api/pickup-code/lookup", outsider, lookup), 403);
        denied(post("/api/pickup-code/lookup", secondOwner, lookup), 403);
        denied(post("/api/pickup-code/lookup", secondOwner, new PickupLookupRequestDTO(second, code)), 422);
        f.authorization.bind(SELLER, f.key(),
                new RoleBindingChangeRequestDTO(clerk.actor().userId(), role.id(), "MERCHANT", shop, false));
        denied(post("/api/pickup-code/lookup", clerk, lookup), 403);
        f.identity.logout(owner.token());
        denied(get(path, owner), 401);
    }

    @Test
    void logisticsAndDashboardRecheckMerchantMembership() {
        var staff = user("ship_staff");
        member(staff, Set.of("FULFILLMENT"));
        var outsider = user("ship_outsider");
        var secondOwner = user("ship_other_owner");
        openShop(secondOwner);
        var order = f.order(f.offer(1, 1, 3).id(), 2);
        f.paid(order);
        var shipment = f.ship(order, 1);
        enableSimulatedLogistics();
        String track = "/api/shipments/" + shipment.id() + "/tracking";
        String waybill = "/api/waybills/issue";
        var issue = new WaybillIssueRequestDTO(shop, order.id(), "", "", "SF");
        var tracking = fields(get(track, staff));
        assertEquals(shipment.trackingNo(), tracking.get("trackingNo"));
        var event = (Map<?, ?>) ((List<?>) tracking.get("events")).get(0);
        assertEquals(Set.of("time", "status", "description", "location"), event.keySet());
        String batchKey = f.key();
        var issued = fields(keyedWaybill(staff, issue, batchKey));
        assertEquals("SF", issued.get("carrierCode"));
        assertEquals("SIMULATOR", issued.get("provider"));
        assertEquals(Set.of("provider", "waybillId", "carrierCode", "trackingNo", "printPayload"), issued.keySet());
        var label = (Map<?, ?>) f.json.parse((String) issued.get("printPayload"));
        assertEquals(issued.get("trackingNo"), label.get("trackingNo"));
        assertEquals(order.delivery().phone(), label.get("receiverPhone"));
        assertEquals(order.delivery().address(), label.get("receiverAddress"));
        f.ship(order, 1);
        assertEquals(issued, fields(keyedWaybill(staff, issue, batchKey)));
        denied(post(waybill, staff, new WaybillIssueRequestDTO(shop, order.id(), "", "", "OTHER")), 422);
        var scope = Map.of("scope", "merchant", "merchantId", shop);
        var dashboard = fields(call("GET", "/api/dashboard", scope, staff, null));
        assertEquals(shop, dashboard.get("merchantId"));
        assertEquals(1L, ((java.math.BigDecimal) dashboard.get("paidOrders")).longValueExact());
        assertEquals(order.totalCents(), ((java.math.BigDecimal) dashboard.get("paidGmvCents")).longValueExact());
        member(staff, Set.of());
        for (var account : List.of(staff, outsider, secondOwner)) {
            denied(get(track, account), 404);
            denied(keyedWaybill(account, issue, batchKey), 403);
            denied(post(waybill, account, issue), 403);
            denied(call("GET", "/api/dashboard", scope, account, null), 403);
        }
    }

    private ApiResponse keyedWaybill(User operator, WaybillIssueRequestDTO request, String batchKey) {
        return api.send("POST", "/api/waybills/issue", Map.of(),
                Map.of("authorization", "Bearer " + operator.token(), "idempotency-key", batchKey),
                f.json.encode(request), "local");
    }

    @Test
    void legacyWaybillRequestsFollowTheWarehouseShippingProgress() {
        var operator = user("legacy_shipper");
        member(operator, Set.of("FULFILLMENT"));
        var order = f.order(f.offer(1, 1, 3).id(), 2);
        f.paid(order);
        enableSimulatedLogistics();
        var request = new WaybillIssueRequestDTO(shop, order.id(), "", "", "SF");
        String path = "/api/waybills/issue";
        var first = fields(post(path, operator, request));
        assertEquals(first, fields(post(path, operator, request)));
        f.ship(order, 1);
        var second = fields(post(path, operator, request));
        assertNotEquals(first.get("trackingNo"), second.get("trackingNo"));
        assertEquals(second, fields(post(path, operator, request)));
        f.ship(order, 1);
        denied(post(path, operator, request), 422);
    }

    private String platformRole(User user, String code, String permission) {
        var role = f.authorization.create(ADMIN, f.key(), new RoleCreateRequestDTO("PLATFORM", "", code, code,
                Set.of(permission)));
        bindPlatform(user, role.id(), true);
        return role.id();
    }
    private void bindPlatform(User user, String roleId, boolean active) {
        f.authorization.bind(ADMIN, f.key(), new RoleBindingChangeRequestDTO(user.actor().userId(),
                roleId, "PLATFORM", "", active));
    }

    @Test
    void dashboardFinanceQueuesAndAmountsFollowIndependentGrants() {
        var checker = user("overview_checker");
        platformRole(checker, "OVERVIEW_VERIFY", "platform.payment.verify");
        var scope = Map.of("scope", "platform", "window", "all");
        var order = f.order(f.offer(1, 1, 3).id(), 1);
        f.paid(order);
        var finance = platformRole(checker, "OVERVIEW_RECONCILE", "platform.reconciliation.read");
        var withAmounts = fields(call("GET", "/api/dashboard", scope, checker, null));
        assertEquals(BigDecimal.valueOf(order.totalCents()), withAmounts.get("confirmedPaymentCents"));
        assertEquals(withAmounts.get("confirmedPaymentCents"), withAmounts.get("netPaidCents"));
        bindPlatform(checker, finance, false);
        var onlyQueues = fields(call("GET", "/api/dashboard", scope, checker, null));
        for (String queue : List.of("pendingPayments", "pendingRefunds", "pendingInvoices",
                "pendingRedFlushVerifications"))
            assertEquals(BigDecimal.ZERO, onlyQueues.get(queue));
        for (String financial : List.of("confirmedPaymentCents", "refundedCents", "netPaidCents",
                "reconciliationMismatches"))
            assertFalse(onlyQueues.containsKey(financial));
    }

    @Test
    void adjudicatorCanReadShipmentListAndDetailUntilRevoked() {
        var order = f.order(f.offer(1, 1, 3).id(), 1);
        f.paid(order);
        var shipment = f.ship(order, 1);
        var reviewer = user("shipment_adjudicator");
        var role = platformRole(reviewer, "PACKAGE_READER", "platform.aftersales.decide");
        var scope = Map.of("scope", "platform", "view", "shipments");
        var page = fields(call("GET", "/api/query", scope, reviewer, null));
        var path = "/api/resources/shipments/" + shipment.id();
        assertEquals(List.of(fields(get(path, reviewer))), page.get("items"));
        assertFalse(fields(get(path, reviewer)).containsKey("pickupHash"));
        bindPlatform(reviewer, role, false);
        denied(call("GET", "/api/query", scope, reviewer, null), 403);
        denied(get(path, reviewer), 404);
    }

    @Test
    void bankCloseReceiptUsesCurrentVerificationAndCostPermissions() {
        f.makeSelfOperated();
        var buyer = user("bank_close_owner");
        var checker = user("bank_close_checker");
        var verify = platformRole(checker, "CLOSE_BANK", "platform.payment.verify");
        var reconcile = platformRole(checker, "READ_COST", "platform.reconciliation.read");
        var supplier = f.suppliers.create(SELLER, f.key(),
                new SupplierCreateRequestDTO(shop, "Close factory", "", "", ""));
        var order = order(buyer, dropshipOffer(supplier.id()).id(), "SHIP");
        var payment = f.pay.create(buyer.actor(), f.key(), new PaymentCreateRequestDTO(order.id(), "BANK"));
        f.pay.cancel(buyer.actor(), f.key(), new OrderIdRequestDTO(order.id()));
        var request = new ApiCall("POST", "/api/commands/payment.closeUnpaid", Map.of(),
                Map.of("authorization", "Bearer " + checker.token(), "idempotency-key", f.key()),
                f.json.encode(new CloseUnpaidRequestDTO(order.id(), payment.id(), "bank checked")));
        var financeView = fields(send(request));
        assertCloseView(financeView, order, false, true);
        PublishedCommandFields.check(request.path(), financeView);
        var malformed = new HashMap<Object, Object>(financeView);
        malformed.remove("delivery");
        assertThrows(AssertionError.class, () -> PublishedCommandFields.check(request.path(), malformed));
        var ambiguous = new HashMap<Object, Object>(financeView);
        ambiguous.put("lines", List.of());
        assertThrows(AssertionError.class, () -> PublishedCommandFields.check(request.path(), ambiguous));
        bindPlatform(checker, reconcile, false);
        var verificationView = fields(send(request));
        assertCloseView(verificationView, order, false, false);
        PublishedCommandFields.check(request.path(), verificationView);
        bindPlatform(checker, verify, false);
        denied(send(request), 403);
    }

    private void assertCloseView(Map<?, ?> result, TradeOrder order, boolean owner, boolean costs) {
        assertEquals(order.id(), result.get("id"));
        assertEquals("CANCELLED", result.get("state"));
        var line = (Map<?, ?>) ((List<?>) result.get("lines")).get(0);
        for (var field : List.of("supplierId", "supplierSkuCode", "supplierCostCents")) {
            assertEquals(costs, line.containsKey(field), field);
            if (!costs)
                assertFalse(f.json.encode(result).contains(field), field);
        }
        if (!order.lines().get(0).supplierSkuCode().isEmpty()) {
            if (costs) {
                assertEquals(order.lines().get(0).supplierId(), line.get("supplierId"));
                assertEquals("REPORT-SKU", line.get("supplierSkuCode"));
                assertEquals(BigDecimal.valueOf(1250), line.get("supplierCostCents"));
            } else {
                assertFalse(f.json.encode(result).contains("REPORT-SKU"));
                assertFalse(f.json.encode(result).contains(order.lines().get(0).supplierId()));
            }
        }
        var contact = (Map<?, ?>) result.get("delivery");
        if (owner) {
            assertEquals(order.delivery().phone(), contact.get("phone"));
            assertEquals(order.delivery().address(), contact.get("address"));
        } else {
            assertFalse(f.json.encode(result).contains(order.delivery().phone()));
            assertEquals("", contact.get("receiver"));
            assertEquals("", contact.get("address"));
        }
    }

    @Test
    void orderAndDispatchFieldsFollowCurrentPlatformGrantsAcrossDetailAndList() {
        var checker = user("order_field_checker");
        var verify = platformRole(checker, "VERIFY_ORDER", "platform.payment.verify");
        var supplier = f.suppliers.create(SELLER, f.key(),
                new SupplierCreateRequestDTO(shop, "Factory", "", "", ""));
        var order = f.order(dropshipOffer(supplier.id()).id(), 1);
        f.paid(order);
        var orderRow = platformRow(checker, "orders", order.id());
        var redacted = f.json.encode(orderRow);
        for (String privateValue : List.of(order.delivery().address(), order.delivery().receiver(),
                order.delivery().phone(), supplier.id(), "REPORT-SKU"))
            assertFalse(redacted.contains(f.json.encode(privateValue)), privateValue);
        var orderRead = platformRole(checker, "ORDER_OPERATIONS", "platform.order.read");
        var operations = platformRow(checker, "orders", order.id());
        assertEquals(order.delivery().address(), ((Map<?, ?>) operations.get("delivery")).get("address"));
        var line = (Map<?, ?>) ((List<?>) operations.get("lines")).get(0);
        assertEquals("REPORT-SKU", line.get("supplierSkuCode"));
        assertNull(line.get("supplierCostCents"));
        var finance = platformRole(checker, "DISPATCH_COST", "platform.reconciliation.read");
        var dispatchId = (String) ((Map<?, ?>) ((List<?>) fields(call("GET", "/api/query",
                Map.of("scope", "platform", "view", "dispatches"), checker, null)).get("items")).get(0)).get("id");
        var full = platformRow(checker, "dispatches", dispatchId);
        assertEquals(BigDecimal.valueOf(1250),
                ((Map<?, ?>) ((List<?>) full.get("lines")).get(0)).get("supplierCostCents"));
        bindPlatform(checker, finance, false);
        var limited = platformRow(checker, "dispatches", dispatchId);
        assertNull(((Map<?, ?>) ((List<?>) limited.get("lines")).get(0)).get("supplierCostCents"));
        assertEquals(full.get("shippableQty"), limited.get("shippableQty"));
        bindPlatform(checker, orderRead, false);
        assertEquals(orderRow, platformRow(checker, "orders", order.id()));
        denied(get("/api/resources/dispatches/" + dispatchId, checker), 404);
        bindPlatform(checker, verify, false);
        denied(get("/api/resources/orders/" + order.id(), checker), 404);
    }

    private Map<?, ?> platformRow(User reader, String view, String id) {
        var detail = fields(get("/api/resources/" + view + "/" + id, reader));
        var page = fields(call("GET", "/api/query", Map.of("view", view, "scope", "platform"), reader, null));
        assertEquals(List.of(detail), page.get("items"));
        return detail;
    }

    private void enableSimulatedLogistics() {
        api = MockMvcApiDriver.builder(f)
                .withLogistics(new LogisticsQueryCases(f.s, LogisticsAdapterFactory.trackingFromEnvironment(
                        Map.of("LOGISTICS_TRACKING_PROVIDER", "SIMULATOR"), false, f.json, f.time, null),
                        LogisticsAdapterFactory.waybillFromEnvironment(
                                Map.of("WAYBILL_PROVIDER", "SIMULATOR"), false, f.json, null)))
                .build();
    }

    private WholesaleOffer dropshipOffer(String supplierId) {
        return dropshipOffer(supplierId, "sku", 1250L);
    }

    private WholesaleOffer dropshipOffer(String supplierId, String sku, Long unitCostCents) {
        var item = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(shop, "spu", sku,
                "Test product", "GENERAL", "unit", 1, 1, List.of(new WholesaleOffer.Tier(1, 1600)), "",
                Set.of(DeliveryMethod.SHIP), 0, "spec", List.of(f.proof(SELLER, "PRODUCT").id()), 4, Map.of(),
                "SUPPLIER_DROPSHIP", supplierId, "REPORT-SKU", unitCostCents));
        f.listings.reviewListing(REVIEWER, f.key(),
                new ListingReviewRequestDTO(item.id(), item.version(), true, "ok"));
        return item;
    }

    private ApiCall supplierRequest(String supplier, String key, Object payload) {
        return new ApiCall("POST", "/api/supplier-api/shipments", Map.of(),
                Map.of("x-supplier-id", supplier, "x-supplier-key", key), f.json.encode(payload));
    }

    @Test
    void supplierReportDistinguishesMissingCostFromZeroAndIncompleteTotals() {
        var buyer = user("supplier_cost_buyer");
        var staff = user("supplier_cost_reader");
        member(staff, Set.of("FULFILLMENT"));
        String path = "/api/reports/supplier-reconciliation";

        for (Long cost : Arrays.asList(850L, 0L, null)) {
            var supplier = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreateRequestDTO(shop, "Factory " + cost, "", "", ""));
            f.suppliers.setMembers(SELLER, f.key(),
                    new SupplierMembersSetRequestDTO(supplier.id(), Set.of(OTHER.userId())));
            var item = dropshipOffer(supplier.id(), "sku-" + cost, cost);
            var order = order(buyer, item.id(), "SHIP");
            assertEquals(cost, order.lines().get(0).supplierCostCents());
            f.paid(order);
            var dispatch = (FulfillmentDispatch) f.query.list(SELLER, "dispatches", "merchant", shop,
                    supplier.id(), null, null).items().get(0);
            assertEquals(cost, dispatch.lines().get(0).supplierCostCents());
            var shipment = f.fulfill.dispatchShip(OTHER, f.key(), new DispatchShipRequestDTO(dispatch.id(),
                    Map.of(item.id(), 1), "SF", "SF", "SF" + item.id()));
            f.fulfill.receive(buyer.actor(), f.key(), new ReceiveRequestDTO(shipment.id(), shipment.quantities()));

            var scope = Map.of("merchantId", shop, "supplierId", supplier.id());
            var report = fields(call("GET", path, scope, staff, null));
            var row = (Map<?, ?>) ((List<?>) report.get("rows")).get(0);
            var summary = (Map<?, ?>) report.get("summary");
            var combined = (Map<?, ?>) fields(call("GET", path, Map.of("merchantId", shop), staff, null))
                    .get("summary");
            var csv = call("GET", path, Map.of("merchantId", shop, "supplierId", supplier.id(), "format", "csv"), staff,
                    null);
            assertEquals(200, csv.status());
            var lines = new String(csv.body(), StandardCharsets.UTF_8).lines().toList();
            assertEquals(2, lines.size());
            var headers = Arrays.asList(lines.get(0).split(",", -1));
            var values = lines.get(1).split(",", -1);
            assertEquals(BigDecimal.ONE, row.get("netReceivedQty"));
            for (String field : List.of("unitCostCents", "shippedCostCents", "receivedCostCents")) {
                assertTrue(row.containsKey(field), field);
                assertEquals(cost == null ? null : BigDecimal.valueOf(cost), row.get(field), field);
                assertEquals(cost == null ? "" : cost.toString(), values[headers.indexOf(field)], field);
            }
            for (String field : List.of("estimatedShippedCostCents", "estimatedReceivedCostCents")) {
                assertTrue(summary.containsKey(field), field);
                assertEquals(cost == null ? null : BigDecimal.valueOf(cost), summary.get(field), field);
                assertTrue(combined.containsKey(field), field);
                assertEquals(cost == null ? null : BigDecimal.valueOf(850), combined.get(field), field);
            }
        }
    }

    @Test
    void supplierReceiptAndReportUseTheirOwnAuthorities() {
        var staff = user("report_staff");
        member(staff, Set.of("FULFILLMENT"));
        var buyer = user("report_buyer");
        var otherOwner = user("other_factory");
        var otherShop = openShop(otherOwner);
        var supplier = f.suppliers.create(SELLER, f.key(),
                new SupplierCreateRequestDTO(shop, "Factory", "", "", ""));
        var other = f.suppliers.create(otherOwner.actor(), f.key(),
                new SupplierCreateRequestDTO(otherShop, "Second", "", "", ""));
        var key = f.suppliers.rotateApiKey(SELLER, supplier.id()).apiKey();
        var otherKey = f.suppliers.rotateApiKey(otherOwner.actor(), other.id()).apiKey();
        var item = dropshipOffer(supplier.id());
        var own = f.offer(1, 1, 5);
        var quote = f.checkout.preview(buyer.actor(), f.key(), new Commands.Preview(
                List.of(new Commands.Selection(item.id(), 2, ""), new Commands.Selection(own.id(), 1, "")),
                delivery("SHIP")));
        var order = f.checkout.place(buyer.actor(), f.key(), Commands.PlaceOrder.fromQuote(quote));
        f.paid(order);
        var dispatch = (FulfillmentDispatch) f.query
                .list(SELLER, "dispatches", "merchant", shop, supplier.id(), null, null).items().get(0);
        var payload = new SupplierApiShipRequestDTO(dispatch.id(), "external-1", Map.of(item.id(), 1), "JD", "JD",
                "JD12345");
        enableSimulatedLogistics();
        var worker = user("factory_worker");
        f.suppliers.setMembers(SELLER, f.key(),
                new SupplierMembersSetRequestDTO(supplier.id(), Set.of(worker.actor().userId())));
        var factoryWaybill = new WaybillIssueRequestDTO("", "", supplier.id(), dispatch.id(), "SF");
        var label = fields(post("/api/waybills/issue", worker, factoryWaybill));
        assertEquals("SF", label.get("carrierCode"));
        assertEquals(order.delivery().phone(),
                ((Map<?, ?>) f.json.parse((String) label.get("printPayload"))).get("receiverPhone"));
        assertEquals(label, fields(post("/api/waybills/issue", worker, factoryWaybill)));
        var req = supplierRequest(supplier.id(), key, payload);
        var shipped = fields(send(req));
        assertEquals(dispatch.id(), shipped.get("dispatchId"));
        assertEquals(order.id(), shipped.get("orderId"));
        assertEquals("JD12345", shipped.get("trackingNo"));
        assertFalse(shipped.containsKey("pickupHash"));
        var secondLabel = fields(post("/api/waybills/issue", worker, factoryWaybill));
        assertNotEquals(label.get("trackingNo"), secondLabel.get("trackingNo"));
        assertEquals(secondLabel, fields(post("/api/waybills/issue", worker, factoryWaybill)));
        String trackingPath = "/api/shipments/" + shipped.get("id") + "/tracking";
        for (var reader : List.of(worker, buyer)) {
            assertEquals("JD12345", fields(get(trackingPath, reader)).get("trackingNo"));
        }
        f.suppliers.setMembers(SELLER, f.key(), new SupplierMembersSetRequestDTO(supplier.id(), Set.of()));
        denied(get(trackingPath, worker), 404);
        denied(post("/api/waybills/issue", worker, factoryWaybill), 403);
        assertEquals(shipped, fields(send(req)));
        denied(send(supplierRequest(other.id(), otherKey, payload)), 404);
        var changed = new SupplierApiShipRequestDTO(dispatch.id(), "external-1", payload.quantities(), "JD", "JD",
                "JD99999");
        denied(send(supplierRequest(supplier.id(), key, changed)), 409);
        f.suppliers.revokeApiKey(SELLER, f.key(), new SupplierIdRequestDTO(supplier.id()));
        denied(send(req), 401);
        assertEquals(1, f.count(Shipment.class));

        var claim = f.after.open(buyer.actor(), f.key(), new AfterSalesOpenRequestDTO(order.id(), "REFUND_ONLY",
                Map.of(own.id(), 1), false, "self-fulfilled line", List.of(f.proof(buyer.actor(), "AFTERSALES").id())));
        f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(claim.id(), true, "ok"));
        var refund = f.after.requestRefund(FINANCE, f.key(), new AfterSalesIdRequestDTO(claim.id()));
        f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                new RefundConfirmRequestDTO(refund.id(), "other-line", refund.amountCents()));
        String path = "/api/reports/supplier-reconciliation";
        var json = Map.of("merchantId", shop, "supplierId", supplier.id());
        var csv = Map.of("merchantId", shop, "supplierId", supplier.id(), "format", "csv");
        var report = fields(call("GET", path, json, staff, null));
        var rows = (List<?>) report.get("rows");
        assertEquals(1, rows.size());
        var row = (Map<?, ?>) rows.get(0);
        assertEquals(BigDecimal.ZERO, ((Map<?, ?>) report.get("summary")).get("refundedOrderCount"));
        assertEquals(BigDecimal.ZERO, row.get("refundedQty"));
        assertEquals(BigDecimal.valueOf(1250), row.get("shippedCostCents"));
        assertEquals("REPORT-SKU", row.get("supplierSkuCode"));
        assertEquals(1250L, ((java.math.BigDecimal) row.get("unitCostCents")).longValueExact());
        var download = call("GET", path, csv, staff, null);
        assertEquals(200, download.status());
        assertEquals(new MediaType("text", "csv", StandardCharsets.UTF_8),
                MediaType.parseMediaType(download.contentType()));
        String csvText = new String(download.body(), StandardCharsets.UTF_8);
        for (String privateField : List.of("refundedCents", "heldRefundCents", "goodsCents", "totalCents",
                "receiver", "address", "phone", order.delivery().phone(), order.delivery().address())) {
            assertFalse(f.json.encode(report).contains(privateField), privateField);
            assertFalse(csvText.contains(privateField), privateField);
        }
        assertEquals("attachment; filename=\"supplier-reconciliation.csv\"",
                download.headers().get("Content-Disposition"));
        var expected = f.query.supplierReconciliation(staff.actor(), shop, supplier.id(), null, null);
        assertEquals(f.json.parse(f.json.encode(expected)), report);
        assertEquals(f.query.supplierReconciliationCsv(expected), new String(download.body(), StandardCharsets.UTF_8));
        var reviewer = user("platform_report_reader");
        finance(reviewer, true);
        assertEquals(report, fields(call("GET", path, json, reviewer, null)));
        assertArrayEquals(download.body(), call("GET", path, csv, reviewer, null).body());
        var supplierClaim = f.after.open(buyer.actor(), f.key(), new AfterSalesOpenRequestDTO(order.id(),
                "REFUND_ONLY", Map.of(item.id(), 1), false, "remaining unshipped unit",
                List.of(f.proof(buyer.actor(), "AFTERSALES").id())));
        f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(supplierClaim.id(), true, "ok"));
        var supplierRefund = f.after.requestRefund(FINANCE, f.key(),
                new AfterSalesIdRequestDTO(supplierClaim.id()));
        var beforePayment = fields(call("GET", path, json, reviewer, null));
        assertEquals(BigDecimal.ZERO, ((Map<?, ?>) beforePayment.get("summary")).get("refundedOrderCount"));
        f.after.confirmRefund(FINANCE_CHECKER, f.key(), new RefundConfirmRequestDTO(supplierRefund.id(),
                "supplier-line", supplierRefund.amountCents()));
        var afterPayment = fields(call("GET", path, json, reviewer, null));
        assertEquals(BigDecimal.ONE, ((Map<?, ?>) afterPayment.get("summary")).get("refundedOrderCount"));
        var adjusted = (Map<?, ?>) ((List<?>) afterPayment.get("rows")).get(0);
        assertEquals(BigDecimal.ONE, adjusted.get("refundedQty"));
        assertEquals(BigDecimal.ONE, adjusted.get("netShippedQty"));
        assertEquals(BigDecimal.valueOf(1250), adjusted.get("shippedCostCents"));
        finance(reviewer, false);
        denied(call("GET", path, json, reviewer, null), 403);
        denied(call("GET", path, csv, reviewer, null), 403);
        member(staff, Set.of());
        for (var account : List.of(staff, buyer, otherOwner)) {
            denied(call("GET", path, json, account, null), 403);
            denied(call("GET", path, csv, account, null), 403);
        }
    }

    @Test
    void wechatOwnerAndVerifierReceiveOnlyTheirPaymentViews() {
        var sim = f.wechatSimulator(directory.resolve("sim.json"));
        api = MockMvcApiDriver.builder(f).withWechat(sim.wx()).build();
        var owner = user("payment_owner");
        var other = user("payment_outsider");
        var otherOwner = user("payment_store");
        openShop(otherOwner);
        var checker = user("payment_finance");
        finance(checker, true);
        var supplier = f.suppliers.create(SELLER, f.key(),
                new SupplierCreateRequestDTO(shop, "WeChat factory", "", "", ""));
        var item = dropshipOffer(supplier.id());
        var order = order(owner, item.id(), "SHIP");
        var pay = sim.pay().create(owner.actor(), f.key(), new PaymentCreateRequestDTO(order.id(), "WECHAT"));
        var reference = new PaymentReferenceRequestDTO(pay.id());
        String prepay = "/api/wechat/prepay", query = "/api/wechat/query", simulate = "/api/wechat/simulator/pay";
        var outcome = new SimulatedPaymentRequestDTO(pay.id(), "SUCCESS");
        var prepared = fields(post(prepay, owner, reference));
        assertEquals(Set.of("timeStamp", "nonceStr", "packageValue", "signType", "paySign"), prepared.keySet());
        assertFalse(((String) prepared.get("packageValue")).isBlank());
        for (var account : List.of(other, otherOwner)) {
            denied(post(prepay, account, reference), 404);
            denied(post(simulate, account, outcome), 404);
            denied(post(query, account, reference), 404);
            denied(post("/api/wechat/close", account, reference), 404);
        }
        var paid = fields(post(simulate, owner, outcome));
        assertEquals(pay.id(), paid.get("id"));
        assertEquals("SUCCEEDED", paid.get("state"));
        assertFalse(paid.containsKey("payerOpenId"));
        assertEquals(paid, fields(post(simulate, owner, outcome)));
        assertEquals(paid, fields(post(query, checker, reference)));
        assertEquals(paid, fields(post(query, owner, reference)));
        assertEquals(f.get(PaymentOrder.class, pay.id()).providerTradeNo(), paid.get("providerTradeNo"));

        var verifier = user("wechat_payment_only");
        platformRole(verifier, "CLOSE_WECHAT", "platform.payment.verify");
        for (var account : List.of(owner, checker, verifier)) {
            var closing = order(owner, item.id(), "SHIP");
            var p = sim.pay().create(owner.actor(), f.key(), new PaymentCreateRequestDTO(closing.id(), "WECHAT"));
            sim.wx().prepare(owner.actor(), p.id());
            sim.pay().cancel(owner.actor(), f.key(), new OrderIdRequestDTO(closing.id()));
            var result = fields(post("/api/wechat/close", account, new PaymentReferenceRequestDTO(p.id())));
            assertCloseView(result, closing, account == owner, account == checker);
        }

        var after = f.after.open(owner.actor(), f.key(), new AfterSalesOpenRequestDTO(order.id(), "REFUND_ONLY",
                Map.of(item.id(), 1), false, "fixture", List.of(f.proof(owner.actor(), "AFTERSALES").id())));
        f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(after.id(), true, "ok"));
        var maker = user("refund_maker");
        finance(maker, true);
        var refund = f.after.requestRefund(maker.actor(), f.key(), new AfterSalesIdRequestDTO(after.id()));
        var refundRef = new RefundReferenceRequestDTO(refund.id());
        String refundPath = "/api/wechat/refund";
        denied(post(refundPath, maker, refundRef), 403);
        denied(post(refundPath, otherOwner, refundRef), 403);
        var refunded = fields(post(refundPath, checker, refundRef));
        assertEquals("SUCCEEDED", refunded.get("state"));
        assertEquals(refund.id(), refunded.get("id"));
        assertEquals(maker.actor().userId(), refunded.get("requestedBy"));
        assertEquals(checker.actor().userId(), refunded.get("authorizedBy"));
        assertEquals(refunded, fields(post(refundPath, checker, refundRef)));
        finance(checker, false);
        denied(post(refundPath, checker, refundRef), 403);
        denied(post(query, checker, reference), 404);
        denied(post("/api/wechat/close", checker, reference), 404);
        f.identity.logout(owner.token());
        denied(post(prepay, owner, reference), 401);
        denied(post(simulate, owner, outcome), 401);
    }
}
