package com.yifulu.market.verification;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.dto.BuyerOrderLineResponseDTO;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.trade.TradeOrder;
import com.yifulu.market.trigger.ApiRouter;
import java.lang.reflect.RecordComponent;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class CheckoutHttpContractTest {
    @Test
    void successfulPreviewAndPlaceDeliverTheirPublishedContractOnReplay() {
        try (var fixture = new CoreVerification.Fixture()) {
            var buyer = fixture.identity.register("dto_contract_buyer", "ContractPass#1234");
            var offer = fixture.offer(1, 1, 5);
            var router = new ApiRouter(fixture.s, fixture.identity, fixture.fulfill, fixture.suppliers,
                    fixture.evidenceCases, fixture.query, fixture.jobs, fixture.commands);
            var preview = new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")),
                    CoreVerification.delivery("SHIP"));
            var quote = executeTwice(fixture, router, buyer.token(), "checkout.preview", preview);
            var order = executeTwice(fixture, router, buyer.token(), "order.place",
                    new Commands.PlaceOrder((String) quote.get("id")));
            assertEquals(quote.get("totalCents"), order.get("totalCents"));
            assertEquals(1, fixture.count(TradeOrder.class));
        }
    }

    @Test
    void bothCurrentCheckoutProducersKeepEveryPublishedDisclosureFieldOnReplay() {
        try (var f = new CoreVerification.Fixture()) {
            var buyer = f.identity.register("snapshot_contract", "ContractPass#1234");
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    f.commands);
            var lot = f.lot("PIECE", 5);
            var offer = f.offer(1, 1, 5);
            var snapshots = Map.of(lot.id(), lot.publicDisclosureMap(), offer.id(), offer.publicDisclosureMap());
            snapshots.forEach((id, published) -> {
                var preview = executeTwice(f, router, buyer.token(), "checkout.preview",
                        new Commands.Preview(List.of(new Commands.Selection(id, 1, "")),
                                CoreVerification.delivery("SHIP")));
                var line = (Map<?, ?>) ((List<?>) preview.get("lines")).get(0);
                assertEquals(f.json.encode(published), assertInstanceOf(String.class, line.get("disclosureSnapshot")));
            });
        }
    }

    private static Map<?, ?> executeTwice(CoreVerification.Fixture fixture, ApiRouter router,
            String token, String command, Object payload) {
        var request = new Request("POST", "/api/commands/" + command, Map.of(),
                Map.of("authorization", "Bearer " + token, "idempotency-key", fixture.key()),
                fixture.json.encode(payload),
                "127.0.0.1");
        var first = router.handle(request);
        var replay = router.handle(request);
        assertEquals(200, first.status());
        assertEquals(200, replay.status());
        var firstData = (Map<?, ?>) ((Map<?, ?>) fixture.json.parse(new String(first.body(), StandardCharsets.UTF_8)))
                .get("data");
        var replayData = (Map<?, ?>) ((Map<?, ?>) fixture.json.parse(new String(replay.body(), StandardCharsets.UTF_8)))
                .get("data");
        assertEquals(firstData, replayData);
        var line = (Map<?, ?>) ((List<?>) firstData.get("lines")).get(0);
        var publishedKeys = Arrays.stream(BuyerOrderLineResponseDTO.class.getRecordComponents())
                .map(RecordComponent::getName).collect(Collectors.toSet());
        assertEquals(publishedKeys, line.keySet());
        return firstData;
    }
}
