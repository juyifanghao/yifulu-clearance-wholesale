package com.yifulu.market.cases.kernel;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;

import com.yifulu.market.cases.kernel.port.ReceiptStatus;
import com.yifulu.market.cases.kernel.port.Sha256PayloadFingerprint;
import com.yifulu.market.cases.kernel.port.SimpleJdkReceiptSerializer;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * 场景 16：纯 JDK 确定性序列化与请求指纹计算一致性验证（嵌套 Record、集合无序不变性、转义字符往返无损）。
 */
class JdkReceiptCodecAndFingerprintTest {
    record LineItem(String sku, int quantity, BigDecimal price) {}

    record ComplexPayload(
            String note,
            ReceiptStatus status,
            Instant createdAt,
            LocalDate deliveryDate,
            UUID traceId,
            Optional<String> couponCode,
            List<LineItem> lines,
            Set<String> tags,
            Map<String, String> attributes) {}

    @Test
    void serializerRoundTripsNestedRecordsAndSpecialCharactersLosslessly() {
        SimpleJdkReceiptSerializer serializer = new SimpleJdkReceiptSerializer();
        ComplexPayload original = new ComplexPayload(
                "备注:\"含引号\"\\反斜杠\n换行\t制表",
                ReceiptStatus.SUCCEEDED,
                Instant.parse("2026-12-05T10:15:30Z"),
                LocalDate.of(2026, 12, 6),
                UUID.fromString("11111111-2222-3333-4444-555555555555"),
                Optional.of("VIP-88"),
                List.of(
                        new LineItem("SKU-01", 3, new BigDecimal("19.90")),
                        new LineItem("SKU-02", 1, new BigDecimal("100.00"))),
                Set.of("urgent", "wholesale"),
                Map.of("region", "zj", "channel", "mini"));

        String json = serializer.serialize(original);
        ComplexPayload decoded = serializer.deserialize(json, ComplexPayload.class);
        assertEquals(original, decoded);
    }

    @Test
    void serializerSupportsShortByteEmptyOptionalAndNumericMapKeys() {
        record NumericPayload(
                short primitiveShort,
                Short boxedShort,
                byte primitiveByte,
                Byte boxedByte,
                Optional<String> emptyNote,
                Map<Integer, String> intKeyMap,
                Map<Long, String> longKeyMap,
                Map<ReceiptStatus, Integer> enumKeyMap) {}

        SimpleJdkReceiptSerializer serializer = new SimpleJdkReceiptSerializer();
        NumericPayload original = new NumericPayload(
                (short) 12,
                Short.valueOf((short) -34),
                (byte) 7,
                Byte.valueOf((byte) 120),
                Optional.empty(),
                Map.of(10, "ten", 2, "two"),
                Map.of(90000000001L, "big"),
                Map.of(ReceiptStatus.PENDING, 1, ReceiptStatus.SUCCEEDED, 2));

        String json = serializer.serialize(original);
        NumericPayload decoded = serializer.deserialize(json, NumericPayload.class);
        assertEquals(original, decoded);
    }

    enum DisplayStatus {
        CREATED("已创建"), CLOSED("已关闭");

        private final String label;

        DisplayStatus(String label) {
            this.label = label;
        }

        @Override
        public String toString() {
            return label;
        }
    }

    @Test
    void serializerRoundTripsMapWithEnumKeyOverridingToString() {
        record DisplayStatusSummary(Map<DisplayStatus, String> statusNotes) {}

        SimpleJdkReceiptSerializer serializer = new SimpleJdkReceiptSerializer();
        DisplayStatusSummary original = new DisplayStatusSummary(
                Map.of(DisplayStatus.CREATED, "n1", DisplayStatus.CLOSED, "n2"));

        String json = serializer.serialize(original);
        DisplayStatusSummary decoded = serializer.deserialize(json, DisplayStatusSummary.class);
        assertEquals(original, decoded);
    }

    @Test
    void fingerprintIsDeterministicAcrossSetAndMapIterationOrders() {
        Sha256PayloadFingerprint fingerprinter = new Sha256PayloadFingerprint();

        Set<String> tagsOrderA = new LinkedHashSet<>(List.of("alpha", "beta", "gamma"));
        Set<String> tagsOrderB = new LinkedHashSet<>(List.of("gamma", "alpha", "beta"));

        Map<String, String> mapOrderA = new LinkedHashMap<>();
        mapOrderA.put("k1", "v1");
        mapOrderA.put("k2", "v2");

        Map<String, String> mapOrderB = new LinkedHashMap<>();
        mapOrderB.put("k2", "v2");
        mapOrderB.put("k1", "v1");

        record OrderAttrCmd(Set<String> tags, Map<String, String> attrs) {}

        String hashA = fingerprinter.fingerprint(new OrderAttrCmd(tagsOrderA, mapOrderA));
        String hashB = fingerprinter.fingerprint(new OrderAttrCmd(tagsOrderB, mapOrderB));
        String hashDifferent = fingerprinter.fingerprint(new OrderAttrCmd(tagsOrderA, Map.of("k1", "v1", "k2", "v3")));

        assertEquals(hashA, hashB);
        assertEquals(64, hashA.length());
        assertNotEquals(hashA, hashDifferent);
    }
}
