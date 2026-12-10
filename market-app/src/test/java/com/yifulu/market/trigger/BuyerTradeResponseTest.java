package com.yifulu.market.trigger;

import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class BuyerTradeResponseTest {
    private final StrictJacksonJsonCodec codec = new StrictJacksonJsonCodec();
    private final ReadContracts reads = new ReadContracts(codec);

    @Test
    void currentAndRestoredTradeResultsHaveTheSameBuyerLineContract() {
        var timestamp = Instant.parse("2025-01-01T00:00:00Z");
        String history = """
                {"title":"fixture","tiers":[{"threshold":2,"unitPriceCents":200,"draft":3}],
                 "specs":{"size":"L","supplierId":"catalog code","draft":{"label":"future"}},
                 "supplierId":"old supplier","future":true}
                """;
        Object expected = codec.parse("""
                {"title":"fixture","tiers":[{"threshold":2,"unitPriceCents":200}],
                 "specs":{"size":"L","supplierId":"catalog code"}}
                """);
        var line = new OrderLine("line", "listing", "stock", 0, "fixture", 2, 400, "TIER",
                history, "", FulfillmentMode.SUPPLIER_DROPSHIP, "fixture-supplier", "fixture-sku", 125L);
        var delivery = new Delivery(DeliveryMethod.SHIP, "fixture", "13800000000", "fixture address");
        var quote = new CheckoutQuote("quote", 0, "buyer", "merchant", "WHOLESALE", List.of(line), List.of(),
                delivery, 400, 10, 410, Map.of(), "fixture-payee", timestamp.plusSeconds(300), false);
        var order = new TradeOrder("order", 0, "buyer", "merchant", "WHOLESALE", quote.lines(), 400, 10, 410,
                delivery, quote.payeeRef(), "PENDING_PAYMENT", "UNPAID", Map.of(), Map.of(), RefundBudget.empty(),
                timestamp, timestamp.plusSeconds(300));
        var restoredQuote = codec.decodeSnapshot(codec.encode(quote), CheckoutQuote.class);
        var restoredOrder = codec.decodeSnapshot(codec.encode(order), TradeOrder.class);
        for (var result : List.of(reads.trade.from(quote), reads.trade.from(restoredQuote),
                reads.trade.from(order), reads.trade.from(restoredOrder))) {
            var data = (Map<?, ?>) codec.parse(codec.encode(result));
            var firstLine = (Map<?, ?>) ((List<?>) data.get("lines")).get(0);
            assertEquals(Set.of("lineId", "listingId", "stockId", "contentVersion", "title", "quantity",
                    "goodsCents", "priceBasis", "disclosureSnapshot", "quotationId", "fulfillmentMode"),
                    firstLine.keySet());
            assertEquals(expected, codec.parse(assertInstanceOf(String.class, firstLine.get("disclosureSnapshot"))));
            assertEquals(410L, ((Number) data.get("totalCents")).longValue());
            assertEquals(400L, ((Number) firstLine.get("goodsCents")).longValue());
        }
        var financeLine = reads.trade.forFinance(restoredOrder).lines().get(0);
        assertEquals(history, restoredQuote.lines().get(0).disclosureSnapshot());
        assertEquals(history, restoredOrder.lines().get(0).disclosureSnapshot());
        assertEquals(expected, codec.parse(financeLine.disclosureSnapshot()));
        assertEquals("fixture-supplier", financeLine.supplierId());
        assertEquals("fixture-sku", financeLine.supplierSkuCode());
        assertEquals(125L, financeLine.supplierCostCents());
        var afterSales = new com.yifulu.market.cases.operations.ReadPage(List.of(Map.of("_order", restoredOrder)),
                "next");
        var shape = reads.row(com.yifulu.market.cases.operations.ReadView.AFTER_SALES, true, true);
        var buyerPage = (Map<?, ?>) ReadContracts.pageWith(shape).apply(afterSales);
        assertEquals("next", buyerPage.get("nextCursor"));
        var terminalPage = (Map<?, ?>) ReadContracts.pageWith(shape)
                .apply(new com.yifulu.market.cases.operations.ReadPage(List.of(), null));
        assertEquals(Set.of("items", "nextCursor"), terminalPage.keySet());
        assertTrue(terminalPage.containsKey("nextCursor"));
        assertNull(terminalPage.get("nextCursor"));
        var nested = ((Map<?, ?>) ((List<?>) buyerPage.get("items")).get(0)).get("_order");
        assertEquals(reads.trade.from(restoredOrder), nested);
        assertEquals(125L, restoredOrder.lines().get(0).supplierCostCents());
    }

    @Test
    void declaredMapFieldsAndDictionaryValuesControlTheEntireTree() {
        var shape = ResponseShape.fields().add(ResponseShape.dictionary(ResponseShape.TEXT), "specs").build();
        assertEquals(Map.of("specs", Map.of("size", "L")), shape.apply(Map.of(
                "unpublished", List.of(1), "specs", Map.of("size", "L"))));
        assertThrows(ClassCastException.class, () -> shape.apply(Map.of("specs", Map.of("size", List.of("L")))));
    }
}
