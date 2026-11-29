package com.yifulu.market.cases;

import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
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
        for (var entry : linesBySupplier(order).entrySet()) {
            String supplierId = entry.getKey();
            String claimKey = order.id() + ":" + supplierId;
            if (tx.claimOwner("orderSupplierDispatch", claimKey).isPresent())
                continue;
            String dispatchId = caseSupport.id("disp");
            tx.claim("orderSupplierDispatch", claimKey, dispatchId);
            var dispatchLines = new ArrayList<FulfillmentDispatch.DispatchLine>();
            for (var line : entry.getValue()) {
                Long cost = line.supplierCostCents() != null
                        ? line.supplierCostCents()
                        : (order.scene().equals("CLEARANCE")
                                ? tx.find(ClearanceLot.class, line.stockId()).map(ClearanceLot::supplierCostCents)
                                        .orElse(null)
                                : tx.find(WholesaleOffer.class, line.stockId()).map(WholesaleOffer::supplierCostCents)
                                        .orElse(null));
                dispatchLines.add(new FulfillmentDispatch.DispatchLine(
                        line.lineId(), line.listingId(), line.title(), line.supplierSkuCode(), line.quantity(), cost));
            }
            var dispatch = new FulfillmentDispatch(dispatchId, 0, order.merchantId(), order.id(), supplierId,
                    order.scene(),
                    dispatchLines, order.delivery().receiver(), order.delivery().phone(), order.delivery().address(),
                    Map.of(), "PENDING", caseSupport.now());
            tx.save(dispatch, -1);
            caseSupport.emit(tx, recordingActor, "FulfillmentDispatchCreated", dispatch);
        }
    }

    static void onRefund(CaseSupport caseSupport, Repository tx, Actor recordingActor, TradeOrder updatedOrder) {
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
                caseSupport.emit(tx, recordingActor, synced.state().equals("CANCELLED")
                        ? "FulfillmentDispatchCancelled"
                        : "FulfillmentDispatchCompleted", synced);
            }
        }
    }
}
