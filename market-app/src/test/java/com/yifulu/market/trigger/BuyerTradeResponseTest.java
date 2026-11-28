package com.yifulu.market.trigger;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;

import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class BuyerTradeResponseTest {
    private final RecordJsonCodec codec = new RecordJsonCodec();

    @Test
    void currentAndRestoredTradeResultsHaveTheSameBuyerLineContract() {
        var timestamp = Instant.parse("2025-01-01T00:00:00Z");
        var line = new OrderLine("line", "listing", "stock", 0, "fixture", 2, 400, "TIER",
                "{}", "", FulfillmentMode.SUPPLIER_DROPSHIP, "fixture-supplier", "fixture-sku", 125L);
        var delivery = new Delivery(DeliveryMethod.SHIP, "fixture", "13800000000", "fixture address");
        var quote = new CheckoutQuote("quote", 0, "buyer", "merchant", "WHOLESALE", List.of(line), List.of(),
                delivery, 400, 10, 410, Map.of(), "fixture-payee", timestamp.plusSeconds(300), false);
        var order = new TradeOrder("order", 0, "buyer", "merchant", "WHOLESALE", quote.lines(), 400, 10, 410,
                delivery, quote.payeeRef(), "PENDING_PAYMENT", "UNPAID", Map.of(), Map.of(), RefundBudget.empty(),
                timestamp, timestamp.plusSeconds(300));
        var restoredQuote = codec.decodeSnapshot(codec.encode(quote), CheckoutQuote.class);
        var restoredOrder = codec.decodeSnapshot(codec.encode(order), TradeOrder.class);
        for (var result : List.of(TradeResponseMapper.from(quote), TradeResponseMapper.from(restoredQuote),
                TradeResponseMapper.from(order), TradeResponseMapper.from(restoredOrder))) {
            var data = (Map<?, ?>) codec.parse(codec.encode(result));
            var firstLine = (Map<?, ?>) ((List<?>) data.get("lines")).get(0);
            assertEquals(Set.of("lineId", "listingId", "stockId", "contentVersion", "title", "quantity",
                    "goodsCents", "priceBasis", "disclosureSnapshot", "quotationId", "fulfillmentMode"),
                    firstLine.keySet());
            assertEquals(410L, ((Number) data.get("totalCents")).longValue());
            assertEquals(400L, ((Number) firstLine.get("goodsCents")).longValue());
        }
        var financeLine = TradeResponseMapper.forFinance(restoredOrder).lines().get(0);
        assertEquals("fixture-supplier", financeLine.supplierId());
        assertEquals("fixture-sku", financeLine.supplierSkuCode());
        assertEquals(125L, financeLine.supplierCostCents());
        var afterSales = new com.yifulu.market.cases.ReadPage(List.of(Map.of("_order", restoredOrder)), "next");
        var buyerPage = TradeResponseMapper.forBuyer(afterSales);
        assertEquals("next", buyerPage.nextCursor());
        var nested = ((Map<?, ?>) buyerPage.items().get(0)).get("_order");
        assertEquals(TradeResponseMapper.from(restoredOrder), nested);
        assertEquals(125L, restoredOrder.lines().get(0).supplierCostCents());
    }
}
