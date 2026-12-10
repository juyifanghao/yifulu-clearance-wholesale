package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.cases.shared.Commands.PlaceOrder;
import com.yifulu.market.cases.shared.Commands.WholesaleCreate;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesActorRole;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.types.BusinessException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;

import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * 覆盖 4 项状态机超时/滞留缺口修复（GAP-AFTERSALES-01、GAP-REFUND-02、GAP-TRADE-01/SHIPMENT-01/02、GAP-SHIPMENT-03）。
 */
class StateMachineTimeoutGapsTest {

    private static void assertBizError(String expectedCode, Executable executable) {
        BusinessException ex = assertThrows(BusinessException.class, executable);
        assertEquals(expectedCode, ex.code());
    }

    @Test
    void appliedAfterSalesEscalatesToDisputedAtReviewDeadlineAndIsIdempotent() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 20);
            var order = f.order(offer.id(), 2);
            f.paid(order);
            String lineId = order.lines().get(0).lineId();
            var shipment = f.ship(order, 2);
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(shipment.id(), Map.of(lineId, 2)));

            var opened = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    order.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "商品瑕疵申请仅退款",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            long expectedHeld = opened.allocation().total();
            assertEquals(AfterSalesState.APPLIED, opened.stateEnum());
            assertEquals(expectedHeld, f.get(TradeOrder.class, order.id()).refundBudget().held());

            // 1. Before reviewDeadline: stays APPLIED
            f.time.value = opened.reviewDeadline().minusNanos(1);
            f.jobs.expire();
            var stillApplied = f.get(AfterSalesCase.class, opened.id());
            assertEquals(AfterSalesState.APPLIED, stillApplied.stateEnum());
            assertEquals(opened.version(), stillApplied.version());

            // 2. At exact reviewDeadline: escalates to DISPUTED, preserves buyer refund budget, emits TRADE_DISPUTE_OPENED
            f.time.value = opened.reviewDeadline();
            f.jobs.expire();
            var escalated = f.get(AfterSalesCase.class, opened.id());
            assertEquals(AfterSalesState.DISPUTED, escalated.stateEnum());
            assertEquals(opened.version() + 1, escalated.version());
            assertEquals(expectedHeld, f.get(TradeOrder.class, order.id()).refundBudget().held());

            var lastEntry = escalated.timeline().get(escalated.timeline().size() - 1);
            assertEquals(AfterSalesActorRole.SYSTEM.name(), lastEntry.actorRole());
            assertEquals(AfterSalesTimelineAction.BUYER_DISPUTED.name(), lastEntry.action());
            assertEquals(AfterSalesState.DISPUTED.name(), lastEntry.targetState());
            assertTrue(AfterSalesCase.TIMELINE_ACTIONS.contains(lastEntry.action()));

            assertEquals(1, countEvents(f, OutboxEventType.TRADE_DISPUTE_OPENED, opened.id()));

            // 3. Re-running expire() is strictly idempotent
            f.time.add(3600);
            f.jobs.expire();
            var afterSecondSweep = f.get(AfterSalesCase.class, opened.id());
            assertEquals(escalated, afterSecondSweep);
            assertEquals(1, countEvents(f, OutboxEventType.TRADE_DISPUTE_OPENED, opened.id()));

            // 4. Platform independent arbitrator can adjudicate the escalated DISPUTED case
            var approved = f.after.review(SUPPORT, f.key(),
                    new AfterSalesReviewRequestDTO(opened.id(), true, "商家超期未审，平台核实支持退款"));
            assertEquals(AfterSalesState.APPROVED, approved.stateEnum());
        }
    }

    @Test
    void staleUnknownWechatRefundCanBeResolvedOfflineWithMakerCheckerWhileFreshUnknownIsRejected() {
        try (var f = new MarketTestWorld()) {
            var port = new FailingWechatRefundPort();
            var payCases = new PaymentCases(f.s, port, TransactionalPaymentReservationRepository::new);
            var wxCases = new WechatPaymentCases(f.s, payCases, f.after, port);
            var wxBuyer = createWechatBuyer(f, "staleunk01");
            var offer = f.offer(1, 1, 10);
            String stockId = f.get(Listing.class, offer.id()).stockId();

            var order = f.checkout.place(wxBuyer, f.key(), PlaceOrder.fromQuote(f.preview(wxBuyer, offer.id(), 2)));
            var pay = payCases.create(wxBuyer, f.key(), new PaymentCreateRequestDTO(order.id(), "WECHAT"));
            wxCases.prepare(wxBuyer, pay.id());
            String openId = f.get(PaymentOrder.class, pay.id()).payerOpenId();
            port.paymentFact = new WechatPayPort.PaymentFact(
                    pay.merchantId(), pay.payeeRef(), f.s.security.hash(pay.id()).substring(0, 32),
                    "WX_TX_UNK_01", openId, pay.amountCents(), "CNY", "SUCCESS", f.time.instant());
            wxCases.query(wxBuyer, pay.id());

            // Ship & receive so post-receipt refund must NEVER auto-restock onHand
            String lineId = order.lines().get(0).lineId();
            var shipment = f.ship(order, 2);
            f.fulfill.receive(wxBuyer, f.key(), new ReceiveRequestDTO(shipment.id(), Map.of(lineId, 2)));
            int onHandBeforeRefund = f.get(InventoryItem.class, stockId).onHand();

            var afterSales = f.after.open(wxBuyer, f.key(), new AfterSalesOpenRequestDTO(
                    order.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "部分质量瑕疵",
                    List.of(f.proof(wxBuyer, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(afterSales.id(), true, "同意退款"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(afterSales.id()));

            // Channel submission fails -> RefundOrder transitions to UNKNOWN
            assertBizError("WECHAT_RESULT_UNKNOWN", () -> wxCases.executeRefund(FINANCE, refund.id()));
            var unknownRefund = f.get(RefundOrder.class, refund.id());
            assertEquals(RefundOrderState.UNKNOWN, unknownRefund.stateEnum());
            assertNotNull(unknownRefund.authorizedAt());

            // 1. Fresh UNKNOWN (just before 24h window): offline resolve MUST still be rejected with REFUND_NOT_ABNORMAL
            f.time.value = unknownRefund.authorizedAt().plus(Duration.ofHours(24)).minusSeconds(1);
            assertBizError("REFUND_NOT_ABNORMAL", () -> wxCases.resolveAbnormalRefund(
                    FINANCE_CHECKER, f.key(), refund.id(), "CMB-TOO-EARLY-01", refund.amountCents(),
                    f.time.instant()));

            // 2. Stale UNKNOWN (at 24h window): Maker-Checker still strictly enforced!
            f.time.value = unknownRefund.authorizedAt().plus(Duration.ofHours(24));
            assertBizError("MAKER_CHECKER_REQUIRED", () -> wxCases.resolveAbnormalRefund(
                    FINANCE, f.key(), refund.id(), "CMB-SOLO-01", refund.amountCents(), f.time.instant()));
            assertBizError("INVALID_OFFLINE_REFUND_REF", () -> wxCases.resolveAbnormalRefund(
                    FINANCE_CHECKER, f.key(), refund.id(), "   ", refund.amountCents(), f.time.instant()));
            assertBizError("REFUND_FACT_MISMATCH", () -> wxCases.resolveAbnormalRefund(
                    FINANCE_CHECKER, f.key(), refund.id(), "CMB-BAD-AMT-01", refund.amountCents() + 1,
                    f.time.instant()));

            // 3. Independent FINANCE_CHECKER resolves stale UNKNOWN offline cleanly
            String resolveKey = f.key();
            var resolved = wxCases.resolveAbnormalRefund(
                    FINANCE_CHECKER, resolveKey, refund.id(), "CMB-STALE-UNK-01", refund.amountCents(),
                    f.time.instant());
            assertEquals(RefundOrderState.SUCCEEDED, resolved.stateEnum());
            assertEquals(PaymentChannel.BANK.name(), resolved.settlementChannel());
            assertEquals("CMB-STALE-UNK-01", resolved.providerRefundNo());

            // Accounting, after-sales completion, zero auto-restock, and event emission verified
            assertEquals(AfterSalesState.REFUNDED, f.get(AfterSalesCase.class, afterSales.id()).stateEnum());
            assertEquals(refund.amountCents(), f.get(PaymentOrder.class, pay.id()).refundedCents());
            var finalOrder = f.get(TradeOrder.class, order.id());
            assertEquals(0L, finalOrder.refundBudget().held());
            assertEquals(refund.amountCents(), finalOrder.refundBudget().refunded());
            assertEquals(onHandBeforeRefund, f.get(InventoryItem.class, stockId).onHand(),
                    "Offline refund resolution must NEVER auto-restock inventory");
            assertEquals(1, countEvents(f, OutboxEventType.WECHAT_ABNORMAL_REFUND_RESOLVED_OFFLINE, refund.id()));

            // 4. Replay with same idempotency key returns identical committed RefundOrder
            var replayed = wxCases.resolveAbnormalRefund(
                    FINANCE_CHECKER, resolveKey, refund.id(), "CMB-STALE-UNK-01", refund.amountCents(),
                    f.time.instant());
            assertEquals(resolved, replayed);
        }
    }

    @Test
    void expressShipmentsAutoConfirmAndCompleteOrderUnlessBlockedByActiveAfterSales() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 30);

            // Scenario A: SHIPPED auto-confirms at 15 days and completes order; not triggered before 15 days
            var ordShipped = f.order(offer.id(), 3);
            f.paid(ordShipped);
            String lineA = ordShipped.lines().get(0).lineId();
            var shipA = f.ship(ordShipped, 3);
            assertNotNull(shipA.shippedAt());

            f.time.value = shipA.shippedAt().plus(Duration.ofDays(15)).minusNanos(1);
            f.jobs.expire();
            assertEquals(ShipmentState.SHIPPED, f.get(Shipment.class, shipA.id()).stateEnum());
            assertEquals(TradeOrderState.ACTIVE, f.get(TradeOrder.class, ordShipped.id()).stateEnum());

            f.time.value = shipA.shippedAt().plus(Duration.ofDays(15));
            f.jobs.expire();
            var confirmedA = f.get(Shipment.class, shipA.id());
            assertEquals(ShipmentState.RECEIVED, confirmedA.stateEnum());
            assertEquals(Map.of(lineA, 3), confirmedA.received());
            assertEquals(TradeOrderState.COMPLETED, f.get(TradeOrder.class, ordShipped.id()).stateEnum());
            assertEquals(1, countEvents(f, OutboxEventType.GOODS_RECEIVED, shipA.id()));

            // Idempotent on re-run
            f.jobs.expire();
            assertEquals(confirmedA, f.get(Shipment.class, shipA.id()));
            assertEquals(1, countEvents(f, OutboxEventType.GOODS_RECEIVED, shipA.id()));

            // Scenario B: PARTIALLY_RECEIVED auto-confirms remaining quantity and completes multi-shipment order
            var ordPartial = f.order(offer.id(), 5);
            f.paid(ordPartial);
            String lineB = ordPartial.lines().get(0).lineId();
            var shipB1 = f.ship(ordPartial, 3);
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(shipB1.id(), Map.of(lineB, 1)));
            assertEquals(ShipmentState.PARTIALLY_RECEIVED, f.get(Shipment.class, shipB1.id()).stateEnum());

            // Second shipment created 5 days later
            f.time.add(Duration.ofDays(5).toSeconds());
            var shipB2 = f.ship(ordPartial, 2);

            // At shipB1 + 15d: shipB1 auto-confirms to RECEIVED, but shipB2 is only 10d old -> order stays ACTIVE
            f.time.value = shipB1.shippedAt().plus(Duration.ofDays(15));
            f.jobs.expire();
            assertEquals(ShipmentState.RECEIVED, f.get(Shipment.class, shipB1.id()).stateEnum());
            assertEquals(Map.of(lineB, 3), f.get(Shipment.class, shipB1.id()).received());
            assertEquals(ShipmentState.SHIPPED, f.get(Shipment.class, shipB2.id()).stateEnum());
            assertEquals(TradeOrderState.ACTIVE, f.get(TradeOrder.class, ordPartial.id()).stateEnum());

            // At shipB2 + 15d: shipB2 auto-confirms to RECEIVED -> all shipments received -> order COMPLETED!
            f.time.value = shipB2.shippedAt().plus(Duration.ofDays(15));
            f.jobs.expire();
            assertEquals(ShipmentState.RECEIVED, f.get(Shipment.class, shipB2.id()).stateEnum());
            assertEquals(TradeOrderState.COMPLETED, f.get(TradeOrder.class, ordPartial.id()).stateEnum());

            // Scenario C: Active after-sales case BLOCKS express auto-confirm until resolved
            var ordBlocked = f.order(offer.id(), 2);
            f.paid(ordBlocked);
            String lineC = ordBlocked.lines().get(0).lineId();
            var shipC = f.ship(ordBlocked, 2);
            var activeAs = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    ordBlocked.id(), "REFUND_ONLY", Map.of(lineC, 1), false, "在途破损争议",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            // Move past both 15d shipment auto-confirm and 7d reviewDeadline: case escalates to DISPUTED (still open!),
            // so shipment MUST NOT auto-confirm!
            f.time.value = shipC.shippedAt().plus(Duration.ofDays(16));
            f.jobs.expire();
            assertEquals(AfterSalesState.DISPUTED, f.get(AfterSalesCase.class, activeAs.id()).stateEnum());
            assertEquals(ShipmentState.SHIPPED, f.get(Shipment.class, shipC.id()).stateEnum());
            assertEquals(TradeOrderState.ACTIVE, f.get(TradeOrder.class, ordBlocked.id()).stateEnum());

            // Once buyer withdraws the open after-sales case, next expire() auto-confirms shipC & completes order
            f.after.withdraw(BUYER, f.key(), new AfterSalesIdRequestDTO(activeAs.id()));
            f.jobs.expire();
            assertEquals(ShipmentState.RECEIVED, f.get(Shipment.class, shipC.id()).stateEnum());
            assertEquals(TradeOrderState.COMPLETED, f.get(TradeOrder.class, ordBlocked.id()).stateEnum());
        }
    }

    @Test
    void readyPickupShipmentsAutoExpirePastPickupExpiresAtAndReleaseUnpickedOrderQuota() {
        try (var f = new MarketTestWorld()) {
            var pickupOffer = f.listings.wholesale(SELLER, f.key(), new WholesaleCreate(
                    f.merchant.id(), "spu-pk-exp", "sku-pk-exp", "门店自提测试货", "GENERAL", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1000)), "", Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP),
                    0, "支持自提", List.of(f.proof(SELLER, "PRODUCT").id()), 30));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(pickupOffer.id(), pickupOffer.version(), true, "通过"));

            // Scenario A: Zero-handover READY pickup expires -> CANCELLED, pickupHash cleared, order.shipped released
            var ordZero = f.checkout.place(BUYER, f.key(), PlaceOrder.fromQuote(f.previewPickup(pickupOffer.id(), 4)));
            f.paid(ordZero);
            String lineZero = ordZero.lines().get(0).lineId();
            Instant expZero = f.time.instant().plus(Duration.ofDays(3));
            var pkZero = f.fulfill.ship(SELLER, f.key(),
                    new ShipRequestDTO(ordZero.id(), Map.of(lineZero, 4), "", "", "一号自提仓", expZero));
            assertEquals(ShipmentState.READY, pkZero.stateEnum());
            assertEquals(4, f.get(TradeOrder.class, ordZero.id()).shipped().get(lineZero));

            // Before pickupExpiresAt: stays READY
            f.time.value = expZero.minusNanos(1);
            f.jobs.expire();
            assertEquals(ShipmentState.READY, f.get(Shipment.class, pkZero.id()).stateEnum());

            // At pickupExpiresAt: transitions READY -> CANCELLED, clears pickupHash, restores shippableQuantity
            f.time.value = expZero;
            f.jobs.expire();
            var cancelledPk = f.get(Shipment.class, pkZero.id());
            assertEquals(ShipmentState.CANCELLED, cancelledPk.stateEnum());
            assertEquals("", cancelledPk.pickupHash());
            var updatedOrdZero = f.get(TradeOrder.class, ordZero.id());
            assertEquals(TradeOrderState.ACTIVE, updatedOrdZero.stateEnum());
            assertEquals(0, updatedOrdZero.shipped().getOrDefault(lineZero, 0));
            assertEquals(4, updatedOrdZero.shippableQuantity(lineZero));
            assertEquals(1, countEvents(f, OutboxEventType.PICKUP_CANCELLED, pkZero.id()));

            // Idempotent on re-run
            f.jobs.expire();
            assertEquals(cancelledPk, f.get(Shipment.class, pkZero.id()));
            assertEquals(1, countEvents(f, OutboxEventType.PICKUP_CANCELLED, pkZero.id()));

            // Merchant can cleanly prepare a fresh pickup shipment after expiry release
            var reissued = f.fulfill.ship(SELLER, f.key(),
                    new ShipRequestDTO(ordZero.id(), Map.of(lineZero, 4), "", "", "一号自提仓",
                            f.time.instant().plus(Duration.ofDays(2))));
            assertEquals(ShipmentState.READY, reissued.stateEnum());

            // Scenario B: Partial-handover READY pickup expires -> RECEIVED preserving handed-over count,
            // releasing only the unpicked remainder from order.shipped
            var ordPartial = f.checkout.place(BUYER, f.key(),
                    PlaceOrder.fromQuote(f.previewPickup(pickupOffer.id(), 4)));
            f.paid(ordPartial);
            String linePartial = ordPartial.lines().get(0).lineId();
            Instant expPartial = f.time.instant().plus(Duration.ofDays(3));
            var pkPartial = f.fulfill.ship(SELLER, f.key(),
                    new ShipRequestDTO(ordPartial.id(), Map.of(linePartial, 4), "", "", "二号自提仓", expPartial));

            // Simulate partial handover of 1 unit (leaving 3 unpicked in READY)
            f.db.transact(tx -> {
                var o = tx.getForUpdate(TradeOrder.class, ordPartial.id());
                var s = tx.getForUpdate(Shipment.class, pkPartial.id());
                var handed = s.handover(Map.of(linePartial, 1), f.time.instant());
                var oNext = o.receiveDelta(Map.of(linePartial, 1), s.id(), s.quantities(), s.received(),
                        s.inTransitRefunded());
                tx.save(handed, s.version());
                tx.save(oNext, o.version());
                return null;
            });
            assertEquals(ShipmentState.READY, f.get(Shipment.class, pkPartial.id()).stateEnum());

            f.time.value = expPartial;
            f.jobs.expire();
            var convergedPk = f.get(Shipment.class, pkPartial.id());
            assertEquals(ShipmentState.RECEIVED, convergedPk.stateEnum());
            assertEquals(Map.of(linePartial, 1), convergedPk.quantities());
            assertEquals(Map.of(linePartial, 1), convergedPk.received());
            assertEquals("", convergedPk.pickupHash());
            var updatedOrdPartial = f.get(TradeOrder.class, ordPartial.id());
            assertEquals(TradeOrderState.ACTIVE, updatedOrdPartial.stateEnum());
            assertEquals(1, updatedOrdPartial.shipped().getOrDefault(linePartial, 0));
            assertEquals(1, updatedOrdPartial.received().getOrDefault(linePartial, 0));
            assertEquals(3, updatedOrdPartial.shippableQuantity(linePartial));

            // Scenario C: Active after-sales case blocks READY auto-expire until resolved
            var ordHeld = f.checkout.place(BUYER, f.key(), PlaceOrder.fromQuote(f.previewPickup(pickupOffer.id(), 2)));
            f.paid(ordHeld);
            String lineHeld = ordHeld.lines().get(0).lineId();
            Instant expHeld = f.time.instant().plus(Duration.ofDays(2));
            var pkHeld = f.fulfill.ship(SELLER, f.key(),
                    new ShipRequestDTO(ordHeld.id(), Map.of(lineHeld, 2), "", "", "三号自提仓", expHeld));
            var asHeld = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    ordHeld.id(), "REFUND_ONLY", Map.of(lineHeld, 2), false, "未提货申请退款",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.time.value = expHeld.plusSeconds(60);
            f.jobs.expire();
            assertEquals(ShipmentState.READY, f.get(Shipment.class, pkHeld.id()).stateEnum());

            f.after.withdraw(BUYER, f.key(), new AfterSalesIdRequestDTO(asHeld.id()));
            f.jobs.expire();
            assertEquals(ShipmentState.CANCELLED, f.get(Shipment.class, pkHeld.id()).stateEnum());
        }
    }

    private static long countEvents(MarketTestWorld f, OutboxEventType type, String aggregateId) {
        return ((MemoryUnitOfWork) f.db).allInboxEntries().stream()
                .filter(evt -> SELLER.userId().equals(evt.ownerId())
                        && type.eventCode().equals(evt.eventType())
                        && aggregateId.equals(evt.targetId()))
                .count();
    }

    private static Actor createWechatBuyer(MarketTestWorld f, String suffix) {
        var reg = f.identity.register("gap_buyer_" + suffix, "Gap#StrongBuyerPass_2026!");
        String openId = "wx_open_" + suffix;
        f.db.transact(tx -> {
            var u = tx.get(UserAccount.class, reg.userId());
            tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(), openId, Set.of(), true),
                    u.version());
            return null;
        });
        return new Actor(reg.userId());
    }

    private static final class FailingWechatRefundPort implements WechatPayPort {
        PaymentFact paymentFact;

        @Override
        public boolean configured(String merchantId, String payeeRef) {
            return true;
        }

        @Override
        public Prepay prepay(PayRequest request) {
            return new Prepay("1", "nonce", "prepay_id=stub", "RSA", "sig");
        }

        @Override
        public PaymentFact query(String merchantId, String payeeRef, String outTradeNo) {
            return paymentFact;
        }

        @Override
        public void close(String merchantId, String payeeRef, String outTradeNo) {
        }

        @Override
        public RefundFact refund(RefundRequest request) {
            throw new BusinessException("WECHAT_RESULT_UNKNOWN");
        }

        @Override
        public RefundFact queryRefund(String merchantId, String payeeRef, String outRefundNo) {
            throw new BusinessException("WECHAT_RESULT_UNKNOWN");
        }

        @Override
        public Notification notification(String merchantId, Map<String, String> headers, String body) {
            throw new BusinessException("INVALID_WECHAT_SIGNATURE");
        }
    }
}
