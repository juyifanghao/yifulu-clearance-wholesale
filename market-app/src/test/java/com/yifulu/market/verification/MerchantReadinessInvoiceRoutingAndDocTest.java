package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.ADMIN;
import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE;
import static com.yifulu.market.verification.MarketTestWorld.OTHER;
import static com.yifulu.market.verification.MarketTestWorld.PDF;
import static com.yifulu.market.verification.MarketTestWorld.PNG;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static com.yifulu.market.verification.MarketTestWorld.reject;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantStatusReasonRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantTaxPolicySaveRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceIssueRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceMarkRedFlushedRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRejectRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.cases.merchant.MerchantReadinessEvaluator;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceIssuerMode;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.valobj.MerchantReadiness;
import com.yifulu.market.domain.merchant.model.valobj.MerchantTaxPolicy;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;

/**
 * Slice-2C 验收测试：商家经营就绪状态机、店铺税票政策维护与前置披露、
 * Mode-A 自营 + Mode-C 商家直收多主体开票/红冲严格隔离闭环，以及《采购订单确认单》权威接口与防伪摘要校验。
 */
class MerchantReadinessInvoiceRoutingAndDocTest {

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

    private static WechatPayPort stubWechatPort(
            boolean enabled, AtomicBoolean configured, AtomicBoolean suspended) {
        return new WechatPayPort() {
            @Override
            public boolean enabled() {
                return enabled;
            }

            @Override
            public boolean payeeSuspended(String merchantId, String payeeRef) {
                return suspended.get();
            }

            @Override
            public boolean configured(String merchantId, String payeeRef) {
                return configured.get();
            }

            @Override
            public Prepay prepay(PayRequest request) {
                throw new UnsupportedOperationException();
            }

            @Override
            public PaymentFact query(String merchantId, String payeeRef, String outTradeNo) {
                throw new UnsupportedOperationException();
            }

            @Override
            public void close(String merchantId, String payeeRef, String outTradeNo) {
                throw new UnsupportedOperationException();
            }

            @Override
            public RefundFact refund(RefundRequest request) {
                throw new UnsupportedOperationException();
            }

            @Override
            public RefundFact queryRefund(String merchantId, String payeeRef, String outRefundNo) {
                throw new UnsupportedOperationException();
            }

            @Override
            public Notification notification(String accountKey, Map<String, String> headers, String rawBody) {
                throw new UnsupportedOperationException();
            }
        };
    }

    @Test
    void readinessEvaluatorComputesAllSixStatesAndSurfacesViaShopAndMerchantEndpoints() {
        var liveSettings = new Settings(
                true, Set.of("GENERAL"), false, false,
                "funds-ref", "cat-ref",
                Duration.ofMinutes(30), Duration.ofHours(24), Duration.ofHours(48),
                Duration.ofHours(72), Duration.ofHours(24),
                EnumSet.allOf(MarketScene.class),
                EnumSet.allOf(SellerType.class),
                true);
        var configured = new AtomicBoolean(true);
        var suspended = new AtomicBoolean(false);
        WechatPayPort wechatPort = stubWechatPort(true, configured, suspended);

        var applied = new Merchant(
                "mer_eval", 0, "u_owner", "测试商贸有限公司", "qual_1",
                Set.of("GENERAL"), Map.of(), "APPLIED", "", "", false);
        assertEquals(MerchantReadiness.APPLIED,
                MerchantReadinessEvaluator.evaluate(applied, liveSettings, wechatPort).state());

        var rejected = applied.review(false, "资料缺失", "");
        assertEquals(MerchantReadiness.REJECTED,
                MerchantReadinessEvaluator.evaluate(rejected, liveSettings, wechatPort).state());

        var activeNoPayee = applied.review(true, "通过", "");
        var pendingPayee = MerchantReadinessEvaluator.evaluate(activeNoPayee, liveSettings, wechatPort);
        assertEquals(MerchantReadiness.APPROVED_PENDING_PAYEE, pendingPayee.state());
        assertFalse(pendingPayee.missingItems().isEmpty());

        var activeWithPayee = applied.review(true, "通过", "wx_mch_01");
        var ready = MerchantReadinessEvaluator.evaluate(activeWithPayee, liveSettings, wechatPort);
        assertEquals(MerchantReadiness.READY_FOR_TRADE, ready.state());
        assertTrue(ready.missingItems().isEmpty());

        configured.set(false);
        assertEquals(MerchantReadiness.APPROVED_PENDING_PAYEE,
                MerchantReadinessEvaluator.evaluate(activeWithPayee, liveSettings, wechatPort).state());

        suspended.set(true);
        var payeeSuspended = MerchantReadinessEvaluator.evaluate(activeWithPayee, liveSettings, wechatPort);
        assertEquals(MerchantReadiness.PAYEE_SUSPENDED, payeeSuspended.state());
        assertFalse(payeeSuspended.missingItems().isEmpty());

        var shopSuspended = activeWithPayee.suspend("合规排查");
        assertEquals(MerchantReadiness.SUSPENDED,
                MerchantReadinessEvaluator.evaluate(shopSuspended, liveSettings, wechatPort).state());

        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String sellerToken = issueToken(f, SELLER);
            String adminToken = issueToken(f, ADMIN);

            // 1. 公开店铺接口透出默认非自营税票政策与经营就绪状态
            var shopBefore = api.get("/api/shops/" + f.merchant.id());
            assertEquals(200, shopBefore.status(), shopBefore::bodyText);
            @SuppressWarnings("unchecked")
            var shopDataBefore = (Map<String, Object>) shopBefore.jsonMap(f.json).get("data");
            assertEquals("READY_FOR_TRADE", shopDataBefore.get("readinessState"));
            @SuppressWarnings("unchecked")
            var taxBefore = (Map<String, Object>) shopDataBefore.get("taxPolicy");
            assertEquals(List.of(), taxBefore.get("supportedInvoiceTypes"));
            assertEquals(Boolean.TRUE, taxBefore.get("priceTaxInclusive"));
            assertEquals(Boolean.TRUE, taxBefore.get("freightInvoicable"));
            assertEquals(7L, ((Number) taxBefore.get("issueLeadDays")).longValue());

            // 2. 通过 POST /api/commands/merchant.taxPolicy 更新税票政策
            var saveResp = api.command(
                    "merchant.taxPolicy",
                    sellerToken,
                    f.key(),
                    new MerchantTaxPolicySaveRequestDTO(f.merchant.id(), Set.of("NORMAL", "SPECIAL"), true, false, 5));
            assertEquals(200, saveResp.status(), saveResp::bodyText);
            @SuppressWarnings("unchecked")
            var savedMerchant = (Map<String, Object>) saveResp.jsonMap(f.json).get("data");
            assertEquals("READY_FOR_TRADE", savedMerchant.get("readinessState"));
            @SuppressWarnings("unchecked")
            var savedTax = (Map<String, Object>) savedMerchant.get("taxPolicy");
            assertEquals(List.of("NORMAL", "SPECIAL"), savedTax.get("supportedInvoiceTypes"));
            assertEquals(Boolean.FALSE, savedTax.get("freightInvoicable"));
            assertEquals(5L, ((Number) savedTax.get("issueLeadDays")).longValue());

            // 3. 公开店铺、单资源与富化列表均同步反映最新税票政策与就绪度
            var shopAfter = api.get("/api/shops/" + f.merchant.id());
            assertEquals(200, shopAfter.status(), shopAfter::bodyText);
            @SuppressWarnings("unchecked")
            var shopTaxAfter = (Map<String, Object>) ((Map<String, Object>) shopAfter.jsonMap(f.json).get("data"))
                    .get("taxPolicy");
            assertEquals(List.of("NORMAL", "SPECIAL"), shopTaxAfter.get("supportedInvoiceTypes"));
            assertEquals(5L, ((Number) shopTaxAfter.get("issueLeadDays")).longValue());

            var resourceResp = api.get("/api/resources/merchants/" + f.merchant.id(), sellerToken);
            assertEquals(200, resourceResp.status(), resourceResp::bodyText);
            @SuppressWarnings("unchecked")
            var resData = (Map<String, Object>) resourceResp.jsonMap(f.json).get("data");
            assertEquals("READY_FOR_TRADE", resData.get("readinessState"));
            assertNotNull(resData.get("taxPolicy"));

            var enrichedResp = api.get(
                    "/api/query",
                    Map.of("scope", "platform", "view", "merchants", "enrich", "true"),
                    adminToken);
            assertEquals(200, enrichedResp.status(), enrichedResp::bodyText);
            @SuppressWarnings("unchecked")
            var enrichedItems = (List<Map<String, Object>>) ((Map<String, Object>) enrichedResp.jsonMap(f.json)
                    .get("data")).get("items");
            var matched = enrichedItems.stream()
                    .filter(item -> f.merchant.id().equals(item.get("id")))
                    .findFirst()
                    .orElseThrow();
            assertEquals("READY_FOR_TRADE", matched.get("readinessState"));
            assertNotNull(matched.get("taxPolicy"));

            // 4. 暂停经营后，资源接口实时切换为 SUSPENDED + 非空缺失项
            f.merchantCases.suspendMerchant(
                    ADMIN, f.key(), new MerchantStatusReasonRequestDTO(f.merchant.id(), "临时核查"));
            var suspendedRes = api.get("/api/resources/merchants/" + f.merchant.id(), adminToken);
            assertEquals(200, suspendedRes.status());
            @SuppressWarnings("unchecked")
            var suspendedData = (Map<String, Object>) suspendedRes.jsonMap(f.json).get("data");
            assertEquals("SUSPENDED", suspendedData.get("readinessState"));
            assertFalse(((List<?>) suspendedData.get("readinessMissingItems")).isEmpty());
        }
    }

    @Test
    void merchantDirectInvoicingIsolationRedFlushAndSelfOperatedCompatibility() {
        try (var f = new MarketTestWorld()) {
            // 准备第二家独立入驻店铺用于跨店越权验证
            var otherSellerSession = f.identity.register("slice2c_other_seller", "OtherSeller#1234");
            var otherSeller = new Actor(otherSellerSession.userId());
            String qualId = f.evidenceCases.upload(
                    otherSeller, f.key(), new EvidenceUploadRequestDTO("image/png", PNG, "QUALIFICATION")).id();
            var otherMerchant = f.merchantCases.apply(
                    otherSeller, f.key(), new MerchantApplyRequestDTO("跨店商贸公司", qualId, Set.of("GENERAL")));
            f.merchantCases.reviewMerchant(
                    REVIEWER, f.key(), new Commands.MerchantReview(otherMerchant.id(), true, "通过", "payee_other"));
            f.merchantCases.saveTaxPolicy(
                    otherSeller,
                    f.key(),
                    new MerchantTaxPolicySaveRequestDTO(otherMerchant.id(), Set.of("NORMAL"), true, true, 7));

            // 1. 默认非自营入驻商家未开通线上开票 -> 买家下单并申请开票仍抛 INVOICE_SELF_OPERATED_ONLY（100% 兼容）
            var offer = f.offer(1, 1, 30);
            var orderBeforeEnable = f.order(offer.id(), 2);
            f.paid(orderBeforeEnable);
            var normalReqBeforeEnable = new InvoiceRequestCreateRequestDTO(
                    orderBeforeEnable.id(), null, "NORMAL", "ENTERPRISE", "杭州采买科技有限公司",
                    "91330100MA27123456", "buyer@example.com", "", "", "", "");
            reject("INVOICE_SELF_OPERATED_ONLY", () -> f.invoices.request(BUYER, f.key(), normalReqBeforeEnable));

            // 2. 商家仅开通普票 NORMAL -> 此前历史订单保持下单快照不可开票；新下单申请专票 SPECIAL 抛 INVOICE_TYPE_NOT_SUPPORTED_BY_SELLER
            f.merchantCases.saveTaxPolicy(
                    SELLER,
                    f.key(),
                    new MerchantTaxPolicySaveRequestDTO(f.merchant.id(), Set.of("NORMAL"), true, true, 5));
            reject("INVOICE_SELF_OPERATED_ONLY", () -> f.invoices.request(BUYER, f.key(), normalReqBeforeEnable));
            var orderNormalOnly = f.order(offer.id(), 2);
            f.paid(orderNormalOnly);
            var specialReqNormalOnly = new InvoiceRequestCreateRequestDTO(
                    orderNormalOnly.id(), null, "SPECIAL", "ENTERPRISE", "杭州采买科技有限公司",
                    "91330100MA27123456", "buyer@example.com", "招商银行杭州分行",
                    "571900123456789", "杭州市滨江区江南大道1号", "0571-88886666");
            reject("INVOICE_TYPE_NOT_SUPPORTED_BY_SELLER",
                    () -> f.invoices.request(BUYER, f.key(), specialReqNormalOnly));

            // 3. 商家升级支持 NORMAL + SPECIAL -> 新下单成功申请专票，路由到 MERCHANT_DIRECT
            f.merchantCases.saveTaxPolicy(
                    SELLER,
                    f.key(),
                    new MerchantTaxPolicySaveRequestDTO(f.merchant.id(), Set.of("NORMAL", "SPECIAL"), true, true, 5));
            var order = f.order(offer.id(), 3);
            f.paid(order);
            var specialReq = new InvoiceRequestCreateRequestDTO(
                    order.id(), null, "SPECIAL", "ENTERPRISE", "杭州采买科技有限公司",
                    "91330100MA27123456", "buyer@example.com", "招商银行杭州分行",
                    "571900123456789", "杭州市滨江区江南大道1号", "0571-88886666");
            InvoiceRequest requested = f.invoices.request(BUYER, f.key(), specialReq);
            assertEquals(InvoiceIssuerMode.MERCHANT_DIRECT.name(), requested.issuerMode());
            assertTrue(requested.isMerchantDirect());
            assertEquals(order.totalCents(), requested.amountCents());

            // 4. 严禁平台财务越权代第三方商家开具/驳回发票，严禁跨店铺开具/读取发票
            String financePdf = uploadInvoicePdf(f, FINANCE, "FIN-FORBIDDEN");
            reject("FORBIDDEN", () -> f.invoices.issue(
                    FINANCE, f.key(), new InvoiceIssueRequestDTO(requested.id(), "FIN-BLUE-1", financePdf)));
            reject("FORBIDDEN", () -> f.invoices.reject(
                    FINANCE, f.key(), new InvoiceRejectRequestDTO(requested.id(), "越权驳回")));

            String otherSellerPdf = uploadInvoicePdf(f, otherSeller, "OTHER-SHOP-FORBIDDEN");
            reject("FORBIDDEN", () -> f.invoices.issue(
                    otherSeller, f.key(), new InvoiceIssueRequestDTO(requested.id(), "OTHER-BLUE-1", otherSellerPdf)));
            reject("NOT_FOUND", () -> f.query.resource(otherSeller, "invoices", requested.id()));

            // 5. 归属商家店主上传电子发票 PDF 并开具蓝票（且买家与归属商家均可读取 PDF，跨店不可读取）
            String sellerBluePdf = uploadInvoicePdf(f, SELLER, "SELLER-BLUE-001");
            InvoiceRequest issued = f.invoices.issue(
                    SELLER, f.key(), new InvoiceIssueRequestDTO(requested.id(), "MER-BLUE-001", sellerBluePdf));
            assertEquals("ISSUED", issued.state());
            assertEquals(InvoiceIssuerMode.MERCHANT_DIRECT.name(), issued.issuerMode());
            assertEquals(sellerBluePdf, f.evidenceCases.authorizedEvidence(BUYER, sellerBluePdf).id());
            assertEquals(sellerBluePdf, f.evidenceCases.authorizedEvidence(SELLER, sellerBluePdf).id());
            reject("NOT_FOUND", () -> f.evidenceCases.authorizedEvidence(otherSeller, sellerBluePdf));

            // 6. 订单发生部分退款 -> 同事务自动将商家蓝票转入 RED_FLUSH_REQUIRED
            var asCase = f.refund(order, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asCase.id(), true, "同意退1件"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(asCase.id()));
            f.after.confirmRefund(
                    FINANCE, f.key(), new RefundConfirmRequestDTO(refund.id(), "BANK-REF-2C", refund.amountCents()));
            InvoiceRequest afterRefund = f.get(InvoiceRequest.class, requested.id());
            assertEquals("RED_FLUSH_REQUIRED", afterRefund.state());
            assertEquals(InvoiceIssuerMode.MERCHANT_DIRECT.name(), afterRefund.issuerMode());

            // 7. 严禁平台财务与跨店代第三方商家红冲，必须由归属商家上传红票并核验全额冲红
            reject("FORBIDDEN", () -> f.invoices.markRedFlushed(
                    FINANCE,
                    f.key(),
                    new InvoiceMarkRedFlushedRequestDTO(
                            requested.id(), "FIN-RED-1", financePdf, afterRefund.amountCents())));
            reject("FORBIDDEN", () -> f.invoices.markRedFlushed(
                    otherSeller,
                    f.key(),
                    new InvoiceMarkRedFlushedRequestDTO(
                            requested.id(), "OTHER-RED-1", otherSellerPdf, afterRefund.amountCents())));

            String sellerRedPdf = uploadInvoicePdf(f, SELLER, "SELLER-RED-001");
            InvoiceRequest flushed = f.invoices.markRedFlushed(
                    SELLER,
                    f.key(),
                    new InvoiceMarkRedFlushedRequestDTO(
                            requested.id(), "MER-RED-001", sellerRedPdf, afterRefund.amountCents()));
            assertEquals("RED_FLUSHED", flushed.state());
            assertEquals(sellerRedPdf, f.evidenceCases.authorizedEvidence(BUYER, sellerRedPdf).id());
            assertEquals(sellerRedPdf, f.evidenceCases.authorizedEvidence(SELLER, sellerRedPdf).id());

            // 8. 自营商家强制要求保持线上开票能力，不可关闭为不支持
            f.makeSelfOperated();
            reject("SELF_OPERATED_INVOICE_POLICY_REQUIRED", () -> f.merchantCases.saveTaxPolicy(
                    SELLER,
                    f.key(),
                    new MerchantTaxPolicySaveRequestDTO(f.merchant.id(), Set.of(), true, true, 7)));
            assertTrue(f.get(Merchant.class, f.merchant.id()).taxPolicy().supportsOnlineInvoicing());
            assertEquals(MerchantTaxPolicy.DEFAULT_ISSUE_LEAD_DAYS,
                    MerchantTaxPolicy.defaultFor(SellerType.SELF_OPERATED).issueLeadDays());
        }
    }

    @Test
    void orderProcurementDocumentEnforcesAccessControlAndAntiCounterfeitSha256() {
        try (var f = new MarketTestWorld()) {
            f.merchantCases.saveTaxPolicy(
                    SELLER,
                    f.key(),
                    new MerchantTaxPolicySaveRequestDTO(f.merchant.id(), Set.of("NORMAL", "SPECIAL"), true, false, 3));
            var lot = f.lot("PIECE", 5);
            TradeOrder order = f.order(lot.id(), 2);
            f.paid(order);

            var api = MockMvcApiDriver.of(f);
            String buyerToken = issueToken(f, BUYER);
            String sellerToken = issueToken(f, SELLER);
            String adminToken = issueToken(f, ADMIN);
            String otherToken = issueToken(f, OTHER);

            // 1. 买家、归属商家、具备 PLATFORM_ORDER_READ 的平台账号均可读取，且 SHA-256 摘要一致
            var buyerDocResp = api.get("/api/orders/" + order.id() + "/document", buyerToken);
            assertEquals(200, buyerDocResp.status(), buyerDocResp::bodyText);
            @SuppressWarnings("unchecked")
            var doc = (Map<String, Object>) buyerDocResp.jsonMap(f.json).get("data");
            assertEquals("DOC-" + order.id().toUpperCase(), doc.get("documentNo"));
            String digestBefore = (String) doc.get("antiCounterfeitSha256");
            assertNotNull(digestBefore);
            assertEquals(64, digestBefore.length());
            assertEquals(f.merchant.legalName(), doc.get("sellerLegalName"));
            assertEquals(order.ownerId(), doc.get("buyerId"));
            assertEquals(order.totalCents(), ((Number) doc.get("totalCents")).longValue());
            assertEquals(order.totalCents(), ((Number) doc.get("netPaidCents")).longValue());
            assertTrue(((String) doc.get("taxPromiseSummary")).contains("增值税普票/增值税专票"));
            assertTrue(((String) doc.get("taxPromiseSummary")).contains("3 个工作日"));
            @SuppressWarnings("unchecked")
            var lines = (List<Map<String, Object>>) doc.get("lines");
            assertEquals(1, lines.size());
            String lineSummary = (String) lines.get(0).get("specAndDisclosureSummary");
            assertFalse(lineSummary.isBlank());
            assertTrue(lineSummary.contains("成色:二手设备"));
            assertFalse(lineSummary.contains("USED_EQUIPMENT"));

            var sellerDocResp = api.get("/api/orders/" + order.id() + "/document", sellerToken);
            assertEquals(200, sellerDocResp.status(), sellerDocResp::bodyText);
            @SuppressWarnings("unchecked")
            var sellerDoc = (Map<String, Object>) sellerDocResp.jsonMap(f.json).get("data");
            assertEquals(digestBefore, sellerDoc.get("antiCounterfeitSha256"));

            var adminDocResp = api.get("/api/orders/" + order.id() + "/document", adminToken);
            assertEquals(200, adminDocResp.status(), adminDocResp::bodyText);
            @SuppressWarnings("unchecked")
            var adminDoc = (Map<String, Object>) adminDocResp.jsonMap(f.json).get("data");
            assertEquals(digestBefore, adminDoc.get("antiCounterfeitSha256"));

            // 2. 未登录与无关第三方越权读取必须拦截（401 / 403）
            var unauthResp = api.get("/api/orders/" + order.id() + "/document");
            assertEquals(401, unauthResp.status());
            var otherResp = api.get("/api/orders/" + order.id() + "/document", otherToken);
            assertEquals(403, otherResp.status(), otherResp::bodyText);
            assertEquals("FORBIDDEN", otherResp.jsonMap(f.json).get("code"));

            // 3. 订单发生退款后，净实付金额下降且防伪 SHA-256 摘要同步变化
            var asCase = f.refund(order, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asCase.id(), true, "退1件"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(asCase.id()));
            f.after.confirmRefund(
                    FINANCE, f.key(), new RefundConfirmRequestDTO(refund.id(), "BANK-DOC-REF", refund.amountCents()));

            var afterRefundDocResp = api.get("/api/orders/" + order.id() + "/document", buyerToken);
            assertEquals(200, afterRefundDocResp.status(), afterRefundDocResp::bodyText);
            @SuppressWarnings("unchecked")
            var docAfter = (Map<String, Object>) afterRefundDocResp.jsonMap(f.json).get("data");
            assertEquals(refund.amountCents(), ((Number) docAfter.get("refundedCents")).longValue());
            assertEquals(
                    order.totalCents() - refund.amountCents(),
                    ((Number) docAfter.get("netPaidCents")).longValue());
            assertNotEquals(digestBefore, docAfter.get("antiCounterfeitSha256"));
        }
    }
}
