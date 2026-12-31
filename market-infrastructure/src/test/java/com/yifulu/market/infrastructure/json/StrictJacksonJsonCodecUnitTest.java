package com.yifulu.market.infrastructure.json;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.types.BusinessException;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.Test;

class StrictJacksonJsonCodecUnitTest {

    private final StrictJacksonJsonCodec codec = new StrictJacksonJsonCodec();

    record SampleDto(String name, int count, boolean active, Instant at, DeliveryMethod method, Set<String> tags) {
        public boolean isHelperMethodIgnored() {
            return true;
        }
    }

    record WithUnsupportedGeneric(Optional<String> opt) {}

    record NullableDto(String a, String b) {}

    @Test
    void encodesDeterministicallyAndRejectsFloatsNonStringKeysDepthAndUnsupportedTypes() {
        var instant = Instant.parse("2026-12-09T03:00:00Z");
        var dto = new SampleDto("ok", 7, true, instant, DeliveryMethod.SHIP, Set.of("b", "a"));
        assertEquals(
                "{\"active\":true,\"at\":\"2026-12-09T03:00:00Z\",\"count\":7,\"method\":\"SHIP\",\"name\":\"ok\",\"tags\":[\"a\",\"b\"]}",
                codec.encode(dto));

        var map = new LinkedHashMap<String, Object>();
        map.put("z", 1);
        map.put("a", 2);
        assertEquals("{\"a\":2,\"z\":1}", codec.encode(map));

        assertCode(CodecErrorCode.FLOATING_POINT_NOT_ALLOWED.code(), () -> codec.encode(1.5d));
        assertCode(CodecErrorCode.FLOATING_POINT_NOT_ALLOWED.code(), () -> codec.encode(1.5f));
        assertCode(CodecErrorCode.JSON_MAP_KEY.code(), () -> codec.encode(Map.of(1, "v")));

        var nullKeyMap = new LinkedHashMap<Object, Object>();
        nullKeyMap.put(null, "v");
        assertCode(CodecErrorCode.JSON_MAP_KEY.code(), () -> codec.encode(nullKeyMap));

        assertCode(CodecErrorCode.UNSUPPORTED_JSON_TYPE.code(), () -> codec.encode(new Object()));

        Object deepAllowed = buildNestedList(64);
        assertEquals("[".repeat(64) + "]".repeat(64), codec.encode(deepAllowed));
        assertCode(CodecErrorCode.JSON_TOO_DEEP.code(), () -> codec.encode(buildNestedList(65)));

        var omitting = codec.omittingNullFieldsFor(NullableDto.class);
        assertEquals("{\"a\":\"only\"}", omitting.encode(new NullableDto("only", null)));
        assertEquals("{\"a\":\"only\",\"b\":null}", codec.encode(new NullableDto("only", null)));
    }

    @Test
    void enforcesStrictParseLimitsDuplicateKeysAndMalformedSyntax() {
        assertCode(CodecErrorCode.JSON_SIZE_LIMIT.code(), () -> codec.parse(null));
        assertCode(CodecErrorCode.DUPLICATE_JSON_FIELD.code(), () -> codec.parse("{\"a\":1,\"a\":2}"));
        assertCode(CodecErrorCode.DUPLICATE_JSON_FIELD.code(),
                () -> codec.parse("{\"outer\":{\"dup\":1,\"dup\":2}}"));

        String depth64 = "[".repeat(64) + "]".repeat(64);
        assertEquals(buildNestedList(64), codec.parse(depth64));
        assertCode(CodecErrorCode.JSON_TOO_DEEP.code(), () -> codec.parse("[".repeat(65) + "]".repeat(65)));

        String overArrayLimit = "[" + "1,".repeat(10_001) + "1]";
        assertCode(CodecErrorCode.JSON_ARRAY_LIMIT.code(), () -> codec.parse(overArrayLimit));

        assertCode(CodecErrorCode.INVALID_JSON.code(), () -> codec.parse("1".repeat(81)));
        assertCode(CodecErrorCode.INVALID_JSON.code(), () -> codec.parse("{} {}"));
        assertCode(CodecErrorCode.INVALID_JSON.code(), () -> codec.parse("01"));
        assertCode(CodecErrorCode.INVALID_JSON.code(), () -> codec.parse("\"line\nbreak\""));
        assertCode(CodecErrorCode.INVALID_JSON.code(), () -> codec.parse(""));
    }

    @Test
    void enforcesStrictDecodeInvariantsAndSupportsSnapshotEvolutionAndReceipt() {
        assertCode(CodecErrorCode.JSON_INTEGER_REQUIRED.code(),
                () -> codec.decode("{\"name\":\"x\",\"count\":1.5,\"active\":true}", SampleDto.class));
        assertCode(CodecErrorCode.JSON_INTEGER_REQUIRED.code(),
                () -> codec.decode("{\"name\":\"x\",\"count\":1.0,\"active\":true}", SampleDto.class));
        assertCode(CodecErrorCode.JSON_INTEGER_REQUIRED.code(),
                () -> codec.decode("{\"name\":\"x\",\"count\":\"7\",\"active\":true}", SampleDto.class));
        assertCode(CodecErrorCode.JSON_EXPECTED_BOOLEAN.code(),
                () -> codec.decode("{\"name\":\"x\",\"count\":1,\"active\":\"true\"}", SampleDto.class));
        assertCode(CodecErrorCode.JSON_EXPECTED_BOOLEAN.code(),
                () -> codec.decode("{\"name\":\"x\",\"count\":1,\"active\":1}", SampleDto.class));
        assertCode(CodecErrorCode.JSON_EXPECTED_STRING.code(),
                () -> codec.decode("{\"name\":123,\"count\":1,\"active\":true}", SampleDto.class));
        assertCode(CodecErrorCode.DUPLICATE_SET_VALUE.code(),
                () -> codec.decode("{\"name\":\"x\",\"count\":1,\"active\":true,\"tags\":[\"a\",\"a\"]}",
                        SampleDto.class));
        assertCode("UNKNOWN_FIELD_extra",
                () -> codec.decode("{\"name\":\"x\",\"count\":1,\"active\":true,\"extra\":1}", SampleDto.class));
        assertCode(CodecErrorCode.UNKNOWN_FIELD.code(),
                () -> codec.decode("{\"bad key!\":1}", SampleDto.class));
        assertCode("INVALID_DELIVERY",
                () -> codec.decode("{\"name\":\"x\",\"count\":1,\"active\":true,\"method\":\"DRONE\"}",
                        SampleDto.class));
        assertCode(CodecErrorCode.UNSUPPORTED_GENERIC_TYPE.code(),
                () -> codec.decode("{\"opt\":\"x\"}", WithUnsupportedGeneric.class));

        String snapshotJson = "{\"name\":\"current\",\"retired\":99}";
        assertCode("UNKNOWN_FIELD_retired", () -> codec.decode(snapshotJson, SampleDto.class));

        SampleDto snapshot = codec.decodeSnapshot(snapshotJson, SampleDto.class);
        assertEquals("current", snapshot.name());
        assertEquals(0, snapshot.count());
        assertFalse(snapshot.active());
        assertNull(snapshot.method());

        SampleDto receipt = codec.decodeReceipt(snapshotJson, SampleDto.class);
        assertEquals(snapshot, receipt);

        assertTrue(codec.strictObjectMapper().getFactory().isEnabled(
                com.fasterxml.jackson.core.StreamReadFeature.STRICT_DUPLICATE_DETECTION.mappedFeature()));
    }

    @Test
    void encodesAndDecodesDeliveryWithAlphabeticalOrderStrictErrorsAndSnapshotTolerance() {
        var delivery = new Delivery(
                DeliveryMethod.PICKUP,
                "张三",
                "13800138000",
                "杭州市余杭区1号",
                "pp_1",
                "一号网点",
                "0571-88886666",
                "09:00-18:00");
        String expectedJson = "{\"address\":\"杭州市余杭区1号\",\"method\":\"PICKUP\",\"phone\":\"13800138000\","
                + "\"pickupPointHours\":\"09:00-18:00\",\"pickupPointId\":\"pp_1\","
                + "\"pickupPointName\":\"一号网点\",\"pickupPointPhone\":\"0571-88886666\",\"receiver\":\"张三\"}";
        assertEquals(expectedJson, codec.encode(delivery));
        assertEquals(delivery, codec.decode(expectedJson, Delivery.class));

        assertCode(CodecErrorCode.JSON_EXPECTED_OBJECT.code(), () -> codec.decode("[]", Delivery.class));
        assertCode("UNKNOWN_FIELD_extra",
                () -> codec.decode(
                        "{\"method\":\"SHIP\",\"receiver\":\"a\",\"phone\":\"13800138000\",\"address\":\"r\",\"extra\":1}",
                        Delivery.class));
        assertCode(CodecErrorCode.DUPLICATE_JSON_FIELD.code(),
                () -> codec.decode(
                        "{\"method\":\"SHIP\",\"method\":\"SHIP\",\"receiver\":\"a\",\"phone\":\"13800138000\",\"address\":\"r\"}",
                        Delivery.class));
        assertCode(CodecErrorCode.JSON_EXPECTED_STRING.code(),
                () -> codec.decode(
                        "{\"method\":\"SHIP\",\"receiver\":123,\"phone\":\"13800138000\",\"address\":\"r\"}",
                        Delivery.class));
        assertCode("INVALID_DELIVERY",
                () -> codec.decode(
                        "{\"method\":\"DRONE\",\"receiver\":\"a\",\"phone\":\"13800138000\",\"address\":\"r\"}",
                        Delivery.class));
        assertCode("INVALID_DELIVERY",
                () -> codec.decode("{\"receiver\":\"a\",\"phone\":\"13800138000\",\"address\":\"r\"}",
                        Delivery.class));
        assertCode("INVALID_PHONE",
                () -> codec.decode(
                        "{\"method\":\"SHIP\",\"receiver\":\"a\",\"phone\":\"138****8000\",\"address\":\"r\"}",
                        Delivery.class));
        assertCode("INVALID_PHONE",
                () -> codec.decode("{\"method\":\"SHIP\",\"receiver\":\"a\",\"phone\":\"***\",\"address\":\"r\"}",
                        Delivery.class));

        String retiredFieldSnapshot = expectedJson.substring(0, expectedJson.length() - 1) + ",\"retired\":true}";
        assertCode("UNKNOWN_FIELD_retired", () -> codec.decode(retiredFieldSnapshot, Delivery.class));
        assertEquals(delivery, codec.decodeSnapshot(retiredFieldSnapshot, Delivery.class));
    }

    private static List<Object> buildNestedList(int depth) {
        List<Object> current = List.of();
        for (int i = 1; i < depth; i++) {
            current = List.of(current);
        }
        return current;
    }

    private static void assertCode(String expected, Runnable action) {
        BusinessException ex = assertThrows(BusinessException.class, action::run);
        assertEquals(expected, ex.code());
    }
}
