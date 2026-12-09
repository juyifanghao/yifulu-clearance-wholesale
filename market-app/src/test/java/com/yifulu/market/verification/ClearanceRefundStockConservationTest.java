package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import java.util.Map;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class ClearanceRefundStockConservationTest {
    @Test
    void refundForAnInTransitPieceCannotReplenishTheLot() {
        assertKeptPieceCannotReplenish(false);
    }

    @Test
    void refundForADeliveredPieceCannotReplenishTheLot() {
        assertKeptPieceCannotReplenish(true);
    }

    private static void assertKeptPieceCannotReplenish(boolean received) {
        try (var fixture = new MarketTestWorld()) {
            var lot = fixture.lot("PIECE", 2);
            var order = fixture.order(lot.id(), 1);
            fixture.paid(order);
            var shipment = fixture.ship(order, 1);
            String lineId = order.lines().get(0).lineId();
            if (received)
                fixture.fulfill.receive(BUYER, fixture.key(), new Receive(shipment.id(), Map.of(lineId, 1)));
            var after = fixture.refund(order, 1);
            fixture.after.review(SELLER, fixture.key(), new AfterSalesReview(after.id(), true, "同意仅退款"));
            var refund = fixture.after.requestRefund(SELLER, fixture.key(), new AfterSalesId(after.id()));
            var fact = fixture.after.confirmRefund(FINANCE, fixture.key(),
                    new RefundConfirm(refund.id(), "piece-" + refund.id(), refund.amountCents()));
            assertEquals("SUCCEEDED", fact.state());
            var stock = fixture.get(InventoryItem.class, lot.id());
            assertEquals(1, stock.onHand());
            assertEquals(1, stock.sold());
            assertEquals(0, stock.refundRestockQuota());
            reject("CLEARANCE_CANNOT_REPLENISH", () -> fixture.inventory.stock(SELLER, fixture.key(),
                    new StockAdjust(stock.id(), stock.version(), 1, "复核留货订单")));
        }
    }
}
