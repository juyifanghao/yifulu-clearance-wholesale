package com.yifulu.market.verification;

import com.yifulu.market.api.dto.fulfillment.CorrectTrackingRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.payment.BankClaimRequestDTO;
import com.yifulu.market.api.dto.payment.CloseUnpaidRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileDeleteRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileSaveRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRejectRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import com.yifulu.market.cases.CommandId;
import com.yifulu.market.cases.PaymentCases;
import com.yifulu.market.cases.WechatPaymentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.fulfillment.model.valobj.WechatShippingSyncState;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceErrorCode;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE_CHECKER;
import static com.yifulu.market.verification.MarketTestWorld.PDF;
import static com.yifulu.market.verification.MarketTestWorld.PNG;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static com.yifulu.market.verification.MarketTestWorld.SUPPORT;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Wave 3 W3-10a 行为特征测试：在重构前锁定 InvoiceCases.request、PaymentCases.claimBank、
 * WechatPaymentCases.closeVerified、WechatShippingSyncCases.enqueueFromOutbox 与 EvidenceCases.upload
 * 的关键业务语义与拒绝码。
 */
class W310aPaymentInvoiceSyncCharacterizationTest {

    @Test
    void invoiceRequestLocksProfileAndDirectHeaderSnapshotAndResubmit() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 2);
            f.paid(order);

            var profile = f.invoices.saveProfile(BUYER, f.key(), new InvoiceProfileSaveRequestDTO(
                    null, "SPECIAL", "ENTERPRISE", "测试采购有限公司", "91310000123456789A",
                    "buyer@example.com", "测试银行", "6222000011112222", "上海市测试路1号", "021-88886666"));

            var first = f.invoices.request(BUYER, f.key(),
                    InvoiceRequestCreateRequestDTO.fromProfile(order.id(), profile.id()));
            assertEquals(0L, first.version());
            assertEquals("SPECIAL", first.invoiceType());
            assertEquals("ENTERPRISE", first.buyerKind());
            assertEquals("测试采购有限公司", first.title());
            assertEquals("91310000123456789A", first.taxId());
            assertEquals("buyer@example.com", first.email());
            assertEquals("测试银行", first.bankName());
            assertEquals("6222000011112222", first.bankAccount());
            assertEquals("上海市测试路1号", first.registerAddress());
            assertEquals("021-88886666", first.registerPhone());
            assertEquals(order.totalCents(), first.amountCents());

            f.invoices.reject(FINANCE, f.key(), new InvoiceRejectRequestDTO(first.id(), "抬头需改普票"));
            f.invoices.deleteProfile(BUYER, f.key(), new InvoiceProfileDeleteRequestDTO(profile.id()));

            BusinessException deletedEx = assertThrows(BusinessException.class,
                    () -> f.invoices.request(BUYER, f.key(),
                            InvoiceRequestCreateRequestDTO.fromProfile(order.id(), profile.id())));
            assertSame(InvoiceErrorCode.INVOICE_PROFILE_DELETED, deletedEx.errorCode().orElseThrow());

            var resubmitted = f.invoices.request(BUYER, f.key(), new InvoiceRequestCreateRequestDTO(
                    order.id(), null, "NORMAL", "PERSONAL", "张三",
                    "", "personal@example.com", "", "", "", ""));
            assertTrue(resubmitted.version() > first.version());
            assertEquals("NORMAL", resubmitted.invoiceType());
            assertEquals("PERSONAL", resubmitted.buyerKind());
            assertEquals("张三", resubmitted.title());
            assertEquals("personal@example.com", resubmitted.email());
        }
    }

    @Test
    void bankClaimMaterializesMissingPaymentAndSwitchesClosedNonBankPayment() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 10);

            // 场景 1：尚未创建 PaymentOrder 的待付自营单直接银行认领
            var order1 = f.order(offer.id(), 1);
            var claimed1 = f.pay.claimBank(FINANCE, f.key(), new BankClaimRequestDTO(
                    order1.id(), "BNK-DIRECT-001", order1.totalCents(), order1.payeeRef(), f.time.instant(), "直认"));
            assertSame(PaymentChannel.BANK, claimed1.channelEnum());
            assertTrue(claimed1.isPaid());
            var updatedOrder1 = f.get(TradeOrder.class, order1.id());
            assertSame(OrderPaymentState.PAID, updatedOrder1.paymentStateEnum());
            assertSame(TradeOrderState.ACTIVE, updatedOrder1.stateEnum());

            // 场景 2：曾建 TEST 支付单后关单取消的订单，迟到银行到账切回 BANK 并转 PAYMENT_EXCEPTION
            var order2 = f.order(offer.id(), 1);
            var testPay = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(order2.id(), "TEST"));
            f.pay.cancel(BUYER, f.key(), new OrderIdRequestDTO(order2.id()));
            f.pay.confirmUnpaid(FINANCE, f.key(),
                    new CloseUnpaidRequestDTO(order2.id(), testPay.id(), "UNPAID-CHECK-1"));
            assertSame(TradeOrderState.CANCELLED, f.get(TradeOrder.class, order2.id()).stateEnum());

            var claimed2 = f.pay.claimBank(FINANCE, f.key(), new BankClaimRequestDTO(
                    order2.id(), "BNK-LATE-002", order2.totalCents(), order2.payeeRef(), f.time.instant(), "迟到款"));
            assertSame(PaymentChannel.BANK, claimed2.channelEnum());
            assertTrue(claimed2.isPaid());
            assertSame(TradeOrderState.PAYMENT_EXCEPTION, f.get(TradeOrder.class, order2.id()).stateEnum());
        }
    }

    @Test
    void wechatCloseVerifiedGuardsInflightPrepay404AndClosesNotPay() {
        try (var f = new MarketTestWorld()) {
            f.db.transact(tx -> {
                var u = tx.get(UserAccount.class, BUYER.userId());
                tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(),
                        "wx_openid_buyer_1", u.platformRoles(), u.enabled()), u.version());
                return null;
            });

            var mode = new AtomicReference<>("404");
            var closeCalls = new AtomicInteger(0);
            var expectedAmount = new AtomicLong(0L);
            var port = new WechatPayPort() {
                @Override
                public boolean configured(String merchantId, String payeeRef) {
                    return true;
                }

                @Override
                public Prepay prepay(PayRequest request) {
                    return new Prepay("1", "nonce", "prepay_id=p1", "RSA", "sig");
                }

                @Override
                public PaymentFact query(String merchantId, String payeeRef, String outTradeNo) {
                    if ("404".equals(mode.get())) {
                        throw new BusinessException("WECHAT_HTTP_404");
                    }
                    String tradeState = closeCalls.get() > 0 ? "CLOSED" : "NOTPAY";
                    return new PaymentFact(merchantId, payeeRef, outTradeNo, "", "", expectedAmount.get(), "CNY",
                            tradeState, null);
                }

                @Override
                public void close(String merchantId, String payeeRef, String outTradeNo) {
                    closeCalls.incrementAndGet();
                    if ("404".equals(mode.get())) {
                        throw new BusinessException("WECHAT_HTTP_404");
                    }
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

            var wxPayCases = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wxCases = new WechatPaymentCases(f.s, wxPayCases, f.after, port);

            var offer = f.offer(1, 1, 10);

            // 场景 1：404 且在 120s 预下单窗口内必须拒关（PAYMENT_RESULT_UNKNOWN）；过窗口后关单释放库存
            var order1 = f.order(offer.id(), 1);
            var pay1 = wxPayCases.create(BUYER, f.key(), new PaymentCreateRequestDTO(order1.id(), "WECHAT"));
            wxCases.prepare(BUYER, pay1.id());
            wxPayCases.cancel(BUYER, f.key(), new OrderIdRequestDTO(order1.id()));
            assertSame(TradeOrderState.CLOSING, f.get(TradeOrder.class, order1.id()).stateEnum());

            BusinessException inflightEx = assertThrows(BusinessException.class,
                    () -> wxCases.close(BUYER, pay1.id()));
            assertSame(PaymentErrorCode.PAYMENT_RESULT_UNKNOWN, inflightEx.errorCode().orElseThrow());
            assertEquals(0, closeCalls.get());
            assertSame(TradeOrderState.CLOSING, f.get(TradeOrder.class, order1.id()).stateEnum());

            f.time.add(121);
            TradeOrder closed1 = wxCases.close(BUYER, pay1.id());
            assertSame(TradeOrderState.CANCELLED, closed1.stateEnum());
            assertTrue(f.get(PaymentOrder.class, pay1.id()).isClosed());
            assertEquals(1, closeCalls.get());

            // 场景 2：查单返 NOTPAY -> 关单 -> 再次查单返 CLOSED -> 本地取消订单
            closeCalls.set(0);
            mode.set("NOTPAY");
            var order2 = f.order(offer.id(), 1);
            expectedAmount.set(order2.totalCents());
            var pay2 = wxPayCases.create(BUYER, f.key(), new PaymentCreateRequestDTO(order2.id(), "WECHAT"));
            wxPayCases.cancel(BUYER, f.key(), new OrderIdRequestDTO(order2.id()));
            TradeOrder closed2 = wxCases.close(BUYER, pay2.id());
            assertSame(TradeOrderState.CANCELLED, closed2.stateEnum());
            assertTrue(f.get(PaymentOrder.class, pay2.id()).isClosed());
            assertEquals(1, closeCalls.get());
        }
    }

    @Test
    void evidenceUploadValidatesFormatsAndReplaysIdempotently() {
        try (var f = new MarketTestWorld()) {
            BusinessException badBase64 = assertThrows(BusinessException.class,
                    () -> f.evidenceCases.upload(BUYER, f.key(),
                            new EvidenceUploadRequestDTO("image/png", "%%%not-base64%%%", "PRODUCT")));
            assertSame(OperationsErrorCode.INVALID_FILE_ENCODING, badBase64.errorCode().orElseThrow());

            String plainTextB64 = Base64.getEncoder()
                    .encodeToString("plain-text-not-a-valid-image".getBytes(StandardCharsets.UTF_8));
            BusinessException badMagic = assertThrows(BusinessException.class,
                    () -> f.evidenceCases.upload(BUYER, f.key(),
                            new EvidenceUploadRequestDTO("image/png", plainTextB64, "PRODUCT")));
            assertSame(OperationsErrorCode.UNSUPPORTED_FILE_TYPE, badMagic.errorCode().orElseThrow());

            BusinessException invoicePng = assertThrows(BusinessException.class,
                    () -> f.evidenceCases.upload(FINANCE, f.key(),
                            new EvidenceUploadRequestDTO("image/png", PNG, "INVOICE")));
            assertSame(OperationsErrorCode.UNSUPPORTED_FILE_TYPE, invoicePng.errorCode().orElseThrow());

            String idempotencyKey = f.key();
            var uploaded = f.evidenceCases.upload(FINANCE, idempotencyKey,
                    new EvidenceUploadRequestDTO("application/pdf", PDF, "INVOICE"));
            var replayed = f.evidenceCases.upload(FINANCE, idempotencyKey,
                    new EvidenceUploadRequestDTO("application/pdf", PDF, "INVOICE"));
            assertEquals(uploaded.id(), replayed.id());
            assertEquals("application/pdf", replayed.mediaType());
        }
    }

    @Test
    void wechatShippingEnqueueSkipsNonWechatAndUpdatesCorrectedTracking() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 1);
            f.paid(order);
            Shipment shipment = f.ship(order, 1);

            var syncCases = new WechatShippingSyncCases(f.s, null);
            OutboxEvent shippedEvent = new OutboxEvent("out_1", 0, order.merchantId(),
                    OutboxEventType.GOODS_SHIPPED.eventCode(), "Shipment", shipment.id(), 0,
                    SELLER.userId(), f.time.instant(), Map.of(), "NEW", 0, f.time.instant());
            f.db.transact(tx -> {
                syncCases.enqueueFromOutbox(tx, shippedEvent);
                return null;
            });

            String syncId = WechatShippingSync.idForShipment(shipment.id());
            WechatShippingSync first = f.get(WechatShippingSync.class, syncId);
            assertSame(WechatShippingSyncState.SKIPPED_NON_WECHAT, first.stateEnum());
            assertEquals("非真实微信支付订单，无需上报微信发货信息", first.lastError());
            assertEquals(shipment.trackingNo(), first.trackingNo());

            // 模拟更正单号事件，验证已存在同步单会更新承运商与单号
            f.fulfill.correctTracking(SELLER, f.key(),
                    new CorrectTrackingRequestDTO(shipment.id(), "顺丰速运", "SF", "SF9988776655", "修正单号"));
            OutboxEvent correctedEvent = new OutboxEvent("out_2", 0, order.merchantId(),
                    OutboxEventType.SHIPMENT_TRACKING_CORRECTED.eventCode(), "Shipment", shipment.id(), 1,
                    SELLER.userId(), f.time.instant(), Map.of(), "NEW", 0, f.time.instant());
            f.db.transact(tx -> {
                syncCases.enqueueFromOutbox(tx, correctedEvent);
                return null;
            });

            WechatShippingSync updated = f.get(WechatShippingSync.class, syncId);
            assertEquals("SF", updated.expressCompany());
            assertEquals("SF9988776655", updated.trackingNo());
            assertTrue(updated.version() > first.version());
        }
    }

    @Test
    void resolveAbnormalRefundMatchesLegacyLinkedHashMapIdempotencyFingerprint() {
        try (var f = new MarketTestWorld()) {
            var wxCases = new WechatPaymentCases(f.s, f.pay, f.after, null);
            var committed = new RefundOrder("ref_abn_1", 2, BUYER.userId(), f.merchant.id(),
                    "ord_abn_1", "pay_ord_abn_1", "as_abn_1", 100L, RefundOrderState.SUCCEEDED.name(),
                    "OFFLINE-REF-1", f.time.instant(), SUPPORT.userId(), FINANCE_CHECKER.userId(),
                    f.time.instant(), f.time.instant(), PaymentChannel.BANK.name(), "ABNORMAL");

            for (Instant refundedAt : new Instant[]{null, f.time.instant()}) {
                String key = f.key();
                var legacyPayload = new LinkedHashMap<String, Object>();
                legacyPayload.put("refundId", committed.id());
                legacyPayload.put("offlineReference", "OFFLINE-REF-1");
                legacyPayload.put("amountCents", 100L);
                legacyPayload.put("refundedAt", refundedAt == null ? null : refundedAt.toString());

                var legacyIdentity = f.s.receiptIdentity(FINANCE, CommandId.WECHAT_REFUND_ABNORMAL_RESOLVE,
                        key, legacyPayload);
                f.db.transact(tx -> {
                    tx.save(new CommandReceipt(legacyIdentity.id(), 0, FINANCE.userId(),
                            CommandId.WECHAT_REFUND_ABNORMAL_RESOLVE.receiptAction(),
                            legacyIdentity.fingerprint(), Aggregate.typeCode(RefundOrder.class),
                            f.json.encode(committed), f.time.instant()), -1);
                    return null;
                });

                RefundOrder replayed = wxCases.resolveAbnormalRefund(FINANCE, key, committed.id(),
                        "OFFLINE-REF-1", 100L, refundedAt);
                assertEquals(committed.id(), replayed.id());
                assertEquals(committed.providerRefundNo(), replayed.providerRefundNo());

                BusinessException conflict = assertThrows(BusinessException.class,
                        () -> wxCases.resolveAbnormalRefund(FINANCE, key, committed.id(),
                                "OFFLINE-REF-OTHER", 100L, refundedAt));
                assertSame(CommonErrorCode.IDEMPOTENCY_CONFLICT, conflict.errorCode().orElseThrow());
            }
        }
    }
}
