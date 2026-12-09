package com.yifulu.market.verification;

import static com.yifulu.market.verification.CoreVerification.ADMIN;
import static com.yifulu.market.verification.CoreVerification.BUYER;
import static com.yifulu.market.verification.CoreVerification.FINANCE;
import static com.yifulu.market.verification.CoreVerification.REVIEWER;
import static com.yifulu.market.verification.CoreVerification.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.CatalogQueryService;
import com.yifulu.market.cases.CommandValidation;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.DashboardQueryService;
import com.yifulu.market.cases.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceRequestState;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.payment.model.valobj.PaymentVoucherState;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.quotation.model.valobj.QuotationState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.types.Codec;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

/**
 * Wave 2 Slice B1 characterization tests:
 * 1) DashboardQueryService permission-trimmed physical key absence across every platform & merchant
 *    permission profile at both service layer and HTTP /api/dashboard wire layer (fallback + projected).
 * 2) CartViewProjector exact JSON key shapes (including UnavailableCartLine absent keys), all 11
 *    status codes, F-LC-01 known behavior lock, mixed-batch AMOUNT/QUANTITY thresholds, and HTTP parity.
 */
class DashboardAndCartCharacterizationTest {
    private static final String PASSWORD = "CharPass#12345";

    private static final Set<String> BASE_DASHBOARD_KEYS = keys(
            "scope merchantId window windowStart generatedAt metricDefinitions");
    private static final Set<String> ALL_DASHBOARD_METRIC_KEYS = keys(
            "ordersCreated pendingPaymentOrders ordersByState closingOrders paymentExceptions pendingShipments "
                    + "paidOrders paidGmvCents paidByDay confirmedPaymentCents netPaidCents refundedCents "
                    + "pendingPayments pendingInvoices pendingRedFlushVerifications pendingBankVouchers pendingRefunds "
                    + "reconciliationMismatches pendingMerchantReviews activeMerchants suspendedMerchants "
                    + "pendingListingReviews suspendedListings pendingClearanceReviews publishedClearanceListings "
                    + "pendingWholesaleReviews publishedWholesaleListings disputedAfterSales "
                    + "publishedListings pendingListings lowStockItems pendingQuotes pendingAppointments pendingAfterSales");
    private static final Set<String> ALL_METRIC_DEFINITION_KEYS = keys(
            "ordersCreated paidOrders paidGmvCents refundedCents netPaidCents confirmedPaymentCents");

    private static final Set<String> CART_ROOT_KEYS = keys("id version ownerId items merchantGroups");
    private static final Set<String> CART_GROUP_KEYS = keys(
            "merchantId merchantName sellerType merchantActive lines mixedProgress selectedCount selectedGoodsCents canCheckout");
    private static final Set<String> UNAVAILABLE_LINE_KEYS = keys(
            "listingId merchantId quantity seenVersion selected title purchasable statusCode");
    private static final Set<String> PRICED_LINE_KEYS = keys(
            "listingId merchantId quantity seenVersion selected title skuCode spuId specs unit minOrderQty purchaseStep "
                    + "matchedTierThreshold unitPriceCents lineSubtotalCents available mixedGroupId purchasable versionChanged statusCode deliveryMethods");
    private static final Set<String> MIXED_PROGRESS_KEYS = keys(
            "mixedGroupId thresholdType minimum current shortfall satisfied waiveSkuMinimum skuMinimumWaived quantityUnit unitConflict");

    private record PermissionCase(
            String label,
            String scope,
            String permission,
            Set<String> expectedMetrics,
            Set<String> expectedDefinitions) {}

    private static Set<String> keys(String spaceSeparated) {
        return spaceSeparated.isBlank() ? Set.of() : Set.of(spaceSeparated.split(" "));
    }

    private static PermissionCase permCase(
            String label, String scope, String permission, String metrics, String defs) {
        return new PermissionCase(label, scope, permission, keys(metrics), keys(defs));
    }

    @Test
    @SuppressWarnings("unchecked")
    void dashboardPermissionMatrixPhysicallyOmitsUnauthorizedKeysAcrossServiceAndHttp() {
        try (var f = new CoreVerification.Fixture()) {
            seedRichDashboardData(f);
            var router = new ApiRouter(
                    f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs, f.commands);
            String shop = f.merchant.id();

            List<PermissionCase> cases = List.of(
                    permCase("platform_order_read", "platform", "platform.order.read",
                            "ordersCreated pendingPaymentOrders", "ordersCreated"),
                    permCase("platform_payment_verify", "platform", "platform.payment.verify",
                            "closingOrders paymentExceptions pendingPayments pendingInvoices pendingRedFlushVerifications pendingBankVouchers pendingRefunds",
                            ""),
                    permCase("platform_reconciliation_read", "platform", "platform.reconciliation.read",
                            "ordersCreated pendingPaymentOrders closingOrders paymentExceptions paidOrders paidGmvCents paidByDay confirmedPaymentCents netPaidCents refundedCents pendingPayments pendingInvoices pendingRedFlushVerifications pendingBankVouchers pendingRefunds reconciliationMismatches",
                            "ordersCreated paidOrders paidGmvCents refundedCents netPaidCents confirmedPaymentCents"),
                    permCase("platform_merchant_review", "platform", "platform.merchant.review",
                            "pendingMerchantReviews activeMerchants suspendedMerchants", ""),
                    permCase("platform_clearance_review", "platform", "platform.clearance.review",
                            "pendingListingReviews suspendedListings pendingClearanceReviews publishedClearanceListings",
                            ""),
                    permCase("platform_wholesale_review", "platform", "platform.wholesale.review",
                            "pendingListingReviews suspendedListings pendingWholesaleReviews publishedWholesaleListings",
                            ""),
                    permCase("platform_catalog_manage", "platform", "platform.catalog.manage",
                            "pendingListingReviews suspendedListings pendingClearanceReviews publishedClearanceListings pendingWholesaleReviews publishedWholesaleListings",
                            ""),
                    permCase("platform_aftersales_decide", "platform", "platform.aftersales.decide",
                            "disputedAfterSales", ""),
                    permCase("platform_role_manage_no_metrics", "platform", "platform.role.manage", "", ""),
                    permCase("merchant_order_read", "merchant", "merchant.order.read",
                            "ordersCreated pendingPaymentOrders ordersByState pendingShipments paidOrders paidGmvCents paidByDay netPaidCents refundedCents",
                            "ordersCreated paidOrders paidGmvCents netPaidCents refundedCents"),
                    permCase("merchant_order_ship", "merchant", "merchant.order.ship", "pendingShipments", ""),
                    permCase("merchant_inventory_adjust", "merchant", "merchant.inventory.adjust", "lowStockItems", ""),
                    permCase("merchant_inventory_read", "merchant", "merchant.inventory.read",
                            "publishedListings pendingListings lowStockItems", ""),
                    permCase("merchant_clearance_create", "merchant", "merchant.clearance.create",
                            "publishedListings pendingListings", ""),
                    permCase("merchant_quote_read", "merchant", "merchant.quote.read",
                            "pendingQuotes pendingAppointments", ""),
                    permCase("merchant_aftersales_read", "merchant", "merchant.aftersales.read",
                            "pendingAfterSales", ""),
                    permCase("merchant_shop_edit_no_metrics", "merchant", "merchant.shop.edit", "", ""));

            for (PermissionCase tc : cases) {
                var login = f.identity.register("dash_" + tc.label(), PASSWORD);
                Actor actor = new Actor(login.userId());
                boolean isPlatform = "platform".equals(tc.scope());
                Actor grantor = isPlatform ? ADMIN : SELLER;
                String scopeType = isPlatform ? "PLATFORM" : "MERCHANT";
                String scopeId = isPlatform ? "" : shop;
                var role = f.authorization.create(
                        grantor,
                        f.key(),
                        new ScalarRequests.RoleCreate(
                                scopeType, scopeId, "R_" + tc.label().toUpperCase(), tc.label(),
                                Set.of(tc.permission())));
                f.authorization.bind(
                        grantor,
                        f.key(),
                        new ScalarRequests.RoleBindingChange(actor.userId(), role.id(), scopeType, scopeId, true));

                Map<String, Object> serviceResult = f.query.dashboard(
                        actor, tc.scope(), isPlatform ? null : shop, "all");
                Set<String> expectedAllKeys = new LinkedHashSet<>(BASE_DASHBOARD_KEYS);
                expectedAllKeys.addAll(tc.expectedMetrics());
                assertEquals(expectedAllKeys, serviceResult.keySet(), tc.label() + " service keySet");
                for (String key : ALL_DASHBOARD_METRIC_KEYS) {
                    if (!tc.expectedMetrics().contains(key)) {
                        assertFalse(serviceResult.containsKey(key), tc.label() + " service must omit " + key);
                    }
                }
                assertEquals(
                        tc.expectedDefinitions(),
                        ((Map<String, String>) serviceResult.get("metricDefinitions")).keySet(),
                        tc.label() + " service definitions");

                var params = new LinkedHashMap<String, String>();
                params.put("scope", tc.scope());
                params.put("window", "all");
                if (!isPlatform) {
                    params.put("merchantId", shop);
                }
                var response = router.handle(new Request(
                        "GET", "/api/dashboard", params, Map.of("authorization", "Bearer " + login.token()), "",
                        "local"));
                assertEquals(200, response.status(), tc.label() + " HTTP status");
                String rawJson = new String(response.body(), StandardCharsets.UTF_8);
                var httpData = (Map<String, Object>) ((Map<String, Object>) f.json.parse(rawJson)).get("data");
                assertEquals(expectedAllKeys, httpData.keySet(), tc.label() + " HTTP keySet");
                for (String key : ALL_DASHBOARD_METRIC_KEYS) {
                    if (!tc.expectedMetrics().contains(key)) {
                        assertFalse(httpData.containsKey(key), tc.label() + " HTTP JSON must omit " + key);
                        assertFalse(rawJson.contains("\"" + key + "\":"), tc.label() + " raw JSON must omit " + key);
                    }
                }
                var httpDefs = (Map<String, String>) httpData.get("metricDefinitions");
                assertEquals(tc.expectedDefinitions(), httpDefs.keySet(), tc.label() + " HTTP definitions");
                for (String defKey : ALL_METRIC_DEFINITION_KEYS) {
                    if (!tc.expectedDefinitions().contains(defKey)) {
                        assertFalse(httpDefs.containsKey(defKey), tc.label() + " HTTP defs must omit " + defKey);
                    }
                }
                assertEquals(f.json.parse(f.json.encode(serviceResult)), httpData, tc.label() + " service/HTTP parity");
            }
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void cartViewProjectorCharacterizationLocksAllStatusesKeyShapesAndHttpParity() {
        try (var f = new CoreVerification.Fixture()) {
            var router = new ApiRouter(
                    f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs, f.commands);
            String shop = f.merchant.id();
            var buyerLogin = f.identity.register("cart_char_buyer", PASSWORD);
            Actor buyer = new Actor(buyerLogin.userId());

            var mixAmount = f.listings.mixed(
                    SELLER, f.key(), new ScalarRequests.MixedCreate(shop, "AMOUNT", 5000, false, ""));
            var offerOk = f.offer(2, 2, 20);
            var offerBelowMin = f.offer(5, 1, 20);
            var offerBadStep = f.offer(2, 3, 20);
            var offerOutOfStock = f.offer(1, 1, 2);
            var offerMixedUnmet = f.offer(1, 1, 20, mixAmount.id(), "件");
            var offerUnpublished = f.offer(1, 1, 10);
            f.listings.suspendListing(SELLER, f.key(),
                    new ScalarRequests.ListingSuspend(offerUnpublished.id(), "pause"));

            var sup = f.suppliers.create(SELLER, f.key(), new ScalarRequests.SupplierCreate(shop, "停用厂", "", "", ""));
            String imgId = f.proof(SELLER, "PRODUCT").id();
            var offerDisabledSup = f.listings.wholesale(
                    SELLER, f.key(),
                    new Commands.WholesaleCreate(
                            shop, "spu-ds-char", "sku-ds-char", "代发停用品", "GENERAL", "件", 1, 1,
                            List.of(new WholesaleOffer.Tier(1, 1000)), "", Set.of(DeliveryMethod.SHIP), 0, "desc",
                            List.of(imgId), 10, Map.of(), FulfillmentMode.SUPPLIER_DROPSHIP.name(), sup.id(), "SUP-1",
                            600L));
            f.listings.reviewListing(
                    REVIEWER, f.key(), new ScalarRequests.ListingReview(offerDisabledSup.id(), 0, true, "ok"));
            f.suppliers.setState(SELLER, f.key(), new ScalarRequests.SupplierStateChange(sup.id(), "DISABLED", "stop"));

            f.merchantCases.saveCategory(
                    ADMIN, f.key(),
                    new Commands.CategorySave("CAT_TMP", "临时类目", "", Set.of(MarketScene.WHOLESALE), 50, true));
            var offerDisabledCat = new WholesaleOffer(
                    "off_cat_dis", 0, shop, "spu-cat-dis", "sku-cat-dis", "禁用类目品", "CAT_TMP", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 900)), "", Set.of(DeliveryMethod.SHIP), 0, "desc",
                    List.of(imgId), Map.of());
            f.db.transact(tx -> {
                tx.save(offerDisabledCat, -1);
                tx.save(new InventoryItem(offerDisabledCat.id(), 0, shop, 10, 0, 0, true), -1);
                tx.save(new Listing(offerDisabledCat.id(), 0, shop, "WHOLESALE", offerDisabledCat.id(), 0, "PUBLISHED",
                        "ok", f.time.instant()), -1);
                return null;
            });

            var otherSeller = new Actor(f.identity.register("cart_char_inactive_seller", PASSWORD).userId());
            var m2 = f.merchantCases.apply(otherSeller, f.key(),
                    new ScalarRequests.MerchantApply("停用店", f.proof(otherSeller, "QUALIFICATION").id(),
                            Set.of("GENERAL")));
            m2 = f.merchantCases.reviewMerchant(
                    REVIEWER, f.key(), new Commands.MerchantReview(m2.id(), true, "ok", "payee_m2"));
            var offerInactiveM = f.listings.wholesale(
                    otherSeller, f.key(),
                    new Commands.WholesaleCreate(
                            m2.id(), "spu-m2", "sku-m2", "停用店品", "GENERAL", "件", 1, 1,
                            List.of(new WholesaleOffer.Tier(1, 700)), "", Set.of(DeliveryMethod.SHIP), 0, "desc",
                            List.of(f.proof(otherSeller, "PRODUCT").id()), 10));
            f.listings.reviewListing(
                    REVIEWER, f.key(), new ScalarRequests.ListingReview(offerInactiveM.id(), 0, true, "ok"));
            f.merchantCases.suspendMerchant(
                    REVIEWER, f.key(), new ScalarRequests.MerchantStatusReason(m2.id(), "suspend"));

            Cart cart = new Cart(
                    buyer.userId(), 0, buyer.userId(),
                    List.of(
                            new Cart.Item(offerOk.id(), shop, 4, offerOk.version(), true),
                            new Cart.Item(offerBelowMin.id(), shop, 3, offerBelowMin.version(), false),
                            new Cart.Item(offerBadStep.id(), shop, 4, offerBadStep.version(), false),
                            new Cart.Item(offerOutOfStock.id(), shop, 5, offerOutOfStock.version(), false),
                            new Cart.Item(offerMixedUnmet.id(), shop, 2, offerMixedUnmet.version(), true),
                            new Cart.Item(offerUnpublished.id(), shop, 1, offerUnpublished.version(), false),
                            new Cart.Item(offerDisabledSup.id(), shop, 1, offerDisabledSup.version(), false),
                            new Cart.Item(offerDisabledCat.id(), shop, 1, offerDisabledCat.version(), false),
                            new Cart.Item("missing_listing_id", shop, 1, 0L, false),
                            new Cart.Item(offerInactiveM.id(), m2.id(), 1, offerInactiveM.version(), false)));
            f.db.transact(tx -> {
                tx.save(cart, -1);
                return null;
            });

            CatalogQueryService.CartView view = f.query.cartView(buyer);
            var serializedView = (Map<String, Object>) f.json.parse(f.json.encode(view));
            assertEquals(CART_ROOT_KEYS, serializedView.keySet());
            var groups = view.merchantGroups();
            assertEquals(2, groups.size());
            var activeGroup = groups.get(0);
            var serializedGroups = (List<Map<String, Object>>) serializedView.get("merchantGroups");
            assertEquals(CART_GROUP_KEYS, serializedGroups.get(0).keySet());
            assertFalse(activeGroup.canCheckout());
            var progressList = activeGroup.mixedProgress();
            assertEquals(1, progressList.size());
            assertEquals(MIXED_PROGRESS_KEYS,
                    ((List<Map<String, Object>>) serializedGroups.get(0).get("mixedProgress")).get(0).keySet());
            assertEquals("AMOUNT", progressList.get(0).thresholdType());
            assertFalse(progressList.get(0).satisfied());
            assertEquals(5000L - 2L * offerMixedUnmet.tierPrice(2), progressList.get(0).shortfall());

            var statusByListing = new LinkedHashMap<String, Map<String, Object>>();
            for (var row : (List<Map<String, Object>>) serializedGroups.get(0).get("lines")) {
                statusByListing.put((String) row.get("listingId"), row);
            }
            assertEquals("OK", statusByListing.get(offerOk.id()).get("statusCode"));
            assertEquals(PRICED_LINE_KEYS, statusByListing.get(offerOk.id()).keySet());
            assertEquals(List.of("PICKUP", "SHIP"), statusByListing.get(offerOk.id()).get("deliveryMethods"));
            assertEquals("BELOW_MINIMUM", statusByListing.get(offerBelowMin.id()).get("statusCode"));
            assertEquals("INVALID_PURCHASE_STEP", statusByListing.get(offerBadStep.id()).get("statusCode"));
            assertEquals("OUT_OF_STOCK", statusByListing.get(offerOutOfStock.id()).get("statusCode"));
            assertEquals("MIXED_THRESHOLD_NOT_MET", statusByListing.get(offerMixedUnmet.id()).get("statusCode"));
            assertEquals("UNPUBLISHED", statusByListing.get(offerUnpublished.id()).get("statusCode"));
            assertEquals("SUPPLIER_DISABLED", statusByListing.get(offerDisabledSup.id()).get("statusCode"));
            assertEquals("CATEGORY_NOT_ALLOWED", statusByListing.get(offerDisabledCat.id()).get("statusCode"));

            Map<String, Object> missingRow = statusByListing.get("missing_listing_id");
            assertEquals("UNPUBLISHED", missingRow.get("statusCode"));
            assertEquals("已失效商品", missingRow.get("title"));
            assertEquals(false, missingRow.get("purchasable"));
            assertEquals(UNAVAILABLE_LINE_KEYS, missingRow.keySet());
            for (String pricedOnly : PRICED_LINE_KEYS) {
                if (!UNAVAILABLE_LINE_KEYS.contains(pricedOnly)) {
                    assertFalse(missingRow.containsKey(pricedOnly), "UnavailableCartLine must omit " + pricedOnly);
                }
            }
            var inactiveLines = groups.get(1).lines();
            assertEquals("MERCHANT_INACTIVE", inactiveLines.get(0).statusCode());

            var httpResp = router.handle(new Request(
                    "GET", "/api/cart", Map.of(), Map.of("authorization", "Bearer " + buyerLogin.token()), "",
                    "local"));
            assertEquals(200, httpResp.status());
            var httpEnvelope = (Map<String, Object>) f.json.parse(new String(httpResp.body(), StandardCharsets.UTF_8));
            assertEquals(serializedView, httpEnvelope.get("data"));
            var httpData = (Map<String, Object>) httpEnvelope.get("data");
            var httpGroups = (List<Map<String, Object>>) httpData.get("merchantGroups");
            var httpMissingLine = ((List<Map<String, Object>>) httpGroups.get(0).get("lines")).stream()
                    .filter(row -> "missing_listing_id".equals(row.get("listingId")))
                    .findFirst()
                    .orElseThrow();
            assertEquals(UNAVAILABLE_LINE_KEYS, httpMissingLine.keySet());
            for (String pricedOnly : PRICED_LINE_KEYS) {
                if (!UNAVAILABLE_LINE_KEYS.contains(pricedOnly)) {
                    assertFalse(httpMissingLine.containsKey(pricedOnly),
                            "HTTP /api/cart UnavailableCartLine must omit " + pricedOnly);
                }
            }

            var clearanceOnlyCatalog = new CatalogQueryService(
                    new CaseSupport(f.db, f.json, f.s.security, f.time,
                            customSettings(EnumSet.of(MarketScene.CLEARANCE), EnumSet.allOf(SellerType.class))),
                    f.db);
            var sceneLines = clearanceOnlyCatalog.cartView(buyer).merchantGroups().get(0).lines();
            assertEquals("SCENE_NOT_ENABLED", sceneLines.get(0).statusCode());

            var selfOnlyCatalog = new CatalogQueryService(
                    new CaseSupport(f.db, f.json, f.s.security, f.time,
                            customSettings(EnumSet.allOf(MarketScene.class), EnumSet.of(SellerType.SELF_OPERATED))),
                    f.db);
            var sellerLines = selfOnlyCatalog.cartView(buyer).merchantGroups().get(0).lines();
            assertEquals("SELLER_TYPE_NOT_ENABLED", sellerLines.get(0).statusCode());
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void cartViewProjectorAndCheckoutKeepWaivedMixedBatchOddStepMonotonicForIssue398() {
        // Issue #398 (修复 F-LC-01): 免单款起批混批达标后，奇步长商品按单款起批量及步进序列仍为合法数量且可结算
        try (var f = new CoreVerification.Fixture()) {
            String shop = f.merchant.id();
            var mix = f.listings.mixed(
                    SELLER, f.key(), new ScalarRequests.MixedCreate(shop, "QUANTITY", 6, true, "件"));
            var skuOdd = f.offer(5, 2, 100, mix.id(), "件");
            var skuEven = f.offer(6, 2, 100, mix.id(), "件");

            var c1 = f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(skuOdd.id(), 7, -1, true));
            var g1 = f.query.cartView(BUYER).merchantGroups().get(0);
            var line1 = g1.lines().get(0);
            assertEquals("OK", line1.statusCode(), "单品选 7 件满足 (qty-moq)%step==0");
            assertTrue(g1.canCheckout());

            f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(skuEven.id(), 2, c1.version(), true));
            var g2 = f.query.cartView(BUYER).merchantGroups().get(0);
            var progress = g2.mixedProgress().get(0);
            assertTrue(progress.skuMinimumWaived());
            var oddLineAfterWaive = g2.lines().stream()
                    .filter(row -> skuOdd.id().equals(row.listingId()))
                    .findFirst()
                    .orElseThrow();
            assertEquals(
                    "OK",
                    oddLineAfterWaive.statusCode(),
                    "混批豁免起批后，原合法起批序列 (7件) 必须单调保持 OK");
            assertTrue(g2.canCheckout());

            var quote = f.checkout.preview(
                    BUYER,
                    f.key(),
                    new Commands.Preview(
                            List.of(
                                    new Commands.Selection(skuOdd.id(), 7, ""),
                                    new Commands.Selection(skuEven.id(), 2, "")),
                            new Delivery(
                                    DeliveryMethod.SHIP, "张三", "13800138000", "上海市测试路1号", "", "", "", "")));
            assertEquals(2, quote.lines().size());
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void shopViewCharacterizationLocksExactKeysPickupPointsAndHttpParity() {
        var shopKeys = Set.of(
                "merchantId", "sellerType", "legalName", "shopName", "logoRef",
                "intro", "servicePhone", "pickupAddress", "categories", "pickupPoints");
        var pointKeys = Set.of("id", "merchantId", "name", "address", "contactPhone", "businessHours");
        try (var f = new CoreVerification.Fixture()) {
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    f.commands);

            // Default fallback before Storefront is saved: shopName falls back to legalName, optional strings empty
            var defaultResp = router.handle(new Request(
                    "GET", "/api/shops/" + f.merchant.id(), Map.of(), Map.of(), "", "local"));
            assertEquals(200, defaultResp.status());
            var defaultEnvelope = (Map<String, Object>) f.json.parse(
                    new String(defaultResp.body(), StandardCharsets.UTF_8));
            var defaultData = (Map<String, Object>) defaultEnvelope.get("data");
            assertEquals(shopKeys, defaultData.keySet());
            assertEquals(f.merchant.legalName(), defaultData.get("shopName"));
            assertEquals("", defaultData.get("logoRef"));
            assertEquals("", defaultData.get("intro"));
            assertEquals("", defaultData.get("servicePhone"));
            assertEquals("", defaultData.get("pickupAddress"));
            assertEquals(List.of(), defaultData.get("pickupPoints"));
            assertFalse(defaultData.containsKey("qualificationRef"));
            assertFalse(defaultData.containsKey("payeeRef"));
            assertEquals(f.json.parse(f.json.encode(f.query.shop(f.merchant.id()))), defaultData);

            // Customized storefront + 1 enabled pickup point + 1 disabled pickup point (excluded)
            var logo = f.proof(SELLER, "PRODUCT");
            f.merchantCases.saveStorefront(SELLER, f.key(), new ScalarRequests.StorefrontSave(
                    f.merchant.id(), "华东品牌展厅", logo.id(), "专注清仓批发", "400-888-9999", "杭州萧山仓"));
            var enabledPoint = f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new ScalarRequests.PickupPointCreate(
                            f.merchant.id(), "1号仓", "萧山大道1号", "13800001111", "09:00-18:00"));
            var disabledPoint = f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new ScalarRequests.PickupPointCreate(
                            f.merchant.id(), "2号仓", "萧山大道2号", "13800002222", "09:00-18:00"));
            f.merchantCases.updatePickupPoint(SELLER, f.key(), new ScalarRequests.PickupPointUpdate(
                    disabledPoint.id(), disabledPoint.name(), disabledPoint.address(),
                    disabledPoint.contactPhone(), disabledPoint.businessHours(), false));

            var customResp = router.handle(new Request(
                    "GET", "/api/shops/" + f.merchant.id(), Map.of(), Map.of(), "", "local"));
            assertEquals(200, customResp.status());
            var customEnvelope = (Map<String, Object>) f.json.parse(
                    new String(customResp.body(), StandardCharsets.UTF_8));
            var customData = (Map<String, Object>) customEnvelope.get("data");
            assertEquals(shopKeys, customData.keySet());
            assertEquals("华东品牌展厅", customData.get("shopName"));
            assertEquals(logo.id(), customData.get("logoRef"));
            var points = (List<Map<String, Object>>) customData.get("pickupPoints");
            assertEquals(1, points.size());
            assertEquals(pointKeys, points.get(0).keySet());
            assertEquals(enabledPoint.id(), points.get(0).get("id"));
            assertEquals(f.json.parse(f.json.encode(f.query.shop(f.merchant.id()))), customData);
        }
    }

    @Test
    void projectedTradePathPreservesStateMappingsAndPhysicalAbsenceOfUnauthorizedKeys() {
        try (var f = new CoreVerification.Fixture()) {
            Actor orderOnly = new Actor(f.identity.register("proj_order_only", PASSWORD).userId());
            var orderRole = f.authorization.create(ADMIN, f.key(),
                    new ScalarRequests.RoleCreate("PLATFORM", "", "PROJ_ORD", "proj ord",
                            Set.of("platform.order.read")));
            f.authorization.bind(ADMIN, f.key(),
                    new ScalarRequests.RoleBindingChange(orderOnly.userId(), orderRole.id(), "PLATFORM", "", true));

            Actor verifyOnly = new Actor(f.identity.register("proj_verify_only", PASSWORD).userId());
            var verifyRole = f.authorization.create(ADMIN, f.key(),
                    new ScalarRequests.RoleCreate("PLATFORM", "", "PROJ_VER", "proj ver",
                            Set.of("platform.payment.verify")));
            f.authorization.bind(ADMIN, f.key(),
                    new ScalarRequests.RoleBindingChange(verifyOnly.userId(), verifyRole.id(), "PLATFORM", "", true));

            var summary = new ReadRepository.TradeDashboardSummary(
                    7L, Map.of("PENDING_PAYMENT", 2L, "CLOSING", 3L, "PAYMENT_EXCEPTION", 4L, "ACTIVE", 5L),
                    6L, 11L, 99000L, 120000L,
                    Map.of("2026-11-20", new ReadRepository.DailyPaidTotal(11L, 99000L)), 1000L, 98000L);
            var service = new DashboardQueryService(f.s, projectedRuntime(f.s, summary));

            Map<String, Object> ordDash = service.dashboard(orderOnly, "platform", null, "7d");
            assertEquals(7L, ordDash.get("ordersCreated"));
            assertEquals(2L, ordDash.get("pendingPaymentOrders"));
            for (String omitted : keys(
                    "closingOrders paymentExceptions paidOrders paidGmvCents paidByDay confirmedPaymentCents netPaidCents refundedCents pendingPayments ordersByState")) {
                assertFalse(ordDash.containsKey(omitted), "projected order-only must omit " + omitted);
            }

            Map<String, Object> verDash = service.dashboard(verifyOnly, "platform", null, "7d");
            assertEquals(3L, verDash.get("closingOrders"));
            assertEquals(4L, verDash.get("paymentExceptions"));
            assertEquals(4L, verDash.get("pendingPayments"));
            for (String omitted : keys(
                    "ordersCreated pendingPaymentOrders paidOrders paidGmvCents paidByDay confirmedPaymentCents netPaidCents refundedCents")) {
                assertFalse(verDash.containsKey(omitted), "projected verify-only must omit " + omitted);
            }
        }
    }

    @Test
    void domainStateAndSceneEnumNamesMatchWireStringsVerbatim() {
        assertEquals("PENDING_PAYMENT", TradeOrderState.PENDING_PAYMENT.name());
        assertEquals("CLOSING", TradeOrderState.CLOSING.name());
        assertEquals("PAYMENT_EXCEPTION", TradeOrderState.PAYMENT_EXCEPTION.name());
        assertEquals("ACTIVE", TradeOrderState.ACTIVE.name());
        assertEquals("PENDING", PaymentOrderState.PENDING.name());
        assertEquals("SUCCEEDED", PaymentOrderState.SUCCEEDED.name());
        assertEquals("SUBMITTED", PaymentVoucherState.SUBMITTED.name());
        assertEquals("REQUESTED", RefundOrderState.REQUESTED.name());
        assertEquals("EXECUTING", RefundOrderState.EXECUTING.name());
        assertEquals("UNKNOWN", RefundOrderState.UNKNOWN.name());
        assertEquals("ABNORMAL", RefundOrderState.ABNORMAL.name());
        assertEquals("SUCCEEDED", RefundOrderState.SUCCEEDED.name());
        assertEquals("REQUESTED", InvoiceRequestState.REQUESTED.name());
        assertEquals("RED_FLUSH_REQUIRED", InvoiceRequestState.RED_FLUSH_REQUIRED.name());
        assertEquals("RED_FLUSH_PENDING_VERIFICATION", InvoiceRequestState.RED_FLUSH_PENDING_VERIFICATION.name());
        assertEquals("RED_FLUSHED", InvoiceRequestState.RED_FLUSHED.name());
        assertEquals("APPLIED", MerchantState.APPLIED.name());
        assertEquals("ACTIVE", MerchantState.ACTIVE.name());
        assertEquals("SUSPENDED", MerchantState.SUSPENDED.name());
        assertEquals("PENDING_REVIEW", ListingState.PENDING_REVIEW.name());
        assertEquals("SUSPENDED", ListingState.SUSPENDED.name());
        assertEquals("CLEARANCE", MarketScene.CLEARANCE.name());
        assertEquals("WHOLESALE", MarketScene.WHOLESALE.name());
        assertEquals("DISPUTED", AfterSalesState.DISPUTED.name());
        assertEquals("APPLIED", AfterSalesState.APPLIED.name());
        assertEquals("APPROVED", AfterSalesState.APPROVED.name());
        assertEquals("RETURN_IN_TRANSIT", AfterSalesState.RETURN_IN_TRANSIT.name());
        assertEquals("REQUESTED", QuotationState.REQUESTED.name());
        assertEquals("REQUESTED", AppointmentState.REQUESTED.name());
    }

    private static Settings customSettings(EnumSet<MarketScene> scenes, EnumSet<SellerType> sellerTypes) {
        return new Settings(
                false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true, "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY",
                Duration.ofMinutes(30), Duration.ofMinutes(5), Duration.ofDays(7), Duration.ofHours(72),
                Duration.ofHours(24), scenes, sellerTypes, true);
    }

    private static ReadOnlyCaseRuntime projectedRuntime(
            CaseSupport delegate, ReadRepository.TradeDashboardSummary summary) {
        return new ReadOnlyCaseRuntime() {
            public Instant now() {
                return delegate.now();
            }
            public Codec codec() {
                return delegate.codec();
            }
            public SecurityPort security() {
                return delegate.security();
            }
            public Clock clock() {
                return delegate.clock();
            }
            public Settings settings() {
                return delegate.settings();
            }
            public CommandValidation validation() {
                return delegate.validation();
            }
            public DiagnosticLogPort log() {
                return delegate.log();
            }

            @Override
            public <T> T readOnly(Function<ReadRepository, T> work) {
                return delegate.readOnly(tx -> work.apply(new ReadRepository() {
                    public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                        return tx.find(type, id);
                    }
                    public <A extends Aggregate> List<A> query(Class<A> type, Repository.Query q) {
                        return tx.query(type, q);
                    }
                    public Optional<TradeDashboardSummary> summarizeTradeDashboard(
                            String m, Instant s, Instant e, boolean io, boolean ip, boolean ifi) {
                        return Optional.of(summary);
                    }
                }));
            }
        };
    }

    private static void seedRichDashboardData(CoreVerification.Fixture f) {
        String shop = f.merchant.id();
        var offer = f.offer(1, 1, 5);
        var lot = f.lot("PIECE", 4);
        var paidOrder = f.order(offer.id(), 1);
        f.paid(paidOrder);
        f.order(offer.id(), 1);
        f.quotations.requestQuote(BUYER, f.key(), new ScalarRequests.QuoteRequest(lot.id(), 1, "询价"));
        f.appointments.appointment(
                BUYER, f.key(),
                new ScalarRequests.AppointmentCreate(lot.id(), f.time.instant().plus(Duration.ofHours(3)), "看货"));
        f.refund(paidOrder, 1);
        f.reconciliation.reconcile(
                FINANCE, f.key(),
                new ScalarRequests.Reconcile(
                        shop, "stmt-char", List.of(new ScalarRequests.StatementRow("UNMATCHED-1", 100L, 0L))));
        var applicant = f.identity.register("dash_applicant", PASSWORD);
        f.merchantCases.apply(
                new Actor(applicant.userId()), f.key(),
                new ScalarRequests.MerchantApply(
                        "待审商行", f.proof(new Actor(applicant.userId()), "QUALIFICATION").id(), Set.of("GENERAL")));
        assertTrue(
                new DashboardQueryService(f.s).dashboard(ADMIN, "platform", null, "all").containsKey("ordersCreated"));
    }
}
