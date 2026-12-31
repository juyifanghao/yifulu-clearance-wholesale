package com.yifulu.market.trigger;

import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort.WaybillResult;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.types.Codec;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class HistoricalSnapshotTest {
    private final StrictJacksonJsonCodec codec = new StrictJacksonJsonCodec();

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
    void waybillPassesThroughProviderText() {
        for (String payload : List.of("ZPL^XA\n^XZ", "{  \"label\": \"simulator\" }")) {
            assertEquals(payload,
                    ReadModelMapper.from(new WaybillResult("HTTP_JSON", "w", "SF", "track", payload)).printPayload());
        }
    }

    @Test
    void disclosureCacheRetainsHotAndRecentEntriesPastCapacityWithoutFullClear() {
        var counting = new CountingCodec(codec, "");
        String hotRaw = "{\"title\":\"hot-item\",\"specs\":{\"k\":\"hot\"}}";
        String firstHot = HistoricalSnapshot.encodeDisclosure(counting, "WHOLESALE", hotRaw);
        for (int i = 0; i < 8; i++) {
            assertEquals(firstHot, HistoricalSnapshot.encodeDisclosure(counting, "WHOLESALE", hotRaw));
        }
        assertEquals(1, counting.encodeCount.get());

        // Populate beyond the 512 bound: old ConcurrentHashMap.clear() wiped all 512 entries at once.
        int totalEntries = 520;
        List<String> raws = new ArrayList<>(totalEntries);
        for (int i = 0; i < totalEntries; i++) {
            String raw = "{\"title\":\"item-" + i + "\"}";
            raws.add(raw);
            HistoricalSnapshot.encodeDisclosure(counting, "WHOLESALE", raw);
            // Access hotRaw after it graduates out of the 1% admission window and again while scanning past capacity,
            // exercising Caffeine W-TinyLFU Protected promotion + FrequencySketch retention.
            if (i == 16 || i == 256 || i == 515) {
                assertEquals(firstHot, HistoricalSnapshot.encodeDisclosure(counting, "WHOLESALE", hotRaw));
            }
        }
        int encodesAfterFill = counting.encodeCount.get();
        assertEquals(1 + totalEntries, encodesAfterFill);

        // Hot entry must still be cached (zero re-encode).
        assertEquals(firstHot, HistoricalSnapshot.encodeDisclosure(counting, "WHOLESALE", hotRaw));
        assertEquals(encodesAfterFill, counting.encodeCount.get(),
                "Hot disclosure entry should remain cached after exceeding 512 entries");

        // Re-reading recent entries must mostly hit cache (unlike full clear which misses all 400).
        int missesBefore = counting.encodeCount.get();
        for (int i = totalEntries - 400; i < totalEntries; i++) {
            HistoricalSnapshot.encodeDisclosure(counting, "WHOLESALE", raws.get(i));
        }
        int recentMisses = counting.encodeCount.get() - missesBefore;
        assertTrue(recentMisses < 50,
                () -> "Expected bounded W-TinyLFU eviction with high hit rate, but got " + recentMisses
                        + " misses / 400");
    }

    @Test
    void disclosureCacheIsolatesMultipleCodecInstancesIndependently() {
        var codecA = new CountingCodec(codec, "A:");
        var codecB = new CountingCodec(codec, "B:");
        String raw = "{\"title\":\"shared-raw\"}";

        String a1 = HistoricalSnapshot.encodeDisclosure(codecA, "WHOLESALE", raw);
        String a2 = HistoricalSnapshot.encodeDisclosure(codecA, "WHOLESALE", raw);
        assertEquals(a1, a2);
        assertTrue(a1.startsWith("A:"));
        assertEquals(1, codecA.encodeCount.get());

        String b1 = HistoricalSnapshot.encodeDisclosure(codecB, "WHOLESALE", raw);
        String b2 = HistoricalSnapshot.encodeDisclosure(codecB, "WHOLESALE", raw);
        assertEquals(b1, b2);
        assertTrue(b1.startsWith("B:"));
        assertEquals(1, codecB.encodeCount.get(), "Second Codec instance must hit its own cache");

        // First Codec instance must remain cached and uncontaminated.
        assertEquals(a1, HistoricalSnapshot.encodeDisclosure(codecA, "WHOLESALE", raw));
        assertEquals(1, codecA.encodeCount.get());
        assertNotEquals(a1, b1);
    }

    private static final class CountingCodec implements Codec {
        private final Codec delegate;
        private final String prefix;
        final AtomicInteger encodeCount = new AtomicInteger();

        private CountingCodec(Codec delegate, String prefix) {
            this.delegate = delegate;
            this.prefix = prefix;
        }

        @Override
        public String encode(Object value) {
            encodeCount.incrementAndGet();
            return prefix + delegate.encode(value);
        }

        @Override
        public Object parse(String json) {
            return delegate.parse(json);
        }

        @Override
        public <T> T decode(String json, Class<T> type) {
            return delegate.decode(json, type);
        }

        @Override
        public <T> T convert(Object value, Class<T> type) {
            return delegate.convert(value, type);
        }
    }
}
