package com.yifulu.market.domain;

import static org.junit.jupiter.api.Assertions.*;

import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentDispatchState;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.fulfillment.model.valobj.WechatShippingSyncState;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.payment.model.valobj.PaymentVoucherState;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.types.BusinessException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;

class PaymentAndFulfillmentEnumTest {
    private static final Instant NOW = Instant.parse("2026-12-02T08:00:00Z");

    private static void assertBizError(String expectedCode, Executable action) {
        BusinessException thrown = assertThrows(BusinessException.class, action);
        assertEquals(expectedCode, thrown.code());
    }

    @Test
    void paymentOrderStateParsePredicatesAndRejections() {
        for (PaymentOrderState value : PaymentOrderState.values()) {
            assertSame(value, PaymentOrderState.parse(value.name()));
            assertSame(value, PaymentOrderState.parse(" " + value.name() + " "));
        }
        assertEquals(3, PaymentOrderState.values().length);

        assertTrue(PaymentOrderState.PENDING.isPending());
        assertFalse(PaymentOrderState.PENDING.isPaid());
        assertFalse(PaymentOrderState.PENDING.isClosed());
        assertFalse(PaymentOrderState.PENDING.isTerminal());
        assertTrue(PaymentOrderState.PENDING.acceptsConfirmation());

        assertTrue(PaymentOrderState.SUCCEEDED.isPaid());
        assertTrue(PaymentOrderState.SUCCEEDED.isTerminal());
        assertFalse(PaymentOrderState.SUCCEEDED.acceptsConfirmation());

        assertTrue(PaymentOrderState.CLOSED.isClosed());
        assertTrue(PaymentOrderState.CLOSED.isTerminal());
        assertTrue(PaymentOrderState.CLOSED.acceptsConfirmation());

        for (String invalid : List.of("", "   ", "pending", "PAID", "CANCELLED")) {
            assertBizError("PAYMENT_STATE_CONFLICT", () -> PaymentOrderState.parse(invalid));
        }
        assertBizError("PAYMENT_STATE_CONFLICT", () -> PaymentOrderState.parse(null));
    }

    @Test
    void paymentChannelParsePredicatesAndRejections() {
        for (PaymentChannel value : PaymentChannel.values()) {
            assertSame(value, PaymentChannel.parse(value.name()));
            assertSame(value, PaymentChannel.parse(" " + value.name() + " "));
            assertEquals(Optional.of(value), PaymentChannel.tryParse(value.name()));
            assertSame(value, PaymentChannel.fromNullable(value.name()));
        }
        assertEquals(3, PaymentChannel.values().length);
        assertNull(PaymentChannel.fromNullable(null));
        assertNull(PaymentChannel.fromNullable("   "));

        assertTrue(PaymentChannel.WECHAT.isWechat());
        assertFalse(PaymentChannel.WECHAT.supportsManualUnpaidClose());
        assertTrue(PaymentChannel.WECHAT.isCaseSensitiveTradeNo());

        assertTrue(PaymentChannel.BANK.isBank());
        assertTrue(PaymentChannel.BANK.supportsManualUnpaidClose());
        assertFalse(PaymentChannel.BANK.isCaseSensitiveTradeNo());

        assertTrue(PaymentChannel.TEST.isTest());
        assertTrue(PaymentChannel.TEST.supportsManualUnpaidClose());
        assertFalse(PaymentChannel.TEST.isCaseSensitiveTradeNo());

        for (String invalid : List.of("", "   ", "bank", "ALIPAY", "UNKNOWN")) {
            assertEquals(Optional.empty(), PaymentChannel.tryParse(invalid));
            assertBizError("INVALID_PAYMENT_CHANNEL", () -> PaymentChannel.parse(invalid));
        }
        assertEquals(Optional.empty(), PaymentChannel.tryParse(null));
        assertBizError("INVALID_PAYMENT_CHANNEL", () -> PaymentChannel.parse(null));
        assertBizError("INVALID_PAYMENT_CHANNEL", () -> PaymentChannel.fromNullable("ALIPAY"));
    }

    @Test
    void paymentVoucherStateParsePredicatesAndRejections() {
        for (PaymentVoucherState value : PaymentVoucherState.values()) {
            assertSame(value, PaymentVoucherState.parse(value.name()));
            assertSame(value, PaymentVoucherState.parse(" " + value.name() + " "));
        }
        assertEquals(5, PaymentVoucherState.values().length);

        assertTrue(PaymentVoucherState.SUBMITTED.isSubmitted());
        assertFalse(PaymentVoucherState.SUBMITTED.isTerminal());
        assertTrue(PaymentVoucherState.SUBMITTED.canReview(true));
        assertTrue(PaymentVoucherState.SUBMITTED.canReview(false));

        assertTrue(PaymentVoucherState.PRE_VERIFIED.isPreVerified());
        assertFalse(PaymentVoucherState.PRE_VERIFIED.isTerminal());
        assertTrue(PaymentVoucherState.PRE_VERIFIED.canReview(true));
        assertTrue(PaymentVoucherState.PRE_VERIFIED.canReview(false));

        assertTrue(PaymentVoucherState.VERIFIED.isVerified());
        assertTrue(PaymentVoucherState.VERIFIED.isTerminal());
        assertFalse(PaymentVoucherState.VERIFIED.canReview(true));
        assertFalse(PaymentVoucherState.VERIFIED.canReview(false));

        assertTrue(PaymentVoucherState.REJECTED.isRejected());
        assertTrue(PaymentVoucherState.REJECTED.isTerminal());
        assertFalse(PaymentVoucherState.REJECTED.canReview(true));

        assertTrue(PaymentVoucherState.CLOSED.isClosed());
        assertTrue(PaymentVoucherState.CLOSED.isTerminal());
        assertTrue(PaymentVoucherState.CLOSED.canReview(true));
        assertFalse(PaymentVoucherState.CLOSED.canReview(false));

        for (String invalid : List.of("", "   ", "submitted", "APPROVED", "PENDING")) {
            assertBizError("PAYMENT_STATE_CONFLICT", () -> PaymentVoucherState.parse(invalid));
        }
        assertBizError("PAYMENT_STATE_CONFLICT", () -> PaymentVoucherState.parse(null));
    }

    @Test
    void refundOrderStateParsePredicatesAndRejections() {
        for (RefundOrderState value : RefundOrderState.values()) {
            assertSame(value, RefundOrderState.parse(value.name()));
            assertSame(value, RefundOrderState.parse(" " + value.name() + " "));
        }
        assertEquals(6, RefundOrderState.values().length);

        assertTrue(RefundOrderState.REQUESTED.isRequested());
        assertTrue(RefundOrderState.REQUESTED.isActive());
        assertFalse(RefundOrderState.REQUESTED.isTerminal());
        assertFalse(RefundOrderState.REQUESTED.isInFlight());
        assertTrue(RefundOrderState.REQUESTED.isConfirmableManually());
        assertFalse(RefundOrderState.REQUESTED.isConfirmableByChannel());

        assertTrue(RefundOrderState.EXECUTING.isExecuting());
        assertTrue(RefundOrderState.EXECUTING.isActive());
        assertTrue(RefundOrderState.EXECUTING.isInFlight());
        assertTrue(RefundOrderState.EXECUTING.isConfirmableByChannel());

        assertTrue(RefundOrderState.UNKNOWN.isUnknown());
        assertTrue(RefundOrderState.UNKNOWN.isActive());
        assertTrue(RefundOrderState.UNKNOWN.isInFlight());
        assertTrue(RefundOrderState.UNKNOWN.isConfirmableByChannel());

        assertTrue(RefundOrderState.ABNORMAL.isAbnormal());
        assertTrue(RefundOrderState.ABNORMAL.isActive());
        assertFalse(RefundOrderState.ABNORMAL.isInFlight());
        assertTrue(RefundOrderState.ABNORMAL.isConfirmableByChannel());

        assertTrue(RefundOrderState.SUCCEEDED.isSucceeded());
        assertTrue(RefundOrderState.SUCCEEDED.isTerminal());
        assertFalse(RefundOrderState.SUCCEEDED.isActive());
        assertFalse(RefundOrderState.SUCCEEDED.isConfirmableManually());
        assertFalse(RefundOrderState.SUCCEEDED.isConfirmableByChannel());

        assertTrue(RefundOrderState.CANCELLED.isCancelled());
        assertTrue(RefundOrderState.CANCELLED.isTerminal());
        assertFalse(RefundOrderState.CANCELLED.isActive());
        assertFalse(RefundOrderState.CANCELLED.isConfirmableManually());

        for (String invalid : List.of("", "   ", "requested", "FAILED", "CLOSED")) {
            assertBizError("PAYMENT_STATE_CONFLICT", () -> RefundOrderState.parse(invalid));
        }
        assertBizError("PAYMENT_STATE_CONFLICT", () -> RefundOrderState.parse(null));
    }

    @Test
    void shipmentStateParsePredicatesAndRejections() {
        for (ShipmentState value : ShipmentState.values()) {
            assertSame(value, ShipmentState.parse(value.name()));
            assertSame(value, ShipmentState.parse(" " + value.name() + " "));
        }
        assertEquals(6, ShipmentState.values().length);

        assertTrue(ShipmentState.SHIPPED.isShipped());
        assertFalse(ShipmentState.SHIPPED.isTerminal());
        assertTrue(ShipmentState.SHIPPED.isTrackingEditable());

        assertTrue(ShipmentState.READY.isReady());
        assertFalse(ShipmentState.READY.isTerminal());
        assertFalse(ShipmentState.READY.isTrackingEditable());

        assertTrue(ShipmentState.PARTIALLY_RECEIVED.isPartiallyReceived());
        assertFalse(ShipmentState.PARTIALLY_RECEIVED.isTerminal());
        assertFalse(ShipmentState.PARTIALLY_RECEIVED.isTrackingEditable());

        assertTrue(ShipmentState.RECEIVED.isReceived());
        assertTrue(ShipmentState.RECEIVED.isTerminal());

        assertTrue(ShipmentState.REFUNDED.isRefunded());
        assertTrue(ShipmentState.REFUNDED.isTerminal());

        assertTrue(ShipmentState.CANCELLED.isCancelled());
        assertTrue(ShipmentState.CANCELLED.isTerminal());

        for (String invalid : List.of("", "   ", "shipped", "DELIVERED", "PENDING")) {
            assertBizError("FULFILLMENT_INVARIANT", () -> ShipmentState.parse(invalid));
        }
        assertBizError("FULFILLMENT_INVARIANT", () -> ShipmentState.parse(null));
    }

    @Test
    void fulfillmentDispatchStateParsePredicatesAndRejections() {
        for (FulfillmentDispatchState value : FulfillmentDispatchState.values()) {
            assertSame(value, FulfillmentDispatchState.parse(value.name()));
            assertSame(value, FulfillmentDispatchState.parse(" " + value.name() + " "));
        }
        assertEquals(4, FulfillmentDispatchState.values().length);

        assertTrue(FulfillmentDispatchState.PENDING.isPending());
        assertTrue(FulfillmentDispatchState.PENDING.isShippable());
        assertFalse(FulfillmentDispatchState.PENDING.isTerminal());

        assertTrue(FulfillmentDispatchState.PARTIALLY_SHIPPED.isPartiallyShipped());
        assertTrue(FulfillmentDispatchState.PARTIALLY_SHIPPED.isShippable());
        assertFalse(FulfillmentDispatchState.PARTIALLY_SHIPPED.isTerminal());

        assertTrue(FulfillmentDispatchState.SHIPPED.isShipped());
        assertFalse(FulfillmentDispatchState.SHIPPED.isShippable());
        assertTrue(FulfillmentDispatchState.SHIPPED.isTerminal());

        assertTrue(FulfillmentDispatchState.CANCELLED.isCancelled());
        assertFalse(FulfillmentDispatchState.CANCELLED.isShippable());
        assertTrue(FulfillmentDispatchState.CANCELLED.isTerminal());

        for (String invalid : List.of("", "   ", "pending", "CLOSED", "RECEIVED")) {
            assertBizError("INVALID_DISPATCH_STATE", () -> FulfillmentDispatchState.parse(invalid));
        }
        assertBizError("INVALID_DISPATCH_STATE", () -> FulfillmentDispatchState.parse(null));
    }

    @Test
    void wechatShippingSyncStateParsePredicatesAndRejections() {
        for (WechatShippingSyncState value : WechatShippingSyncState.values()) {
            assertSame(value, WechatShippingSyncState.parse(value.name()));
            assertSame(value, WechatShippingSyncState.parse(" " + value.name() + " "));
        }
        assertEquals(6, WechatShippingSyncState.values().length);

        assertTrue(WechatShippingSyncState.PENDING.isPending());
        assertTrue(WechatShippingSyncState.PENDING.isDeliverable());
        assertFalse(WechatShippingSyncState.PENDING.isTerminal());
        assertFalse(WechatShippingSyncState.PENDING.isManuallyResettable());
        assertTrue(WechatShippingSyncState.PENDING.canRefreshReport());

        assertTrue(WechatShippingSyncState.FAILED.isFailed());
        assertTrue(WechatShippingSyncState.FAILED.isDeliverable());
        assertFalse(WechatShippingSyncState.FAILED.isTerminal());
        assertTrue(WechatShippingSyncState.FAILED.isManuallyResettable());
        assertTrue(WechatShippingSyncState.FAILED.canRefreshReport());

        assertTrue(WechatShippingSyncState.SYNCED.isSynced());
        assertFalse(WechatShippingSyncState.SYNCED.isDeliverable());
        assertTrue(WechatShippingSyncState.SYNCED.isTerminal());
        assertFalse(WechatShippingSyncState.SYNCED.isManuallyResettable());
        assertTrue(WechatShippingSyncState.SYNCED.canRefreshReport());

        assertTrue(WechatShippingSyncState.DEAD.isDead());
        assertFalse(WechatShippingSyncState.DEAD.isDeliverable());
        assertTrue(WechatShippingSyncState.DEAD.isTerminal());
        assertTrue(WechatShippingSyncState.DEAD.isManuallyResettable());
        assertFalse(WechatShippingSyncState.DEAD.canRefreshReport());

        assertTrue(WechatShippingSyncState.SKIPPED_NON_WECHAT.isSkippedNonWechat());
        assertTrue(WechatShippingSyncState.SKIPPED_NON_WECHAT.isSkipped());
        assertTrue(WechatShippingSyncState.SKIPPED_NON_WECHAT.isTerminal());
        assertFalse(WechatShippingSyncState.SKIPPED_NON_WECHAT.isManuallyResettable());
        assertFalse(WechatShippingSyncState.SKIPPED_NON_WECHAT.canRefreshReport());

        assertTrue(WechatShippingSyncState.SKIPPED_NOT_CONFIGURED.isSkippedNotConfigured());
        assertTrue(WechatShippingSyncState.SKIPPED_NOT_CONFIGURED.isSkipped());
        assertTrue(WechatShippingSyncState.SKIPPED_NOT_CONFIGURED.isTerminal());
        assertTrue(WechatShippingSyncState.SKIPPED_NOT_CONFIGURED.isManuallyResettable());
        assertFalse(WechatShippingSyncState.SKIPPED_NOT_CONFIGURED.canRefreshReport());

        for (String invalid : List.of("", "   ", "pending", "SKIPPED", "RETRYING")) {
            assertBizError("INVALID_WECHAT_SHIPPING_STATE", () -> WechatShippingSyncState.parse(invalid));
        }
        assertBizError("INVALID_WECHAT_SHIPPING_STATE", () -> WechatShippingSyncState.parse(null));
    }

    @Test
    void paymentAggregatesExposeEnumAccessorsAndRejectInvalidValues() {
        var payment = new PaymentOrder("pay_1", 0, "u_buyer", "mer_1", "ord_1", "WECHAT", "payee_1", 10_000L,
                "PENDING", null, null, 0L);
        assertEquals(PaymentChannel.WECHAT, payment.channelEnum());
        assertEquals(PaymentOrderState.PENDING, payment.stateEnum());
        assertTrue(payment.isWechat());
        assertTrue(payment.isPending());

        var closed = payment.close();
        assertEquals(PaymentOrderState.CLOSED, closed.stateEnum());
        assertTrue(closed.isClosed());

        var switched = closed.switchClosedChannelToBank();
        assertEquals(PaymentChannel.BANK, switched.channelEnum());
        assertTrue(switched.isBank());
        assertEquals(PaymentOrderState.CLOSED, switched.stateEnum());

        var paid = switched.confirm(10_000L, "payee_1", "BNK-001", NOW);
        assertEquals(PaymentOrderState.SUCCEEDED, paid.stateEnum());
        assertTrue(paid.isPaid());

        assertBizError("INVALID_PAYMENT_CHANNEL",
                () -> new PaymentOrder("pay_bad", 0, "u_buyer", "mer_1", "ord_1", "ALIPAY", "payee_1", 100L,
                        "PENDING", null, null, 0L));
        assertBizError("PAYMENT_STATE_CONFLICT",
                () -> new PaymentOrder("pay_bad", 0, "u_buyer", "mer_1", "ord_1", "BANK", "payee_1", 100L,
                        "BOGUS", null, null, 0L));

        var voucher = new PaymentVoucher("vou_1", 0, "u_buyer", "mer_1", "pay_1", List.of("ev_1"), "公户转账",
                "SUBMITTED", null, null, NOW);
        assertEquals(PaymentVoucherState.SUBMITTED, voucher.stateEnum());
        assertTrue(voucher.isSubmitted());

        var closedVoucher = voucher.close("u_fin", "CLOSE-1");
        assertEquals(PaymentVoucherState.CLOSED, closedVoucher.stateEnum());
        assertTrue(closedVoucher.isClosed());

        var verifiedVoucher = closedVoucher.review("u_fin", "BNK-001", true);
        assertEquals(PaymentVoucherState.VERIFIED, verifiedVoucher.stateEnum());
        assertTrue(verifiedVoucher.isVerified());

        var rejectedVoucher = voucher.review("u_fin", "REJ-1", false);
        assertEquals(PaymentVoucherState.REJECTED, rejectedVoucher.stateEnum());
        assertTrue(rejectedVoucher.isRejected());

        assertBizError("PAYMENT_STATE_CONFLICT",
                () -> new PaymentVoucher("vou_bad", 0, "u_buyer", "mer_1", "pay_1", List.of("ev_1"), "公户转账",
                        "APPROVED", null, null, NOW));

        var refund = RefundOrder.requested("ref_1", "u_buyer", "mer_1", "ord_1", "pay_1", "as_1", 5_000L, "u_seller");
        assertEquals(RefundOrderState.REQUESTED, refund.stateEnum());
        assertNull(refund.settlementChannelEnum());
        assertTrue(refund.isRequested());
        assertTrue(refund.isActive());
        assertFalse(refund.isTerminal());

        var executing = refund.authorize("u_fin", NOW);
        assertEquals(RefundOrderState.EXECUTING, executing.stateEnum());
        assertTrue(executing.isExecuting());

        var unknown = executing.unknown();
        assertEquals(RefundOrderState.UNKNOWN, unknown.stateEnum());
        assertTrue(unknown.isUnknown());

        var abnormal = unknown.abnormal("CLOSED");
        assertEquals(RefundOrderState.ABNORMAL, abnormal.stateEnum());
        assertTrue(abnormal.isAbnormal());
        assertTrue(abnormal.cancellable());

        var resolvedOffline = abnormal.confirm("OFFLINE-1", 5_000L, NOW.plusSeconds(10), "u_fin2",
                NOW.plusSeconds(5), "bank");
        assertEquals(RefundOrderState.SUCCEEDED, resolvedOffline.stateEnum());
        assertEquals(PaymentChannel.BANK, resolvedOffline.settlementChannelEnum());
        assertTrue(resolvedOffline.isSucceeded());
        assertTrue(resolvedOffline.isTerminal());

        var cancelled = refund.cancel("u_fin", NOW);
        assertEquals(RefundOrderState.CANCELLED, cancelled.stateEnum());
        assertTrue(cancelled.isCancelled());
        assertTrue(cancelled.isTerminal());

        assertBizError("PAYMENT_STATE_CONFLICT",
                () -> new RefundOrder("ref_bad", 0, "u_buyer", "mer_1", "ord_1", "pay_1", "as_1", 100L,
                        "BOGUS", null, null, "u_seller", null, null));
        assertBizError("INVALID_PAYMENT_CHANNEL",
                () -> new RefundOrder("ref_bad", 0, "u_buyer", "mer_1", "ord_1", "pay_1", "as_1", 100L,
                        "REQUESTED", null, null, "u_seller", null, null, null, "ALIPAY", ""));
    }

    @Test
    void fulfillmentAggregatesExposeEnumAccessorsAndRejectInvalidValues() {
        var ship = new Shipment("ship_1", 0, "u_buyer", "mer_1", "ord_1", DeliveryMethod.SHIP,
                Map.of("l1", 2), Map.of(), "顺丰", "SF1001", "", null, "", "SHIPPED");
        assertEquals(ShipmentState.SHIPPED, ship.stateEnum());
        assertTrue(ship.isShipped());
        assertFalse(ship.isTerminal());
        assertFalse(ship.isReadyForPickup());

        var partial = ship.receive(Map.of("l1", 1)).shipment();
        assertEquals(ShipmentState.PARTIALLY_RECEIVED, partial.stateEnum());
        assertTrue(partial.isPartiallyReceived());

        var received = partial.receive(Map.of("l1", 2)).shipment();
        assertEquals(ShipmentState.RECEIVED, received.stateEnum());
        assertTrue(received.isReceived());
        assertTrue(received.isTerminal());

        var refundedInTransit = ship.refundInTransit(Map.of("l1", 2));
        assertEquals(ShipmentState.REFUNDED, refundedInTransit.stateEnum());
        assertTrue(refundedInTransit.isRefunded());
        assertTrue(refundedInTransit.isTerminal());

        var pickup = new Shipment("ship_2", 0, "u_buyer", "mer_1", "ord_1", DeliveryMethod.PICKUP,
                Map.of("l1", 1), Map.of(), "", "", "门店A", NOW.plusSeconds(3600), "hash_1", "READY");
        assertEquals(ShipmentState.READY, pickup.stateEnum());
        assertTrue(pickup.isReadyForPickup());

        var cancelledPickup = pickup.reduceOrCancelReadyPickup(Map.of("l1", 1));
        assertEquals(ShipmentState.CANCELLED, cancelledPickup.stateEnum());
        assertTrue(cancelledPickup.isCancelled());
        assertTrue(cancelledPickup.isTerminal());

        assertBizError("FULFILLMENT_INVARIANT",
                () -> new Shipment("ship_bad", 0, "u_buyer", "mer_1", "ord_1", DeliveryMethod.SHIP,
                        Map.of("l1", 1), Map.of(), "顺丰", "SF1001", "", null, "", "BOGUS"));

        var dispatch = new FulfillmentDispatch("disp_1", 0, "mer_1", "ord_1", "sup_1", "WHOLESALE",
                List.of(new FulfillmentDispatch.DispatchLine("l1", "off_1", "纸箱", "SKU1", 2, 100L)),
                "张三", "13800138000", "上海市", Map.of(), "PENDING", NOW);
        assertEquals(FulfillmentDispatchState.PENDING, dispatch.stateEnum());
        assertTrue(dispatch.isShippable());
        assertFalse(dispatch.isTerminal());

        var partialDispatch = dispatch.recordShipped(Map.of("l1", 1));
        assertEquals(FulfillmentDispatchState.PARTIALLY_SHIPPED, partialDispatch.stateEnum());
        assertTrue(partialDispatch.isShippable());

        var completedDispatch = partialDispatch.recordShipped(Map.of("l1", 1));
        assertEquals(FulfillmentDispatchState.SHIPPED, completedDispatch.stateEnum());
        assertFalse(completedDispatch.isShippable());
        assertTrue(completedDispatch.isTerminal());

        var cancelledDispatch = dispatch.syncWithRefunded(Map.of("l1", 2));
        assertEquals(FulfillmentDispatchState.CANCELLED, cancelledDispatch.stateEnum());
        assertTrue(cancelledDispatch.isTerminal());

        assertBizError("INVALID_DISPATCH_STATE",
                () -> new FulfillmentDispatch("disp_bad", 0, "mer_1", "ord_1", "sup_1", "WHOLESALE",
                        List.of(new FulfillmentDispatch.DispatchLine("l1", "off_1", "纸箱", "SKU1", 1, 100L)),
                        "张三", "13800138000", "上海市", Map.of(), "BOGUS", NOW));

        var sync = new WechatShippingSync("wxship_ship_1", 0, "u_buyer", "mer_1", "ord_1", "ship_1",
                "pay_1", "tx_1", 1, "SF", "SF1001", "PENDING", 0, "", "", NOW, null, NOW);
        assertEquals(WechatShippingSyncState.PENDING, sync.stateEnum());
        assertTrue(sync.isPending());
        assertTrue(sync.isDeliverable());
        assertFalse(sync.isTerminal());

        var failed = sync.markFailed("NET_ERR", NOW.plusSeconds(1));
        assertEquals(WechatShippingSyncState.FAILED, failed.stateEnum());
        assertTrue(failed.isFailed());
        assertTrue(failed.isDeliverable());

        var retried = failed.resetForRetry(NOW.plusSeconds(2));
        assertEquals(WechatShippingSyncState.PENDING, retried.stateEnum());

        var synced = retried.markSynced("trace_1", NOW.plusSeconds(3));
        assertEquals(WechatShippingSyncState.SYNCED, synced.stateEnum());
        assertTrue(synced.isSynced());
        assertTrue(synced.isTerminal());

        var skippedNonWechat = new WechatShippingSync("wxship_ship_2", 0, "u_buyer", "mer_1", "ord_1", "ship_2",
                "pay_1", "", 1, "SF", "SF1002", "SKIPPED_NON_WECHAT", 0, "", "", NOW, null, NOW);
        assertEquals(WechatShippingSyncState.SKIPPED_NON_WECHAT,
                skippedNonWechat.updateCorrectedTracking("ZTO", "ZTO1", NOW.plusSeconds(1)).stateEnum());

        assertBizError("INVALID_WECHAT_SHIPPING_STATE",
                () -> new WechatShippingSync("wxship_bad", 0, "u_buyer", "mer_1", "ord_1", "ship_3",
                        "pay_1", "tx_1", 1, "SF", "SF1003", "BOGUS", 0, "", "", NOW, null, NOW));
    }
}
