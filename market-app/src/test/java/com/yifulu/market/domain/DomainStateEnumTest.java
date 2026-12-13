package com.yifulu.market.domain;

import static org.junit.jupiter.api.Assertions.*;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesType;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.types.BusinessException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

class DomainStateEnumTest {
    private static final Instant T0 = Instant.parse("2026-12-01T00:00:00Z");
    private static final Instant T1 = T0.plusSeconds(3600);
    private static final Delivery SHIP_DELIVERY = new Delivery(DeliveryMethod.SHIP, "张三", "13800138000", "上海市浦东新区", "");

    @Test
    void tradeOrderStateRoundTripPredicatesAndInvalidRejection() {
        assertEquals(9, TradeOrderState.values().length);
        for (TradeOrderState value : TradeOrderState.values()) {
            assertEquals(value, TradeOrderState.parse(value.name()));
            assertEquals(value, TradeOrderState.parse("  " + value.name() + "  "));
            assertEquals("INVALID_ORDER_STATE", value.invalidCode());
        }

        assertFalse(TradeOrderState.AWAITING_FREIGHT_QUOTE.isPayableWindow());
        assertFalse(TradeOrderState.AWAITING_FREIGHT_CONFIRM.isPayableWindow());
        assertTrue(TradeOrderState.AWAITING_FREIGHT_QUOTE.isCancellableUnpaidWindow());
        assertTrue(TradeOrderState.AWAITING_FREIGHT_CONFIRM.isCancellableUnpaidWindow());
        assertTrue(TradeOrderState.PENDING_PAYMENT.isPayableWindow());
        assertTrue(TradeOrderState.CLOSING.isPayableWindow());
        assertTrue(TradeOrderState.PENDING_PAYMENT.isCancellableUnpaidWindow());
        assertTrue(TradeOrderState.CLOSING.isCancellableUnpaidWindow());
        assertFalse(TradeOrderState.ACTIVE.isPayableWindow());
        assertFalse(TradeOrderState.ACTIVE.isCancellableUnpaidWindow());
        assertTrue(TradeOrderState.ACTIVE.isActive());
        assertTrue(TradeOrderState.COMPLETED.isCompleted());
        assertTrue(TradeOrderState.CLOSED.isClosed());
        assertTrue(TradeOrderState.CANCELLED.isCancelled());
        assertTrue(TradeOrderState.PAYMENT_EXCEPTION.isPaymentException());

        assertTrue(TradeOrderState.COMPLETED.isTerminal());
        assertTrue(TradeOrderState.CLOSED.isTerminal());
        assertTrue(TradeOrderState.CANCELLED.isTerminal());
        assertFalse(TradeOrderState.AWAITING_FREIGHT_QUOTE.isTerminal());
        assertFalse(TradeOrderState.AWAITING_FREIGHT_CONFIRM.isTerminal());
        assertFalse(TradeOrderState.PENDING_PAYMENT.isTerminal());
        assertFalse(TradeOrderState.CLOSING.isTerminal());
        assertFalse(TradeOrderState.ACTIVE.isTerminal());
        assertFalse(TradeOrderState.PAYMENT_EXCEPTION.isTerminal());

        for (String invalid : new String[]{null, "", "   ", "UNKNOWN", "active", "PENDING"}) {
            var ex = assertThrows(BusinessException.class, () -> TradeOrderState.parse(invalid));
            assertEquals("INVALID_ORDER_STATE", ex.code());
        }
    }

    @Test
    void orderPaymentStateRoundTripPredicatesAndInvalidRejection() {
        assertEquals(4, OrderPaymentState.values().length);
        for (OrderPaymentState value : OrderPaymentState.values()) {
            assertEquals(value, OrderPaymentState.parse(value.name()));
            assertEquals(value, OrderPaymentState.parse("\t" + value.name() + " "));
            assertEquals("INVALID_PAYMENT_STATE", value.invalidCode());
        }

        assertTrue(OrderPaymentState.PAID.isPaid());
        assertFalse(OrderPaymentState.UNPAID.isPaid());
        assertFalse(OrderPaymentState.CAPTURED_EXCEPTION.isPaid());
        assertFalse(OrderPaymentState.REFUNDED_EXCEPTION.isPaid());
        assertTrue(OrderPaymentState.UNPAID.isUnpaid());
        assertTrue(OrderPaymentState.CAPTURED_EXCEPTION.isException());
        assertTrue(OrderPaymentState.REFUNDED_EXCEPTION.isException());
        assertFalse(OrderPaymentState.PAID.isException());

        for (String invalid : new String[]{null, "", "  ", "paid", "PARTIAL", "REFUNDED"}) {
            var ex = assertThrows(BusinessException.class, () -> OrderPaymentState.parse(invalid));
            assertEquals("INVALID_PAYMENT_STATE", ex.code());
        }
    }

    @Test
    void afterSalesStateRoundTripPredicatesAndInvalidRejection() {
        assertEquals(10, AfterSalesState.values().length);
        for (AfterSalesState value : AfterSalesState.values()) {
            assertEquals(value, AfterSalesState.parse(value.name()));
            assertEquals(value, AfterSalesState.parse(" " + value.name() + " "));
            assertEquals("INVALID_AFTERSALES_STATE", value.invalidCode());
            assertEquals(value.isTerminal(), AfterSalesCase.isTerminal(value.name()));
        }

        assertEquals(Set.of(AfterSalesState.CLOSED, AfterSalesState.REFUNDED),
                Set.of(AfterSalesState.values()).stream().filter(AfterSalesState::isTerminal)
                        .collect(java.util.stream.Collectors.toSet()));
        assertEquals(Set.of(AfterSalesState.APPLIED, AfterSalesState.COUNTER_OFFERED, AfterSalesState.REJECTED,
                AfterSalesState.DISPUTED, AfterSalesState.RETURN_REQUIRED, AfterSalesState.APPROVED),
                Set.of(AfterSalesState.values()).stream().filter(AfterSalesState::isWithdrawable)
                        .collect(java.util.stream.Collectors.toSet()));
        assertEquals(Set.of(AfterSalesState.APPLIED, AfterSalesState.DISPUTED),
                Set.of(AfterSalesState.values()).stream().filter(AfterSalesState::isReviewable)
                        .collect(java.util.stream.Collectors.toSet()));

        assertFalse(AfterSalesCase.isTerminal(null));
        assertFalse(AfterSalesCase.isTerminal(""));
        assertFalse(AfterSalesCase.isTerminal("UNKNOWN"));

        for (String invalid : new String[]{null, "", "  ", "applied", "OPEN", "CANCELLED"}) {
            var ex = assertThrows(BusinessException.class, () -> AfterSalesState.parse(invalid));
            assertEquals("INVALID_AFTERSALES_STATE", ex.code());
        }
    }

    @Test
    void afterSalesTypeRoundTripAndInvalidRejection() {
        assertEquals(2, AfterSalesType.values().length);
        for (AfterSalesType value : AfterSalesType.values()) {
            assertEquals(value, AfterSalesType.parse(value.name()));
            assertEquals(value, AfterSalesType.parse(" " + value.name() + " "));
            assertEquals("INVALID_AFTERSALES_TYPE", value.invalidCode());
        }
        assertTrue(AfterSalesType.REFUND_ONLY.isRefundOnly());
        assertFalse(AfterSalesType.REFUND_ONLY.isReturnRefund());
        assertTrue(AfterSalesType.RETURN_REFUND.isReturnRefund());
        assertFalse(AfterSalesType.RETURN_REFUND.isRefundOnly());

        for (String invalid : new String[]{null, "", "  ", "EXCHANGE", "refund_only"}) {
            var ex = assertThrows(BusinessException.class, () -> AfterSalesType.parse(invalid));
            assertEquals("INVALID_AFTERSALES_TYPE", ex.code());
        }
    }

    @Test
    void afterSalesTimelineActionRoundTripParityAndInvalidRejection() {
        assertEquals(21, AfterSalesTimelineAction.values().length);
        assertEquals(AfterSalesTimelineAction.codes(), AfterSalesCase.TIMELINE_ACTIONS);
        for (AfterSalesTimelineAction action : AfterSalesTimelineAction.values()) {
            assertEquals(action, AfterSalesTimelineAction.parse(action.name()));
            assertEquals(action, AfterSalesTimelineAction.parse(" " + action.name() + " "));
            assertEquals("INVALID_AFTERSALES_ACTION", action.invalidCode());
            assertTrue(AfterSalesCase.TIMELINE_ACTIONS.contains(action.name()));
        }

        for (String invalid : new String[]{null, "", "  ", "opened", "MANUAL_OVERRIDE"}) {
            var ex = assertThrows(BusinessException.class, () -> AfterSalesTimelineAction.parse(invalid));
            assertEquals("INVALID_AFTERSALES_ACTION", ex.code());
        }
    }

    @Test
    void tradeOrderValidatesEnumsAndEnforcesPaidAndFreightRefundRules() {
        var line1 = new OrderLine("l1", "list_1", "stk_1", 1, "商品A", 3, 900, "TIER", "{}", "");
        var line2 = new OrderLine("l2", "list_2", "stk_2", 1, "商品B", 2, 600, "TIER", "{}", "");
        var lines = List.of(line1, line2);

        // Invalid order state / payment state rejected in compact constructor
        var badState = assertThrows(BusinessException.class, () -> new TradeOrder("ord_bad", 0, "buyer", "mer",
                "WHOLESALE", lines, 1500, 100, 1600, SHIP_DELIVERY, "payee",
                "INVALID", "UNPAID", Map.of(), Map.of(), RefundBudget.empty(), T0, T1));
        assertEquals("INVALID_ORDER_STATE", badState.code());

        var badPay = assertThrows(BusinessException.class, () -> new TradeOrder("ord_bad", 0, "buyer", "mer",
                "WHOLESALE", lines, 1500, 100, 1600, SHIP_DELIVERY, "payee",
                "ACTIVE", "UNKNOWN_PAY", Map.of(), Map.of(), RefundBudget.empty(), T0, T1));
        assertEquals("INVALID_PAYMENT_STATE", badPay.code());

        // requirePaid: unpaid & exception states rejected; PAID accepted
        var unpaidOrder = new TradeOrder("ord_1", 0, "buyer", "mer", "WHOLESALE", lines, 1500, 100, 1600,
                SHIP_DELIVERY, "payee", "PENDING_PAYMENT", "UNPAID", Map.of(), Map.of(), RefundBudget.empty(), T0, T1);
        assertEquals(TradeOrderState.PENDING_PAYMENT, unpaidOrder.stateEnum());
        assertEquals(OrderPaymentState.UNPAID, unpaidOrder.paymentStateEnum());
        assertFalse(unpaidOrder.isPaid());
        assertEquals("ORDER_NOT_PAID", assertThrows(BusinessException.class, unpaidOrder::requirePaid).code());

        var exceptionOrder = unpaidOrder.paymentException();
        assertEquals(TradeOrderState.PAYMENT_EXCEPTION, exceptionOrder.stateEnum());
        assertEquals(OrderPaymentState.CAPTURED_EXCEPTION, exceptionOrder.paymentStateEnum());
        assertFalse(exceptionOrder.isPaid());
        assertEquals("ORDER_NOT_PAID", assertThrows(BusinessException.class, exceptionOrder::requirePaid).code());

        var paidOrder = unpaidOrder.paid();
        assertEquals(TradeOrderState.ACTIVE, paidOrder.stateEnum());
        assertEquals(OrderPaymentState.PAID, paidOrder.paymentStateEnum());
        assertTrue(paidOrder.isPaid());
        assertDoesNotThrow(paidOrder::requirePaid);

        // Freight refund eligibility: valid full unshipped order passes
        assertDoesNotThrow(() -> paidOrder.requireEligibleForFreightRefund(Map.of("l1", 3, "l2", 2)));

        // Valid full remaining unshipped order after a prior unshipped refund passes
        var priorRefund = new RefundBudget(Map.of(), Map.of("l1", 1), Map.of(), Map.of("l1", 300L), 0, 0,
                Map.of("l1", 1), Map.of());
        var partiallyRefundedUnshipped = new TradeOrder("ord_2", 1, "buyer", "mer", "WHOLESALE", lines, 1500, 100,
                1600, SHIP_DELIVERY, "payee", "ACTIVE", "PAID", Map.of(), Map.of(), priorRefund, T0, T1);
        assertDoesNotThrow(() -> partiallyRefundedUnshipped.requireEligibleForFreightRefund(Map.of("l1", 2, "l2", 2)));

        // Counterexample 1: partial quantity rejected
        var partialEx = assertThrows(BusinessException.class,
                () -> paidOrder.requireEligibleForFreightRefund(Map.of("l1", 2, "l2", 2)));
        assertEquals("FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER", partialEx.code());

        // Counterexample 2: missing line or null map rejected
        var missingLineEx = assertThrows(BusinessException.class,
                () -> paidOrder.requireEligibleForFreightRefund(Map.of("l1", 3)));
        assertEquals("FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER", missingLineEx.code());
        var nullMapEx = assertThrows(BusinessException.class,
                () -> paidOrder.requireEligibleForFreightRefund(null));
        assertEquals("FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER", nullMapEx.code());

        // Counterexample 3: already shipped order rejected even if all quantities requested
        var shippedOrder = paidOrder.ship(Map.of("l1", 1));
        var shippedEx = assertThrows(BusinessException.class,
                () -> shippedOrder.requireEligibleForFreightRefund(Map.of("l1", 3, "l2", 2)));
        assertEquals("FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER", shippedEx.code());
    }

    @Test
    void afterSalesCaseFactoryStateValidationAndTransitions() {
        var allocation = new RefundBudget.Allocation(Map.of("l1", 1), Map.of("l1", 300L), 0);
        var target = new AfterSalesCase.RefundTarget(Map.of("l1", 1), Map.of(), Map.of(), Map.of());

        // Open factory initializes canonical APPLIED state and OPENED timeline entry
        var opened = AfterSalesCase.open("as_1", "buyer", "mer", "ord_1", AfterSalesType.RETURN_REFUND, allocation,
                "尺码不符", List.of("evi_1"), target, T0, T1);
        assertEquals(0, opened.version());
        assertEquals("APPLIED", opened.state());
        assertEquals(AfterSalesState.APPLIED, opened.stateEnum());
        assertEquals(AfterSalesType.RETURN_REFUND, opened.typeEnum());
        assertEquals("", opened.decisionReason());
        assertNull(opened.returnCarrier());
        assertNull(opened.returnTracking());
        assertFalse(opened.isTerminal());
        assertEquals(1, opened.timeline().size());
        assertEquals(AfterSalesCase.ACTION_OPENED, opened.timeline().get(0).action());
        assertEquals(AfterSalesState.APPLIED.name(), opened.timeline().get(0).targetState());
        assertEquals("BUYER", opened.timeline().get(0).actorRole());
        assertEquals(T0, opened.timeline().get(0).occurredAt());

        // Factory rejects null type with INVALID_AFTERSALES_TYPE
        var nullType = assertThrows(BusinessException.class, () -> AfterSalesCase.open("as_2", "buyer", "mer", "ord_1",
                null, allocation, "原因", List.of("evi_1"), target, T0, T1));
        assertEquals("INVALID_AFTERSALES_TYPE", nullType.code());

        // Compact constructor rejects invalid type and invalid state
        var badType = assertThrows(BusinessException.class, () -> new AfterSalesCase("as_3", 0, "buyer", "mer", "ord_1",
                "INVALID_TYPE", allocation, "原因", List.of("evi_1"), "APPLIED", "", null, null, T0, T1));
        assertEquals("INVALID_AFTERSALES_TYPE", badType.code());

        var badState = assertThrows(BusinessException.class, () -> new AfterSalesCase("as_4", 0, "buyer", "mer",
                "ord_1", "REFUND_ONLY", allocation, "原因", List.of("evi_1"), "NOT_A_STATE", "", null, null, T0, T1));
        assertEquals("INVALID_AFTERSALES_STATE", badState.code());

        // Withdraw allowed from APPLIED -> CLOSED terminal, then blocked from CLOSED & RETURN_IN_TRANSIT
        var withdrawn = opened.withdraw();
        assertEquals(AfterSalesState.CLOSED, withdrawn.stateEnum());
        assertTrue(withdrawn.isTerminal());
        assertEquals("AFTERSALES_CANNOT_WITHDRAW",
                assertThrows(BusinessException.class, withdrawn::withdraw).code());

        var inTransit = opened.review(true, "同意退货", T1).returnGoods("顺丰", "SF123456");
        assertEquals(AfterSalesState.RETURN_IN_TRANSIT, inTransit.stateEnum());
        assertFalse(inTransit.isTerminal());
        assertEquals("AFTERSALES_CANNOT_WITHDRAW",
                assertThrows(BusinessException.class, inTransit::withdraw).code());

        // TimelineEntry.of rejects null action/state
        assertEquals("INVALID_AFTERSALES_ACTION", assertThrows(BusinessException.class,
                () -> AfterSalesCase.TimelineEntry.of(T0, "buyer", "BUYER", null, AfterSalesState.APPLIED, "x"))
                .code());
        assertEquals("INVALID_AFTERSALES_STATE", assertThrows(BusinessException.class,
                () -> AfterSalesCase.TimelineEntry.of(T0, "buyer", "BUYER", AfterSalesTimelineAction.OPENED, null, "x"))
                .code());
    }
}
