package com.yifulu.market.trigger;

import static com.yifulu.market.trigger.ResponseShape.ENUM;
import static com.yifulu.market.trigger.ResponseShape.FLAG;
import static com.yifulu.market.trigger.ResponseShape.INTEGER;
import static com.yifulu.market.trigger.ResponseShape.TEXT;
import static com.yifulu.market.trigger.ResponseShape.TIME;
import static com.yifulu.market.trigger.ResponseShape.dictionary;
import static com.yifulu.market.trigger.ResponseShape.fields;
import static com.yifulu.market.trigger.ResponseShape.list;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.verification.SupplierReconciliationCharacterizationTest;
import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * 验证 {@link ResponseShape.Fields} 对公开 {@link Record} 的投影契约：
 * 覆盖嵌套 record、List/Set、Map 字典、Instant/Enum/整数/布尔、null 值保留、可选缺省键物理缺席、
 * 必需字段缺失拒绝、非 public record 拒绝（不走 setAccessible）以及与 StrictJacksonJsonCodec JSON 等价性。
 */
public class ResponseShapeRecordProjectionTest {
    public enum SampleState {
        ACTIVE, CLOSED
    }

    public record NestedItem(String code, long amountCents, Long optionalCostCents) {}

    public record FullSample(
            String id,
            SampleState state,
            boolean enabled,
            int count,
            long totalCents,
            Instant createdAt,
            String nullableNote,
            NestedItem primary,
            List<NestedItem> items,
            Set<String> tags,
            Map<String, String> attrs) {}

    public record PartialSample(String id, SampleState state) {}

    private static final ResponseShape NESTED_SHAPE = fields()
            .add(TEXT, "code")
            .add(INTEGER, "amountCents")
            .add(INTEGER.nullable(), "optionalCostCents")
            .require("code amountCents")
            .build();

    private static final ResponseShape FULL_SHAPE = fields()
            .add(TEXT, "id")
            .add(ENUM, "state")
            .add(FLAG, "enabled")
            .add(INTEGER, "count totalCents")
            .add(TIME, "createdAt")
            .add(TEXT.nullable(), "nullableNote")
            .add(NESTED_SHAPE, "primary")
            .add(list(NESTED_SHAPE), "items")
            .add(list(TEXT), "tags")
            .add(dictionary(TEXT), "attrs")
            .require("id state")
            .build();

    @Test
    void projectsPublicRecordWithNestedCollectionsNullsAndMatchesStrictJacksonJsonCodec() {
        var codec = new StrictJacksonJsonCodec();
        Instant ts = Instant.parse("2026-12-04T00:00:00Z");
        var primary = new NestedItem("SKU-1", 1250L, null);
        var secondary = new NestedItem("SKU-2", 2500L, 800L);
        var tags = new LinkedHashSet<>(List.of("clearance", "wholesale"));
        var sample = new FullSample(
                "rec_1",
                SampleState.ACTIVE,
                true,
                3,
                3750L,
                ts,
                null,
                primary,
                List.of(primary, secondary),
                tags,
                Map.of("color", "blue"));

        @SuppressWarnings("unchecked")
        var projected = (Map<String, Object>) FULL_SHAPE.apply(sample);
        assertEquals("rec_1", projected.get("id"));
        assertEquals("ACTIVE", projected.get("state"));
        assertEquals(true, projected.get("enabled"));
        assertEquals(3, projected.get("count"));
        assertEquals(3750L, projected.get("totalCents"));
        assertEquals(ts, projected.get("createdAt"));
        assertTrue(projected.containsKey("nullableNote"), "Null record component must stay present as key");
        assertNull(projected.get("nullableNote"));

        @SuppressWarnings("unchecked")
        var projectedPrimary = (Map<String, Object>) projected.get("primary");
        assertEquals("SKU-1", projectedPrimary.get("code"));
        assertEquals(1250L, projectedPrimary.get("amountCents"));
        assertTrue(projectedPrimary.containsKey("optionalCostCents"));
        assertNull(projectedPrimary.get("optionalCostCents"));

        assertEquals(codec.parse(codec.encode(sample)), codec.parse(codec.encode(projected)));
    }

    @Test
    void omitsAbsentOptionalFieldsAndRejectsMissingRequiredNonPublicAndNonFieldObjects() {
        @SuppressWarnings("unchecked")
        var partial = (Map<String, Object>) FULL_SHAPE.apply(new PartialSample("rec_2", SampleState.CLOSED));
        assertEquals(Set.of("id", "state"), partial.keySet());
        assertFalse(partial.containsKey("nullableNote"));
        assertFalse(partial.containsKey("primary"));

        var missingRequired = fields().add(TEXT, "id missing").require("id missing").build();
        assertThrows(IllegalStateException.class, () -> missingRequired.apply(new PartialSample("rec_3",
                SampleState.ACTIVE)));

        var simpleShape = fields().add(TEXT, "id").require("id").build();
        assertThrows(
                IllegalStateException.class,
                () -> simpleShape.apply(SupplierReconciliationCharacterizationTest.nonPublicRecordSample()));
        assertThrows(ClassCastException.class, () -> simpleShape.apply("not-a-record-or-map"));
    }
}
