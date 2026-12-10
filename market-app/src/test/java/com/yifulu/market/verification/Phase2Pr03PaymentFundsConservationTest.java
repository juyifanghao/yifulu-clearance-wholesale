package com.yifulu.market.verification;

import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.identity.AccountDeleteRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.payment.BankClaimRequestDTO;
import com.yifulu.market.api.dto.payment.BankVerifyRequestDTO;
import com.yifulu.market.api.dto.payment.LatePaymentRefundRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.api.dto.payment.StatementRowRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.api.dto.payment.VoucherSubmitRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import com.yifulu.market.cases.shared.Commands.*;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.infrastructure.config.WechatPayAccountConfig;
import com.yifulu.market.infrastructure.gateway.wechat.WechatV3Crypto;
import com.yifulu.market.infrastructure.gateway.wechat.WechatV3Gateway;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.types.BusinessException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPairGenerator;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class Phase2Pr03PaymentFundsConservationTest {

    private static void assertBizError(String expectedCode, org.junit.jupiter.api.function.Executable executable) {
        BusinessException ex = assertThrows(BusinessException.class, executable);
        assertEquals(expectedCode, ex.code());
    }

    private static Actor createWechatBuyer(MarketTestWorld f, String suffix) {
        var reg = f.identity.register("pr03_buyer_" + suffix, "Pr03#StrongBuyerPass_2026!");
        String openId = "wx_open_" + suffix;
        f.db.transact(tx -> {
            var u = tx.get(UserAccount.class, reg.userId());
            tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(), openId, Set.of(), true),
                    u.version());
            return null;
        });
        return new Actor(reg.userId());
    }

    private static class StubWechatPort implements WechatPayPort {
        PaymentFact paymentFact;
        RefundFact refundFact;
        String queryRefundError;
        final List<String> ops = new ArrayList<>();

        @Override
        public boolean configured(String merchantId, String payeeRef) {
            return true;
        }

        @Override
        public Prepay prepay(PayRequest request) {
            ops.add("prepay:" + request.outTradeNo());
            return new Prepay("1", "nonce", "prepay_id=stub", "RSA", "sig");
        }

        @Override
        public PaymentFact query(String merchantId, String payeeRef, String outTradeNo) {
            ops.add("queryPay:" + outTradeNo);
            return paymentFact;
        }

        @Override
        public void close(String merchantId, String payeeRef, String outTradeNo) {
            ops.add("close:" + outTradeNo);
            paymentFact = new PaymentFact(
                    merchantId, payeeRef, outTradeNo, null, null, -1L, "CNY", "CLOSED", null);
        }

        @Override
        public RefundFact refund(RefundRequest request) {
            ops.add("sendRefund:" + request.outRefundNo());
            if (refundFact == null) {
                throw new BusinessException("WECHAT_RESULT_UNKNOWN");
            }
            return refundFact;
        }

        @Override
        public RefundFact queryRefund(String merchantId, String payeeRef, String outRefundNo) {
            ops.add("queryRefund:" + outRefundNo);
            if (queryRefundError != null) {
                throw new BusinessException(queryRefundError);
            }
            return refundFact;
        }

        @Override
        public Notification notification(String accountKey, Map<String, String> headers, String body) {
            throw new BusinessException("UNUSED");
        }
    }

    @Test
    void thirdPartyOrderRejectsBankChannelAndDuplicatePayeeOrWechatReceiverRejected() throws Exception {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 10);
            var ord3p = f.order(offer.id(), 1);
            assertBizError("BANK_SELF_OPERATED_ONLY",
                    () -> f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(ord3p.id(), "BANK")));
            assertBizError("BANK_SELF_OPERATED_ONLY",
                    () -> f.pay.claimBank(FINANCE, f.key(),
                            new BankClaimRequestDTO(ord3p.id(), "BNK-3P-01", ord3p.totalCents(), ord3p.payeeRef(),
                                    f.time.instant(), "非自营禁认领公户")));

            // Converting merchant to SELF_OPERATED must NOT retroactively allow BANK on historical 3P order
            f.makeSelfOperated();
            assertBizError("BANK_SELF_OPERATED_ONLY",
                    () -> f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(ord3p.id(), "BANK")));

            // Duplicate merchant payeeRef (case/whitespace variant) rejected
            var secondMer = f.merchantCases.apply(OTHER, f.key(),
                    new MerchantApplyRequestDTO("第二家商行", f.proof(OTHER, "QUALIFICATION").id(), Set.of("GENERAL")));
            assertBizError("UNIQUE_CLAIM_CONFLICT", () -> f.merchantCases.reviewMerchant(
                    REVIEWER, f.key(), new MerchantReview(secondMer.id(), true, "通过", "  TEST-PAYEE  ")));

            // Duplicate WeChat DIRECT mchId across two merchants rejected in WechatV3Gateway
            Path keyDir = Files.createTempDirectory("pr03-wx-keys-");
            try {
                var kpg = KeyPairGenerator.getInstance("RSA");
                kpg.initialize(2048);
                var kp = kpg.generateKeyPair();
                String privPem = "-----BEGIN PRIVATE KEY-----\n"
                        + Base64.getMimeEncoder(64, "\n".getBytes(StandardCharsets.UTF_8))
                                .encodeToString(kp.getPrivate().getEncoded())
                        + "\n-----END PRIVATE KEY-----\n";
                String pubPem = "-----BEGIN PUBLIC KEY-----\n"
                        + Base64.getMimeEncoder(64, "\n".getBytes(StandardCharsets.UTF_8))
                                .encodeToString(kp.getPublic().getEncoded())
                        + "\n-----END PUBLIC KEY-----\n";
                Path privFile = keyDir.resolve("priv.pem");
                Path pubFile = keyDir.resolve("pub.pem");
                Files.writeString(privFile, privPem);
                Files.writeString(pubFile, pubPem);
                WechatV3Crypto.privateKey(privPem);

                var c1 = new WechatPayAccountConfig("acc1", "mer1", "payee1", "DIRECT", "wx-app", "", "1900001111", "",
                        "SER1", privFile.toString(), "WX_V3_KEY", Map.of("PUB1", pubFile.toString()),
                        "https://example.invalid/api/wechat/notify/acc1",
                        "https://example.invalid/api/wechat/notify/acc1", "APPROVAL-1");
                var c2 = new WechatPayAccountConfig("acc2", "mer2", "payee2", "DIRECT", "wx-app", "", "1900001111", "",
                        "SER2", privFile.toString(), "WX_V3_KEY", Map.of("PUB1", pubFile.toString()),
                        "https://example.invalid/api/wechat/notify/acc2",
                        "https://example.invalid/api/wechat/notify/acc2", "APPROVAL-2");
                assertBizError("DUPLICATE_WECHAT_RECEIVER", () -> new WechatV3Gateway(
                        List.of(c1, c2),
                        Map.of("WX_V3_KEY", "0123456789abcdef0123456789abcdef", "WECHAT_APP_ID", "wx-app"),
                        f.json, f.time, (m, p, h, b) -> null));
            } finally {
                Files.walk(keyDir).sorted(Comparator.reverseOrder()).forEach(p -> {
                    try {
                        Files.deleteIfExists(p);
                    } catch (Exception ignored) {
                    }
                });
            }
        }
    }

    @Test
    void abnormalWechatRefundOfflineBankResolutionPreventsDoubleUseAndReconcilesByEffectiveChannel() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            var port = new StubWechatPort();
            var payCases = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wxCases = new WechatPaymentCases(f.s, payCases, f.after, port);

            var wxBuyer = createWechatBuyer(f, "b05");
            var offer = f.offer(1, 1, 20);

            Instant winStart = f.time.instant().minusSeconds(60);
            var qWx = f.preview(wxBuyer, offer.id(), 2);
            var ordWx = f.checkout.place(wxBuyer, f.key(), PlaceOrder.fromQuote(qWx));
            var payWx = payCases.create(wxBuyer, f.key(), new PaymentCreateRequestDTO(ordWx.id(), "WECHAT"));
            wxCases.prepare(wxBuyer, payWx.id());
            var snappedWx = f.get(PaymentOrder.class, payWx.id());
            port.paymentFact = new WechatPayPort.PaymentFact(
                    payWx.merchantId(), payWx.payeeRef(), f.s.security.hash(payWx.id()).substring(0, 32),
                    "WX_TX_B05_01", snappedWx.payerOpenId(), payWx.amountCents(), "CNY", "SUCCESS", f.time.instant());
            wxCases.query(wxBuyer, payWx.id());

            var asWx = f.after.open(wxBuyer, f.key(), new AfterSalesOpenRequestDTO(
                    ordWx.id(), "REFUND_ONLY", Map.of(ordWx.lines().get(0).lineId(), 1), false, "退1件",
                    List.of(f.proof(wxBuyer, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asWx.id(), true, "同意"));
            var refWx = f.after.requestRefund(FINANCE, f.key(), new AfterSalesIdRequestDTO(asWx.id()));
            port.refundFact = new WechatPayPort.RefundFact(
                    payWx.merchantId(), payWx.payeeRef(), f.s.security.hash(payWx.id()).substring(0, 32),
                    f.s.security.hash(refWx.id()).substring(0, 32), "WX_TX_B05_01", "WX_RF_ABN_01",
                    payWx.amountCents(), refWx.amountCents(), "CNY", "ABNORMAL", null);
            assertEquals("ABNORMAL", wxCases.executeRefund(FINANCE_CHECKER, refWx.id()).state());

            var resolvedWx = wxCases.resolveAbnormalRefund(
                    FINANCE_CHECKER, f.key(), refWx.id(), "  cmb-offline-9988  ", refWx.amountCents(),
                    f.time.instant());
            assertEquals("SUCCEEDED", resolvedWx.state());

            // Bank order attempting to reuse same bank wire reference (uppercase variant) on confirmRefund must fail!
            var ordBank = f.order(offer.id(), 2);
            var payBank = payCases.create(BUYER, f.key(), new PaymentCreateRequestDTO(ordBank.id(), "BANK"));
            var vocBank = payCases.voucher(BUYER, f.key(),
                    new VoucherSubmitRequestDTO(payBank.id(), List.of(f.proof(BUYER, "PAYMENT").id()), "回单"));
            payCases.verifyBank(FINANCE, f.key(),
                    new BankVerifyRequestDTO(vocBank.id(), true, "bnk-in-b05-01", payBank.amountCents(),
                            payBank.payeeRef(),
                            f.time.instant()));
            // Case-variant bank payment trade reference must also be rejected!
            var ordBankDup = f.order(offer.id(), 1);
            assertBizError("UNIQUE_CLAIM_CONFLICT", () -> payCases.claimBank(
                    FINANCE, f.key(),
                    new BankClaimRequestDTO(ordBankDup.id(), "BNK-IN-B05-01", ordBankDup.totalCents(),
                            ordBankDup.payeeRef(),
                            f.time.instant(), "大小写重复收款流水")));

            var asBank = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    ordBank.id(), "REFUND_ONLY", Map.of(ordBank.lines().get(0).lineId(), 1), false, "退1件",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asBank.id(), true, "同意"));
            var refBank = f.after.requestRefund(FINANCE, f.key(), new AfterSalesIdRequestDTO(asBank.id()));
            assertBizError("UNIQUE_CLAIM_CONFLICT", () -> f.after.confirmRefund(
                    FINANCE_CHECKER, f.key(),
                    new RefundConfirmRequestDTO(refBank.id(), "CMB-OFFLINE-9988", refBank.amountCents(),
                            f.time.instant())));

            Instant winEnd = f.time.instant().plusSeconds(60);
            // T+1 WECHAT reconciliation: NO WeChat refund occurred on WeChat statement -> must be MATCHED (0 mismatches)!
            var wxRecon = f.reconciliation.reconcile(FINANCE, f.key(), new ReconcileRequestDTO(
                    f.merchant.id(), "WX-B05-T1",
                    List.of(new StatementRowRequestDTO("WX_TX_B05_01", payWx.amountCents(), 0, "PAYMENT", "WECHAT",
                            payWx.payeeRef(), null, f.get(PaymentOrder.class, payWx.id()).paidAt())),
                    winStart, winEnd, "WECHAT", payWx.payeeRef()));
            assertEquals("MATCHED", wxRecon.status(), () -> "WeChat recon mismatches: " + wxRecon.mismatches());
            assertEquals(0, wxRecon.comparedRefunds());

            // T+1 BANK reconciliation: includes the offline bank refund row -> must be MATCHED!
            var bankRecon = f.reconciliation.reconcile(FINANCE, f.key(), new ReconcileRequestDTO(
                    f.merchant.id(), "BANK-B05-T1",
                    List.of(
                            new StatementRowRequestDTO("bnk-in-b05-01", payBank.amountCents(), 0, "PAYMENT", "BANK",
                                    payBank.payeeRef(), null, f.get(PaymentOrder.class, payBank.id()).paidAt()),
                            new StatementRowRequestDTO("", 0, resolvedWx.amountCents(), "REFUND", "BANK",
                                    payWx.payeeRef(), "cmb-offline-9988", resolvedWx.providerRefundedAt())),
                    winStart, winEnd, "BANK", payWx.payeeRef()));
            assertEquals("MATCHED", bankRecon.status(), () -> "Bank recon mismatches: " + bankRecon.mismatches());
            assertEquals(1, bankRecon.comparedRefunds());
        }
    }

    @Test
    void wechatCallbackRejectsBlankOrMismatchedOpenIdSurvivesDeletedBuyerAndValidatesRefundTimestamps() {
        try (var f = new MarketTestWorld()) {
            var port = new StubWechatPort();
            var payCases = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wxCases = new WechatPaymentCases(f.s, payCases, f.after, port);
            var offer = f.offer(1, 1, 10);

            // 1. Password buyer (blank openId) + callback with blank openId must NOT match "" == ""!
            var ordBlank = f.order(offer.id(), 1);
            var payBlank = payCases.create(BUYER, f.key(), new PaymentCreateRequestDTO(ordBlank.id(), "WECHAT"));
            assertBizError("PAYMENT_PAYER_MISMATCH", () -> wxCases.applyPayment(new WechatPayPort.PaymentFact(
                    payBlank.merchantId(), payBlank.payeeRef(), f.s.security.hash(payBlank.id()).substring(0, 32),
                    "WX_TX_BLANK_01", "", payBlank.amountCents(), "CNY", "SUCCESS", f.time.instant())));

            // 2. Deleted buyer preserves snapshotted payerOpenId against spoofing
            var wxBuyer = createWechatBuyer(f, "del09");
            var ordDel = f.checkout.place(wxBuyer, f.key(), PlaceOrder.fromQuote(f.preview(wxBuyer, offer.id(), 1)));
            var payDel = payCases.create(wxBuyer, f.key(), new PaymentCreateRequestDTO(ordDel.id(), "WECHAT"));
            wxCases.prepare(wxBuyer, payDel.id());
            String realOpenId = f.get(PaymentOrder.class, payDel.id()).payerOpenId();
            assertFalse(realOpenId.isBlank());

            payCases.cancel(wxBuyer, f.key(), new OrderIdRequestDTO(ordDel.id()));
            f.time.add(121);
            port.paymentFact = new WechatPayPort.PaymentFact(
                    payDel.merchantId(), payDel.payeeRef(), f.s.security.hash(payDel.id()).substring(0, 32),
                    null, null, -1L, "CNY", "NOTPAY", null);
            wxCases.close(wxBuyer, payDel.id());
            f.identity.deleteAccount(wxBuyer, f.key(), new AccountDeleteRequestDTO("DELETE"));

            assertBizError("PAYMENT_PAYER_MISMATCH", () -> wxCases.applyPayment(new WechatPayPort.PaymentFact(
                    payDel.merchantId(), payDel.payeeRef(), f.s.security.hash(payDel.id()).substring(0, 32),
                    "WX_TX_SPOOF_01", "wx_spoofed_other_openid", payDel.amountCents(), "CNY", "SUCCESS",
                    f.time.instant())));
            assertEquals("SUCCEEDED", wxCases.applyPayment(new WechatPayPort.PaymentFact(
                    payDel.merchantId(), payDel.payeeRef(), f.s.security.hash(payDel.id()).substring(0, 32),
                    "WX_TX_REAL_LATE", realOpenId, payDel.amountCents(), "CNY", "SUCCESS", f.time.instant())).state());

            // 3. WeChat refund future timestamp (> now + 300s) rejected
            var lateRef = f.after.resolveLatePayment(FINANCE, f.key(),
                    new LatePaymentRefundRequestDTO(ordDel.id(), "迟到款退回"));
            port.refundFact = new WechatPayPort.RefundFact(
                    payDel.merchantId(), payDel.payeeRef(), f.s.security.hash(payDel.id()).substring(0, 32),
                    f.s.security.hash(lateRef.id()).substring(0, 32), "WX_TX_REAL_LATE", "WX_RF_FUTURE",
                    payDel.amountCents(), lateRef.amountCents(), "CNY", "SUCCESS",
                    f.time.instant().plusSeconds(600));
            assertBizError("INVALID_REFUND_TIME", () -> wxCases.executeRefund(FINANCE_CHECKER, lateRef.id()));
        }
    }

    @Test
    void merchantRequestedAbnormalRefundRequiresTwoFinanceOfficersAndUnknownRefundQueriesBeforeSend() {
        try (var f = new MarketTestWorld()) {
            var port = new StubWechatPort();
            var payCases = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wxCases = new WechatPaymentCases(f.s, payCases, f.after, port);
            var wxBuyer = createWechatBuyer(f, "maker09b");
            var offer = f.offer(1, 1, 10);

            var ord = f.checkout.place(wxBuyer, f.key(), PlaceOrder.fromQuote(f.preview(wxBuyer, offer.id(), 2)));
            var pay = payCases.create(wxBuyer, f.key(), new PaymentCreateRequestDTO(ord.id(), "WECHAT"));
            wxCases.prepare(wxBuyer, pay.id());
            String openId = f.get(PaymentOrder.class, pay.id()).payerOpenId();
            port.paymentFact = new WechatPayPort.PaymentFact(
                    pay.merchantId(), pay.payeeRef(), f.s.security.hash(pay.id()).substring(0, 32),
                    "WX_TX_09B", openId, pay.amountCents(), "CNY", "SUCCESS", f.time.instant());
            wxCases.query(wxBuyer, pay.id());

            // 1. Merchant requests refund -> FINANCE executes -> ABNORMAL -> same FINANCE cannot resolve offline alone!
            var as1 = f.after.open(wxBuyer, f.key(), new AfterSalesOpenRequestDTO(
                    ord.id(), "REFUND_ONLY", Map.of(ord.lines().get(0).lineId(), 1), false, "退1",
                    List.of(f.proof(wxBuyer, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(as1.id(), true, "同意"));
            var ref1 = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(as1.id()));
            port.refundFact = new WechatPayPort.RefundFact(
                    pay.merchantId(), pay.payeeRef(), f.s.security.hash(pay.id()).substring(0, 32),
                    f.s.security.hash(ref1.id()).substring(0, 32), "WX_TX_09B", "WX_RF_09B_1",
                    pay.amountCents(), ref1.amountCents(), "CNY", "ABNORMAL", null);
            assertEquals("ABNORMAL", wxCases.executeRefund(FINANCE, ref1.id()).state());
            assertBizError("MAKER_CHECKER_REQUIRED", () -> wxCases.resolveAbnormalRefund(
                    FINANCE, f.key(), ref1.id(), "CMB-SOLO-FINANCE", ref1.amountCents(), f.time.instant()));
            assertEquals("SUCCEEDED", wxCases.resolveAbnormalRefund(
                    FINANCE_CHECKER, f.key(), ref1.id(), "CMB-DUAL-FINANCE", ref1.amountCents(), f.time.instant())
                    .state());

            // 2. FINANCE requests refund -> FINANCE_CHECKER executes -> UNKNOWN -> Maker FINANCE blocked, Checker queries first!
            var as2 = f.after.open(wxBuyer, f.key(), new AfterSalesOpenRequestDTO(
                    ord.id(), "REFUND_ONLY", Map.of(ord.lines().get(0).lineId(), 1), false, "退2",
                    List.of(f.proof(wxBuyer, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(as2.id(), true, "同意"));
            var ref2 = f.after.requestRefund(FINANCE, f.key(), new AfterSalesIdRequestDTO(as2.id()));
            port.refundFact = null; // triggers WECHAT_RESULT_UNKNOWN
            assertBizError("WECHAT_RESULT_UNKNOWN", () -> wxCases.executeRefund(FINANCE_CHECKER, ref2.id()));
            assertEquals("UNKNOWN", f.get(RefundOrder.class, ref2.id()).state());

            // Maker FINANCE still blocked even in UNKNOWN state
            assertBizError("MAKER_CHECKER_REQUIRED", () -> wxCases.executeRefund(FINANCE, ref2.id()));

            // Checker retrying executeRefund on UNKNOWN queries first and adopts SUCCESS without calling sendRefund!
            port.ops.clear();
            String outRef2 = f.s.security.hash(ref2.id()).substring(0, 32);
            port.refundFact = new WechatPayPort.RefundFact(
                    pay.merchantId(), pay.payeeRef(), f.s.security.hash(pay.id()).substring(0, 32),
                    outRef2, "WX_TX_09B", "WX_RF_09B_2",
                    pay.amountCents(), ref2.amountCents(), "CNY", "SUCCESS", f.time.instant());
            assertEquals("SUCCEEDED", wxCases.executeRefund(FINANCE_CHECKER, ref2.id()).state());
            assertEquals(List.of("queryRefund:" + outRef2), port.ops);
        }
    }

    @Test
    void paymentExceptionReleasesStockImmediatelyBoundaryAtExpiresAtHoldsAndVouchersConverge() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 5);

            // 1. At exact t == expiresAt, ReliabilityJobs.expire() does NOT cancel order; payment at t == expiresAt succeeds!
            var ordExact = f.order(offer.id(), 2);
            var payExact = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(ordExact.id(), "TEST"));
            f.time.value = ordExact.expiresAt();
            f.jobs.expire();
            assertEquals("PENDING_PAYMENT", f.get(TradeOrder.class, ordExact.id()).state());
            f.pay.testConfirm(FINANCE, f.key(),
                    new TestPaymentRequestDTO(payExact.id(), payExact.amountCents(), payExact.payeeRef(),
                            "TX-EXACT-BOUND"));
            assertEquals("PAID", f.get(TradeOrder.class, ordExact.id()).paymentState());
            assertEquals(2, f.get(InventoryItem.class, offer.id()).sold());

            // 2. Late payment entering PAYMENT_EXCEPTION immediately releases active StockReservation
            var ordLate = f.order(offer.id(), 2);
            var payLate = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(ordLate.id(), "TEST"));
            f.pay.cancel(BUYER, f.key(), new OrderIdRequestDTO(ordLate.id()));
            f.time.value = ordLate.expiresAt().plusSeconds(1);
            f.pay.testConfirm(FINANCE, f.key(),
                    new TestPaymentRequestDTO(payLate.id(), payLate.amountCents(), payLate.payeeRef(), "TX-LATE-REL"));
            assertEquals("PAYMENT_EXCEPTION", f.get(TradeOrder.class, ordLate.id()).state());
            assertEquals("RELEASED", f.get(StockReservation.class, ordLate.id()).state());
            assertEquals(0, f.get(InventoryItem.class, offer.id()).reserved());
            assertEquals(3, f.get(InventoryItem.class, offer.id()).available());

            // 3. Approving one bank voucher closes sibling SUBMITTED vouchers
            var ordSib = f.order(offer.id(), 1);
            var paySib = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(ordSib.id(), "BANK"));
            var vSib1 = f.pay.voucher(BUYER, f.key(),
                    new VoucherSubmitRequestDTO(paySib.id(), List.of(f.proof(BUYER, "PAYMENT").id()), "水单1"));
            var vSib2 = f.pay.voucher(BUYER, f.key(),
                    new VoucherSubmitRequestDTO(paySib.id(), List.of(f.proof(BUYER, "PAYMENT").id()), "水单2"));
            f.pay.verifyBank(FINANCE, f.key(),
                    new BankVerifyRequestDTO(vSib2.id(), true, "BNK-SIB-OK", paySib.amountCents(), paySib.payeeRef(),
                            f.time.instant()));
            assertEquals("VERIFIED", f.get(PaymentVoucher.class, vSib2.id()).state());
            assertEquals("CLOSED", f.get(PaymentVoucher.class, vSib1.id()).state());

            // 4. Order whose ONLY voucher was REJECTED expires cleanly to CANCELLED (not stuck in CLOSING)
            var ordRej = f.order(offer.id(), 1);
            var payRej = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(ordRej.id(), "BANK"));
            var vRej = f.pay.voucher(BUYER, f.key(),
                    new VoucherSubmitRequestDTO(payRej.id(), List.of(f.proof(BUYER, "PAYMENT").id()), "模糊水单"));
            f.pay.verifyBank(FINANCE, f.key(),
                    new BankVerifyRequestDTO(vRej.id(), false, "模糊驳回", payRej.amountCents(), payRej.payeeRef(), null));
            f.time.value = f.get(TradeOrder.class, ordRej.id()).expiresAt().plusSeconds(1);
            f.jobs.expire();
            assertEquals("CANCELLED", f.get(TradeOrder.class, ordRej.id()).state());
            assertEquals("CLOSED", f.get(PaymentOrder.class, payRej.id()).state());
            assertEquals("RELEASED", f.get(StockReservation.class, ordRej.id()).state());
        }
    }

    @Test
    void zeroPayoutRequestedAndWechatClosedRefundsCancelAndReleaseBudgetWhileUncertainRefundsBlocked() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            var port = new StubWechatPort();
            var payCases = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wxCases = new WechatPaymentCases(f.s, payCases, f.after, port);
            var api = MockMvcApiDriver.of(f);
            String finToken = f.s.security.token();
            f.db.transact(tx -> {
                f.s.userSessionStore().insert(new Session(f.s.security.hash(finToken), 0, FINANCE_CHECKER.userId(),
                        f.time.instant().plusSeconds(3600), false));
                return null;
            });

            var wxBuyer = createWechatBuyer(f, "cancel11");
            var offer = f.offer(1, 1, 10);
            var ord = f.checkout.place(wxBuyer, f.key(), PlaceOrder.fromQuote(f.preview(wxBuyer, offer.id(), 2)));
            var pay = payCases.create(wxBuyer, f.key(), new PaymentCreateRequestDTO(ord.id(), "WECHAT"));
            wxCases.prepare(wxBuyer, pay.id());
            String openId = f.get(PaymentOrder.class, pay.id()).payerOpenId();
            port.paymentFact = new WechatPayPort.PaymentFact(
                    pay.merchantId(), pay.payeeRef(), f.s.security.hash(pay.id()).substring(0, 32),
                    "WX_TX_CAN_01", openId, pay.amountCents(), "CNY", "SUCCESS", f.time.instant());
            wxCases.query(wxBuyer, pay.id());

            // 1. Unremitted REQUESTED refund can be cancelled via refund.cancel -> releases RefundBudget.held
            var asReq = f.after.open(wxBuyer, f.key(), new AfterSalesOpenRequestDTO(
                    ord.id(), "REFUND_ONLY", Map.of(ord.lines().get(0).lineId(), 1), false, "误申请退款",
                    List.of(f.proof(wxBuyer, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asReq.id(), true, "同意"));
            var refReq = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(asReq.id()));
            assertTrue(f.get(TradeOrder.class, ord.id()).refundBudget().held() > 0);

            var cancelReqRes = api.command("refund.cancel", finToken, f.key(),
                    Map.of("refundId", refReq.id(), "reason", "买家协商撤回未出金退款单"));
            assertEquals(200, cancelReqRes.status(), cancelReqRes.bodyText());
            assertEquals("CANCELLED", f.get(RefundOrder.class, refReq.id()).state());
            assertEquals("CLOSED", f.get(AfterSalesCase.class, asReq.id()).state());
            assertEquals(0L, f.get(TradeOrder.class, ord.id()).refundBudget().held());

            // 2. UNKNOWN and non-CLOSED ABNORMAL refunds MUST reject refund.cancel; CLOSED WeChat refund allows cancel!
            var asUnk = f.after.open(wxBuyer, f.key(), new AfterSalesOpenRequestDTO(
                    ord.id(), "REFUND_ONLY", Map.of(ord.lines().get(0).lineId(), 1), false, "重试测试",
                    List.of(f.proof(wxBuyer, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asUnk.id(), true, "同意"));
            var refUnk = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(asUnk.id()));
            port.refundFact = null;
            assertBizError("WECHAT_RESULT_UNKNOWN", () -> wxCases.executeRefund(FINANCE, refUnk.id()));

            var cancelUnkRes = api.command("refund.cancel", finToken, f.key(),
                    Map.of("refundId", refUnk.id(), "reason", "未知结果禁取消"));
            assertEquals(409, cancelUnkRes.status());

            // Transition via queryRefund -> CLOSED (zero payout confirmed by WeChat) -> now refund.cancel succeeds!
            port.refundFact = new WechatPayPort.RefundFact(
                    pay.merchantId(), pay.payeeRef(), f.s.security.hash(pay.id()).substring(0, 32),
                    f.s.security.hash(refUnk.id()).substring(0, 32), "WX_TX_CAN_01", "WX_RF_CLOSED_99",
                    pay.amountCents(), refUnk.amountCents(), "CNY", "CLOSED", null);
            wxCases.sweep();
            assertEquals("ABNORMAL", f.get(RefundOrder.class, refUnk.id()).state());

            var cancelClosedRes = api.command("refund.cancel", finToken, f.key(),
                    Map.of("refundId", refUnk.id(), "reason", "微信已确认CLOSED零出金，释放预算重开"));
            assertEquals(200, cancelClosedRes.status(), cancelClosedRes.bodyText());
            assertEquals("CANCELLED", f.get(RefundOrder.class, refUnk.id()).state());
            assertEquals("CLOSED", f.get(AfterSalesCase.class, asUnk.id()).state());
            assertEquals(0L, f.get(TradeOrder.class, ord.id()).refundBudget().held());
        }
    }
}
