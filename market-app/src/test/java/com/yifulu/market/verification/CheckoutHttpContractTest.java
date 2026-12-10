package com.yifulu.market.verification;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class CheckoutHttpContractTest {
    @Test
    void successfulPreviewAndPlaceDeliverTheirPublishedContractOnReplay() {
        try (var fixture = new MarketTestWorld()) {
            var buyer = fixture.identity.register("dto_contract_buyer", "ContractPass#1234");
            var offer = fixture.offer(1, 1, 5);
            var router = MockMvcApiDriver.of(fixture);
            var preview = new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")),
                    MarketTestWorld.delivery("SHIP"));
            var quote = executeTwice(fixture, router, buyer.token(), "checkout.preview", preview);
            var order = executeTwice(fixture, router, buyer.token(), "order.place",
                    new Commands.PlaceOrder(preview.selections(), preview.delivery(), preview.pickupPointId(),
                            preview.fromCart(), ((Number) quote.get("totalCents")).longValue()));
            assertEquals(quote.get("totalCents"), order.get("totalCents"));
            assertEquals(1, fixture.count(TradeOrder.class));
        }
    }

    @Test
    void bothCurrentCheckoutProducersKeepEveryPublishedDisclosureFieldOnReplay() {
        try (var f = new MarketTestWorld()) {
            var buyer = f.identity.register("snapshot_contract", "ContractPass#1234");
            var router = MockMvcApiDriver.of(f);
            var lot = f.lot("PIECE", 5);
            var offer = f.offer(1, 1, 5);
            var snapshots = Map.of(lot.id(), lot.publicDisclosureMap(), offer.id(), offer.publicDisclosureMap());
            snapshots.forEach((id, published) -> {
                var preview = executeTwice(f, router, buyer.token(), "checkout.preview",
                        new Commands.Preview(List.of(new Commands.Selection(id, 1, "")),
                                MarketTestWorld.delivery("SHIP")));
                var line = (Map<?, ?>) ((List<?>) preview.get("lines")).get(0);
                assertEquals(f.json.encode(published), assertInstanceOf(String.class, line.get("disclosureSnapshot")));
            });
        }
    }

    private static Map<?, ?> executeTwice(MarketTestWorld fixture, MockMvcApiDriver api,
            String token, String command, Object payload) {
        String key = fixture.key();
        String encoded = fixture.json.encode(payload);
        var first = api.command(command, token, key, encoded);
        var replay = api.command(command, token, key, encoded);
        assertEquals(200, first.status());
        assertEquals(200, replay.status());
        var firstData = (Map<?, ?>) ((Map<?, ?>) fixture.json.parse(first.bodyText())).get("data");
        var replayData = (Map<?, ?>) ((Map<?, ?>) fixture.json.parse(replay.bodyText())).get("data");
        assertEquals(firstData, replayData);
        var line = (Map<?, ?>) ((List<?>) firstData.get("lines")).get(0);
        assertEquals(Set.of("lineId", "listingId", "stockId", "contentVersion", "title", "quantity",
                "goodsCents", "priceBasis", "disclosureSnapshot", "quotationId", "fulfillmentMode"), line.keySet());
        return firstData;
    }
}
