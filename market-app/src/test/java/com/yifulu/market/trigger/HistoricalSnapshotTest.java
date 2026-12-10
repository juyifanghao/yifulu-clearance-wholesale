package com.yifulu.market.trigger;

import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort.WaybillResult;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class HistoricalSnapshotTest {
    private final RecordJsonCodec codec = new RecordJsonCodec();

    @Test
    void legacyClearancePreservesPartialDocumentsAndSelectsNestedFields() {
        String raw = """
                {"assets":[{"quantity":4,"name":"lot","unit":"box","assetRef":"part","future":1}],
                 "disclosure":{"images":["image",{"future":1}],"manufactureYear":null,"future":9,"condition":"OTHER"},
                 "deliveryFeeCents":1.5,"specs":{"size":"L"},"supplierCostCents":15}
                """;
        var expected = codec.parse("""
                {"assets":[{"quantity":4,"name":"lot","unit":"box","assetRef":"part"}],
                 "disclosure":{"images":["image"],"manufactureYear":null,"condition":"OTHER"}}
                """);
        assertEquals(expected, codec.parse(HistoricalSnapshot.encodeDisclosure(codec, "CLEARANCE", raw)));
        var review = (Map<?, ?>) codec.parse(HistoricalSnapshot.encodeReview(codec, "CLEARANCE_LISTING", raw));
        assertEquals(((Map<?, ?>) expected).get("disclosure"), review.get("disclosure"));
        assertEquals(Set.of("assets", "disclosure", "supplierCostCents"), review.keySet());
    }

    @Test
    void invalidAndUnrecognizedDocumentsHaveAnEmptyObjectInsideTheString() {
        for (String raw : List.of("", "{", "null", "[]", "true", "17", "\"legacy\"",
                "{\"title\":{},\"tiers\":false}")) {
            assertEquals("{}", HistoricalSnapshot.encodeDisclosure(codec, "WHOLESALE", raw));
            assertEquals("{}", HistoricalSnapshot.encodeReview(codec, "MERCHANT", raw));
        }
        assertEquals("{}", HistoricalSnapshot.encodeReview(codec, "NEW_TARGET", "{\"id\":\"valid\"}"));
        assertEquals("{}", HistoricalSnapshot.encodeDisclosure(codec, "NEW_SCENE", "{\"id\":\"valid\"}"));
    }

    @Test
    void auditShapesFollowTheirProducerAndRetainLegacyMembershipKeys() {
        assertReview("MERCHANT", """
                {"qualificationRef":"q","members":{"account":["role",{"future":"entry"}],"bad":7},
                 "state":"ACTIVE","future":{"ref":"x"}}
                """, """
                {"qualificationRef":"q","members":{"account":["role"]},"state":"ACTIVE"}
                """);
        assertReview("PaymentVoucher", """
                {"paymentId":"p","payerNote":"note","bankReference":"bank","evidenceIds":["e"],"amountCents":55}
                """, """
                {"paymentId":"p","payerNote":"note","bankReference":"bank","evidenceIds":["e"]}
                """);
        assertReview("PaymentOrder", """
                {"providerTradeNo":"bank","amountCents":55,"paidAt":null,"payerOpenId":"fixture","evidenceIds":["e"]}
                """, """
                {"providerTradeNo":"bank","amountCents":55,"paidAt":null}
                """);
    }

    private void assertReview(String type, String raw, String expected) {
        assertEquals(codec.parse(expected), codec.parse(HistoricalSnapshot.encodeReview(codec, type, raw)));
    }

    @Test
    void outboxPublishesOnlyItsRecordedOwnerAndWaybillPassesThroughProviderText() {
        var event = new OutboxEvent("e", 0, "m", "type", "kind", "id", 1, "actor", Instant.EPOCH,
                Map.of("ownerId", "owner", "extension", "future"), "NEW", 0, Instant.EPOCH);
        assertEquals(Map.of("ownerId", "owner"), ReadModelMapper.from(event).payload());
        for (String payload : List.of("ZPL^XA\n^XZ", "{  \"label\": \"simulator\" }")) {
            assertEquals(payload,
                    ReadModelMapper.from(new WaybillResult("HTTP_JSON", "w", "SF", "track", payload)).printPayload());
        }
    }
}
