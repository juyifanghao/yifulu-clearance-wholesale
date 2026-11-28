package com.yifulu.market;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;

import com.yifulu.market.domain.trade.service.RefundFulfillmentAllocation;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class RefundFulfillmentAllocationTest {
    @Test
    void allPartialAllocationsPreserveFrozenMoneyAndFulfillmentBounds() {
        var line = new OrderLine("line", "listing", "stock", 0, "sample", 5, 1003, "TIER", "{}", "");
        var lines = List.of(line);
        for (int shipped = 0; shipped <= 5; shipped++) {
            for (int received = 0; received <= shipped; received++) {
                for (int quantity = 1; quantity <= 5; quantity++) {
                    var held = RefundBudget.empty().reserve(lines, Map.of("line", quantity), false, 0);
                    var order = new TradeOrder("order", 0, "buyer", "merchant", "WHOLESALE", lines, 1003,
                            0, 1003, new Delivery("PICKUP", "owner", "13800000000", "pickup desk"), "payee",
                            "ACTIVE", "PAID", Map.of("line", shipped), Map.of("line", received), held.budget(),
                            Instant.EPOCH, Instant.EPOCH.plusSeconds(300));
                    int ready = Math.min(2, shipped - received);
                    var readyPickups = new LinkedHashMap<String, Map<String, Integer>>();
                    for (int index = ready; index >= 1; index--)
                        readyPickups.put("pickup-" + index, Map.of("line", 1));
                    var fulfillment = RefundFulfillmentAllocation.forRefundOnly(order, held.allocation().quantities(),
                            readyPickups);
                    int cancelled = fulfillment.cancelledPickupByLine().getOrDefault("line", 0);
                    int unshipped = fulfillment.unshippedByLine().getOrDefault("line", 0);
                    int inTransit = fulfillment.inTransitByLine().getOrDefault("line", 0);
                    assertEquals(Math.min(ready, Math.max(0, quantity - (5 - shipped))), cancelled);
                    assertEquals(Math.min(quantity, 5 - shipped + ready), unshipped);
                    assertEquals(Math.min(quantity, 5 - received), unshipped + inTransit);
                    assertEquals(cancelled, fulfillment.cancelledByShipment().size());
                    for (int index = 1; index <= cancelled; index++)
                        assertEquals(Map.of("line", 1), fulfillment.cancelledByShipment().get("pickup-" + index));
                    assertEquals(Map.of("stock", quantity),
                            RefundFulfillmentAllocation.returnAllowanceByStock(order, held.allocation().quantities()));
                    var confirmed = held.budget().confirm(held.allocation(), fulfillment.unshippedByLine(),
                            fulfillment.inTransitByLine());
                    assertEquals(held.allocation().total(), confirmed.refunded());
                    assertEquals(0L, confirmed.held());
                }
            }
        }
    }
}
