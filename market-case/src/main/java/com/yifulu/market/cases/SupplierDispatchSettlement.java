package com.yifulu.market.cases;

import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.util.*;

/** Supplier dispatch changes committed with the payment or refund that triggered them. */
final class SupplierDispatchSettlement {
    private SupplierDispatchSettlement() {
    }

    private static SortedMap<String, List<OrderLine>> linesBySupplier(TradeOrder order) {
        var grouped = new TreeMap<String, List<OrderLine>>();
        for (var line : order.lines()) {
            if (line.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP && !line.supplierId().isBlank()) {
                grouped.computeIfAbsent(line.supplierId(), k -> new ArrayList<>()).add(line);
            }
        }
        return grouped;
    }

    static void onPayment(CaseSupport caseSupport, Repository tx, Actor recordingActor, TradeOrder order) {
        onPayment(caseSupport, caseSupport, tx, recordingActor, order);
    }

    static void onPayment(
            CaseRuntime runtime, EventJournal journal, Repository tx, Actor recordingActor, TradeOrder order) {
        for (var entry : linesBySupplier(order).entrySet()) {
            String supplierId = entry.getKey();
            String claimKey = order.id() + ":" + supplierId;
            if (tx.claimOwner("orderSupplierDispatch", claimKey).isPresent())
                continue;
            String dispatchId = runtime.id("disp");
            tx.claim("orderSupplierDispatch", claimKey, dispatchId);
            var dispatchLines = new ArrayList<FulfillmentDispatch.DispatchLine>();
            for (var line : entry.getValue()) {
                Long cost = line.supplierCostCents();
                dispatchLines.add(new FulfillmentDispatch.DispatchLine(
                        line.lineId(), line.listingId(), line.title(), line.supplierSkuCode(), line.quantity(), cost));
            }
            var dispatch = new FulfillmentDispatch(dispatchId, 0, order.merchantId(), order.id(), supplierId,
                    order.scene(),
                    dispatchLines, order.delivery().receiver(), order.delivery().phone(), order.delivery().address(),
                    Map.of(), "PENDING", runtime.now());
            tx.save(dispatch, -1);
            journal.emit(tx, recordingActor, OutboxEventType.FULFILLMENT_DISPATCH_CREATED, dispatch);
        }
    }

    static void onRefund(CaseSupport caseSupport, Repository tx, Actor recordingActor, TradeOrder updatedOrder) {
        onRefund((EventJournal) caseSupport, tx, recordingActor, updatedOrder);
    }

    static void onRefund(EventJournal journal, Repository tx, Actor recordingActor, TradeOrder updatedOrder) {
        for (String supplierId : linesBySupplier(updatedOrder).keySet()) {
            var dispIdOpt = tx.claimOwner("orderSupplierDispatch", updatedOrder.id() + ":" + supplierId);
            if (dispIdOpt.isEmpty())
                continue;
            var dispatchOpt = tx.findForUpdate(FulfillmentDispatch.class, dispIdOpt.get());
            if (dispatchOpt.isEmpty())
                continue;
            var dispatch = dispatchOpt.get();
            var synced = dispatch.syncWithRefunded(updatedOrder.refundBudget().unshippedRefundedQty());
            if (synced != dispatch) {
                tx.save(synced, dispatch.version());
                journal.emit(tx, recordingActor, synced.stateEnum().isCancelled()
                        ? OutboxEventType.FULFILLMENT_DISPATCH_CANCELLED
                        : synced.stateEnum().isShipped()
                                ? OutboxEventType.FULFILLMENT_DISPATCH_COMPLETED
                                : OutboxEventType.FULFILLMENT_DISPATCH_ADJUSTED,
                        synced);
            }
        }
    }
}
