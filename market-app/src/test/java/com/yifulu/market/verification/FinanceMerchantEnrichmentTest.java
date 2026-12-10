package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantStatusReasonRequestDTO;
import com.yifulu.market.api.dto.merchant.StorefrontSaveRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileSaveRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.api.dto.payment.VoucherSubmitRequestDTO;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.IdentityCases.LoginResult;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Counterexample & invariant tests for Issue #136:
 * Pure finance roles (without platform.merchant.review) must resolve non-PII merchant display identity
 * across finance ledgers (including SELF_OPERATED, FACTORY, MERCHANT, and SUSPENDED merchants) via
 * batched O(1) enrichment, without leaking merchant review/PII fields or granting merchant-review access.
 */
class FinanceMerchantEnrichmentTest {

    private static final Set<String> FORBIDDEN_MERCHANT_PII_KEYS = Set.of(
            "qualificationRef", "legalName", "members", "reason", "servicePhone",
            "pickupAddress", "logoRef", "intro", "_storefront", "payerOpenId",
            "tracksDocumentsFromCreation");

    private record MerchantSeed(String merchantId, String expectedName, String expectedSellerType,
            LoginResult buyerLogin, String paymentId, String voucherId, String refundId, String reconId,
            String invoiceId) {}

    @Test
    void financeOnlyActorSeesRealMerchantNamesIncludingSelfOperatedAndSuspendedWithBatchedQueriesAndZeroPii() {
        var readTxCount = new AtomicInteger();
        var findAllCount = new AtomicInteger();
        var merchantOrStorefrontPointFindCount = new AtomicInteger();

        var countingDb = new MemoryUnitOfWork() {
            @Override
            public synchronized <T> T readOnly(Function<ReadRepository, T> work) {
                readTxCount.incrementAndGet();
                return super.readOnly(delegate -> work.apply(new ReadRepository() {
                    @Override
                    public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                        if (type == Merchant.class || type == Storefront.class) {
                            merchantOrStorefrontPointFindCount.incrementAndGet();
                        }
                        return delegate.find(type, id);
                    }

                    @Override
                    public <A extends Aggregate> Map<String, A> findAll(Class<A> type, Collection<String> ids) {
                        findAllCount.incrementAndGet();
                        return delegate.findAll(type, ids);
                    }

                    @Override
                    public <A extends Aggregate> List<A> query(Class<A> type, Repository.Query q) {
                        return delegate.query(type, q);
                    }

                    @Override
                    public Optional<String> claimOwner(String namespace, String claimKey) {
                        return delegate.claimOwner(namespace, claimKey);
                    }
                }));
            }
        };

        try (var f = new MarketTestWorld(countingDb)) {
            var router = MockMvcApiDriver.of(f);

            // 1) SELF_OPERATED merchant with custom storefront shopName
            f.makeSelfOperated();
            f.merchantCases.saveStorefront(SELLER, f.key(), new StorefrontSaveRequestDTO(
                    f.merchant.id(), "易富路自营供应链中心", "", "自营总仓", "400-100-9999", "杭州自营仓"));
            var selfSeed = createFinanceRecords(f, SELLER, f.merchant.id(), "self", true,
                    "易富路自营供应链中心", "SELF_OPERATED");

            // 2) FACTORY merchant with storefront, later SUSPENDED (historical disabled merchant)
            var factorySellerLogin = f.identity.register("factory_seller_136", "FactoryPass#1234");
            var factorySeller = new Actor(factorySellerLogin.userId());
            var factoryMerchant = f.merchantCases.apply(factorySeller, f.key(), new MerchantApplyRequestDTO(
                    "华东停用演示工厂有限公司", f.proof(factorySeller, "QUALIFICATION").id(),
                    Set.of("GENERAL", "EQUIPMENT")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(), new Commands.MerchantReview(
                    factoryMerchant.id(), true, "工厂准入通过", "factory-payee-136", "FACTORY"));
            f.merchantCases.saveStorefront(factorySeller, f.key(), new StorefrontSaveRequestDTO(
                    factoryMerchant.id(), "华东五金直供厂", "", "工厂直发", "13800138001", "宁波工厂仓"));
            var factorySeed = createFinanceRecords(f, factorySeller, factoryMerchant.id(), "factory", false,
                    "华东五金直供厂", "FACTORY");
            f.merchantCases.suspendMerchant(REVIEWER, f.key(),
                    new MerchantStatusReasonRequestDTO(factoryMerchant.id(), "合规抽检暂停经营"));

            // 3) Plain MERCHANT with NO storefront shopName (must fall back to legalName)
            var plainSellerLogin = f.identity.register("plain_seller_136", "PlainPass#1234");
            var plainSeller = new Actor(plainSellerLogin.userId());
            var plainMerchant = f.merchantCases.apply(plainSeller, f.key(), new MerchantApplyRequestDTO(
                    "义乌普通商行贸易部", f.proof(plainSeller, "QUALIFICATION").id(),
                    Set.of("GENERAL")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(), new Commands.MerchantReview(
                    plainMerchant.id(), true, "商行准入通过", "plain-payee-136", "MERCHANT"));
            var plainSeed = createFinanceRecords(f, plainSeller, plainMerchant.id(), "plain", false,
                    "义乌普通商行贸易部", "MERCHANT");

            // Pure finance role: ONLY payment.verify + reconciliation.read (NO platform.merchant.review)
            var financeOnly = f.identity.register("demo_finance_only_136", "FinancePass#1234");
            var financeRole = f.authorization.create(ADMIN, f.key(), new RoleCreateRequestDTO(
                    "PLATFORM", "", "PURE_FINANCE_136", "Pure finance verifier",
                    Set.of("platform.payment.verify", "platform.reconciliation.read")));
            f.authorization.bind(ADMIN, f.key(), new RoleBindingChangeRequestDTO(
                    financeOnly.userId(), financeRole.id(), "PLATFORM", "", true));

            var ordinaryBuyer = f.identity.register("ordinary_buyer_136", "BuyerPass#1234");

            // Negative security invariant #1: finance-only actor STILL gets 403 on merchants list & 404 on detail
            assertDenied(f, router, financeOnly.token(), "/api/query",
                    Map.of("view", "merchants", "scope", "platform"), 403, "FORBIDDEN");
            assertDenied(f, router, financeOnly.token(), "/api/query",
                    Map.of("view", "merchants", "scope", "platform", "enrich", "true"), 403, "FORBIDDEN");
            assertDenied(f, router, financeOnly.token(), "/api/resources/merchants/" + f.merchant.id(),
                    Map.of(), 404, "NOT_FOUND");

            // Verify all 5 finance views with enrich=true
            List<MerchantSeed> allThree = List.of(selfSeed, factorySeed, plainSeed);
            Map<String, List<MerchantSeed>> expectedByView = new LinkedHashMap<>();
            expectedByView.put("refunds", allThree);
            expectedByView.put("payments", allThree);
            expectedByView.put("vouchers", List.of(selfSeed));
            expectedByView.put("reconciliation", allThree);
            expectedByView.put("invoices", List.of(selfSeed));

            for (var entry : expectedByView.entrySet()) {
                String view = entry.getKey();
                readTxCount.set(0);
                findAllCount.set(0);
                merchantOrStorefrontPointFindCount.set(0);

                var page = okData(f, router, financeOnly.token(), "/api/query",
                        Map.of("view", view, "scope", "platform", "enrich", "true"));

                @SuppressWarnings("unchecked")
                var items = (List<Map<String, Object>>) page.get("items");
                assertFalse(items.isEmpty(), view + " items should not be empty");
                for (var row : items) {
                    for (String forbidden : FORBIDDEN_MERCHANT_PII_KEYS) {
                        assertFalse(row.containsKey(forbidden),
                                view + " must not leak forbidden key: " + forbidden);
                    }
                }
                for (var seed : entry.getValue()) {
                    String targetId = switch (view) {
                        case "refunds" -> seed.refundId();
                        case "payments" -> seed.paymentId();
                        case "vouchers" -> seed.voucherId();
                        case "reconciliation" -> seed.reconId();
                        case "invoices" -> seed.invoiceId();
                        default -> throw new IllegalStateException(view);
                    };
                    var matched = items.stream()
                            .filter(row -> targetId.equals(row.get("id")))
                            .findFirst()
                            .orElseThrow(() -> new AssertionError("Missing row " + targetId + " in " + view));
                    assertEquals(seed.expectedName(), matched.get("_merchantName"),
                            view + " must resolve exact merchant display name for " + seed.expectedSellerType());
                    assertEquals(seed.expectedSellerType(), matched.get("_sellerType"),
                            view + " must resolve exact sellerType");
                }
                assertEquals(2, readTxCount.get(),
                        view + " HTTP query must run in 2 read-only txs (1 auth + 1 query/enrichment)");
                assertEquals(2, findAllCount.get(),
                        view + " must batch-load Merchant and Storefront via exactly 2 findAll calls");
                assertEquals(0, merchantOrStorefrontPointFindCount.get(),
                        view + " must not execute per-row Merchant/Storefront point lookups (no N+1)");

                // Plain query (enrich omitted) preserves backward-compatible shape without underscore keys
                var plainPage = okData(f, router, financeOnly.token(), "/api/query",
                        Map.of("view", view, "scope", "platform"));
                @SuppressWarnings("unchecked")
                var plainItems = (List<Map<String, Object>>) plainPage.get("items");
                assertFalse(plainItems.isEmpty(), view + " plain items");
                for (var row : plainItems) {
                    assertFalse(row.containsKey("_merchantName"), view + " plain query must omit _merchantName");
                    assertFalse(row.containsKey("_sellerType"), view + " plain query must omit _sellerType");
                }

                // Negative security invariant #2: buyer cannot read platform finance views even with enrich=true
                assertDenied(f, router, ordinaryBuyer.token(), "/api/query",
                        Map.of("view", view, "scope", "platform", "enrich", "true"), 403, "FORBIDDEN");
                // Negative security invariant #3: unauthenticated request rejected with 401
                assertDenied(f, router, null, "/api/query",
                        Map.of("view", view, "scope", "platform", "enrich", "true"), 401, "UNAUTHORIZED");
            }

            // Revoking finance role immediately denies enriched finance query on the same live token
            f.authorization.bind(ADMIN, f.key(), new RoleBindingChangeRequestDTO(
                    financeOnly.userId(), financeRole.id(), "PLATFORM", "", false));
            assertDenied(f, router, financeOnly.token(), "/api/query",
                    Map.of("view", "refunds", "scope", "platform", "enrich", "true"), 403, "FORBIDDEN");

            // Buyer scope with enrich=true stays on plain buyer projection (omits staff-only enrichment fields)
            var selfBuyerLogin = selfSeed.buyerLogin();
            for (String buyerView : List.of("payments", "vouchers", "refunds", "invoices")) {
                var buyerPage = okData(f, router, selfBuyerLogin.token(), "/api/query",
                        Map.of("view", buyerView, "enrich", "true"));
                @SuppressWarnings("unchecked")
                var buyerItems = (List<Map<String, Object>>) buyerPage.get("items");
                assertFalse(buyerItems.isEmpty(), "buyer " + buyerView + " items");
                for (var row : buyerItems) {
                    assertEquals(selfBuyerLogin.userId(), row.get("ownerId"), "buyer scope owner isolation");
                    assertFalse(row.containsKey("_merchantName"),
                            "buyer scope " + buyerView + " must omit staff _merchantName");
                    assertFalse(row.containsKey("_sellerType"),
                            "buyer scope " + buyerView + " must omit staff _sellerType");
                }
            }

            // Merchant scope with enrich=true resolves own merchant display name and denies cross-merchant
            var merchantFinanceStaff = f.identity.register("merchant_fin_staff_136", "StaffPass#1234");
            var merchantRefundRole = f.authorization.create(SELLER, f.key(), new RoleCreateRequestDTO(
                    "MERCHANT", f.merchant.id(), "M_REFUND_READER_136", "Merchant refund reader",
                    Set.of("merchant.aftersales.read")));
            f.authorization.bind(SELLER, f.key(), new RoleBindingChangeRequestDTO(
                    merchantFinanceStaff.userId(), merchantRefundRole.id(), "MERCHANT", f.merchant.id(), true));
            var staffRefundPage = okData(f, router, merchantFinanceStaff.token(), "/api/query",
                    Map.of("view", "refunds", "scope", "merchant", "merchantId", f.merchant.id(), "enrich", "true"));
            @SuppressWarnings("unchecked")
            var staffRefunds = (List<Map<String, Object>>) staffRefundPage.get("items");
            assertEquals(1, staffRefunds.size());
            assertEquals("易富路自营供应链中心", staffRefunds.get(0).get("_merchantName"));
            assertEquals("SELF_OPERATED", staffRefunds.get(0).get("_sellerType"));
            assertDenied(f, router, merchantFinanceStaff.token(), "/api/query",
                    Map.of("view", "refunds", "scope", "merchant", "merchantId", factoryMerchant.id(), "enrich",
                            "true"),
                    403, "FORBIDDEN");
        }
    }

    private static MerchantSeed createFinanceRecords(
            MarketTestWorld f, Actor seller, String merchantId, String label, boolean createInvoice,
            String expectedName, String expectedSellerType) {
        var buyerLogin = f.identity.register("buyer_136_" + label, "BuyerPass#1234");
        var buyer = new Actor(buyerLogin.userId());
        var photo = f.proof(seller, "PRODUCT");
        var offer = f.listings.wholesale(seller, f.key(), new Commands.WholesaleCreate(
                merchantId, "spu-" + label, "sku-" + label, label + " 商品", "GENERAL", "件",
                1, 1, List.of(new WholesaleOffer.Tier(1, 2000)), "",
                Set.of(DeliveryMethod.SHIP), 0, "规格说明", List.of(photo.id()), 20));
        f.listings.reviewListing(REVIEWER, f.key(),
                new ListingReviewRequestDTO(offer.id(), offer.version(), true, "审核通过"));

        var order = f.checkout.place(buyer, f.key(),
                Commands.PlaceOrder.fromQuote(f.preview(buyer, offer.id(), 2)));
        var paid = f.paid(order);
        String invoiceId = null;
        if (createInvoice) {
            var profile = f.invoices.saveProfile(buyer, f.key(), new InvoiceProfileSaveRequestDTO(
                    null, "NORMAL", "PERSONAL", label + " 抬头", "", label + "@example.org", "", "", "", ""));
            invoiceId = f.invoices.request(buyer, f.key(),
                    InvoiceRequestCreateRequestDTO.fromProfile(order.id(), profile.id())).id();
        }
        var after = f.after.open(buyer, f.key(), new AfterSalesOpenRequestDTO(
                order.id(), "REFUND_ONLY", Map.of(offer.id(), 1), false, "测试退款",
                List.of(f.proof(buyer, "AFTERSALES").id())));
        f.after.review(seller, f.key(), new AfterSalesReviewRequestDTO(after.id(), true, "同意退款"));
        var refund = f.after.requestRefund(seller, f.key(), new AfterSalesIdRequestDTO(after.id()));

        String voucherId = null;
        if (createInvoice) {
            var bankOrder = f.checkout.place(buyer, f.key(),
                    Commands.PlaceOrder.fromQuote(f.preview(buyer, offer.id(), 1)));
            var bankPay = f.pay.create(buyer, f.key(), new PaymentCreateRequestDTO(bankOrder.id(), "BANK"));
            var voucher = f.pay.voucher(buyer, f.key(), new VoucherSubmitRequestDTO(
                    bankPay.id(), List.of(f.proof(buyer, "PAYMENT").id()), label + " 转账附言"));
            voucherId = voucher.id();
        }

        var recon = f.reconciliation.reconcile(FINANCE, f.key(),
                new ReconcileRequestDTO(merchantId, "stmt-" + label, List.of()));

        return new MerchantSeed(merchantId, expectedName, expectedSellerType, buyerLogin,
                paid.id(), voucherId, refund.id(), recon.id(), invoiceId);
    }

    private static Map<?, ?> okData(MarketTestWorld f, MockMvcApiDriver api, String token, String path,
            Map<String, String> query) {
        var response = api.get(path, query, token);
        assertEquals(200, response.status(), path + " " + query);
        var body = assertInstanceOf(Map.class, f.json.parse(response.bodyText()));
        return assertInstanceOf(Map.class, body.get("data"));
    }

    private static void assertDenied(MarketTestWorld f, MockMvcApiDriver api, String token, String path,
            Map<String, String> query, int expectedStatus, String expectedCode) {
        var response = api.get(path, query, token);
        assertEquals(expectedStatus, response.status(), path + " " + query);
        var body = assertInstanceOf(Map.class, f.json.parse(response.bodyText()));
        assertEquals(expectedCode, body.get("code"), path + " " + query);
        assertFalse(body.containsKey("data"), path + " " + query);
    }
}
