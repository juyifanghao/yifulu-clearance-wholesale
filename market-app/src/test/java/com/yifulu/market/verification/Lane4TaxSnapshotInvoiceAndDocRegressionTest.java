package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.ADMIN;
import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE;
import static com.yifulu.market.verification.MarketTestWorld.PDF;
import static com.yifulu.market.verification.MarketTestWorld.PNG;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static com.yifulu.market.verification.MarketTestWorld.reject;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantTaxPolicySaveRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceIssueRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceMarkRedFlushedRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.cases.invoice.InvoiceCases;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.DisclosureCondition;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.valobj.MerchantTaxPolicy;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.app.mybatis.trade.TradeMysqlTestSupport;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisTradeOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderLineRow;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderRow;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * Lane 4 回归验证：
 * - #668 freightInvoicable=false 扣除未退运费的可开票净额核算（下单/开票/部分退/全退）；
 * - #670 商家关闭线上开票后，历史在途/待红冲 MERCHANT_DIRECT 发票仍可上传蓝/红电子发票 PDF；
 * - #671 TradeOrder 不可变 taxPolicySnapshot 保障历史订单确认单条款与防伪 SHA-256 永不漂移；
 * - #672 CATALOG 岗位员工调用《采购订单确认单》返回 403 FORBIDDEN，授权订单读权限后返回 200；
 * - #675 清仓成色 5 项枚举在确认单中完整汉化，不直出原始英文枚举码。
 */
class Lane4TaxSnapshotInvoiceAndDocRegressionTest {

    private static String issueToken(MarketTestWorld f, Actor actor) {
        String rawToken = f.s.security.token();
        f.db.transact(tx -> {
            f.s.userSessionStore().insert(new Session(
                    f.s.security.hash(rawToken),
                    0,
                    actor.userId(),
                    f.time.instant().plusSeconds(7200),
                    false));
            return null;
        });
        return rawToken;
    }

    private static String uploadInvoicePdf(MarketTestWorld f, Actor uploader, String tag) {
        String body = new String(Base64.getDecoder().decode(PDF), StandardCharsets.US_ASCII)
                .replace("%%EOF", "% " + tag + "\n%%EOF");
        return f.evidenceCases.upload(
                uploader,
                f.key(),
                new EvidenceUploadRequestDTO(
                        "application/pdf",
                        Base64.getEncoder().encodeToString(body.getBytes(StandardCharsets.US_ASCII)),
                        "INVOICE"))
                .id();
    }

    private static TradeOrder sampleOrder(long goodsCents, long freightCents, RefundBudget budget,
            MerchantTaxPolicy snapshot) {
        Instant now = Instant.parse("2026-12-15T02:00:00Z");
        OrderLine line = new OrderLine(
                "l1", "off_1", "stk_1", 1, "测试商品", 10, goodsCents, "10件起批", "{}", "",
                FulfillmentMode.COMPANY_WAREHOUSE, null, null, null);
        Delivery delivery = new Delivery("SHIP", "采购员", "13800138000", "杭州市滨江区", "", "", "", "");
        return new TradeOrder(
                "ord_calc_1", 1, "u_buyer", "mer_1", "WHOLESALE", List.of(line),
                goodsCents, freightCents, goodsCents + freightCents, delivery, "payee_1",
                "ACTIVE", "PAID", Map.of(), Map.of(), budget, now, now.plusSeconds(1800), "MERCHANT",
                "FIXED", "PREPAID_ONLINE", "", "ENTERPRISE_PROCUREMENT", "", null, snapshot);
    }

    @Test
    void computeInvoiceableCentsConservesGoodsAndFreightAcrossRefundScenarios() {
        MerchantTaxPolicy freightExcluded = new MerchantTaxPolicy(Set.of("NORMAL"), true, false, 5);
        MerchantTaxPolicy freightIncluded = new MerchantTaxPolicy(Set.of("NORMAL"), true, true, 5);

        // 1. 货款 1000 + 运费 50，未退款
        TradeOrder unpaidRefund = sampleOrder(100_000L, 5_000L, RefundBudget.empty(), freightExcluded);
        assertEquals(100_000L, InvoiceCases.computeInvoiceableCents(unpaidRefund, freightExcluded));
        assertEquals(105_000L, InvoiceCases.computeInvoiceableCents(unpaidRefund, freightIncluded));

        // 2. 部分货款退款 200（运费未退）-> 剩余可开票货款 800
        RefundBudget partialGoodsRefund = new RefundBudget(
                Map.of(), Map.of("l1", 2), Map.of(), Map.of("l1", 20_000L), 0L, 0L);
        TradeOrder partialOrder = sampleOrder(100_000L, 5_000L, partialGoodsRefund, freightExcluded);
        assertEquals(80_000L, InvoiceCases.computeInvoiceableCents(partialOrder, freightExcluded));
        assertEquals(85_000L, InvoiceCases.computeInvoiceableCents(partialOrder, freightIncluded));

        // 3. 未发货整单全退 1050（含运费 50）-> 可开票 0
        RefundBudget fullUnshippedRefund = new RefundBudget(
                Map.of(), Map.of("l1", 10), Map.of(), Map.of("l1", 100_000L), 0L, 5_000L);
        TradeOrder fullUnshippedOrder = sampleOrder(100_000L, 5_000L, fullUnshippedRefund, freightExcluded);
        assertEquals(0L, InvoiceCases.computeInvoiceableCents(fullUnshippedOrder, freightExcluded));
        assertEquals(0L, InvoiceCases.computeInvoiceableCents(fullUnshippedOrder, freightIncluded));

        // 4. 发货后全额退货款 1000（运费 50 不退）-> freightInvoicable=false 时可开票 0
        RefundBudget fullGoodsRefund = new RefundBudget(
                Map.of(), Map.of("l1", 10), Map.of(), Map.of("l1", 100_000L), 0L, 0L);
        TradeOrder fullGoodsOrder = sampleOrder(100_000L, 5_000L, fullGoodsRefund, freightExcluded);
        assertEquals(0L, InvoiceCases.computeInvoiceableCents(fullGoodsOrder, freightExcluded));
        assertEquals(5_000L, InvoiceCases.computeInvoiceableCents(fullGoodsOrder, freightIncluded));
    }

    @Test
    void freightExcludedPolicyExcludesFreightOnRequestAndIssueAndSurvivesSubsequentPolicyEdits() {
        try (var f = new MarketTestWorld()) {
            // 商家设置仅支持普票且 freightInvoicable=false
            f.merchantCases.saveTaxPolicy(
                    SELLER,
                    f.key(),
                    new MerchantTaxPolicySaveRequestDTO(f.merchant.id(), Set.of("NORMAL"), true, false, 5));

            var offer = f.offer(1, 1, 20);
            TradeOrder order = f.order(offer.id(), 3);
            // goodsCents=3000, freightCents=300, totalCents=3300
            assertEquals(3000L, order.goodsCents());
            assertEquals(300L, order.freightCents());
            assertEquals(3300L, order.totalCents());
            assertNotNull(order.taxPolicySnapshot());
            assertFalse(order.taxPolicySnapshot().freightInvoicable());

            f.paid(order);
            TradeOrder paidOrder = f.get(TradeOrder.class, order.id());
            assertNotNull(paidOrder.taxPolicySnapshot());
            assertFalse(paidOrder.taxPolicySnapshot().freightInvoicable());

            // 买家下单后商家改为 freightInvoicable=true；历史订单仍按不可变快照排除运费
            f.merchantCases.saveTaxPolicy(
                    SELLER,
                    f.key(),
                    new MerchantTaxPolicySaveRequestDTO(f.merchant.id(), Set.of("NORMAL", "SPECIAL"), true, true, 10));

            InvoiceRequest req = f.invoices.request(
                    BUYER,
                    f.key(),
                    new InvoiceRequestCreateRequestDTO(
                            order.id(), null, "NORMAL", "ENTERPRISE", "杭州采买科技有限公司",
                            "91330100MA27123456", "buyer@example.com", "", "", "", ""));
            assertEquals(3000L, req.amountCents());

            // 商家开票时同样按订单快照核对 currentNet == 3000，不会误报 INVOICE_AMOUNT_STALE
            String pdfId = uploadInvoicePdf(f, SELLER, "NO-FREIGHT-BLUE");
            InvoiceRequest issued = f.invoices.issue(
                    SELLER, f.key(), new InvoiceIssueRequestDTO(req.id(), "MER-NF-001", pdfId));
            assertEquals("ISSUED", issued.state());
            assertEquals(3000L, issued.amountCents());

            // 订单详情 DTO 暴露不可变 taxPolicySnapshot
            var api = MockMvcApiDriver.of(f);
            String buyerToken = issueToken(f, BUYER);
            var orderResp = api.get("/api/resources/orders/" + order.id(), buyerToken);
            assertEquals(200, orderResp.status(), orderResp::bodyText);
            @SuppressWarnings("unchecked")
            var orderData = (Map<String, Object>) orderResp.jsonMap(f.json).get("data");
            @SuppressWarnings("unchecked")
            var snap = (Map<String, Object>) orderData.get("taxPolicySnapshot");
            assertNotNull(snap);
            assertEquals(List.of("NORMAL"), snap.get("supportedInvoiceTypes"));
            assertEquals(Boolean.FALSE, snap.get("freightInvoicable"));
            assertEquals(5L, ((Number) snap.get("issueLeadDays")).longValue());
        }
    }

    @Test
    void merchantCanStillUploadBlueAndRedInvoicePdfForInFlightInvoicesAfterClosingOnlineInvoicing() {
        try (var f = new MarketTestWorld()) {
            // 1. 商家开启线上开票 -> 买家下单并申请开票（MERCHANT_DIRECT / REQUESTED）
            f.merchantCases.saveTaxPolicy(
                    SELLER,
                    f.key(),
                    new MerchantTaxPolicySaveRequestDTO(f.merchant.id(), Set.of("NORMAL", "SPECIAL"), true, true, 5));
            var offer = f.offer(1, 1, 20);
            TradeOrder order = f.order(offer.id(), 3);
            f.paid(order);
            InvoiceRequest requested = f.invoices.request(
                    BUYER,
                    f.key(),
                    new InvoiceRequestCreateRequestDTO(
                            order.id(), null, "NORMAL", "ENTERPRISE", "杭州采买科技有限公司",
                            "91330100MA27123456", "buyer@example.com", "", "", "", ""));
            assertTrue(requested.isMerchantDirect());

            // 2. 商家中途关闭线上开票（supportedInvoiceTypes=[]）
            f.merchantCases.saveTaxPolicy(
                    SELLER,
                    f.key(),
                    new MerchantTaxPolicySaveRequestDTO(f.merchant.id(), Set.of(), true, true, 7));

            // 3. 关闭后新订单阻止开票申请，但在途订单仍允许商家上传蓝票 PDF 并开具
            TradeOrder newOrderAfterClose = f.order(offer.id(), 2);
            f.paid(newOrderAfterClose);
            reject("INVOICE_SELF_OPERATED_ONLY", () -> f.invoices.request(
                    BUYER,
                    f.key(),
                    new InvoiceRequestCreateRequestDTO(
                            newOrderAfterClose.id(), null, "NORMAL", "ENTERPRISE", "杭州采买科技有限公司",
                            "91330100MA27123456", "buyer@example.com", "", "", "", "")));

            String bluePdf = uploadInvoicePdf(f, SELLER, "INFLIGHT-BLUE-AFTER-CLOSE");
            InvoiceRequest issued = f.invoices.issue(
                    SELLER, f.key(), new InvoiceIssueRequestDTO(requested.id(), "MER-CLOSE-BLUE-1", bluePdf));
            assertEquals("ISSUED", issued.state());

            // 4. 在途订单发生部分退款进入 RED_FLUSH_REQUIRED -> 关闭状态下仍允许上传红票 PDF 并完成红冲
            var asCase = f.refund(order, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asCase.id(), true, "退1件"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(asCase.id()));
            f.after.confirmRefund(
                    FINANCE, f.key(), new RefundConfirmRequestDTO(refund.id(), "BANK-CLOSE-REF", refund.amountCents()));
            InvoiceRequest redRequired = f.get(InvoiceRequest.class, requested.id());
            assertEquals("RED_FLUSH_REQUIRED", redRequired.state());

            String redPdf = uploadInvoicePdf(f, SELLER, "INFLIGHT-RED-AFTER-CLOSE");
            InvoiceRequest flushed = f.invoices.markRedFlushed(
                    SELLER,
                    f.key(),
                    new InvoiceMarkRedFlushedRequestDTO(
                            requested.id(), "MER-CLOSE-RED-1", redPdf, redRequired.amountCents()));
            assertEquals("RED_FLUSHED", flushed.state());

            // 5. 从未开通开票且无历史 MERCHANT_DIRECT 发票的独立三方商家仍被拒绝上传 INVOICE PDF
            var freshSellerSession = f.identity.register("lane4_no_inv_seller", "NoInvSeller#1234");
            var freshSeller = new Actor(freshSellerSession.userId());
            String qualId = f.evidenceCases.upload(
                    freshSeller, f.key(), new EvidenceUploadRequestDTO("image/png", PNG, "QUALIFICATION")).id();
            var freshMerchant = f.merchantCases.apply(
                    freshSeller, f.key(), new MerchantApplyRequestDTO("未开票商贸", qualId, Set.of("GENERAL")));
            f.merchantCases.reviewMerchant(
                    REVIEWER, f.key(), new Commands.MerchantReview(freshMerchant.id(), true, "通过", "payee_fresh"));
            reject("FORBIDDEN", () -> uploadInvoicePdf(f, freshSeller, "FRESH-FORBIDDEN"));
        }
    }

    @Test
    void procurementDocumentSnapshotIsImmutableAndEnforcesOrderReadRbacAndTranslatesAllConditions() {
        try (var f = new MarketTestWorld()) {
            // #671: 下单时固化税票快照，后续商家修改政策不得篡改历史订单确认单条款及 SHA-256
            f.merchantCases.saveTaxPolicy(
                    SELLER,
                    f.key(),
                    new MerchantTaxPolicySaveRequestDTO(f.merchant.id(), Set.of("NORMAL", "SPECIAL"), true, true, 7));

            var lot = f.lot("PIECE", 5);
            TradeOrder order = f.order(lot.id(), 2);
            f.paid(order);

            var api = MockMvcApiDriver.of(f);
            String buyerToken = issueToken(f, BUYER);
            var docBeforeResp = api.get("/api/orders/" + order.id() + "/document", buyerToken);
            assertEquals(200, docBeforeResp.status(), docBeforeResp::bodyText);
            @SuppressWarnings("unchecked")
            var docBefore = (Map<String, Object>) docBeforeResp.jsonMap(f.json).get("data");
            String shaBefore = (String) docBefore.get("antiCounterfeitSha256");
            String summaryBefore = (String) docBefore.get("taxPromiseSummary");
            assertTrue(summaryBefore.contains("报价含税"));
            assertTrue(summaryBefore.contains("增值税普票/增值税专票"));
            assertTrue(summaryBefore.contains("运费可一并开票"));
            assertTrue(summaryBefore.contains("7 个工作日"));

            // 商家修改税票政策
            f.merchantCases.saveTaxPolicy(
                    SELLER,
                    f.key(),
                    new MerchantTaxPolicySaveRequestDTO(f.merchant.id(), Set.of("NORMAL"), false, false, 30));

            var docAfterResp = api.get("/api/orders/" + order.id() + "/document", buyerToken);
            assertEquals(200, docAfterResp.status(), docAfterResp::bodyText);
            @SuppressWarnings("unchecked")
            var docAfter = (Map<String, Object>) docAfterResp.jsonMap(f.json).get("data");
            assertEquals(shaBefore, docAfter.get("antiCounterfeitSha256"));
            assertEquals(summaryBefore, docAfter.get("taxPromiseSummary"));

            // #672: 仅拥有 CATALOG 岗位的商家员工访问确认单必须返回 403 FORBIDDEN，授予 FULFILLMENT 后返回 200
            var catalogStaffSession = f.identity.register("lane4_catalog_staff", "StaffPass#1234");
            var catalogStaff = new Actor(catalogStaffSession.userId());
            f.merchantCases.member(
                    SELLER,
                    f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), catalogStaff.userId(), Set.of("CATALOG")));
            String staffToken = issueToken(f, catalogStaff);

            var deniedResp = api.get("/api/orders/" + order.id() + "/document", staffToken);
            assertEquals(403, deniedResp.status(), deniedResp::bodyText);
            assertEquals("FORBIDDEN", deniedResp.jsonMap(f.json).get("code"));

            f.merchantCases.member(
                    SELLER,
                    f.key(),
                    new MemberChangeRequestDTO(
                            f.merchant.id(), catalogStaff.userId(), Set.of("CATALOG", "FULFILLMENT")));
            var grantedResp = api.get("/api/orders/" + order.id() + "/document", staffToken);
            assertEquals(200, grantedResp.status(), grantedResp::bodyText);
            @SuppressWarnings("unchecked")
            var grantedDoc = (Map<String, Object>) grantedResp.jsonMap(f.json).get("data");
            assertEquals(shaBefore, grantedDoc.get("antiCounterfeitSha256"));

            // #675: 清仓 5 项 DisclosureCondition 枚举在确认单中均完整汉化，不出现英文枚举码
            Map<DisclosureCondition, String> expectedLabels = Map.of(
                    DisclosureCondition.NEW_OVERSTOCK, "成色:全新尾货/滞销库存",
                    DisclosureCondition.DISPLAY_SAMPLE, "成色:展厅样机/试用品",
                    DisclosureCondition.USED_EQUIPMENT, "成色:二手设备",
                    DisclosureCondition.MIXED_ASSETS, "成色:混合资产包",
                    DisclosureCondition.OTHER, "成色:其他成色");
            String adminToken = issueToken(f, ADMIN);
            for (var entry : expectedLabels.entrySet()) {
                var img = f.proof(SELLER, "PRODUCT");
                var disc = new Disclosure(
                        entry.getKey().name(), "轻度划痕", 2024, "杭州", List.of(img.id()),
                        "自提装卸", "按清仓规则", "policy-" + entry.getKey().name());
                var cLot = f.listings.clearance(
                        SELLER,
                        f.key(),
                        new Commands.ClearanceCreate(
                                f.merchant.id(),
                                "清仓-" + entry.getKey().name(),
                                "EQUIPMENT",
                                "PIECE",
                                List.of(new ClearanceLot.AssetLine(f.key(), "设备", 5, "台")),
                                10000,
                                false,
                                disc,
                                Set.of(DeliveryMethod.SHIP),
                                500,
                                f.time.instant().plusSeconds(86400)));
                f.listings.reviewListing(
                        REVIEWER, f.key(), new ListingReviewRequestDTO(cLot.id(), cLot.version(), true, "通过"));
                TradeOrder cOrder = f.order(cLot.id(), 1);
                var cDocResp = api.get("/api/orders/" + cOrder.id() + "/document", adminToken);
                assertEquals(200, cDocResp.status(), cDocResp::bodyText);
                @SuppressWarnings("unchecked")
                var cDoc = (Map<String, Object>) cDocResp.jsonMap(f.json).get("data");
                @SuppressWarnings("unchecked")
                var cLines = (List<Map<String, Object>>) cDoc.get("lines");
                String summary = (String) cLines.get(0).get("specAndDisclosureSummary");
                assertTrue(summary.contains(entry.getValue()), "Expected " + entry.getValue() + " in " + summary);
                assertFalse(summary.contains(entry.getKey().name()), "Raw enum leaked in " + summary);
            }
        }
    }

    @Test
    void tradeOrderMutationsAndRelationalRehydrationPreserveTaxPolicySnapshot() {
        MerchantTaxPolicy snapshot = new MerchantTaxPolicy(Set.of("NORMAL"), false, false, 12);
        Instant now = Instant.parse("2026-12-15T02:00:00Z");
        OrderLine line = new OrderLine(
                "l1", "off_1", "stk_1", 1, "测试商品", 5, 50_000L, "5件起批", "{}", "",
                FulfillmentMode.COMPANY_WAREHOUSE, null, null, null);
        Delivery delivery = new Delivery("SHIP", "采购员", "13800138000", "杭州市滨江区", "", "", "", "");

        TradeOrder quoted = new TradeOrder(
                "ord_mut_1", 0, "u_buyer", "mer_1", "WHOLESALE", List.of(line),
                50_000L, 0L, 50_000L, delivery, "payee_1",
                "AWAITING_FREIGHT_QUOTE", "UNPAID", Map.of(), Map.of(), RefundBudget.empty(),
                now, now.plusSeconds(3600), "MERCHANT",
                "NEGOTIATED_FREIGHT", "PREPAID_ONLINE", "", "ENTERPRISE_PROCUREMENT", "", null, snapshot);
        TradeOrder afterQuote = quoted.quoteFreight(2_000L, "专车运费", now.plusSeconds(7200));
        assertEquals(snapshot, afterQuote.taxPolicySnapshot());
        TradeOrder afterConfirm = afterQuote.confirmFreight(now.plusSeconds(10800));
        assertEquals(snapshot, afterConfirm.taxPolicySnapshot());
        TradeOrder afterExtend = afterConfirm.extendDeadline(now.plusSeconds(14400));
        assertEquals(snapshot, afterExtend.taxPolicySnapshot());
        TradeOrder afterPay = afterExtend.paid();
        assertEquals(snapshot, afterPay.taxPolicySnapshot());

        // MyBatis 行映射回放：有快照（含空票种）与历史 V6 前全空行均可准确还原
        FieldCryptoSupport crypto = TradeMysqlTestSupport.createCryptoSupport();
        var encPhone = crypto.encryptWithBlindIndex("trade_order", "ord_row_1", "phone_enc",
                BlindIndexScope.PHONE, "13800138000");
        LocalDateTime ts = LocalDateTime.of(2026, 12, 15, 2, 0);
        TradeOrderLineRow lineRow = new TradeOrderLineRow(
                "ord_row_1", "l1", "off_1", "stk_1", 1, "测试商品", 5, 50_000L,
                "5件起批", "{}", "", "COMPANY_WAREHOUSE", null, null, null,
                0, 0, 0, 0, 0L, 0L, 0, 0);

        TradeOrderRow withSnapshotRow = new TradeOrderRow(
                "ord_row_1", 1L, "u_buyer", "mer_1", "WHOLESALE", "MERCHANT",
                50_000L, 2_000L, 52_000L, 0L, 0L,
                "SHIP", "采购员", encPhone.ciphertext(), encPhone.blindIndex(), "杭州市滨江区",
                "", "", null, "", "payee_1", "ACTIVE", "PAID", ts, ts, ts.plusHours(1), ts,
                "FIXED", "PREPAID_ONLINE", "", "ENTERPRISE_PROCUREMENT", "", null,
                "", Boolean.FALSE, Boolean.FALSE, 15, null);
        TradeOrder rehydratedWithEmptyTypes = MyBatisTradeOrderRelationalRepository.toDomain(
                crypto, withSnapshotRow, List.of(lineRow));
        assertNotNull(rehydratedWithEmptyTypes.taxPolicySnapshot());
        assertEquals(Set.of(), rehydratedWithEmptyTypes.taxPolicySnapshot().supportedInvoiceTypes());
        assertFalse(rehydratedWithEmptyTypes.taxPolicySnapshot().priceTaxInclusive());
        assertFalse(rehydratedWithEmptyTypes.taxPolicySnapshot().freightInvoicable());
        assertEquals(15, rehydratedWithEmptyTypes.taxPolicySnapshot().issueLeadDays());

        TradeOrderRow legacyNullRow = new TradeOrderRow(
                "ord_row_1", 1L, "u_buyer", "mer_1", "WHOLESALE", "MERCHANT",
                50_000L, 2_000L, 52_000L, 0L, 0L,
                "SHIP", "采购员", encPhone.ciphertext(), encPhone.blindIndex(), "杭州市滨江区",
                "", "", null, "", "payee_1", "ACTIVE", "PAID", ts, ts, ts.plusHours(1), ts,
                "FIXED", "PREPAID_ONLINE", "", "ENTERPRISE_PROCUREMENT", "", null,
                null, null, null, null, null);
        TradeOrder rehydratedLegacy = MyBatisTradeOrderRelationalRepository.toDomain(
                crypto, legacyNullRow, List.of(lineRow));
        assertNull(rehydratedLegacy.taxPolicySnapshot());
    }
}
