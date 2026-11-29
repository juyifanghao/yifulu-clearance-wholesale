package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.util.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class HistoricalRefundAfterReceiptTest {
    @Test
    void confirmedMoneyForLegacyMixedReceivedAndUnshippedLineDoesNotAuthorizeRestock() {
        try (var f = new Fixture()) {
            var lot = f.lot("PIECE", 3);
            var order = f.order(lot.id(), 2);
            var payment = f.paid(order);
            var line = order.lines().get(0);
            var one = Map.of(line.lineId(), 1);
            var parcel = f.ship(order, 1);
            f.fulfill.receive(BUYER, f.key(), new Receive(parcel.id(), one));
            // Use the writer's request shape on each side of the upgrade. Both fixtures enter REFUNDING.
            var proof = f.proof(BUYER, "AFTERSALES");
            var request = f.json.convertSnapshot(Map.of("orderId", order.id(), "type", "REFUND_ONLY",
                    "quantities", one, "includeFreight", false, "reason", "核对实物", "evidenceIds", List.of(proof.id()),
                    "refundPool", "POST_RECEIPT"), AfterSalesOpen.class);
            var after = f.after.open(BUYER, f.key(), request);
            f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "同意"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
            f.db.transact(tx -> {
                var prior = tx.getForUpdate(AfterSalesCase.class, after.id());
                assertEquals("REFUNDING", prior.state());
                var legacy = new HashMap<String, Object>();
                ((Map<?, ?>) f.json.parse(f.json.encode(prior)))
                        .forEach((key, value) -> legacy.put((String) key, value));
                legacy.remove("refundTarget");
                legacy.remove("legacyRestockSource");
                legacy.put("version", prior.version() + 1);
                tx.save(f.json.convertSnapshot(legacy, AfterSalesCase.class), prior.version());
                return null;
            });
            var before = f.get(InventoryItem.class, line.stockId());
            var receipt = new RefundConfirm(refund.id(), "legacy-" + refund.id(), refund.amountCents());
            var key = f.key();
            var confirmed = f.after.confirmRefund(FINANCE, key, receipt);
            assertEquals("SUCCEEDED", confirmed.state());
            assertEquals(confirmed, f.after.confirmRefund(FINANCE, key, receipt));
            assertEquals(refund.amountCents(), f.get(PaymentOrder.class, payment.id()).refundedCents());
            var updated = f.get(TradeOrder.class, order.id());
            assertEquals(one, updated.refundBudget().paidQty());
            assertEquals(0, updated.refundBudget().held());
            assertEquals(one, updated.received());
            assertEquals(0, updated.refundBudget().unshippedRefundedQty().getOrDefault(line.lineId(), 0));
            assertEquals("ACTIVE", updated.state());
            assertEquals(before, f.get(InventoryItem.class, line.stockId()));
        }
    }
}
