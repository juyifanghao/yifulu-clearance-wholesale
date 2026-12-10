package com.yifulu.market.cases.fulfillment;

import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import java.util.Map;
import java.util.TreeMap;

/** Derived in the authorized read transaction. Only quantities for this dispatch's own lines are exposed. */
public record SupplierDispatchView(FulfillmentDispatch dispatch, Map<String, Integer> pendingAttributionQty,
        Map<String, Integer> pendingUnshippedQty, Map<String, Integer> shippableQty) {
    public SupplierDispatchView {
        pendingAttributionQty = Map.copyOf(pendingAttributionQty);
        pendingUnshippedQty = Map.copyOf(pendingUnshippedQty);
        shippableQty = Map.copyOf(shippableQty);
    }

    public static SupplierDispatchView of(FulfillmentDispatch dispatch, TradeOrder order) {
        if (order == null)
            return new SupplierDispatchView(dispatch, Map.of(), Map.of(), Map.of());
        var budget = order.refundBudget();
        var projected = dispatch.withRefundsForRead(budget.unshippedRefundedQty());
        var pending = new TreeMap<String, Integer>();
        var frozen = new TreeMap<String, Integer>();
        var shippable = new TreeMap<String, Integer>();
        boolean open = dispatch.isShippable()
                && order.stateEnum() == TradeOrderState.ACTIVE && order.paymentStateEnum() == OrderPaymentState.PAID
                && budget.held() == 0;
        for (var line : dispatch.lines()) {
            String id = line.lineId();
            int awaiting = budget.pendingQuantity(id);
            if (awaiting > 0)
                pending.put(id, awaiting);
            int blocked = budget.frozenAt(id, RefundBudget.UNSHIPPED);
            if (blocked > 0)
                frozen.put(id, blocked);
            int remaining = line.quantity() - dispatch.shipped().getOrDefault(id, 0)
                    - projected.refunded().getOrDefault(id, 0) - blocked;
            shippable.put(id, open ? Math.max(0, Math.min(remaining, order.shippableQuantity(id))) : 0);
        }
        return new SupplierDispatchView(projected, pending, frozen, shippable);
    }
}
